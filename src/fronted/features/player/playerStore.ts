/**
 * 管理播放器的核心状态、播放控制、字幕定位和句子级跳转能力。
 */
import { create } from 'zustand';
import type { Sentence } from '@/common/types/SentenceC';
import { type SrtTender, SrtTenderImpl } from '@/fronted/lib/SrtTender';
import StrUtil from '@/common/utils/str-util';
import useFile from '@/fronted/features/file-browser/fileStore';
import useSetting from '@/fronted/features/settings/settingsStore';
import {
  useTrainingModeStore,
  type SentenceGapMode,
  type TrainingPreset,
} from '@/fronted/features/player/trainingStore';
import { playerApi } from '@/fronted/features/player/playerApi';

/**
 * 切换"播完本句进下一句（暂缓循环）"动作的执行结果。
 */
export type LoopPassThroughResult = 'armed' | 'cancelled' | 'noop';

/**
 * 暂缓当前句循环/句末拦截的放行状态：记录被放行的当前句或虚拟组 key 集合与结束时间。
 * 播放自然离开该集合并进入新句子时自动清除，并无缝恢复原模式。
 */
interface LoopPassThroughState {
  /** 本次放行的句子 key 集合（单句为单元素，虚拟组为整组句子）。 */
  bypassedKeys: Set<string>;
  /** 被放行单元的结束时间（秒），用于递进倍速等计划在进入句间空隙时恢复基准倍速。 */
  rangeEnd: number;
}

/**
 * seek 请求：目标时间与是否继续播放的意图。
 */
export type SeekRequest = {
  /** 目标时间（秒）。 */
  time: number;
  /** 是否在 seek 后继续播放；缺省视为 true，false 表示保持暂停。 */
  play?: boolean;
};

/**
 * seek 动作：可直接传目标请求，或传函数形式基于上一次 seek 计算。
 */
export type SeekAction =
    | SeekRequest
    | ((prev: SeekRequest) => SeekRequest);
type Range = { start: number; end: number };

/**
 * 瞬态播放计划：在锚定句子的播放区间上连续播放固定遍数，完成后按"跳过句间空隙"开关
 * 决定立即跳下一句还是自然播放过渡。用于"本句 ×N 后下一句""递进倍速精听"等组合动作；
 * 执行期间覆盖一切全局模式，用户手动跳转（currentSentence 与锚点不符）即视为放弃计划并回归全局模式。
 */
type TransientPlan = {
    /** 锚定句 key（fileHash-index）；currentSentence 与之不符时计划作废。 */
    anchorKey: string;
    /** 锚定句：循环 seek 时作为高亮目标（虚拟组时为组内第一句）。 */
    anchor: Sentence;
    /** 循环区间：单句为该句区间，虚拟组为组整体区间。 */
    range: Range;
    /** 总播放遍数。 */
    loopTotal: number;
    /** 已完成遍数（0 表示正在播放第 1 遍）。 */
    loopDone: number;
    /** 每一遍的倍速（下标 = 遍数）；缺省表示全程沿用当前倍速。 */
    rates?: number[];
    /** 计划开始前的倍速，计划结束/作废时恢复。 */
    prevRate: number;
    /** 遍数已完成、未跳过句间空隙：等待自然播放进入下一句后再续开新一轮。 */
    completed?: boolean;
};

const OVERDUE_TIME = 600;
const SEEK_OVERRIDE_MS = 500; // 跳转后的覆盖时间窗口（优先使用目标 seek 时间）
const CURRENT_LOCK_MS = 500;  // 跳转后的 currentSentence 锁定时长（禁止时间回写高亮）

interface TailPreviewState {
  active: boolean;
  untilTs: number;
  returnTarget: Sentence | null;
}

interface TimeOverrideState {
  active: boolean;
  time: number;
  untilTs: number;
}

interface CurrentLockState {
  active: boolean;
  untilTs: number;
  key: string | null; // 锁定的句子 key（用于调试/核对），不参与逻辑判断
}

interface InternalState {
  exactPlayTime: number;
  onPlaySeekTime: number | null;
  lastSeekAt: number;
  tailPreview: TailPreviewState | null;
  timeOverride: TimeOverrideState | null;
  currentLock: CurrentLockState | null;
  /** 瞬态播放计划；非空时 onTimeUpdate 优先按计划驱动。 */
  transientPlan: TransientPlan | null;
  /** 暂缓当前句循环/暂停、等待自然进入下一句的放行状态。 */
  loopPassThrough: LoopPassThroughState | null;

  // 新增：只读选择器的索引缓存
  indexing: IndexingCache | null;
}

// 高效只读选择器所需：一次性构建 key -> position 与 index -> position 的索引缓存
type IndexingCache = {
  posMap: Map<string, number>;
  // 若 index 在当前上下文中唯一（单文件字幕），可直接 O(1) 跳转
  indexPos: Map<number, number>;
  count: number;
};

type NavUnit =
  | { type: 'sentence'; s: Sentence }
  | { type: 'vg'; sentences: Sentence[]; repr: Sentence };

interface VirtualGroupState {
  active: boolean;
  sentences: Sentence[];
}

/**
 * 播放器核心状态：媒体源、播放态、字幕定位与句子级跳转能力。
 */
interface PlayerState {
  // 媒体源与基础播放态
  /** 当前媒体源路径（null 表示无源）。 */
  src: string | null;
  /** 期望播放状态（用户意图）；实际播放由 PlayerEngine 驱动。 */
  playing: boolean;
  muted: boolean;
  volume: number;
  duration: number;
  playbackRate: number;
  /** 最近一次 seek 请求（含播放意图）。 */
  seekTime: SeekRequest;

  /** 播放请求计数：每次显式请求播放 +1，供 PlayerEngine 强制执行原生 play()；source 级计数，切换源时重置。 */
  playRequestId: number;
  /** 最近一次"解码失败/格式不支持"类媒体错误码（MediaError code）；切换源时重置，null 表示无此类错误。 */
  mediaErrorCode: number | null;
  /** 看门狗判定播放卡死的次数：每次判定 +1，切换源时重置；UI 据此弹出卡死提示（同 id toast 不叠加）。 */
  playbackStallCount: number;

  // 模式
  autoPause: boolean;
  singleRepeat: boolean;
  /** 悬停临时单句循环：鼠标悬停主字幕胶囊区期间生效，离开即还原，不改动用户既有的句末模式。 */
  hoverRepeat: boolean;
  autoPlayNext: boolean;

  // 训练模式（正交组合：每句遍数/倍速序列 × 句末停顿）
  /** 当前激活的训练方案 ID（用于高亮菜单项与控制条展示方案名；null 表示未启用方案或由快捷键独立组合）。 */
  activePresetId: string | null;
  /** 句末停顿模式：关闭 / 固定秒数 / 按句长留白 / 手动继续，可与正常连播、单句循环、逐句循环自由叠加。 */
  sentenceGapMode: SentenceGapMode;
  /** 句末停顿等待态：定时停顿带 durationMs 与 untilTs；手动停顿 untilTs 为 null，等待用户按播放继续。 */
  sentenceGapPause: { durationMs: number; untilTs: number | null } | null;
  /** 常开的逐句循环模式：每句连播 N 遍后自动下一句（rates 为每遍倍速表）；null 表示关闭。 */
  sentenceLoop: { times: number; rates?: number[]; prevRate: number } | null;
  /** 当前进行中的计划状态（已完成遍数、总遍数、每遍倍速等，供 UI 展示精细进度） */
  activePlan: { loopDone: number; loopTotal: number; rates?: number[] } | null;
  /** 是否处于"暂缓本句循环/暂停，播完自然进入下一句后恢复原模式"的放行态。 */
  loopPassThrough: boolean;

  // 字幕
  srtTender: SrtTender<Sentence> | null;
  sentences: Sentence[];
  currentSentence: Sentence | null;

  // 虚拟组
  virtualGroup: VirtualGroupState;

  // 内部状态
  internal: InternalState;

  // 源与字幕
  setSource: (src: string | null) => void;
  loadSubtitles: (sentences: Sentence[], tender?: SrtTender<Sentence>) => void;
  /**
   * 增量字幕合并：转录进行中每次推送全集时使用。
   * 只刷新句子列表与索引；保留瞬态播放计划、虚拟组、倍速与影子跟读状态。
   * @param sentences 到目前为止的全部句子（同一会话内单调追加）
   */
  mergeSubtitles: (sentences: Sentence[]) => void;
  clearSubtitles: () => void;

  // 播放控制
  play: () => void;
  pause: () => void;
  togglePlay: () => void;

  /**
   * 上报"解码失败/格式不支持"类媒体错误（由 PlayerEngine 调用）。
   * @param code MediaError 错误码
   */
  reportMediaError: (code: number) => void;

  /** 上报一次播放卡死判定（由 PlayerEngine 看门狗调用），计数递增通知 UI 弹提示。 */
  reportPlaybackStall: () => void;

  // 基础 seek（保留）：按时间立即匹配高亮（用于进度条等）
  seekTo: (seekTime: SeekAction) => void;

  // 新：带目标句的 seek，立即设定 currentSentence + timeOverride + currentLock（推荐用于上一句/下一句/跳转）
  seekToTarget: (opts: { time: number; target?: Sentence; overrideMs?: number; lockMs?: number; play?: boolean }) => void;

  setDuration: (duration: number) => void;
  setMuted: (muted: boolean) => void;
  setVolume: (volume: number) => void;
  setPlaybackRate: (rate: number) => void;
  cyclePlaybackRate: () => void;

  // 模式控制
  setAutoPause: (v: boolean) => void;
  setSingleRepeat: (v: boolean) => void;
  setHoverRepeat: (v: boolean) => void;
  setAutoPlayNext: (v: boolean) => void;

  // 训练模式控制
  /** 一键应用指定训练方案（同步写入数值参数、重复策略与句末停顿模式）。 */
  applyTrainingPreset: (preset: TrainingPreset) => void;
  /** 在勾选参与快捷循环的播放模式预设之间切换到下一个，并返回切换后的预设。 */
  cycleTrainingPreset: () => TrainingPreset | null;
  /** 关闭当前训练方案，恢复常规连播（1 遍 + 无句末停顿）。 */
  clearTrainingPreset: () => void;
  /** 设置句末停顿模式（关闭 / 固定秒数 / 按句长留白），可与单句循环与逐句循环正交叠加。 */
  setSentenceGapMode: (mode: SentenceGapMode) => void;
  /** 开启/关闭常开逐句循环模式（每句 ×N 后自动下一句）；传 null 关闭并恢复倍速。 */
  setSentenceLoop: (config: { times: number; rates?: number[] } | null) => void;
  /** 切换"暂缓当前句循环/暂停、播完自然进下一句后恢复原模式"的放行状态。 */
  toggleLoopPassThrough: () => LoopPassThroughResult;

  // 时间同步
  updateExactPlayTime: (currentTime: number) => void;
  getExactPlayTime: () => number;

  // 范围辅助
  mapCurrentRange: () => Range;
  getVirtualGroupRange: () => Range | null;
  getLoopRange: () => Range;

  // 播放起点延迟（配合 autoPause）
  onPlaySeek: (time: number | null) => void;

  // 虚拟组
  setVirtualGroupBySentences: (ss: Sentence[]) => void;
  setVirtualGroupByIndexRange: (startIndex: number, endIndex: number) => void;
  clearVirtualGroup: () => void;

  // 高级 API —— 跳转/重复/调校
  nextSentence: (step?: number) => void;
  prevSentence: (step?: number) => void;
  gotoSentenceIndex: (index: number) => void;
  gotoSentence: (s: Sentence) => void;
  repeatCurrent: (options?: { loop?: boolean }) => void;
  clearAdjust: () => Promise<void>;
  seekToCurrentStart: () => void;
  seekToCurrentEnd: (epsilon?: number) => void;

  adjustCurrentBegin: (deltaSeconds: number) => void;
  adjustCurrentEnd: (deltaSeconds: number, options?: { previewMs?: number }) => void;

  // 便捷别名
  bumpBegin: (deltaSeconds: number) => void;
  bumpEnd: (deltaSeconds: number) => void;

  // 只读选择器（高效）
  getFocusedSentencePublic: () => Sentence | null;
  getFocusedIndex: () => number;       // 0..count-1；无聚焦返回 -1
  getSentenceCount: () => number;      // 总句数
  isAtFirstSentence: () => boolean;
  isAtLastSentence: () => boolean;
  getFocusedLogicalIndex: () => number;   // 逻辑行索引（虚拟组压缩）
  getLogicalCount: () => number;          // 逻辑行数量
  isAtFirstLogical: () => boolean;
  isAtLastLogical: () => boolean;
}

// 模块内定时器（不放入 Zustand）
let timeOverrideTimer: ReturnType<typeof setTimeout> | null = null;
let currentLockTimer: ReturnType<typeof setTimeout> | null = null;
// 句末停顿：暂停后的自动续播/下一遍定时器与待执行动作
let gapTimer: ReturnType<typeof setTimeout> | null = null;
let pendingGapAction: (() => void) | null = null;
// 正常连播句末停顿：已停顿过的句子 key；防止停顿结束自然续播时，在句间空隙内再次触发暂停（手动跳转/切源/模式切换时重置）
let gapPausedSentenceKey: string | null = null;

export const usePlayer = create<PlayerState>((set, get) => {
  // 工具：句子 key
  const sentenceKey = (s: Sentence) => `${s.fileHash}-${s.index}`;

  // O(n) 快路径：若 sentences 已按 index 非递减，则直接线性构建
  const isNonDecreasingByIndex = (arr: Sentence[]) => {
    for (let i = 1; i < arr.length; i++) {
      if (arr[i - 1].index > arr[i].index) return false;
    }
    return true;
  };

  // 构建索引缓存：key -> position、index -> position、总数
  const buildIndexingCache = (sentences: Sentence[]): IndexingCache => {
    const n = sentences.length;
    if (n === 0) return { posMap: new Map(), indexPos: new Map(), count: 0 };

    // 注意：posMap/indexPos 均以"当前 sentences 数组的位置"为准（不依赖排序结果）
    const posMap = new Map<string, number>();
    const indexPos = new Map<number, number>();
    for (let i = 0; i < n; i++) {
      const s = sentences[i];
      posMap.set(sentenceKey(s), i);
      // 假设 index 在当前上下文中唯一（单一文件/源）
      if (!indexPos.has(s.index)) {
        indexPos.set(s.index, i);
      }
    }
    return { posMap, indexPos, count: n };
  };

  // 覆盖某个句子（根据 key）
  const patchSentenceInStore = (updated: Sentence) => {
    const keyU = sentenceKey(updated);
    set((prev) => {
      const pos = prev.internal.indexing?.posMap.get(keyU);
      if (pos === undefined) {
        // 兜底：退化为 O(n) 替换
        const sentences = prev.sentences.map((s) => sentenceKey(s) === keyU ? updated : s);
        const isCurrent = prev.currentSentence && sentenceKey(prev.currentSentence) === keyU;
        return { sentences, currentSentence: isCurrent ? updated : prev.currentSentence };
      }
      const sentences = prev.sentences.slice();
      sentences[pos] = updated;
      const isCurrent = prev.currentSentence && sentenceKey(prev.currentSentence) === keyU;
      return { sentences, currentSentence: isCurrent ? updated : prev.currentSentence };
    });
  };

  /**
   * 按播放时间挑选应高亮的句子。
   * @returns 该时间所在的句子；无有效进度（含 0/NaN）或查找失败时退回第一句；无句子时返回 null
   */
  const pickSentenceAtTime = (srt: SrtTender<Sentence>, list: Sentence[], time: number): Sentence | null => {
    if (list.length === 0) return null;
    if (time > 0) {
      try {
        return srt.getByTime(time) ?? list[0];
      } catch {
        return list[0];
      }
    }
    return list[0];
  };

  // 多句范围
  const calcRangeForSentences = (srt: SrtTender<Sentence>, arr: Sentence[]): Range => {
    if (!arr || arr.length === 0) return { start: 0, end: 0 };
    let start = Number.POSITIVE_INFINITY;
    let end = 0;
    for (const s of arr) {
      const r = srt.mapSeekTime(s);
      if (r.start < start) start = r.start;
      if (r.end > end) end = r.end;
    }
    if (!isFinite(start)) start = 0;
    return { start, end };
  };

  // 清理尾部预览
  const clearTailPreview = () => {
    set((prev) => ({ internal: { ...prev.internal, tailPreview: null } }));
  };

  /**
   * 清除句末停顿定时器与待执行续播动作（手动暂停/seek/切源/关闭模式时调用）。
   */
  const clearGapTimer = () => {
    if (gapTimer) {
      clearTimeout(gapTimer);
      gapTimer = null;
    }
    pendingGapAction = null;
    if (get().sentenceGapPause) {
      set({ sentenceGapPause: null });
    }
  };

  /**
   * 根据当前句末停顿模式与目标区间解析停顿策略。
   *
   * @param rangeDurationSec 当前句或虚拟组的时长（秒）
   * @returns 停顿策略：不停顿 / 定时停顿（毫秒）/ 手动等待继续
   */
  const resolveSentenceGap = (
    rangeDurationSec: number
  ): { kind: 'none' } | { kind: 'timed'; ms: number } | { kind: 'manual' } => {
    const mode = get().sentenceGapMode;
    if (mode === 'off') return { kind: 'none' };
    if (mode === 'manual') return { kind: 'manual' };
    const cfg = useTrainingModeStore.getState().config;
    if (mode === 'fixed') {
      return { kind: 'timed', ms: Math.min(Math.max(cfg.gapFixedSeconds * 1000, 200), 30000) };
    }
    // 动态模式：按本句时长 × 留白倍率计算，钳制在 0.5~30s
    return { kind: 'timed', ms: Math.min(Math.max(rangeDurationSec * cfg.gapDynamicRatio * 1000, 500), 30000) };
  };

  /**
   * 进入句末停顿：暂停播放并锁定当前句高亮；定时模式到期自动续播，手动模式等待用户按播放继续。
   *
   * @param lockTarget 停顿期间需保持高亮锁定的句子
   * @param gap 已解析的定时或手动停顿策略
   * @param onComplete 停顿结束（或用户按播放）后执行的续播回调
   */
  const scheduleSentenceGapPause = (
    lockTarget: Sentence | null,
    gap: { kind: 'timed'; ms: number } | { kind: 'manual' },
    onComplete: () => void
  ) => {
    get().pause();
    if (gap.kind === 'manual') {
      set({ sentenceGapPause: { durationMs: 0, untilTs: null } });
      if (lockTarget) {
        // 手动停顿期间锁定当前句高亮，避免播放头惯性滑入下一句触发跳句
        activateCurrentLock(lockTarget, 3000);
      }
      pendingGapAction = onComplete;
      return;
    }
    set({ sentenceGapPause: { durationMs: gap.ms, untilTs: Date.now() + gap.ms } });
    // 暂停生效前播放头可能滑入下一句区间并触发一次时间回写，把高亮锁到停顿结束以防字幕提前跳句
    if (lockTarget) {
      activateCurrentLock(lockTarget, gap.ms + 1500);
    }
    pendingGapAction = onComplete;
    gapTimer = setTimeout(() => {
      gapTimer = null;
      const action = pendingGapAction;
      pendingGapAction = null;
      set({ sentenceGapPause: null });
      action?.();
    }, gap.ms);
  };

  /**
   * 清除暂缓循环放行状态。
   */
  const clearLoopPassThrough = () => {
    if (!get().loopPassThrough && !get().internal.loopPassThrough) return;
    set((prev) => ({
      loopPassThrough: false,
      internal: { ...prev.internal, loopPassThrough: null }
    }));
  };

  /**
   * 清除瞬态播放计划。
   * @param restoreRate 是否恢复计划开始前的倍速（默认恢复）
   */
  const clearTransientPlan = (restoreRate = true) => {
    const plan = get().internal.transientPlan;
    if (!plan) return;
    if (restoreRate && plan.prevRate !== get().playbackRate) {
      set({ playbackRate: plan.prevRate });
    }
    set((prev) => ({
      activePlan: null,
      internal: { ...prev.internal, transientPlan: null }
    }));
  };

  /**
   * 关闭常开逐句循环模式并恢复倍速。
   * 计划可能已被 seek/切源清除（倍速残留），因此除清除计划外再按模式基准倍速兜底恢复。
   */
  const clearSentenceLoopMode = () => {
    const mode = get().sentenceLoop;
    if (!mode) return;
    clearTransientPlan();
    if (get().playbackRate !== mode.prevRate) {
      set({ playbackRate: mode.prevRate });
    }
    set({ sentenceLoop: null });
  };

  /**
   * 获取相对当前聚焦句偏移 offset 个的导航单元及其播放区间（虚拟组视为一个单元）。
   * @param offset 偏移量（1 = 下一单元，-1 = 上一单元）
   * @returns 目标单元与区间；越界或无法定位时返回 null
   */
  const getNavUnitAtOffset = (offset: number): { unit: NavUnit; range: Range } | null => {
    const { srtTender } = get();
    if (!srtTender) return null;
    const units = buildNavUnits();
    const pos = findFocusedNavIndex();
    if (pos < 0) return null;
    const idx = pos + offset;
    if (idx < 0 || idx >= units.length) return null;
    const unit = units[idx];
    const range = unit.type === 'sentence'
      ? srtTender.mapSeekTime(unit.s)
      : (get().getVirtualGroupRange() ?? srtTender.mapSeekTime(unit.repr));
    return { unit, range };
  };

  // 取导航单元的 seek 目标（虚拟组用代表句）
  const navUnitTarget = (unit: NavUnit): Sentence => unit.type === 'sentence' ? unit.s : unit.repr;

  // 开启"时间覆盖"窗口
  const activateTimeOverride = (time: number, ms = SEEK_OVERRIDE_MS) => {
    if (timeOverrideTimer) {
      clearTimeout(timeOverrideTimer);
      timeOverrideTimer = null;
    }
    const untilTs = Date.now() + ms;
    set((prev) => ({
      internal: {
        ...prev.internal,
        exactPlayTime: time,
        timeOverride: { active: true, time, untilTs }
      }
    }));
    timeOverrideTimer = setTimeout(() => {
      set((prev) => ({
        internal: { ...prev.internal, timeOverride: null }
      }));
      timeOverrideTimer = null;
    }, ms);
  };

  // 开启"当前句锁定"窗口：禁止按时间回写 currentSentence
  const activateCurrentLock = (target: Sentence | undefined, ms = CURRENT_LOCK_MS) => {
    if (currentLockTimer) {
      clearTimeout(currentLockTimer);
      currentLockTimer = null;
    }
    const key = target ? sentenceKey(target) : null;
    const untilTs = Date.now() + ms;
    set((prev) => ({
      currentSentence: target ?? prev.currentSentence,
      internal: {
        ...prev.internal,
        currentLock: { active: true, untilTs, key }
      }
    }));
    currentLockTimer = setTimeout(() => {
      set((prev) => ({
        internal: { ...prev.internal, currentLock: null }
      }));
      currentLockTimer = null;
    }, ms);
  };

  // 有效时间：timeOverride 优先
  const getEffectiveTime = (): number => {
    const { internal } = get();
    const now = Date.now();
    const ov = internal.timeOverride;
    if (ov?.active && now < ov.untilTs) {
      return ov.time;
    }
    return internal.exactPlayTime;
  };

  const buildNavUnits = (): NavUnit[] => {
    const { sentences, virtualGroup } = get();
    if (sentences.length === 0) return [];

    // 避免不必要的排序：若本身已按 index 非递减，直接使用原数组
    const ordered = isNonDecreasingByIndex(sentences)
      ? sentences
      : [...sentences].sort((a, b) => a.index - b.index);
    if (!virtualGroup.active || virtualGroup.sentences.length === 0) {
      return ordered.map((s) => ({ type: 'sentence' as const, s }));
    }

    const vgSet = new Set(virtualGroup.sentences.map((s) => sentenceKey(s)));
    const groupAll = ordered.filter((s) => vgSet.has(sentenceKey(s)));
    const fallbackRepr = virtualGroup.sentences.slice().sort((a, b) => a.index - b.index)[0];
    const repr = groupAll[0] ?? fallbackRepr;
    const units: NavUnit[] = [];
    let placed = false;

    for (const s of ordered) {
      if (vgSet.has(sentenceKey(s))) {
        if (!placed && repr) {
          units.push({ type: 'vg', sentences: groupAll.length > 0 ? groupAll : [repr], repr });
          placed = true;
        }
        continue;
      }
      units.push({ type: 'sentence', s });
    }

    if (!placed && repr) {
      units.push({ type: 'vg', sentences: groupAll.length > 0 ? groupAll : [repr], repr });
    }

    return units;
  };

  const findFocusedNavIndex = (precomputedUnits?: NavUnit[]): number => {
    const units = precomputedUnits ?? buildNavUnits();
    if (units.length === 0) return -1;
    const focus = getFocusedSentence();
    if (!focus) return -1;
    const key = sentenceKey(focus);
    for (let i = 0; i < units.length; i++) {
      const unit = units[i];
      if (unit.type === 'sentence') {
        if (sentenceKey(unit.s) === key) return i;
      } else if (unit.sentences.some((s) => sentenceKey(s) === key)) {
        return i;
      }
    }
    return -1;
  };

  const isFocusInVirtualGroup = (): boolean => {
    const idx = findFocusedNavIndex();
    if (idx < 0) return false;
    const units = buildNavUnits();
    return units[idx]?.type === 'vg';
  };

  const getLogicalCountInternal = (): number => buildNavUnits().length;
  const getFocusedLogicalIndexInternal = (): number => findFocusedNavIndex();

  // overdue：在覆盖窗口内直接放行
  const isTimeOverdue = (lastSeekAt: number): boolean => {
    const { onPlaySeekTime, timeOverride } = get().internal;
    if (onPlaySeekTime) return false;
    if (timeOverride?.active && Date.now() < timeOverride.untilTs) return true;
    return Date.now() - lastSeekAt > OVERDUE_TIME;
  };

  // 时间驱动：尾部预览 → 瞬态播放计划 → singleRepeat → 悬停临时循环 → 句末停顿/跳过空隙 → 正常回写
  const onTimeUpdate = () => {
    const state = get();
    const { playing, singleRepeat, hoverRepeat, sentenceLoop, sentenceGapPause, currentSentence, srtTender, virtualGroup } = state;
    // 跳过句间空隙属于持久化的训练偏好，每轮实时读取以保证弹窗/菜单改动即时生效
    const skipGap = useTrainingModeStore.getState().skipGap;
    const { lastSeekAt, tailPreview, currentLock, transientPlan, loopPassThrough } = state.internal;

    // 1) 尾部预览优先
    if (tailPreview?.active) {
      const now = Date.now();
      if (now >= tailPreview.untilTs) {
        set((prev) => ({
          internal: { ...prev.internal, tailPreview: null }
        }));
        // 统一：预览结束后回到目标句（或当前句）开头
        const target = tailPreview.returnTarget ?? currentSentence ?? null;
        let startTime = 0;
        if (srtTender && target) {
          startTime = srtTender.mapSeekTime(target).start;
        }
        state.seekToTarget({ time: startTime, target: target ?? undefined });
      }
      return;
    }

    if (!srtTender || !isTimeOverdue(lastSeekAt)) return; // 保留 overdue 门控

    const effectiveTime = getEffectiveTime();

    // 1.5) 暂缓循环放行：跳过本句循环/暂停/跳过空隙拦截，等待自然播放进入下一句后自动恢复原模式
    if (loopPassThrough) {
      const at = srtTender.getByTime(effectiveTime);
      const atKey = at ? sentenceKey(at) : null;

      // 已自然进入被放行句/组之外的新句子：结束放行并无缝恢复原模式
      if (at && atKey && !loopPassThrough.bypassedKeys.has(atKey)) {
        set((prev) => ({
          currentSentence: at,
          loopPassThrough: false,
          internal: { ...prev.internal, loopPassThrough: null }
        }));
        if (sentenceLoop) {
          // 传 seekToStart=false：播放头刚自然滑入下一句，避免回跳几十毫秒产生音频卡顿
          beginSentencePlan(sentenceLoop, false);
        } else if (transientPlan) {
          clearTransientPlan();
        }
        return;
      }

      // 仍在被放行的虚拟组内：允许高亮随时间在组内流动
      if (at && atKey && loopPassThrough.bypassedKeys.has(atKey) && at !== currentSentence) {
        set({ currentSentence: at });
      }

      // 递进倍速等带倍速表的计划播完当前句进入句间空隙时，先恢复基准倍速让空隙自然播过去
      if (playing && effectiveTime > loopPassThrough.rangeEnd && transientPlan) {
        if (transientPlan.prevRate !== get().playbackRate) {
          set({ playbackRate: transientPlan.prevRate });
        }
      }
      return;
    }

    // 2) 瞬态播放计划：覆盖一切全局模式
    if (transientPlan) {
      // 遍数已完成且不跳过空隙：等待自然播放进入下一句再续开新一轮
      // （等待期间计划分支会拦截常规回写，这里按时间回写高亮）
      if (transientPlan.completed) {
        const at = srtTender.getByTime(effectiveTime);
        if (at && sentenceKey(at) !== transientPlan.anchorKey) {
          set({ currentSentence: at });
          if (sentenceLoop) {
            beginSentencePlan(sentenceLoop, true);
          } else {
            clearTransientPlan();
          }
        } else if (skipGap && sentenceLoop) {
          // 等待期间打开了跳过空隙：补一次直跳下一句并续开一轮
          set((prev) => ({
            activePlan: null,
            internal: { ...prev.internal, transientPlan: null }
          }));
          get().nextSentence();
          beginSentencePlan(sentenceLoop, false);
        }
        return;
      }
      if (currentSentence && sentenceKey(currentSentence) !== transientPlan.anchorKey) {
        // 锚点句已变化（用户手动跳转）：常开模式为新高亮句续开一轮，否则放弃计划
        if (sentenceLoop) {
          beginSentencePlan(sentenceLoop, true);
        } else {
          clearTransientPlan();
        }
        return;
      }
      if (playing && effectiveTime > transientPlan.range.end) {
        const done = transientPlan.loopDone + 1;
        const gap = resolveSentenceGap(transientPlan.range.end - transientPlan.range.start);
        if (done >= transientPlan.loopTotal) {
          const finishPlan = (resumedFromGap: boolean) => {
            const currentSkipGap = useTrainingModeStore.getState().skipGap;
            const currentLoop = get().sentenceLoop;
            if (currentLoop && !currentSkipGap) {
              // 不跳过空隙：标记计划完成，恢复基准倍速后让空隙自然播过去，进入下一句再续开新一轮
              if (transientPlan.prevRate !== get().playbackRate) {
                set({ playbackRate: transientPlan.prevRate });
              }
              set((prev) => ({
                activePlan: null,
                ...(resumedFromGap ? { playing: true, playRequestId: prev.playRequestId + 1 } : {}),
                internal: { ...prev.internal, transientPlan: { ...transientPlan, loopDone: done, completed: true } }
              }));
            } else {
              // 跳过空隙（或一次性计划）：直接跳下一句开头；常开模式续开一轮，否则恢复倍速
              set((prev) => ({
                activePlan: null,
                internal: { ...prev.internal, transientPlan: null }
              }));
              get().nextSentence();
              if (currentLoop) {
                beginSentencePlan(currentLoop, false);
              } else if (transientPlan.prevRate !== get().playbackRate) {
                set({ playbackRate: transientPlan.prevRate });
              }
            }
          };
          if (gap.kind !== 'none') {
            const planRef = transientPlan;
            scheduleSentenceGapPause(transientPlan.anchor, gap, () => {
              const s = get();
              if (!s.playing && s.internal.transientPlan === planRef) {
                finishPlan(true);
              }
            });
          } else {
            finishPlan(false);
          }
        } else {
          const startNextRound = () => {
            set((prev) => ({
              activePlan: {
                loopDone: done,
                loopTotal: transientPlan.loopTotal,
                rates: transientPlan.rates
              },
              internal: { ...prev.internal, transientPlan: { ...transientPlan, loopDone: done } }
            }));
            const plan = get().internal.transientPlan;
            if (plan?.rates && plan.rates[done] !== undefined) {
              set({ playbackRate: plan.rates[done] });
            }
            get().seekToTarget({ time: transientPlan.range.start, target: transientPlan.anchor });
          };
          if (gap.kind !== 'none') {
            const planRef = transientPlan;
            scheduleSentenceGapPause(transientPlan.anchor, gap, () => {
              const s = get();
              if (!s.playing && s.internal.transientPlan === planRef) {
                startNextRound();
              }
            });
          } else {
            startNextRound();
          }
        }
      }
      return;
    }

    // 2.5) 常开逐句循环：模式开着但没有进行中的计划（切源/进度条拖动后清除），为当前句补开一轮
    if (sentenceLoop && playing) {
      beginSentencePlan(sentenceLoop, true);
      return;
    }

    // 3) SingleRepeat（每句遍数 = ∞）：组优先，支持与句末停顿（固定 / 跟读 / 手动）正交叠加
    if (playing && singleRepeat) {
      const { start, end } = state.getLoopRange();
      const focusInGroup = isFocusInVirtualGroup();
      if (effectiveTime > end) {
        const loopTarget =
          focusInGroup && virtualGroup.active && virtualGroup.sentences.length > 0
            ? virtualGroup.sentences.slice().sort((a, b) => a.index - b.index)[0]
            : currentSentence ?? undefined;
        const gap = resolveSentenceGap(end - start);
        if (gap.kind !== 'none') {
          scheduleSentenceGapPause(loopTarget ?? null, gap, () => {
            const s = get();
            if (s.singleRepeat && !s.playing) {
              s.seekToTarget({ time: start, target: loopTarget });
            }
          });
        } else {
          state.seekToTarget({ time: start, target: loopTarget });
        }
        return;
      }
      // 仅在焦点位于虚拟组内时：允许高亮随时间在组内流动；单句循环保持冻结
      if (focusInGroup && virtualGroup.active && virtualGroup.sentences.length > 0) {
        const vgSet = new Set(virtualGroup.sentences.map((s) => `${s.fileHash}-${s.index}`));
        const next = srtTender.getByTime(effectiveTime);
        const nextKey = `${next.fileHash}-${next.index}`;
        if (vgSet.has(nextKey) && next !== currentSentence) {
          set({ currentSentence: next });
        }
      }
      return; // singleRepeat 分支到此结束（单句冻结 / 组内已更新）
    }

    // 5) 悬停临时单句循环：鼠标悬停主字幕胶囊区期间只循环当前句本身（不套用虚拟组），
    //    离开胶囊区即还原；无当前句时不参与（避免反复 seek 0）
    if (playing && hoverRepeat && currentSentence && srtTender) {
      const { start, end } = srtTender.mapSeekTime(currentSentence);
      if (effectiveTime > end) {
        state.seekToTarget({ time: start, target: currentSentence });
      }
      return;
    }

    // 6) 句末处理：正常连播（遍数 = 1）下的句末停顿（固定间隔 / 跟读留白 / 手动继续）与跳过句间空隙
    if (playing && currentSentence) {
      const { start, end } = srtTender.mapSeekTime(currentSentence);
      if (effectiveTime > end) {
        const gap = resolveSentenceGap(end - start);
        if (gap.kind !== 'none' && gapPausedSentenceKey !== sentenceKey(currentSentence)) {
          gapPausedSentenceKey = sentenceKey(currentSentence);
          scheduleSentenceGapPause(currentSentence, gap, () => {
            const s = get();
            if (s.sentenceGapMode !== 'off' && !s.playing) {
              if (useTrainingModeStore.getState().skipGap) {
                // 跳过空隙：直接跳到下一句开头并继续播放
                s.nextSentence();
              } else {
                // 不跳过空隙：原地恢复播放，让句间空隙自然播过去进入下一句
                // （不走 startPlayback，避免 rewindOnResume 把播放头退回本句开头）
                set((prev) => ({ playing: true, playRequestId: prev.playRequestId + 1 }));
              }
            }
          });
          return;
        }
        if (skipGap) {
          // 正常连播但跳过空隙：已过当前句结尾且尚未到达下一句开头时，直接 seek 过去
          const next = getNavUnitAtOffset(1);
          if (next && effectiveTime < next.range.start) {
            get().seekToTarget({ time: next.range.start, target: navUnitTarget(next.unit) });
            return;
          }
        }
      }
    }

    // 7) 正常模式：按时间回写 currentSentence（停顿等待中或锁定期内不回写）
    if (!singleRepeat && !hoverRepeat && !sentenceGapPause) {
      if (currentLock?.active && Date.now() < currentLock.untilTs) {
        // 锁定期内，不回写，保持 UI 高亮为用户刚选中的句子
        return;
      }
      const next = srtTender.getByTime(effectiveTime);
      if (next !== currentSentence) {
        set({ currentSentence: next });
      }
    }
  };

  // 当前聚焦句（优先 currentSentence，否则按有效时间查找）
  const getFocusedSentence = (): Sentence | null => {
    const { currentSentence, srtTender } = get();
    if (currentSentence) return currentSentence;
    if (srtTender) {
      try {
        const s = srtTender.getByTime(getEffectiveTime());
        return s ?? null;
      } catch {
        return null;
      }
    }
    return null;
  };

  /**
   * 为当前聚焦句构建瞬态循环计划（虚拟组时以整组为循环单元）。
   * @param mode 常开的逐句循环配置（遍数、每遍倍速、基准倍速）
   * @param seekToStart 是否 seek 到循环区间开头（开启模式/续接新锚点句时需要；
   *                    句间续接时 nextSentence 已定位到下一句开头，传 false 避免重复 seek）
   */
  const beginSentencePlan = (mode: { times: number; rates?: number[]; prevRate: number }, seekToStart: boolean) => {
    const state = get();
    const { srtTender, virtualGroup } = state;
    if (!srtTender) return;
    const focus = state.currentSentence ?? getFocusedSentence();
    if (!focus || mode.times < 1) return;

    let anchor = focus;
    let range = srtTender.mapSeekTime(focus);
    if (virtualGroup.active && virtualGroup.sentences.length > 0 && isFocusInVirtualGroup()) {
      const first = virtualGroup.sentences.slice().sort((a, b) => a.index - b.index)[0];
      if (first) {
        anchor = first;
        range = get().getVirtualGroupRange() ?? range;
      }
    }

    set((prev) => ({
      activePlan: {
        loopDone: 0,
        loopTotal: mode.times,
        rates: mode.rates
      },
      internal: { ...prev.internal, transientPlan: {
        anchorKey: sentenceKey(anchor),
        anchor,
        range,
        loopTotal: mode.times,
        loopDone: 0,
        rates: mode.rates,
        prevRate: mode.prevRate
      } }
    }));
    if (mode.rates?.[0] !== undefined) {
      set({ playbackRate: mode.rates[0] });
    }
    if (seekToStart) {
      get().seekToTarget({ time: range.start, target: anchor });
    }
  };

  /**
   * 统一的恢复播放入口：若正处于句末停顿倒计时，则提前结束等待并立即执行待续播动作；
   * 否则按延迟播放起点或 rewindOnResume 决定恢复位置。
   */
  const startPlayback = () => {
    if (pendingGapAction) {
      const action = pendingGapAction;
      clearGapTimer();
      action();
      return;
    }
    clearGapTimer();
    const { onPlaySeekTime, exactPlayTime } = get().internal;
    if (onPlaySeekTime !== null) {
      get().seekToTarget({ time: onPlaySeekTime, target: get().currentSentence ?? undefined });
      return;
    }
    const { currentSentence, srtTender } = get();
    if (useTrainingModeStore.getState().rewindOnResume && currentSentence && srtTender) {
      const { start } = srtTender.mapSeekTime(currentSentence);
      // 已进入本句超过 0.3s 才回退，避免句首续播被误判为需要回退
      if (exactPlayTime > start + 0.3) {
        get().seekToTarget({ time: start, target: currentSentence });
        return;
      }
    }
    set((prev) => ({ playing: true, playRequestId: prev.playRequestId + 1 }));
  };

  return {
    // 初始
    src: null,
    playing: false,
    muted: false,
    volume: 1,
    duration: 0,
    playbackRate: 1,
    seekTime: { time: 0 },
    playRequestId: 0,
    mediaErrorCode: null,
    playbackStallCount: 0,

    autoPause: false,
    singleRepeat: false,
    hoverRepeat: false,
    autoPlayNext: false,

    activePresetId: 'normal',
    sentenceGapMode: 'off',
    sentenceGapPause: null,
    sentenceLoop: null,
    activePlan: null,
    loopPassThrough: false,

    srtTender: null,
    sentences: [],
    currentSentence: null,

    virtualGroup: {
      active: false,
      sentences: []
    },

    internal: {
      exactPlayTime: 0,
      onPlaySeekTime: null,
      lastSeekAt: 0,
      tailPreview: null,
      timeOverride: null,
      currentLock: null,
      transientPlan: null,
      loopPassThrough: null,
      indexing: null // 新增
    },

    // 源与字幕
    setSource: (src) => {
      if (timeOverrideTimer) { clearTimeout(timeOverrideTimer); timeOverrideTimer = null; }
      if (currentLockTimer) { clearTimeout(currentLockTimer); currentLockTimer = null; }
      clearGapTimer();
      clearTransientPlan();
      gapPausedSentenceKey = null;
      set({
        src,
        playing: false,
        duration: 0,
        seekTime: { time: 0 },
        playRequestId: 0,
        mediaErrorCode: null,
        playbackStallCount: 0,
        sentenceGapPause: null,
        activePlan: null,
        loopPassThrough: false,
        virtualGroup: { active: false, sentences: [] },
        internal: {
          exactPlayTime: 0,
          onPlaySeekTime: null,
          lastSeekAt: 0,
          tailPreview: null,
          timeOverride: null,
          currentLock: null,
          transientPlan: null,
          loopPassThrough: null,
          indexing: null // 清理索引
        }
      });
    },

    loadSubtitles: (sentences, tender) => {
      clearLoopPassThrough();
      clearTransientPlan();
      clearGapTimer();
      gapPausedSentenceKey = null;
      const srt = tender ?? new SrtTenderImpl(sentences);
      const indexing = buildIndexingCache(sentences);

      // 如果当前已有播放进度且 srt 能找到对应句，保留当前播放位置对应的句子；否则默认使用第一句
      const targetCurrentSentence = pickSentenceAtTime(srt, sentences, get().internal.exactPlayTime);

      set((prev) => ({
        srtTender: srt,
        sentences,
        currentSentence: targetCurrentSentence,
        virtualGroup: { active: false, sentences: [] },
        internal: {
          ...prev.internal,
          indexing // 构建索引
        }
      }));
    },

    /**
     * 转录进行中的增量字幕合并入口：只刷新句子列表与位置索引，保留全部播放期状态。
     *
     * 与 loadSubtitles 的区别是语义而非性能：loadSubtitles 代表"换字幕/换视频，一切重来"，
     * 会清空瞬态播放计划、虚拟组与影子跟读留白记录。转录期间每完成一个音频块就会推送一次，
     * 若走那条路径，逐句循环的遍数、每遍倍速与循环进度会被反复重置，播放位置也会被拉回句首。
     * 因此这里只更新句子列表与索引，不触碰计划/虚拟组/倍速等播放期状态。
     *
     * @param sentences 到目前为止的全部句子；同一转录会话内只做追加，长度单调不减
     */
    mergeSubtitles: (sentences) => {
      if (sentences.length === 0) return;
      const prev = get();
      // 换了转录会话：句子身份与编号体系都变了，旧句不可复用，按重新加载处理
      if (prev.sentences.length > 0 && prev.sentences[0].fileHash !== sentences[0].fileHash) {
        get().loadSubtitles(sentences);
        return;
      }
      // 同一会话内后端只追加已完成块，长度不增说明本次推送没带来新句子，无需重建
      if (sentences.length <= prev.sentences.length) return;

      const srt = new SrtTenderImpl(sentences);
      const indexing = buildIndexingCache(sentences);
      // 已有高亮句保持不变；尚未定位过高亮时才按播放时间补一次
      const currentSentence = prev.currentSentence ?? pickSentenceAtTime(srt, sentences, prev.internal.exactPlayTime);
      set((state) => ({
        srtTender: srt,
        sentences,
        currentSentence,
        internal: {
          ...state.internal,
          indexing
        }
      }));
    },

    clearSubtitles: () => {
      clearLoopPassThrough();
      clearTransientPlan();
      clearGapTimer();
      gapPausedSentenceKey = null;
      set((prev) => ({
        srtTender: null,
        sentences: [],
        currentSentence: null,
        sentenceGapPause: null,
        activePlan: null,
        loopPassThrough: false,
        virtualGroup: { active: false, sentences: [] },
        internal: {
          ...prev.internal,
          indexing: null // 清理索引
        }
      }));
    },

    /**
     * 开始播放：统一走 startPlayback（处理延迟播放起点与回退句首）。
     */
    play: () => {
      startPlayback();
    },

    /**
     * 暂停播放：同时取消待触发的句末停顿续播定时器。
     */
    pause: () => {
      clearGapTimer();
      set({ playing: false });
    },

    /**
     * 切换播放/暂停：开启时走统一启动逻辑，关闭时取消句末停顿定时器。
     */
    togglePlay: () => {
      const next = !get().playing;
      if (next) {
        startPlayback();
      } else {
        clearGapTimer();
        set({ playing: false });
      }
    },

    // 相同错误码重复上报时值不变，订阅方不会重复触发
    reportMediaError: (code) => set({ mediaErrorCode: code }),

    reportPlaybackStall: () => set((s) => ({ playbackStallCount: s.playbackStallCount + 1 })),

    /**
     * 基础 seek：按时间匹配高亮，用于进度条拖动等通用场景。
     * 不在此处递增 playRequestId，避免在 PlayerEngine 写入 video.currentTime 前抢先触发原生 play()。
     * @param seekTime 目标时间（可传函数形式读取上一次 seek）
     */
    seekTo: (seekTime) => {
      clearLoopPassThrough();
      clearGapTimer();
      clearTransientPlan();
      gapPausedSentenceKey = null;
      const srtTender = get().srtTender;
      const currentSeek = get().seekTime;
      const next = typeof seekTime === 'function' ? seekTime(currentSeek) : seekTime;
      const wantPlay = next.play ?? true;

      set((prev) => ({
        playing: wantPlay,
        seekTime: next,
        currentSentence: srtTender ? srtTender.getByTime(next.time) : prev.currentSentence,
        internal: {
          ...prev.internal,
          onPlaySeekTime: null,
          lastSeekAt: Date.now()
        }
      }));

      activateTimeOverride(next.time, SEEK_OVERRIDE_MS);
    },

    /**
     * 带目标句的 seek：立即设定 currentSentence + timeOverride + currentLock（上一句/下一句/跳转推荐入口）。
     * 合并单次 Zustand 更新以减少连续切句时的重渲染次数；播放恢复由 PlayerEngine 在 seek 提交后统一驱动。
     * @param time 目标时间（秒）
     * @param target 目标句子，用于高亮锁定
     * @param overrideMs 时间覆盖持续时间（毫秒）
     * @param lockMs 当前句高亮锁定时长（毫秒）
     * @param play 是否在 seek 后继续播放
     */
    seekToTarget: ({ time, target, overrideMs = SEEK_OVERRIDE_MS, lockMs = CURRENT_LOCK_MS, play = true }) => {
      clearGapTimer();
      gapPausedSentenceKey = null;
      if (timeOverrideTimer) {
        clearTimeout(timeOverrideTimer);
        timeOverrideTimer = null;
      }
      if (currentLockTimer) {
        clearTimeout(currentLockTimer);
        currentLockTimer = null;
      }
      const now = Date.now();
      const key = target ? sentenceKey(target) : null;
      set((prev) => ({
        playing: play,
        seekTime: { time, play },
        currentSentence: target ?? prev.currentSentence, // 直接设目标句
        internal: {
          ...prev.internal,
          exactPlayTime: time,
          onPlaySeekTime: null,
          lastSeekAt: now,
          timeOverride: { active: true, time, untilTs: now + overrideMs },
          currentLock: { active: true, untilTs: now + lockMs, key }
        }
      }));
      timeOverrideTimer = setTimeout(() => {
        set((prev) => ({
          internal: { ...prev.internal, timeOverride: null }
        }));
        timeOverrideTimer = null;
      }, overrideMs);
      currentLockTimer = setTimeout(() => {
        set((prev) => ({
          internal: { ...prev.internal, currentLock: null }
        }));
        currentLockTimer = null;
      }, lockMs);
    },

    setDuration: (duration) => set({ duration }),
    setMuted: (muted) => set({ muted }),
    setVolume: (volume) => set({ volume }),
    setPlaybackRate: (rate) => set({ playbackRate: rate }),
    cyclePlaybackRate: () => {
      const stack = useSetting.getState().setting('userSelect.playbackRateStack')
        .split(',')
        .map((v) => parseFloat(v))
        .filter((v) => !Number.isNaN(v));
      if (stack.length === 0) {
        return;
      }
      set((prev) => {
        const current = prev.playbackRate;
        const currentIdx = stack.indexOf(current) === -1 ? 0 : stack.indexOf(current);
        const nextIdx = (currentIdx + 1) % stack.length;
        return { playbackRate: stack[nextIdx] };
      });
    },

    // 模式控制：重复遍数（1 / N / ∞ / 递进倍速）与句末停顿（off / fixed / dynamic / manual）完全正交
    /**
     * 句末自动暂停（快捷入口）：等价于把句末停顿切换为「手动继续（manual）」或关闭（off）。
     * 与每句遍数（1 / N / ∞）完全正交，不清除当前重复模式。
     */
    /**
     * 句末自动暂停（快捷键入口）：在当前预设基础上实时切换句末停顿为「手动继续」或「关闭」，不切走当前预设。
     */
    setAutoPause: (v) => {
      get().setSentenceGapMode(v ? 'manual' : 'off');
    },
    /**
     * 单句循环（快捷键入口）：在当前预设基础上实时切换每句遍数为 ∞ 或关闭，不切走当前预设。
     * 开启时自动关闭逐句有限循环计划，保留已开启的句末停顿配置。
     */
    setSingleRepeat: (v) => {
      clearLoopPassThrough();
      if (!v) {
        set({ singleRepeat: false, hoverRepeat: false });
        return;
      }
      clearGapTimer();
      clearSentenceLoopMode();
      set({ singleRepeat: true, hoverRepeat: false });
    },
    /**
     * 悬停临时单句循环：鼠标悬停主字幕胶囊区期间临时循环当前句。
     * 只翻转本标志，不改动用户既有的句末模式；离开胶囊区时置回 false 即完整还原。
     * 用户在悬停期间显式切换任一句末模式时，由对应 setter 顺手清掉本标志（显式选择优先）。
     */
    setHoverRepeat: (v) => set({ hoverRepeat: v }),
    setAutoPlayNext: (v) => set({ autoPlayNext: v }),

    // 训练模式控制
    /**
     * 一键应用指定播放模式预设：同步倍速、遍数、句末停顿与辅助开关（skipGap / rewindOnResume）。
     * @param preset 待启用的播放模式预设
     */
    applyTrainingPreset: (preset) => {
      clearLoopPassThrough();
      clearTailPreview();
      clearGapTimer();
      gapPausedSentenceKey = null;

      // 同步预设中的数值参数与辅助开关到 trainingStore
      const trainingStore = useTrainingModeStore.getState();
      const cfgPatch: Partial<{
        repeatTimes: number;
        progressiveRates: number[];
        gapFixedSeconds: number;
        gapDynamicRatio: number;
      }> = {};
      if (preset.speed.mode === 'progressive') {
        cfgPatch.progressiveRates = [...preset.speed.rates];
      } else if (preset.repeat.type === 'count') {
        cfgPatch.repeatTimes = preset.repeat.times;
      }
      if (preset.gap.mode === 'fixed') {
        cfgPatch.gapFixedSeconds = preset.gap.seconds;
      } else if (preset.gap.mode === 'dynamic') {
        cfgPatch.gapDynamicRatio = preset.gap.ratio;
      }
      if (Object.keys(cfgPatch).length > 0) {
        trainingStore.updateConfig(cfgPatch);
      }
      trainingStore.setSkipGap(preset.skipGap);
      trainingStore.setRewindOnResume(preset.rewindOnResume);

      // 递进倍速：遍数由倍速序列决定
      if (preset.speed.mode === 'progressive') {
        const rates = preset.speed.rates.length >= 2 ? [...preset.speed.rates] : [0.75, 1.0, 1.25];
        const prevRate = get().sentenceLoop?.prevRate ?? get().playbackRate;
        set({
          sentenceLoop: { times: rates.length, rates, prevRate },
          singleRepeat: false,
          hoverRepeat: false,
          sentenceGapMode: preset.gap.mode,
          autoPause: preset.gap.mode === 'manual',
          activePresetId: preset.id,
        });
        beginSentencePlan(get().sentenceLoop!, true);
        return;
      }

      // 固定倍速 + 每句遍数
      const targetRate = preset.speed.rate;
      if (preset.repeat.type === 'infinite') {
        clearSentenceLoopMode();
        set({
          playbackRate: targetRate,
          singleRepeat: true,
          hoverRepeat: false,
          sentenceGapMode: preset.gap.mode,
          autoPause: preset.gap.mode === 'manual',
          activePresetId: preset.id,
        });
      } else if (preset.repeat.times <= 1) {
        clearSentenceLoopMode();
        set({
          playbackRate: targetRate,
          singleRepeat: false,
          hoverRepeat: false,
          sentenceGapMode: preset.gap.mode,
          autoPause: preset.gap.mode === 'manual',
          activePresetId: preset.id,
        });
      } else {
        set({
          playbackRate: targetRate,
          sentenceLoop: { times: preset.repeat.times, prevRate: targetRate },
          singleRepeat: false,
          hoverRepeat: false,
          sentenceGapMode: preset.gap.mode,
          autoPause: preset.gap.mode === 'manual',
          activePresetId: preset.id,
        });
        beginSentencePlan(get().sentenceLoop!, true);
      }
    },

    /**
     * 在已勾选参与快捷循环（inCycle）的播放模式预设之间切换到下一个。
     * @returns 切换后生效的预设；若无任何预设勾选则返回 null
     */
    cycleTrainingPreset: () => {
      const cycleList = useTrainingModeStore.getState().presets.filter((p) => p.inCycle);
      if (cycleList.length === 0) return null;
      const currentId = get().activePresetId;
      const currentIdx = cycleList.findIndex((p) => p.id === currentId);
      const next = cycleList[currentIdx === -1 ? 0 : (currentIdx + 1) % cycleList.length];
      get().applyTrainingPreset(next);
      return next;
    },

    /**
     * 恢复常规观看（固定 1.0x + 每句 1 遍 + 无句末停顿 + 关闭辅助开关）。
     */
    clearTrainingPreset: () => {
      const normal = useTrainingModeStore.getState().presets.find((p) => p.id === 'normal');
      if (normal) {
        get().applyTrainingPreset(normal);
        return;
      }
      clearLoopPassThrough();
      clearTailPreview();
      clearGapTimer();
      clearSentenceLoopMode();
      gapPausedSentenceKey = null;
      useTrainingModeStore.getState().setSkipGap(false);
      useTrainingModeStore.getState().setRewindOnResume(false);
      set({
        activePresetId: 'normal',
        playbackRate: 1.0,
        singleRepeat: false,
        hoverRepeat: false,
        sentenceGapMode: 'off',
        autoPause: false,
      });
    },

    /**
     * 设置句末停顿模式（关闭 / 固定秒数 / 按句长留白 / 手动继续）。
     * 与正常连播、单句循环、逐句循环、递进倍速完全正交叠加；保留当前 activePresetId 以便面板识别「基于该预设的实时微调」。
     * @param mode 目标句末停顿模式
     */
    setSentenceGapMode: (mode) => {
      clearLoopPassThrough();
      gapPausedSentenceKey = null;
      clearGapTimer();
      set({
        sentenceGapMode: mode,
        autoPause: mode === 'manual',
      });
    },

    /**
     * 开启/关闭常开逐句循环模式：开启时立即为当前句开启第一轮计划，保留已开启的句末停顿与 activePresetId；
     * 关闭时取消进行中的计划并恢复模式开启前的倍速。
     * 开启时自动关闭单句循环。
     */
    setSentenceLoop: (config) => {
      clearLoopPassThrough();
      clearTailPreview();
      clearGapTimer();
      if (!config) {
        clearSentenceLoopMode();
        return;
      }
      if (config.times < 1) return;
      // 切换配置时保留最初开启前的倍速作为恢复基准
      const prevRate = get().sentenceLoop?.prevRate ?? get().playbackRate;
      set({
        sentenceLoop: { times: config.times, rates: config.rates, prevRate },
        singleRepeat: false,
        hoverRepeat: false,
      });
      beginSentencePlan(get().sentenceLoop!, true);
    },

    /**
     * 切换"暂缓循环/暂停、播完本句自然进入下一句"的放行状态。
     *
     * 仅在单句循环、常开逐句循环、句末自动暂停、悬停循环或瞬态计划激活时生效；
     * 若当前已暂停（如句末自动暂停停在句尾或播放中途暂停），激活时会自动从当前位置恢复播放。
     * 在进入下一句前再次调用则取消放行，恢复当前句的循环或暂停拦截。
     */
    toggleLoopPassThrough: () => {
      const state = get();
      const { srtTender, currentSentence, virtualGroup, internal } = state;
      const { transientPlan, loopPassThrough } = internal;

      if (loopPassThrough) {
        clearLoopPassThrough();
        if (transientPlan && !transientPlan.completed && transientPlan.rates?.[transientPlan.loopDone] !== undefined) {
          const targetRate = transientPlan.rates[transientPlan.loopDone];
          if (targetRate !== undefined && targetRate !== get().playbackRate) {
            set({ playbackRate: targetRate });
          }
        }
        return 'cancelled';
      }

      const hasLoopOrHoldMode =
        state.singleRepeat ||
        state.sentenceLoop !== null ||
        state.autoPause ||
        state.hoverRepeat ||
        state.sentenceGapMode !== 'off' ||
        transientPlan !== null;
      if (!hasLoopOrHoldMode || !srtTender) {
        return 'noop';
      }

      const focus = currentSentence ?? getFocusedSentence();
      if (!focus) {
        return 'noop';
      }

      const bypassedKeys = new Set<string>();
      let rangeEnd = srtTender.mapSeekTime(focus).end;
      if (virtualGroup.active && virtualGroup.sentences.length > 0 && isFocusInVirtualGroup()) {
        for (const s of virtualGroup.sentences) {
          bypassedKeys.add(sentenceKey(s));
        }
        rangeEnd = (get().getVirtualGroupRange() ?? srtTender.mapSeekTime(focus)).end;
      } else {
        bypassedKeys.add(sentenceKey(focus));
      }
      if (transientPlan) {
        bypassedKeys.add(transientPlan.anchorKey);
      }

      clearGapTimer();
      clearTailPreview();
      set((prev) => ({
        loopPassThrough: true,
        ...(prev.playing ? {} : { playing: true, playRequestId: prev.playRequestId + 1 }),
        internal: {
          ...prev.internal,
          onPlaySeekTime: null,
          loopPassThrough: { bypassedKeys, rangeEnd }
        }
      }));
      return 'armed';
    },

    // 时间同步
    updateExactPlayTime: (currentTime: number) => {
      set((prev) => ({
        internal: { ...prev.internal, exactPlayTime: currentTime }
      }));
      setTimeout(onTimeUpdate, 0);
    },

    getExactPlayTime: () => get().internal.exactPlayTime,

    // 范围辅助
    mapCurrentRange: () => {
      const { currentSentence, srtTender } = get();
      if (currentSentence && srtTender) {
        return srtTender.mapSeekTime(currentSentence);
      }
      return { start: 0, end: 0 };
    },

    getVirtualGroupRange: () => {
      const { virtualGroup, srtTender } = get();
      if (!virtualGroup.active || !srtTender || virtualGroup.sentences.length === 0) return null;
      return calcRangeForSentences(srtTender, virtualGroup.sentences);
    },

    getLoopRange: () => {
      const { singleRepeat, virtualGroup, srtTender, currentSentence } = get();
      if (!singleRepeat) {
        return get().mapCurrentRange();
      }
      const focusInGroup = isFocusInVirtualGroup();
      if (focusInGroup && virtualGroup.active && srtTender && virtualGroup.sentences.length > 0) {
        return calcRangeForSentences(srtTender, virtualGroup.sentences);
      }
      if (currentSentence && srtTender) {
        return srtTender.mapSeekTime(currentSentence);
      }
      return { start: 0, end: 0 };
    },

    // 播放起点延迟（配合 autoPause）
    onPlaySeek: (time) => {
      set((prev) => ({ internal: { ...prev.internal, onPlaySeekTime: time } }));
    },

    // 虚拟组
    setVirtualGroupBySentences: (ss) => {
      const sorted = [...ss].sort((a, b) => a.index - b.index);
      set({
        virtualGroup: { active: sorted.length > 0, sentences: sorted }
      });
    },

    setVirtualGroupByIndexRange: (startIndex, endIndex) => {
      const { sentences } = get();
      const min = Math.min(startIndex, endIndex);
      const max = Math.max(startIndex, endIndex);
      const picked = sentences
        .filter((s) => s.index >= min && s.index <= max)
        .sort((a, b) => a.index - b.index);
      set({
        virtualGroup: { active: picked.length > 0, sentences: picked }
      });
    },

    clearVirtualGroup: () => {
      set({ virtualGroup: { active: false, sentences: [] } });
    },

    // 高级 API —— 下一句（虚拟组当作一行）
    nextSentence: (step = 1) => {
      clearLoopPassThrough();
      clearTailPreview();
      const { srtTender, sentences, virtualGroup, internal } = get();
      if (!srtTender || sentences.length === 0) return;

      // 无虚拟组时走 O(1) 索引快路径，避免每次切句全量重建与排序导航单元数组
      if (!virtualGroup.active || virtualGroup.sentences.length === 0) {
        const focus = getFocusedSentence();
        const pos = focus ? internal.indexing?.posMap.get(sentenceKey(focus)) : undefined;
        if (pos !== undefined) {
          const nextIdx = Math.min(sentences.length - 1, Math.max(0, pos + step));
          const target = sentences[nextIdx];
          if (target) {
            const { start } = srtTender.mapSeekTime(target);
            get().seekToTarget({ time: start, target });
          }
          return;
        }
      }

      const units = buildNavUnits();
      if (units.length === 0) return;

      const pos = findFocusedNavIndex(units);
      if (pos < 0) return;

      const nextIdx = Math.min(units.length - 1, Math.max(0, pos + step));
      const unit = units[nextIdx];

      if (unit.type === 'sentence') {
        const { start } = srtTender.mapSeekTime(unit.s);
        get().seekToTarget({ time: start, target: unit.s });
      } else {
        const range = get().getVirtualGroupRange();
        const start = range ? range.start : srtTender.mapSeekTime(unit.repr).start;
        get().seekToTarget({ time: start, target: unit.repr });
      }
    },

    // 高级 API —— 上一句
    prevSentence: (step = 1) => {
      clearLoopPassThrough();
      clearTailPreview();
      const { srtTender, sentences, virtualGroup, internal } = get();
      if (!srtTender || sentences.length === 0) return;

      // 无虚拟组时走 O(1) 索引快路径，避免每次切句全量重建与排序导航单元数组
      if (!virtualGroup.active || virtualGroup.sentences.length === 0) {
        const focus = getFocusedSentence();
        const pos = focus ? internal.indexing?.posMap.get(sentenceKey(focus)) : undefined;
        if (pos !== undefined) {
          const nextIdx = Math.max(0, Math.min(sentences.length - 1, pos - step));
          const target = sentences[nextIdx];
          if (target) {
            const { start } = srtTender.mapSeekTime(target);
            get().seekToTarget({ time: start, target });
          }
          return;
        }
      }

      const units = buildNavUnits();
      if (units.length === 0) return;

      const pos = findFocusedNavIndex(units);
      if (pos < 0) return;

      const nextIdx = Math.max(0, Math.min(units.length - 1, pos - step));
      const unit = units[nextIdx];

      if (unit.type === 'sentence') {
        const { start } = srtTender.mapSeekTime(unit.s);
        get().seekToTarget({ time: start, target: unit.s });
      } else {
        const range = get().getVirtualGroupRange();
        const start = range ? range.start : srtTender.mapSeekTime(unit.repr).start;
        get().seekToTarget({ time: start, target: unit.repr });
      }
    },

    // 高级 API —— 跳到指定句（按 index）
    gotoSentenceIndex: (index: number) => {
      clearLoopPassThrough();
      clearTailPreview();
      const { sentences, srtTender, internal } = get();
      if (!srtTender) return;
      // O(1) 通过索引缓存定位
      const pos = internal.indexing?.indexPos.get(index);
      const target = (pos !== undefined && pos >= 0 && pos < sentences.length)
        ? sentences[pos]
        : sentences.find((s) => s.index === index);
      if (!target) return;
      const { start } = srtTender.mapSeekTime(target);
      get().seekToTarget({ time: start, target });
    },

    // 高级 API —— 跳到指定句（按对象）
    gotoSentence: (s: Sentence) => {
      clearLoopPassThrough();
      clearTailPreview();
      const { srtTender } = get();
      if (!srtTender) return;
      const { start } = srtTender.mapSeekTime(s);
      get().seekToTarget({ time: start, target: s });
    },

    // 高级 API —— 重复当前（仅当当前焦点句在虚拟组内时才按整组重播，否则重播当前句本身）
    repeatCurrent: (options) => {
      clearLoopPassThrough();
      clearTailPreview();
      const loop = options?.loop ?? true;
      if (loop) {
        set({ singleRepeat: true });
      }
      const vg = get().virtualGroup;
      if (isFocusInVirtualGroup() && vg.active && vg.sentences.length > 0) {
        const first = vg.sentences.slice().sort((a, b) => a.index - b.index)[0];
        const r = get().getVirtualGroupRange();
        const start = r ? r.start : get().mapCurrentRange().start;
        if (first) {
          get().seekToTarget({ time: start, target: first });
          return;
        }
      }
      const { start } = get().mapCurrentRange();
      const cur = get().currentSentence ?? getFocusedSentence() ?? null;
      get().seekToTarget({ time: start, target: cur ?? undefined });
    },

    clearAdjust: async () => {
      const state = get();
      const focus = state.currentSentence;
      const srtTender = state.srtTender;
      if (!focus || !srtTender) {
        return;
      }

      const resetSentence = srtTender.clearAdjust(focus);
      patchSentenceInStore(resetSentence);
      set({ currentSentence: resetSentence });
      state.repeatCurrent({ loop: false });

      const { subtitlePath } = useFile.getState();
      if (StrUtil.isBlank(subtitlePath)) {
        return;
      }

      try {
        await playerApi.deleteTimestampAdjustmentByKey(resetSentence.key);
      } catch {
        // ignore backend errors; frontend state already restored
      }
    },

    // 高级 API —— 跳到当前句首
    seekToCurrentStart: () => {
      clearTailPreview();
      const { srtTender, virtualGroup } = get();
      if (!srtTender) return;

      if (virtualGroup.active && virtualGroup.sentences.length > 0 && isFocusInVirtualGroup()) {
        const first = virtualGroup.sentences.slice().sort((a, b) => a.index - b.index)[0];
        if (first) {
          const range = get().getVirtualGroupRange();
          const start = range ? range.start : srtTender.mapSeekTime(first).start;
          get().seekToTarget({ time: start, target: first });
          return;
        }
      }

      const currentSentence = get().currentSentence ?? getFocusedSentence();
      if (!currentSentence) return;
      const { start } = srtTender.mapSeekTime(currentSentence);
      get().seekToTarget({ time: start, target: currentSentence });
    },

    // 高级 API —— 跳到当前句尾
    seekToCurrentEnd: (epsilon = 0.05) => {
      clearTailPreview();
      const { srtTender, virtualGroup } = get();
      if (!srtTender) return;

      if (virtualGroup.active && virtualGroup.sentences.length > 0 && isFocusInVirtualGroup()) {
        const first = virtualGroup.sentences.slice().sort((a, b) => a.index - b.index)[0];
        if (first) {
          const range = get().getVirtualGroupRange();
          const end = range ? range.end : srtTender.mapSeekTime(first).end;
          get().seekToTarget({ time: Math.max(end - epsilon, 0), target: first });
          return;
        }
      }

      const currentSentence = get().currentSentence ?? getFocusedSentence();
      if (!currentSentence) return;
      const { end } = srtTender.mapSeekTime(currentSentence);
      get().seekToTarget({ time: Math.max(end - epsilon, 0), target: currentSentence });
    },

    // 高级 API —— 调整开始时间
    adjustCurrentBegin: (deltaSeconds: number) => {
      const state = get();
      const { srtTender, virtualGroup } = state;
      const focus = getFocusedSentence();
      if (!srtTender) return;

      // 目标句：组内第一句（若组激活且焦点在组内），否则当前焦点句
      let target = focus;
      if (virtualGroup.active && virtualGroup.sentences.length > 0 && isFocusInVirtualGroup()) {
        const first = virtualGroup.sentences.slice().sort((a, b) => a.index - b.index)[0];
        if (first) target = first;
      }
      if (!target) return;

      // 可选安全：避免 begin >= end
      const { start, end } = srtTender.mapSeekTime(target);
      const minGap = 0.02;
      const maxDelta = (end - minGap) - start;
      const safeDelta = deltaSeconds > 0 ? Math.min(deltaSeconds, Math.max(maxDelta, 0)) : deltaSeconds;

      const updated = srtTender.adjustBegin(target, safeDelta);
      patchSentenceInStore(updated);

      state.repeatCurrent({ loop: false });

      const { subtitlePath } = useFile.getState();
      if (StrUtil.isBlank(subtitlePath)) {
        return;
      }

      const { start: start2, end: end2 } = srtTender.mapSeekTime(updated);
      void playerApi.updateTimestampAdjustment({
        key: updated.key,
        subtitle_path: subtitlePath,
        subtitle_hash: useFile.getState().srtHash,
        start_at: start2,
        end_at: end2
      }).catch(() => {
        // ignore backend errors; notification already shown
      });
    },

    // 高级 API —— 调整结束时间（尾部预览 + 立即锁定高亮）
    adjustCurrentEnd: (deltaSeconds: number, options) => {
      const state = get();
      const { srtTender, virtualGroup } = state;
      const focus = getFocusedSentence();
      if (!srtTender) return;

      // 目标句：组内最后一句（若组激活且焦点在组内），否则当前焦点句
      let target = focus;
      if (virtualGroup.active && virtualGroup.sentences.length > 0 && isFocusInVirtualGroup()) {
        const sorted = virtualGroup.sentences.slice().sort((a, b) => a.index - b.index);
        const last = sorted[sorted.length - 1];
        if (last) target = last;
      }
      if (!target) return;

      // 可选安全（如需）：避免 end <= start（与你对 begin 的安全策略对称）
      // const { start, end } = srtTender.mapSeekTime(target);
      // const minGap = 0.02;
      // const maxDelta = Number.POSITIVE_INFINITY; // 允许延长
      // const minDelta = (start + minGap) - end;   // 防止缩短到与 start 交叉
      // const safeDelta = Math.max(deltaSeconds, minDelta);

      const updated = srtTender.adjustEnd(target, deltaSeconds /* 或 safeDelta */);
      patchSentenceInStore(updated);

      state.repeatCurrent({ loop: false });

      const { subtitlePath } = useFile.getState();
      if (!StrUtil.isBlank(subtitlePath)) {
        const { start: start2, end: end2 } = srtTender.mapSeekTime(updated);
      void playerApi.updateTimestampAdjustment({
          key: updated.key,
          subtitle_path: subtitlePath,
          subtitle_hash: useFile.getState().srtHash,
          start_at: start2,
          end_at: end2
        }).catch(() => {
          // ignore backend errors; notification already shown
        });
      }

      const { end } = srtTender.mapSeekTime(updated);
      const previewMs = options?.previewMs ?? 1000;
      const epsilon = 0.05;

      set((prev) => ({
        internal: {
          ...prev.internal,
          tailPreview: {
            active: true,
            untilTs: Date.now() + previewMs,
            returnTarget: updated
          }
        }
      }));

      // 预览尾部：使用带目标的 seek，确保高亮不被 getByTime 干扰
      state.seekToTarget({ time: Math.max(end - epsilon, 0), target: updated });
    },

    // 别名
    bumpBegin: (deltaSeconds) => get().adjustCurrentBegin(deltaSeconds),
    bumpEnd: (deltaSeconds) => get().adjustCurrentEnd(deltaSeconds),

    // 只读选择器实现（均为 O(1)）
    getFocusedSentencePublic: () => {
      const state = get();
      const { currentSentence, srtTender } = state;
      if (currentSentence) return currentSentence;
      if (srtTender) {
        try {
          const s = srtTender.getByTime(state.internal.timeOverride?.active
            && Date.now() < (state.internal.timeOverride?.untilTs ?? 0)
            ? (state.internal.timeOverride?.time ?? state.internal.exactPlayTime)
            : state.internal.exactPlayTime
          );
          return s ?? null;
        } catch {
          return null;
        }
      }
      return null;
    },

    getSentenceCount: () => {
      const { internal, sentences } = get();
      return internal.indexing?.count ?? sentences.length;
    },

    getFocusedIndex: () => {
      const { internal } = get();
      const focus = get().getFocusedSentencePublic();
      if (!focus) return -1;
      const posMap = internal.indexing?.posMap;
      if (!posMap) return -1;
      const key = `${focus.fileHash}-${focus.index}`;
      const pos = posMap.get(key);
      return typeof pos === 'number' ? pos : -1;
    },

    isAtFirstSentence: () => {
      const cnt = get().getSentenceCount();
      if (cnt <= 0) return false;
      const idx = get().getFocusedIndex();
      return idx === 0;
    },

    isAtLastSentence: () => {
      const cnt = get().getSentenceCount();
      if (cnt <= 0) return false;
      const idx = get().getFocusedIndex();
      return idx === cnt - 1;
    },

    getFocusedLogicalIndex: () => getFocusedLogicalIndexInternal(),
    getLogicalCount: () => getLogicalCountInternal(),
    isAtFirstLogical: () => {
      const cnt = getLogicalCountInternal();
      if (cnt <= 0) return false;
      const idx = getFocusedLogicalIndexInternal();
      return idx === 0;
    },
    isAtLastLogical: () => {
      const cnt = getLogicalCountInternal();
      if (cnt <= 0) return false;
      const idx = getFocusedLogicalIndexInternal();
      return idx === cnt - 1;
    },
  };
});
