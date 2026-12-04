import {
  type AudioEnhanceConfig,
  type LoudnessLevel,
  hasActiveAudioEnhancement,
} from '@/fronted/features/player/audioEnhanceStore';
import { getRendererLogger } from '@/fronted/log/simple-logger';

const logger = getRendererLogger('AudioEnhanceEngine');

/** 节点参数平滑过渡时间常数（秒），避免实时开关或切换档位产生爆音。 */
const PARAM_SMOOTH_TIME_S = 0.015;

/** 音频节点连接模式：未接管 / 直通旁路 / 实时处理链。 */
type ConnectionMode = 'none' | 'bypass' | 'dsp';

/** 响度均衡档位对应的压缩器与补偿增益参数。 */
interface CompressorPreset {
  threshold: number;
  knee: number;
  ratio: number;
  attack: number;
  release: number;
  makeupGain: number;
}

const COMPRESSOR_PRESETS: Record<LoudnessLevel, CompressorPreset> = {
  off: {
    threshold: 0,
    knee: 0,
    ratio: 1,
    attack: 0.01,
    release: 0.25,
    makeupGain: 1.0,
  },
  normal: {
    threshold: -24,
    knee: 24,
    ratio: 4,
    attack: 0.008,
    release: 0.22,
    makeupGain: 1.45,
  },
  strong: {
    threshold: -34,
    knee: 30,
    ratio: 8,
    attack: 0.005,
    release: 0.28,
    makeupGain: 2.0,
  },
};

/** 内部固定串联的实时信号处理节点链。 */
interface DspGraph {
  monoNode: GainNode;
  highpassFilter: BiquadFilterNode;
  mudCutFilter: BiquadFilterNode;
  presenceFilter: BiquadFilterNode;
  deHarshFilter: BiquadFilterNode;
  highShelfFilter: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  boostGain: GainNode;
  limiter: DynamicsCompressorNode;
}

/**
 * 基于原生 Web Audio API 的实时音频优化引擎。
 *
 * 设计要点：
 * 1. 惰性创建 AudioContext：用户从未开启优化时不创建上下文与节点，零额外开销；
 * 2. 一旦某个媒体元素通过 createMediaElementSource 接管，即使后续关闭优化也保持
 *    source -> destination 直通连接，绝不断开导致静音，同时支持毫秒级无声断 A/B 对比；
 * 3. 通过 WeakMap 按媒体元素实例缓存源节点，兼容播放器卡死重建新元素的自愈流程；
 * 4. 媒体暂停或卸载时自动挂起 AudioContext，避免空闲音频线程空转耗电。
 */
export class AudioEnhanceEngine {
  private ctx: AudioContext | null = null;
  private graph: DspGraph | null = null;
  private sourceNodes = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  private connectedSource: MediaElementAudioSourceNode | null = null;
  private connectedMode: ConnectionMode = 'none';

  /**
   * 同步媒体元素与当前音频优化配置及播放状态。
   *
   * @param media 底层媒体元素（`<video>` 或 `<audio>`）
   * @param config 当前音频优化配置
   * @param playing 当前是否期望处于播放状态
   */
  public sync(media: HTMLMediaElement, config: AudioEnhanceConfig, playing: boolean): void {
    const active = hasActiveAudioEnhancement(config);
    const alreadyTaken = this.sourceNodes.has(media);

    // 惰性原则：尚未接管且优化未激活时直接返回，保持零开销
    if (!alreadyTaken && (!active || !playing)) {
      if (this.ctx && this.ctx.state === 'running' && !playing) {
        this.suspendContext();
      }
      return;
    }

    if (!this.ensureContextAndGraph()) {
      return;
    }

    const source = this.getOrCreateSourceNode(media);
    if (!source) {
      return;
    }

    const targetMode: ConnectionMode = active ? 'dsp' : 'bypass';
    this.ensureRouting(source, targetMode);

    if (active) {
      this.applyParams(config);
    }

    if (playing) {
      this.resumeContext();
    } else {
      this.suspendContext();
    }
  }

  /**
   * 解绑指定媒体元素（用于元素重建或组件卸载），并在需要时挂起音频上下文。
   *
   * @param media 待解绑的媒体元素
   */
  public detach(media: HTMLMediaElement | null): void {
    if (!media) {
      return;
    }
    const source = this.sourceNodes.get(media);
    if (source && source === this.connectedSource) {
      try {
        source.disconnect();
      } catch (error) {
        logger.debug('disconnect source on detach failed', { error: String(error) });
      }
      this.connectedSource = null;
      this.connectedMode = 'none';
    }
    this.suspendContext();
  }

  /**
   * 惰性创建并初始化单一 AudioContext 与固定 DSP 信号链。
   *
   * @returns 初始化成功返回 true，环境不支持时返回 false
   */
  private ensureContextAndGraph(): boolean {
    if (this.ctx && this.graph) {
      return true;
    }

    const AudioContextCtor =
      typeof window !== 'undefined'
        ? window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;

    if (!AudioContextCtor) {
      logger.debug('Web Audio API unavailable in current environment');
      return false;
    }

    try {
      const ctx = new AudioContextCtor();
      const monoNode = ctx.createGain();
      monoNode.gain.value = 1;

      const highpassFilter = ctx.createBiquadFilter();
      highpassFilter.type = 'highpass';
      highpassFilter.Q.value = 0.707;
      highpassFilter.frequency.value = 20;

      const mudCutFilter = ctx.createBiquadFilter();
      mudCutFilter.type = 'peaking';
      mudCutFilter.frequency.value = 260;
      mudCutFilter.Q.value = 1.0;
      mudCutFilter.gain.value = 0;

      const presenceFilter = ctx.createBiquadFilter();
      presenceFilter.type = 'peaking';
      presenceFilter.frequency.value = 2400;
      presenceFilter.Q.value = 0.9;
      presenceFilter.gain.value = 0;

      const deHarshFilter = ctx.createBiquadFilter();
      deHarshFilter.type = 'peaking';
      deHarshFilter.frequency.value = 4800;
      deHarshFilter.Q.value = 1.1;
      deHarshFilter.gain.value = 0;

      const highShelfFilter = ctx.createBiquadFilter();
      highShelfFilter.type = 'highshelf';
      highShelfFilter.frequency.value = 7000;
      highShelfFilter.gain.value = 0;

      const compressor = ctx.createDynamicsCompressor();
      const boostGain = ctx.createGain();
      boostGain.gain.value = 1.0;

      // 末端安全限幅器：防止音量放大与 EQ 叠加引发数字削波或突然炸耳
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.5;
      limiter.knee.value = 3;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.08;

      monoNode.connect(highpassFilter);
      highpassFilter.connect(mudCutFilter);
      mudCutFilter.connect(presenceFilter);
      presenceFilter.connect(deHarshFilter);
      deHarshFilter.connect(highShelfFilter);
      highShelfFilter.connect(compressor);
      compressor.connect(boostGain);
      boostGain.connect(limiter);
      limiter.connect(ctx.destination);

      this.ctx = ctx;
      this.graph = {
        monoNode,
        highpassFilter,
        mudCutFilter,
        presenceFilter,
        deHarshFilter,
        highShelfFilter,
        compressor,
        boostGain,
        limiter,
      };
      return true;
    } catch (error) {
      logger.warn('failed to initialize AudioContext', { error: String(error) });
      this.ctx = null;
      this.graph = null;
      return false;
    }
  }

  /**
   * 获取或创建媒体元素对应的源节点（同一元素在浏览器生命周期内仅能创建一次）。
   *
   * @param media 底层媒体元素
   * @returns 对应的 MediaElementAudioSourceNode，失败时返回 null
   */
  private getOrCreateSourceNode(media: HTMLMediaElement): MediaElementAudioSourceNode | null {
    const cached = this.sourceNodes.get(media);
    if (cached) {
      return cached;
    }
    if (!this.ctx) {
      return null;
    }
    try {
      const source = this.ctx.createMediaElementSource(media);
      this.sourceNodes.set(media, source);
      return source;
    } catch (error) {
      logger.warn('failed to create MediaElementAudioSourceNode', { error: String(error) });
      return null;
    }
  }

  /**
   * 仅当源节点或连接模式发生变化时重连输出路由，避免无谓断开造成听感卡顿。
   *
   * @param source 当前媒体元素源节点
   * @param targetMode 目标连接模式（直通旁路或 DSP 处理链）
   */
  private ensureRouting(source: MediaElementAudioSourceNode, targetMode: Exclude<ConnectionMode, 'none'>): void {
    if (!this.ctx || !this.graph) {
      return;
    }
    if (this.connectedSource === source && this.connectedMode === targetMode) {
      return;
    }

    if (this.connectedSource) {
      try {
        this.connectedSource.disconnect();
      } catch (error) {
        logger.debug('disconnect previous source failed', { error: String(error) });
      }
    }
    if (this.connectedSource !== source) {
      try {
        source.disconnect();
      } catch (error) {
        logger.debug('disconnect target source failed', { error: String(error) });
      }
    }

    if (targetMode === 'dsp') {
      source.connect(this.graph.monoNode);
    } else {
      source.connect(this.ctx.destination);
    }

    this.connectedSource = source;
    this.connectedMode = targetMode;
  }

  /**
   * 将用户配置平滑写入各个实时 DSP 节点参数。
   *
   * @param config 当前音频优化配置
   */
  private applyParams(config: AudioEnhanceConfig): void {
    if (!this.ctx || !this.graph) {
      return;
    }

    const now = this.ctx.currentTime;
    const {
      monoNode,
      highpassFilter,
      mudCutFilter,
      presenceFilter,
      deHarshFilter,
      highShelfFilter,
      compressor,
      boostGain,
    } = this.graph;

    // 单声道合并：强制混音为 1 声道后交由后续节点再广播至立体声输出
    if (config.mono) {
      monoNode.channelCount = 1;
      monoNode.channelCountMode = 'explicit';
      monoNode.channelInterpretation = 'speakers';
    } else {
      monoNode.channelCount = 2;
      monoNode.channelCountMode = 'max';
      monoNode.channelInterpretation = 'speakers';
    }

    const highpassHz = config.voiceClarity
      ? 100
      : config.soften !== 'off' || config.loudness !== 'off'
      ? 75
      : 20;
    highpassFilter.frequency.setTargetAtTime(highpassHz, now, PARAM_SMOOTH_TIME_S);

    mudCutFilter.gain.setTargetAtTime(config.voiceClarity ? -2.5 : 0, now, PARAM_SMOOTH_TIME_S);
    presenceFilter.gain.setTargetAtTime(config.voiceClarity ? 3.0 : 0, now, PARAM_SMOOTH_TIME_S);

    const deHarshDb = config.soften === 'strong' ? -6.0 : config.soften === 'light' ? -3.0 : 0;
    const highShelfDb = config.soften === 'strong' ? -5.5 : config.soften === 'light' ? -2.5 : 0;
    deHarshFilter.gain.setTargetAtTime(deHarshDb, now, PARAM_SMOOTH_TIME_S);
    highShelfFilter.gain.setTargetAtTime(highShelfDb, now, PARAM_SMOOTH_TIME_S);

    const compPreset = COMPRESSOR_PRESETS[config.loudness];
    compressor.threshold.setTargetAtTime(compPreset.threshold, now, PARAM_SMOOTH_TIME_S);
    compressor.knee.setTargetAtTime(compPreset.knee, now, PARAM_SMOOTH_TIME_S);
    compressor.ratio.setTargetAtTime(compPreset.ratio, now, PARAM_SMOOTH_TIME_S);
    compressor.attack.setTargetAtTime(compPreset.attack, now, PARAM_SMOOTH_TIME_S);
    compressor.release.setTargetAtTime(compPreset.release, now, PARAM_SMOOTH_TIME_S);

    boostGain.gain.setTargetAtTime(config.volumeBoost * compPreset.makeupGain, now, PARAM_SMOOTH_TIME_S);
  }

  /** 恢复被挂起的音频上下文。 */
  private resumeContext(): void {
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch((error) => {
        logger.debug('AudioContext resume failed', { error: String(error) });
      });
    }
  }

  /** 挂起运行中的音频上下文以节省空闲功耗。 */
  private suspendContext(): void {
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend().catch((error) => {
        logger.debug('AudioContext suspend failed', { error: String(error) });
      });
    }
  }
}

/** 播放器全局音频优化引擎单例。 */
export const audioEnhanceEngine = new AudioEnhanceEngine();
