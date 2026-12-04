import { create } from 'zustand';
import { persist, subscribeWithSelector } from 'zustand/middleware';
import { useStoreWithEqualityFn } from 'zustand/traditional';

/** 响度均衡档位：关 / 标准 / 强。 */
export type LoudnessLevel = 'off' | 'normal' | 'strong';

/** 柔和护耳（去刺耳）档位：关 / 轻 / 强。 */
export type SoftenLevel = 'off' | 'light' | 'strong';

/**
 * 音频优化配置。
 * 用于在播放器中按需开启实时人声增强、响度均衡、去刺耳柔化与单声道合并。
 */
export interface AudioEnhanceConfig {
  /** 总开关，关闭时走直通旁路以便快速对比原声 */
  enabled: boolean;
  /** 音量放大倍率，范围 1.0 ~ 2.0（对应界面 100% ~ 200%） */
  volumeBoost: number;
  /** 响度均衡档位，用于拉平大声与轻声的音量差 */
  loudness: LoudnessLevel;
  /** 柔和护耳档位，用于压制齿音与高频尖锐刺耳感 */
  soften: SoftenLevel;
  /** 人声清晰开关，削减低频浑浊并适度突出人声辅音 */
  voiceClarity: boolean;
  /** 单声道合并开关，解决只有单耳有声或左右声道失衡的资源 */
  mono: boolean;
}

/** 音量放大倍率下限（100%）。 */
export const MIN_VOLUME_BOOST = 1.0;

/** 音量放大倍率上限（200%）。 */
export const MAX_VOLUME_BOOST = 2.0;

/** 音频优化默认配置：默认关闭且各项参数保持原声。 */
export const DEFAULT_AUDIO_ENHANCE_CONFIG: AudioEnhanceConfig = {
  enabled: false,
  volumeBoost: 1.0,
  loudness: 'off',
  soften: 'off',
  voiceClarity: false,
  mono: false,
};

/** 音频优化 Store 状态与动作集合。 */
export interface AudioEnhanceState extends AudioEnhanceConfig {
  /** 设置总开关状态。 */
  setEnabled: (enabled: boolean) => void;
  /** 设置音量放大倍率（自动限制在 1.0 ~ 2.0，大于 100% 且未开启时自动开启总开关）。 */
  setVolumeBoost: (volumeBoost: number) => void;
  /** 设置响度均衡档位（非关闭且未开启时自动开启总开关）。 */
  setLoudness: (loudness: LoudnessLevel) => void;
  /** 设置柔和护耳档位（非关闭且未开启时自动开启总开关）。 */
  setSoften: (soften: SoftenLevel) => void;
  /** 设置人声清晰开关（开启且总开关未开启时自动开启总开关）。 */
  setVoiceClarity: (voiceClarity: boolean) => void;
  /** 设置单声道合并开关（开启且总开关未开启时自动开启总开关）。 */
  setMono: (mono: boolean) => void;
  /** 重置全部音频优化配置回默认原声状态。 */
  reset: () => void;
}

/**
 * 判断是否存在任意偏离原声默认值的子项调节。
 *
 * @param config 音频优化配置
 * @returns 若任意子项被启用或调节则返回 true
 */
export function hasCustomizedAudioEnhancement(config: AudioEnhanceConfig): boolean {
  return (
    config.volumeBoost > 1.001 ||
    config.loudness !== 'off' ||
    config.soften !== 'off' ||
    config.voiceClarity ||
    config.mono
  );
}

/**
 * 判断音频优化当前是否实际生效（总开关开启且至少有一项有效调节）。
 *
 * @param config 音频优化配置
 * @returns 实际启用实时音频处理时返回 true
 */
export function hasActiveAudioEnhancement(config: AudioEnhanceConfig): boolean {
  return config.enabled && hasCustomizedAudioEnhancement(config);
}

/**
 * 从状态对象中提取纯配置字段，避免把 action 方法混入引擎参数。
 *
 * @param state 包含配置字段的音频优化状态
 * @returns 仅含配置字段的纯对象
 */
export function extractAudioEnhanceConfig(state: AudioEnhanceConfig): AudioEnhanceConfig {
  return {
    enabled: state.enabled,
    volumeBoost: state.volumeBoost,
    loudness: state.loudness,
    soften: state.soften,
    voiceClarity: state.voiceClarity,
    mono: state.mono,
  };
}

/**
 * 将音量放大倍率钳制到合法区间并保留两位小数。
 *
 * @param value 期望倍率
 * @returns 钳制后的合法倍率（1.0 ~ 2.0）
 */
function clampVolumeBoost(value: number): number {
  if (!Number.isFinite(value)) {
    return MIN_VOLUME_BOOST;
  }
  const clamped = Math.min(Math.max(value, MIN_VOLUME_BOOST), MAX_VOLUME_BOOST);
  return Math.round(clamped * 100) / 100;
}

/**
 * 音频优化偏好持久化 Store。
 * 随浏览器本地存储自动持久化，全局跨视频记住用户的精听偏好。
 */
export const useAudioEnhanceStore = create(
  persist(
    subscribeWithSelector<AudioEnhanceState>((set) => ({
      ...DEFAULT_AUDIO_ENHANCE_CONFIG,
      setEnabled: (enabled) => set({ enabled }),
      setVolumeBoost: (volumeBoost) =>
        set((state) => {
          const nextBoost = clampVolumeBoost(volumeBoost);
          return {
            volumeBoost: nextBoost,
            enabled: nextBoost > 1.001 ? true : state.enabled,
          };
        }),
      setLoudness: (loudness) =>
        set((state) => ({
          loudness,
          enabled: loudness !== 'off' ? true : state.enabled,
        })),
      setSoften: (soften) =>
        set((state) => ({
          soften,
          enabled: soften !== 'off' ? true : state.enabled,
        })),
      setVoiceClarity: (voiceClarity) =>
        set((state) => ({
          voiceClarity,
          enabled: voiceClarity ? true : state.enabled,
        })),
      setMono: (mono) =>
        set((state) => ({
          mono,
          enabled: mono ? true : state.enabled,
        })),
      reset: () => set({ ...DEFAULT_AUDIO_ENHANCE_CONFIG }),
    })),
    {
      name: 'dash-player-audio-enhance',
    }
  )
);

/**
 * 带自定义相等比较器的音频优化 Store 订阅钩子。
 *
 * @param selector 状态选择器
 * @param equalityFn 可选的相等比较函数（如 shallow）
 * @returns 选中的状态片段
 */
export function useAudioEnhance<T>(
  selector: (s: AudioEnhanceState) => T,
  equalityFn?: (a: T, b: T) => boolean
): T {
  return useStoreWithEqualityFn(useAudioEnhanceStore, selector, equalityFn);
}
