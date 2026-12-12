/**
 * 渲染实际的视频播放器，并负责把播放器事件同步回播放器 store。
 *
 * 职责：
 * - 承载 react-player v3 的 HtmlPlayer（等价于 v2 的 react-player/file：只负责本地文件渲染 <video>/<audio>）
 * - 同步 store 中的播放/seek/音量/倍速状态到原生媒体元素
 * - 通过 playRequestId 强制执行原生 play()，解决“期望播放已是 true 时点播放无效”的问题
 * - 通过 rAF 采样以约 50ms 粒度回传精确播放时间（v3 已移除 progressInterval，原生 timeupdate 粒度约 250ms）
 * - 通过看门狗检测播放卡死（currentTime 长时间不动）并自愈（强制 play → 重建 video 元素）
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import HtmlPlayer from 'react-player/HtmlPlayer';
import { usePlayerState } from '@/fronted/features/player/playerState';
import { usePlayer, type SeekRequest } from '@/fronted/features/player/playerStore';
import {
  extractAudioEnhanceConfig,
  useAudioEnhance,
  useAudioEnhanceStore,
} from '@/fronted/features/player/audioEnhanceStore';
import { audioEnhanceEngine } from '@/fronted/features/player/audioEnhanceEngine';
import { shallow } from 'zustand/shallow';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import { isUserCancellation } from '@/common/utils/cancellation';

const logger = getRendererLogger('PlayerEngine');

/** rAF 采样回传精确播放时间的最小间隔（毫秒），对齐 v2 progressInterval=50ms 的粒度。 */
const EXACT_TIME_SAMPLE_MS = 45;

/**
 * 播放器引擎组件入参。
 */
export interface PlayerEngineProps {
  /** 播放器容器宽度（作为内联样式应用到媒体元素）。 */
  width?: string | number;
  /** 播放器容器高度（作为内联样式应用到媒体元素）。 */
  height?: string | number;
  /** 底层播放器准备完成后的回调（canplay 事件，可能重复触发，上层需幂等）。 */
  onReady?: () => void;
  /** 媒体播放结束后的回调。 */
  onEnded?: () => void;
  /** 向上层暴露内部 video 元素句柄（应使用稳定引用，避免重复触发）。 */
  onProvideVideoElement?: (video: HTMLVideoElement | null) => void;
  /** 透传给媒体元素的样式类名。 */
  className?: string;
}

/** 连续快速 seek（解码器空闲时）的合并窗口（毫秒）：首按零延迟，避免极短间隔内重复触发解码。 */
const SEEK_COALESCE_MS = 120;
/** 解码器正在 seeking 时的兜底提交超时（毫秒）：正常情况下由 seeked 事件即时接力，仅防止极端媒体不触发 seeked 导致饿死。 */
const SEEK_BUSY_FALLBACK_MS = 220;
// 卡死判定参数
const STALL_CHECK_MS = 500;
const STALL_FROZEN_MS = 1200;
/** 正在 seek（如长关键帧间隔末尾帧定位）时的卡死容忍阈值（毫秒），避免正常解码被误判。 */
const SEEK_STALL_FROZEN_MS = 3500;
const STALL_HEAL_COOLDOWN_MS = 5000;
// 单个媒体源的恢复重建上限：超过后停止自动恢复并记录日志
const MAX_RECOVERY_PER_SOURCE = 3;

/**
 * 承载底层媒体播放，并把播放进度、时长和视频元素句柄回传给上层。
 */
const PlayerEngine: React.FC<PlayerEngineProps> = ({
  width = 0,
  height = 0,
  onReady,
  onEnded,
  onProvideVideoElement,
  className
}) => {
  const {
    src,
    playing,
    muted,
    volume,
    playbackRate,
    playRequestId,
    setDuration,
    updateExactPlayTime,
  } = usePlayerState((s) => ({
    src: s.src,
    playing: s.playing,
    muted: s.muted,
    volume: s.volume,
    playbackRate: s.playbackRate,
    playRequestId: s.playRequestId,
    setDuration: s.setDuration,
    updateExactPlayTime: s.updateExactPlayTime,
  }), shallow);

  // v3 HtmlPlayer 的 ref 直接就是底层媒体元素（<video>/<audio>），不再有实例方法
  const videoRef = useRef<HTMLVideoElement | null>(null);
  /** 追踪当前已绑定给音频优化引擎的元素引用，防止卡死重建清空 videoRef 时遗漏解绑旧元素。 */
  const boundAudioVideoRef = useRef<HTMLVideoElement | null>(null);

  const audioEnhanceConfig = useAudioEnhance(
    (s) => ({
      enabled: s.enabled,
      volumeBoost: s.volumeBoost,
      loudness: s.loudness,
      soften: s.soften,
      voiceClarity: s.voiceClarity,
      mono: s.mono,
    }),
    shallow
  );
  // 记录已执行的最新 seek 请求；相同时间的新对象仍代表一次新的用户操作。
  const lastSeekRef = useRef<SeekRequest>({ time: -1, play: true });
  const lastSeekTsRef = useRef<number>(0);
  const pendingTimerRef = useRef<NodeJS.Timeout | null>(null);
  /** 节流窗口内等待尾调用提交的最新 seek 请求。 */
  const pendingSeekRef = useRef<SeekRequest | null>(null);
  const videoGenerationRef = useRef(0);
  /** 已消费过的 playRequestId，避免无新增播放请求时重复调原生 play()。 */
  const lastHandledPlayRequestIdRef = useRef(0);
  /** 每次实际写入 currentTime 时递增，用于通知看门狗重置冻结计时。 */
  const seekGenerationRef = useRef(0);

  // 最新回调引用：避免内联回调导致 effect 反复重建
  const onReadyRef = useRef(onReady);
  const onEndedRef = useRef(onEnded);
  const onProvideRef = useRef(onProvideVideoElement);
  useEffect(() => {
    onReadyRef.current = onReady;
    onEndedRef.current = onEnded;
    onProvideRef.current = onProvideVideoElement;
  }, [onReady, onEnded, onProvideVideoElement]);

  // 卡死自愈状态
  const stallAttemptRef = useRef(0);
  const lastStallHealAtRef = useRef(0);
  const pendingRecoveryRef = useRef<number | null>(null);
  const [recoveryKey, setRecoveryKey] = useState(0);

  // 当前媒体源已触发的恢复重建次数（source 变化时重置）
  const recoveryCountRef = useRef(0);

  /**
   * 强制执行原生 video.play()，即使 store 的 playing 已是 true 也会调用。
   * 用于解决“期望播放已是 true 时点播放无效”的问题，以及卡死自愈。
   */
  const nativePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    try {
      const promise = video.play();
      if (promise && typeof promise.catch === 'function') {
        promise.catch((err) => {
          if (isUserCancellation(err)) {
            logger.debug('native play() interrupted', { error: err });
            return;
          }
          logger.warn('native play() rejected', { error: err });
        });
      }
    } catch (error) {
      logger.warn('native play() threw', { error });
    }
  }, []);

  // ref 挂载回调：媒体元素创建/重建时更新句柄与代际，并向上层提供元素引用。
  // recoveryKey 变化（重建恢复）时 React 会先以 null 解绑旧回调，再以新元素绑定新回调。
  const attachVideo = useCallback((video: HTMLVideoElement | null) => {
    videoRef.current = video;
    if (boundAudioVideoRef.current && boundAudioVideoRef.current !== video) {
      audioEnhanceEngine.detach(boundAudioVideoRef.current);
    }
    boundAudioVideoRef.current = video;
    if (video) {
      videoGenerationRef.current = recoveryKey;
      onProvideRef.current?.(video);
      audioEnhanceEngine.sync(
        video,
        extractAudioEnhanceConfig(useAudioEnhanceStore.getState()),
        usePlayer.getState().playing
      );
    }
  }, [recoveryKey]);

  /**
   * 立即向原生媒体元素写入目标时间，并按当前播放意图同步 play/pause。
   *
   * @param targetVideo 目标媒体元素
   * @param req 待提交的 seek 请求
   */
  const commitSeek = useCallback((targetVideo: HTMLVideoElement, req: SeekRequest) => {
    const storeState = usePlayer.getState();
    try {
      targetVideo.currentTime = req.time;
      if (!storeState.playing) {
        targetVideo.pause();
      } else if (targetVideo.paused) {
        nativePlay();
      }
    } catch (error) {
      logger.error('seek failed', {
        error: error instanceof Error ? error.message : String(error),
        time: req.time,
        currentTime: targetVideo.currentTime,
        readyState: targetVideo.readyState
      });
    }
    if (storeState.playing) {
      lastHandledPlayRequestIdRef.current = storeState.playRequestId;
    }
    lastSeekRef.current = req;
    lastSeekTsRef.current = Date.now();
    seekGenerationRef.current += 1;
  }, [nativePlay]);

  /**
   * 冲刷待提交的尾调用 seek（由 seeked 事件或兜底定时器触发）。
   */
  const flushPendingSeek = useCallback(() => {
    if (pendingTimerRef.current) {
      clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
    const target = pendingSeekRef.current;
    pendingSeekRef.current = null;
    const currentVideo = videoRef.current;
    if (!currentVideo || !target || lastSeekRef.current === target) {
      return;
    }
    commitSeek(currentVideo, target);
  }, [commitSeek]);

  /**
   * 处理新的 seek 请求：首按立即同步直写 video.currentTime（不等待 React 重渲染周期），
   * 解码中或合并窗口内则缓存最新目标，由 seeked 事件第一时间接力提交（附兜底超时），
   * 避免在硬件解码未完成时强行打断导致解码器反复 flush。
   *
   * @param next 新的 seek 请求
   */
  const handleSeekRequest = useCallback((next: SeekRequest) => {
    const video = videoRef.current;
    if (!video) return;
    if (lastSeekRef.current === next) return;

    // 新 seek 到达时，使未完成的卡死恢复失效（用户意图优先）
    pendingRecoveryRef.current = null;

    const delta = Date.now() - lastSeekTsRef.current;
    // 首按或间隔充裕且上次解码已结束时立即同步 seek，让浏览器解码与 React UI 渲染并行
    if (pendingTimerRef.current === null && delta >= SEEK_COALESCE_MS && !video.seeking) {
      pendingSeekRef.current = null;
      commitSeek(video, next);
      return;
    }

    // 缓存最新目标；若定时器已在运行则不重置，等待 seeked 提前接力或定时兜底提交
    pendingSeekRef.current = next;
    if (pendingTimerRef.current !== null) {
      return;
    }

    const waitMs = video.seeking
      ? SEEK_BUSY_FALLBACK_MS
      : Math.max(0, SEEK_COALESCE_MS - delta);
    pendingTimerRef.current = setTimeout(flushPendingSeek, waitMs);
  }, [commitSeek, flushPendingSeek]);

  // 同步订阅 store 的 seekTime：在 Zustand set() 当次调用栈内立即下发 video.currentTime，
  // 绕过整页 React 重渲染与 useEffect 调度延迟；切源或重建后若存在未消费的 seekTime 也同步补发一次。
  useEffect(() => {
    handleSeekRequest(usePlayer.getState().seekTime);
    const unsubscribe = usePlayer.subscribe((state, prevState) => {
      if (state.seekTime !== prevState.seekTime) {
        handleSeekRequest(state.seekTime);
      }
    });
    return () => {
      unsubscribe();
      if (pendingTimerRef.current) {
        clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
      pendingSeekRef.current = null;
    };
  }, [src, recoveryKey, handleSeekRequest]);

  // 订阅 store 的播放意图：期望播放且无待提交 seek 时同步原生 play()，期望暂停则立即原生 pause()
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (playing) {
      if (pendingTimerRef.current !== null || pendingSeekRef.current !== null) {
        return;
      }
      if (video.paused || playRequestId !== lastHandledPlayRequestIdRef.current) {
        lastHandledPlayRequestIdRef.current = playRequestId;
        nativePlay();
      }
    } else if (!video.paused) {
      video.pause();
    }
  }, [playing, src, recoveryKey, playRequestId, nativePlay]);

  // 同步音量/静音/倍速到原生元素（src/代际变化后元素会重置这些属性，需要重新应用）
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
    video.volume = volume;
    video.playbackRate = playbackRate;
  }, [muted, volume, playbackRate, src, recoveryKey]);

  // 同步实时音频优化管线：未开启时惰性旁路，开启后随配置与播放态平滑更新或挂起
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    audioEnhanceEngine.sync(video, audioEnhanceConfig, playing);
  }, [audioEnhanceConfig, playing, src, recoveryKey]);

  // rAF 采样播放时间：以约 50ms 粒度回传精确时间，弥补原生 timeupdate 约 250ms 的粒度
  useEffect(() => {
    if (!playing) return;
    let rafId: number;
    let lastEmitted = -1;
    let lastEmitTs = 0;

    /**
     * 单次采样：时间变化且距上次回传超过采样间隔时才更新 store，控制重渲染频率。
     */
    const tick = () => {
      const video = videoRef.current;
      if (video) {
        const t = video.currentTime;
        const now = Date.now();
        if (t !== lastEmitted && now - lastEmitTs >= EXACT_TIME_SAMPLE_MS) {
          lastEmitted = t;
          lastEmitTs = now;
          updateExactPlayTime(t);
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, src, recoveryKey, updateExactPlayTime]);

  // source 变化时清除恢复状态与看门狗观察状态，避免旧代际状态残留
  useEffect(() => {
    pendingRecoveryRef.current = null;
    recoveryCountRef.current = 0;
    stallAttemptRef.current = 0;
    lastStallHealAtRef.current = 0;
    lastSeekTsRef.current = 0;
    lastHandledPlayRequestIdRef.current = 0;
  }, [src]);

  // 看门狗：独立采样媒体状态，检测播放卡死并自愈
  useEffect(() => {
    let lastSeenTime = -1;
    let lastSeenSeekGen = seekGenerationRef.current;
    let frozenMs = 0;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    /**
     * 检测到播放卡死后的恢复处理：先强制 play()，仍卡住则重建 video 元素。
     */
    const handleStall = () => {
      const video = videoRef.current;
      if (!video) return;
      // 仅当应用仍期望播放时恢复；暂停/结束则重置尝试计数
      if (!usePlayer.getState().playing || video.ended) {
        stallAttemptRef.current = 0;
        return;
      }

      // 重建后的冷却期：给新元素缓冲/起播时间，避免重建循环
      if (Date.now() - lastStallHealAtRef.current < STALL_HEAL_COOLDOWN_MS) {
        return;
      }

      const attempt = stallAttemptRef.current + 1;
      stallAttemptRef.current = attempt;
      // 每次判定卡死都通知 UI 弹提示；同一提示框由 toast id 去重，不会叠加
      usePlayer.getState().reportPlaybackStall();
      logger.warn('playback stall detected, attempt recovery', {
        attempt,
        currentTime: video.currentTime,
        readyState: video.readyState,
        networkState: video.networkState,
        paused: video.paused,
        seeking: video.seeking,
        src
      });

      // 前两次：强制 play()；仍卡住则重建 video 元素
      if (attempt < 3) {
        nativePlay();
        return;
      }

      // 达到当前源的恢复重建上限：停止自动恢复并告警，避免无限重建
      if (recoveryCountRef.current >= MAX_RECOVERY_PER_SOURCE) {
        logger.error('playback stall recovery exhausted', {
          currentTime: video.currentTime,
          readyState: video.readyState,
          networkState: video.networkState,
          recoveryCount: recoveryCountRef.current
        });
        stallAttemptRef.current = 0;
        lastStallHealAtRef.current = Date.now();
        return;
      }

      stallAttemptRef.current = 0;
      recoveryCountRef.current += 1;
      lastStallHealAtRef.current = Date.now();
      const target = video.currentTime;
      pendingRecoveryRef.current = target;
      // 清空对旧元素的引用，避免恢复期间对已卸载元素采样/播放
      videoRef.current = null;
      videoGenerationRef.current = -1;
      onProvideRef.current?.(null);
      setRecoveryKey((k) => k + 1);
      logger.info('recovering by remounting video element', { target, generation: recoveryKey + 1 });
    };

    /**
     * 周期采样媒体状态：检测 currentTime 是否长时间不前进；新 seek 触发时重置冻结计时，
     * 并对正在 seeking 中的解码给予更宽松的阈值。
     */
    const checkStall = () => {
      const video = videoRef.current;
      if (!video) return;

      // 应用不期望播放或媒体已结束：重置观察状态
      if (!usePlayer.getState().playing || video.ended) {
        lastSeenTime = -1;
        frozenMs = 0;
        stallAttemptRef.current = 0;
        return;
      }

      // 发生新 seek（含重复跳到同一句）：刷新基准并清零冻结计数
      if (seekGenerationRef.current !== lastSeenSeekGen) {
        lastSeenSeekGen = seekGenerationRef.current;
        lastSeenTime = video.currentTime;
        frozenMs = 0;
        stallAttemptRef.current = 0;
        return;
      }

      // 播放时间不再前进（含原生已暂停、seek/加载卡住等形态）：累计冻结时长触发恢复
      if (video.currentTime !== lastSeenTime) {
        lastSeenTime = video.currentTime;
        frozenMs = 0;
        // 播放恢复前进时清零恢复尝试计数
        stallAttemptRef.current = 0;
        return;
      }
      frozenMs += STALL_CHECK_MS;
      const thresholdMs = video.seeking ? SEEK_STALL_FROZEN_MS : STALL_FROZEN_MS;
      if (frozenMs >= thresholdMs) {
        handleStall();
      }
    };

    intervalId = setInterval(checkStall, STALL_CHECK_MS);
    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [nativePlay, recoveryKey, src]);

  // 卸载时通知上层清除 video 引用并解绑音频优化引擎（仅组件真正卸载时执行一次）
  useEffect(() => {
    return () => {
      if (boundAudioVideoRef.current) {
        audioEnhanceEngine.detach(boundAudioVideoRef.current);
        boundAudioVideoRef.current = null;
      }
      onProvideRef.current?.(null);
    };
  }, []);

  return (
    <HtmlPlayer
      key={recoveryKey}
      ref={attachVideo}
      src={src || undefined}
      controls={false}
      tabIndex={-1}
      style={{ width: width || undefined, height: height || undefined }}
      className={className}
      onCanPlay={() => {
        // canplay 可能重复触发（每次缓冲/seek 完成都会重放），上层 onReady 需幂等
        videoGenerationRef.current = recoveryKey;
        const video = videoRef.current;
        if (video && Number.isFinite(video.duration) && video.duration > 0) {
          setDuration(video.duration);
        }

        // 卡死重建恢复：仅当恢复目标仍有效（期间无新 seek）时回到目标时间并继续播放
        const pending = pendingRecoveryRef.current;
        if (video && pending !== null) {
          pendingRecoveryRef.current = null;
          try {
            video.currentTime = pending;
          } catch (error) {
            logger.warn('recovery seek failed', { error: String(error) });
          }
          // 仅当应用仍期望播放时才恢复播放
          if (usePlayer.getState().playing) {
            nativePlay();
          }
        }

        onReadyRef.current?.();
      }}
      onTimeUpdate={(e) => {
        // 兜底补全 duration：若 onDurationChange 偶发丢失或先于元数据触发，从 video 元素同步
        const video = e.currentTarget;
        if (Number.isFinite(video.duration) && video.duration > 0 && usePlayer.getState().duration <= 0) {
          setDuration(video.duration);
        }
      }}
      onDurationChange={(e) => {
        const d = e.currentTarget.duration;
        if (typeof d === 'number' && Number.isFinite(d) && d > 0) {
          setDuration(d);
        }
      }}
      onError={(e) => {
        // 仅当错误元素仍属于当前代际时才读取其上下文，避免重建/切源竞态下误报
        const errVideo = e.currentTarget;
        if (videoGenerationRef.current !== recoveryKey) {
          logger.warn('media error from stale generation', {
            playerGeneration: recoveryKey,
            staleGeneration: videoGenerationRef.current
          });
          return;
        }
        const mediaError = errVideo.error;
        logger.error('media error', {
          playerGeneration: recoveryKey,
          mediaErrorCode: mediaError?.code,
          mediaErrorMessage: mediaError?.message,
          currentTime: errVideo.currentTime,
          readyState: errVideo.readyState,
          networkState: errVideo.networkState,
          src: src
        });
        // 解码失败或格式不支持才上报给播放状态：中止/网络类错误不属于兼容性问题
        const code = mediaError?.code;
        if (code === MediaError.MEDIA_ERR_DECODE || code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
          usePlayer.getState().reportMediaError(code);
        }
      }}
      onWaiting={() => {
        logger.debug('media buffering');
      }}
      onSeeked={() => {
        // 上一次解码完成后若队列中已有更新的跳转目标，立即接力提交，不再空等兜底超时
        if (pendingSeekRef.current) {
          flushPendingSeek();
        }
      }}
      onPlaying={() => {
        logger.debug('media buffering ended');
      }}
      onEnded={() => {
        onEndedRef.current?.();
      }}
    />
  );
};

export default PlayerEngine;
