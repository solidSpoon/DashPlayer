import { create } from 'zustand';
import { persist, subscribeWithSelector } from 'zustand/middleware';
import { useStoreWithEqualityFn } from 'zustand/traditional';
import { playerApi } from '@/fronted/features/player/playerApi';
import { parsePlaybackModeConfig } from '@/common/contracts/playback-mode';

/**
 * 句末停顿（复读间隔 / 跟读留白 / 手动继续）模式。
 * - `off`：关闭停顿，播完当前遍立即重播或进入下一句。
 * - `fixed`：每遍播完后停顿固定秒数，自动继续（适合精听缓冲与听写）。
 * - `dynamic`：每遍播完后按「本句时长 × 倍率」动态留白，自动继续（适合影子跟读）。
 * - `manual`：每遍播完后暂停，等待用户按播放继续（原「句末自动暂停」，可与遍数自由叠加）。
 */
export type SentenceGapMode = 'off' | 'fixed' | 'dynamic' | 'manual';

/**
 * 播放模式的倍速策略（将传统固定倍速与递进倍速统一到同一维度，消除冲突）。
 * - `fixed`：固定倍速（0.25x ~ 4.0x）
 * - `progressive`：每句按倍速序列递进播放（2 ~ 6 步，遍数由序列长度决定）
 */
export type TrainingSpeedSpec =
  | { mode: 'fixed'; rate: number }
  | { mode: 'progressive'; rates: number[] };

/**
 * 播放模式的每句遍数策略（递进倍速开启时遍数由倍速序列长度决定）。
 * - `count`：每句播放固定遍数（1 = 常规连播，2 ~ 20 = 每句重复 ×N）
 * - `infinite`：每句无限循环（原单句循环）
 */
export type TrainingRepeatSpec =
  | { type: 'count'; times: number }
  | { type: 'infinite' };

/**
 * 播放模式的句末停顿策略（与倍速、遍数完全正交）。
 */
export type TrainingGapSpec =
  | { mode: 'off' }
  | { mode: 'fixed'; seconds: number }
  | { mode: 'dynamic'; ratio: number }
  | { mode: 'manual' };

/**
 * 内置播放模式预设 ID（围绕真实英语学习场景精选，无历史模式包袱）。
 */
export type BuiltinTrainingPresetId =
  | 'normal'
  | 'intensive-repeat'
  | 'shadowing'
  | 'dictation'
  | 'progressive-rates'
  | 'binge-listening';

/**
 * 完整播放模式预设：收纳倍速、遍数、句末停顿及辅助播放行为，所有项均可在面板中实时微调并保存。
 */
export interface TrainingPreset {
  /** 唯一标识（内置方案使用固定 id，用户自建使用 custom-* 前缀） */
  id: string;
  /** 方案显示名称；内置方案为空字符串时由 UI 按 id 读取多语言默认名称 */
  name: string;
  /** 是否为内置方案（不可删除，修改后支持一键恢复默认） */
  builtin?: boolean;
  /** 倍速策略（固定倍速 / 递进倍速） */
  speed: TrainingSpeedSpec;
  /** 每句遍数策略（递进倍速时由序列长度决定） */
  repeat: TrainingRepeatSpec;
  /** 句末停顿策略 */
  gap: TrainingGapSpec;
  /** 跳过句间空隙 */
  skipGap: boolean;
  /** 暂停后回退句首 */
  rewindOnResume: boolean;
  /** 是否加入 P 快捷键的循环切换列表（默认 true） */
  inCycle: boolean;
}

/**
 * 播放器引擎读取的实时数值参数（每次切换预设或面板微调时同步写入，供时间驱动循环零延迟读取）。
 */
export interface TrainingModeConfig {
  /** 句末固定停顿秒数（单位：秒，默认 2.0，范围 0.5 ~ 30.0） */
  gapFixedSeconds: number;
  /** 句末动态留白倍率（本句时长 × 留白倍率，默认 1.5，范围 0.5 ~ 3.0） */
  gapDynamicRatio: number;
  /** 每句重复 ×N：重复播放遍数（默认 3，范围 1 ~ 20） */
  repeatTimes: number;
  /** 递进倍速精听：每遍倍速列表（默认 [0.75, 1.0, 1.25]） */
  progressiveRates: number[];
}

interface TrainingModeState {
  config: TrainingModeConfig;
  /** 全部播放模式预设列表（含内置与用户自建），随 store 持久化。 */
  presets: TrainingPreset[];
  /** 跳过句间空隙：当前生效值，随预设切换与实时微调更新。 */
  skipGap: boolean;
  /** 暂停后回退句首：当前生效值，随预设切换与实时微调更新。 */
  rewindOnResume: boolean;
  updateConfig: (partial: Partial<TrainingModeConfig>) => void;
  resetConfig: () => void;
  /** 新建自定义预设并返回创建后的完整对象。 */
  addPreset: (draft: Omit<TrainingPreset, 'id' | 'builtin'>) => TrainingPreset;
  /** 更新已有预设（内置或自定义均可更新）。 */
  updatePreset: (id: string, patch: Omit<TrainingPreset, 'id' | 'builtin'>) => TrainingPreset | null;
  /** 删除指定预设（仅基线「常规观看」不可删除，其余预置与自定义预设均可删除）。 */
  deletePreset: (id: string) => void;
  /** 切换指定预设是否参与 P 快捷键循环切换。 */
  togglePresetInCycle: (id: string) => void;
  /** 还原全部官方预置预设（恢复被删或被改的内置预设，同时完整保留用户自建预设）。 */
  restoreBuiltinPresets: () => void;
  setSkipGap: (v: boolean) => void;
  setRewindOnResume: (v: boolean) => void;
}

const DEFAULT_CONFIG: TrainingModeConfig = {
  gapFixedSeconds: 2.0,
  gapDynamicRatio: 1.5,
  repeatTimes: 3,
  progressiveRates: [0.75, 1.0, 1.25],
};

/**
 * 构建出厂内置播放模式预设列表（每次返回全新深拷贝）。
 *
 * @param seed 可选数值种子（用于旧版持久化配置迁移）
 * @returns 出厂内置预设数组
 */
export function createBuiltinTrainingPresets(seed?: Partial<TrainingModeConfig>): TrainingPreset[] {
  const repeatTimes = seed?.repeatTimes ?? DEFAULT_CONFIG.repeatTimes;
  const gapFixedSeconds = seed?.gapFixedSeconds ?? DEFAULT_CONFIG.gapFixedSeconds;
  const gapDynamicRatio = seed?.gapDynamicRatio ?? DEFAULT_CONFIG.gapDynamicRatio;
  const progressiveRates = seed?.progressiveRates
    ? [...seed.progressiveRates]
    : [...DEFAULT_CONFIG.progressiveRates];

  return [
    {
      id: 'normal',
      name: '',
      builtin: true,
      speed: { mode: 'fixed', rate: 1.0 },
      repeat: { type: 'count', times: 1 },
      gap: { mode: 'off' },
      skipGap: false,
      rewindOnResume: false,
      inCycle: true,
    },
    {
      id: 'intensive-repeat',
      name: '',
      builtin: true,
      speed: { mode: 'fixed', rate: 1.0 },
      repeat: { type: 'count', times: repeatTimes },
      gap: { mode: 'fixed', seconds: gapFixedSeconds },
      skipGap: false,
      rewindOnResume: false,
      inCycle: true,
    },
    {
      id: 'shadowing',
      name: '',
      builtin: true,
      speed: { mode: 'fixed', rate: 1.0 },
      repeat: { type: 'count', times: repeatTimes },
      gap: { mode: 'dynamic', ratio: gapDynamicRatio },
      skipGap: false,
      rewindOnResume: false,
      inCycle: true,
    },
    {
      id: 'dictation',
      name: '',
      builtin: true,
      speed: { mode: 'fixed', rate: 0.85 },
      repeat: { type: 'count', times: 2 },
      gap: { mode: 'manual' },
      skipGap: false,
      rewindOnResume: true,
      inCycle: false,
    },
    {
      id: 'progressive-rates',
      name: '',
      builtin: true,
      speed: { mode: 'progressive', rates: progressiveRates },
      repeat: { type: 'count', times: progressiveRates.length },
      gap: { mode: 'fixed', seconds: 1.0 },
      skipGap: false,
      rewindOnResume: false,
      inCycle: false,
    },
    {
      id: 'binge-listening',
      name: '',
      builtin: true,
      speed: { mode: 'fixed', rate: 1.25 },
      repeat: { type: 'count', times: 1 },
      gap: { mode: 'off' },
      skipGap: true,
      rewindOnResume: false,
      inCycle: false,
    },
  ];
}

/**
 * 持久化版本迁移：
 * - v1/v2 → v4：基于既有 config 生成内置预设；
 * - v3 → v4：为既有预设补齐 `speed`、`skipGap`、`rewindOnResume` 与内置 `normal` 预设。
 *
 * @param persistedState 本地存储中读取到的旧状态
 * @param version 旧状态版本号
 * @returns 迁移后的状态对象
 */
function migrateTrainingModeState(persistedState: unknown, version: number): unknown {
  if (!persistedState || typeof persistedState !== 'object') {
    return persistedState;
  }
  const legacy = persistedState as {
    config?: Partial<TrainingModeConfig> & { shadowingRatio?: number };
    presets?: Array<{
      id: string;
      name?: string;
      builtin?: boolean;
      speed?: TrainingSpeedSpec;
      repeat?:
        | { type: 'count'; times: number }
        | { type: 'infinite' }
        | { type: 'rates'; rates: number[] };
      gap?: TrainingGapSpec;
      skipGap?: boolean;
      rewindOnResume?: boolean;
      inCycle?: boolean;
    }>;
    skipGap?: boolean;
    rewindOnResume?: boolean;
  };
  const oldConfig = legacy.config;
  const migratedConfig: TrainingModeConfig = {
    gapFixedSeconds:
      typeof oldConfig?.gapFixedSeconds === 'number'
        ? oldConfig.gapFixedSeconds
        : DEFAULT_CONFIG.gapFixedSeconds,
    gapDynamicRatio:
      typeof oldConfig?.gapDynamicRatio === 'number'
        ? oldConfig.gapDynamicRatio
        : typeof oldConfig?.shadowingRatio === 'number'
          ? oldConfig.shadowingRatio
          : DEFAULT_CONFIG.gapDynamicRatio,
    repeatTimes:
      typeof oldConfig?.repeatTimes === 'number'
        ? oldConfig.repeatTimes
        : DEFAULT_CONFIG.repeatTimes,
    progressiveRates: Array.isArray(oldConfig?.progressiveRates)
      ? oldConfig.progressiveRates
      : DEFAULT_CONFIG.progressiveRates,
  };

  if (version < 5) {
    const builtins = createBuiltinTrainingPresets(migratedConfig);
    const customPresets: TrainingPreset[] = Array.isArray(legacy.presets)
      ? legacy.presets
          .filter((p) => !p.builtin)
          .map((p) => {
            const isRates = p.repeat?.type === 'rates';
            const speed: TrainingSpeedSpec = p.speed
              ? p.speed
              : isRates
                ? { mode: 'progressive', rates: [...(p.repeat as { type: 'rates'; rates: number[] }).rates] }
                : { mode: 'fixed', rate: 1.0 };
            const repeat: TrainingRepeatSpec = isRates
              ? { type: 'count', times: (p.repeat as { type: 'rates'; rates: number[] }).rates.length }
              : p.repeat?.type === 'infinite'
                ? { type: 'infinite' }
                : { type: 'count', times: p.repeat?.type === 'count' ? p.repeat.times : 1 };
            return {
              id: p.id,
              name: p.name ?? '',
              builtin: false,
              speed,
              repeat,
              gap: p.gap ?? { mode: 'off' },
              skipGap: Boolean(p.skipGap),
              rewindOnResume: Boolean(p.rewindOnResume),
              inCycle: p.inCycle ?? true,
            };
          })
      : [];
    return {
      ...legacy,
      config: migratedConfig,
      presets: [...builtins, ...customPresets],
    };
  }
  if (version < 7 && Array.isArray(legacy.presets)) {
    const defaultOffIds = new Set(['dictation', 'progressive-rates', 'binge-listening']);
    return {
      ...legacy,
      presets: legacy.presets.map((p) => ({
        ...p,
        inCycle: p.builtin && defaultOffIds.has(p.id) ? false : (p.inCycle ?? true),
      })),
    };
  }
  return persistedState;
}

export const useTrainingModeStore = create(
  persist(
    subscribeWithSelector<TrainingModeState>((set, get) => ({
      config: DEFAULT_CONFIG,
      presets: createBuiltinTrainingPresets(),
      skipGap: false,
      rewindOnResume: false,
      updateConfig: (partial) =>
        set((state) => ({
          config: { ...state.config, ...partial },
        })),
      resetConfig: () => set({ config: DEFAULT_CONFIG }),
      addPreset: (draft) => {
        const created: TrainingPreset = {
          ...draft,
          id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          builtin: false,
        };
        set((state) => ({ presets: [...state.presets, created] }));
        return created;
      },
      updatePreset: (id, patch) => {
        const existing = get().presets.find((p) => p.id === id);
        if (!existing) return null;
        const updated: TrainingPreset = {
          ...existing,
          ...patch,
          id: existing.id,
          builtin: existing.builtin,
        };
        set((state) => ({
          presets: state.presets.map((p) => (p.id === id ? updated : p)),
        }));
        return updated;
      },
      deletePreset: (id) =>
        set((state) => ({
          presets: state.presets.filter((p) => p.id !== id || p.id === 'normal'),
        })),
      togglePresetInCycle: (id) =>
        set((state) => ({
          presets: state.presets.map((p) =>
            p.id === id ? { ...p, inCycle: !p.inCycle } : p
          ),
        })),
      restoreBuiltinPresets: () =>
        set((state) => {
          const customPresets = state.presets.filter((p) => !p.builtin);
          return { presets: [...createBuiltinTrainingPresets(), ...customPresets] };
        }),
      setSkipGap: (v) => set({ skipGap: v }),
      setRewindOnResume: (v) => set({ rewindOnResume: v }),
    })),
    {
      name: 'dash-player-training-config',
      version: 7,
      migrate: migrateTrainingModeState,
    }
  )
);

export function useTrainingMode<T>(
  selector: (s: TrainingModeState) => T,
  equalityFn?: (a: T, b: T) => boolean
): T {
  return useStoreWithEqualityFn(useTrainingModeStore, selector, equalityFn);
}

let isHydratingFromBackend = false;
let backendSyncInitialized = false;

/**
 * 将当前播放模式预设同步保存到电脑端后端 JSON 配置文件，供桌面端与手机端共用。
 */
function persistPresetsToBackend(presets: TrainingPreset[]): void {
  if (isHydratingFromBackend || typeof window === 'undefined' || !('electron' in window)) {
    return;
  }
  void playerApi.savePlaybackModeConfig({ presets }).catch(() => {
    // 非 Electron 测试环境或尚未初始化时静默忽略
  });
}

/**
 * 启动时从后端 JSON 加载共享播放模式预设；若后端尚未初始化，则把桌面端既有预设迁移落盘。
 */
function initBackendPresetSync(): void {
  if (backendSyncInitialized || typeof window === 'undefined' || !('electron' in window)) {
    return;
  }
  backendSyncInitialized = true;

  void playerApi.getPlaybackModeConfig().then((snapshot) => {
    if (snapshot.initialized && Array.isArray(snapshot.presets) && snapshot.presets.length > 0) {
      isHydratingFromBackend = true;
      useTrainingModeStore.setState({ presets: snapshot.presets });
      isHydratingFromBackend = false;
    } else {
      const currentPresets = useTrainingModeStore.getState().presets;
      persistPresetsToBackend(currentPresets);
    }
  }).catch(() => {
    // 忽略测试环境异常
  });

  useTrainingModeStore.subscribe(
    (state) => state.presets,
    (presets) => {
      persistPresetsToBackend(presets);
    }
  );
}

/**
 * 接收后端推送的最新播放模式预设 JSON（例如手机端新增或编辑预设后即时同步到桌面端）。
 *
 * @param raw 后端下发的序列化预设 JSON。
 */
export function applyRemotePlaybackPresetsJson(raw: string): void {
  if (!raw || raw.trim() === '') {
    return;
  }
  try {
    const snapshot = parsePlaybackModeConfig(raw);
    if (snapshot.presets.length === 0) {
      return;
    }
    const currentJson = JSON.stringify(useTrainingModeStore.getState().presets);
    const nextJson = JSON.stringify(snapshot.presets);
    if (currentJson === nextJson) {
      return;
    }
    isHydratingFromBackend = true;
    useTrainingModeStore.setState({ presets: snapshot.presets });
    isHydratingFromBackend = false;
  } catch {
    // 忽略非法推送，保持当前内存预设不受影响
  }
}

initBackendPresetSync();
