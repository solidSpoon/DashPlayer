/**
 * 汇总播放器的命令式操作入口，供组件和页面统一调用。
 *
 * 说明：
 * - 将所有“行为/命令”集中在此类里，内部仅转调 `usePlayer.getState()`
 * - 组件侧不需要从 hook 读取方法，统一从这里调用，减少 selector 组装带来的额外重渲染
 */

import { usePlayer, type SeekAction } from '@/fronted/features/player/playerStore';
import {
  useTrainingModeStore,
  type SentenceGapMode,
  type TrainingPreset,
} from '@/fronted/features/player/trainingStore';
import type { Sentence } from '@/common/types/SentenceC';

/**
 * 提供播放器的命令式动作封装，避免各处直接耦合 store 细节。
 */
export class PlayerActions {
  private get s() {
    return usePlayer.getState();
  }

  // 源与字幕
  setSource(src: string | null) { this.s.setSource(src); }
  loadSubtitles(sentences: Sentence[]) { this.s.loadSubtitles(sentences); }
  /** 转录进行中的增量字幕合并：只刷新列表与索引，保留播放期状态（计划/虚拟组/倍速）。 */
  mergeSubtitles(sentences: Sentence[]) { this.s.mergeSubtitles(sentences); }
  clearSubtitles() { this.s.clearSubtitles(); }

  // 播放控制
  play() { this.s.play(); }
  pause() { this.s.pause(); }
  togglePlay() { this.s.togglePlay(); }

  // seek
  seekTo(seekTime: SeekAction) { this.s.seekTo(seekTime); }
  /**
   * 带目标句的 seek：跳转并锁定高亮。
   * @param opts.time 目标时间（秒）
   * @param opts.target 目标句子（用于高亮锁定）
   * @param opts.play 是否在 seek 后继续播放（默认 true）
   */
  seekToTarget(opts: { time: number; target?: Sentence; overrideMs?: number; lockMs?: number; play?: boolean }) {
    this.s.seekToTarget(opts);
  }

  // 基础参数
  setDuration(duration: number) { this.s.setDuration(duration); }
  setMuted(muted: boolean) { this.s.setMuted(muted); }
  setVolume(volume: number) { this.s.setVolume(volume); }
  setPlaybackRate(rate: number) { this.s.setPlaybackRate(rate); }
  cyclePlaybackRate() { this.s.cyclePlaybackRate(); }

  // 模式
  setAutoPause(v: boolean) { this.s.setAutoPause(v); }
  setSingleRepeat(v: boolean) { this.s.setSingleRepeat(v); }
  setHoverRepeat(v: boolean) { this.s.setHoverRepeat(v); }
  setAutoPlayNext(v: boolean) { this.s.setAutoPlayNext(v); }

  // 训练模式（skipGap / rewindOnResume 归 trainingStore，为持久化的训练偏好）
  setSkipGap(v: boolean) { useTrainingModeStore.getState().setSkipGap(v); }
  /** 一键应用指定训练方案（同步数值参数、重复策略与句末停顿）。 */
  applyTrainingPreset(preset: TrainingPreset) { this.s.applyTrainingPreset(preset); }
  /** 在勾选的播放模式预设之间循环切换，返回切换后的预设。 */
  cycleTrainingPreset() { return this.s.cycleTrainingPreset(); }
  /** 关闭当前训练方案，恢复常规连播（1 遍 + 无停顿）。 */
  clearTrainingPreset() { this.s.clearTrainingPreset(); }
  /** 设置句末停顿模式（关闭 / 固定秒数 / 按句长留白），可与单句循环和逐句循环正交叠加。 */
  setSentenceGapMode(mode: SentenceGapMode) { this.s.setSentenceGapMode(mode); }
  setRewindOnResume(v: boolean) { useTrainingModeStore.getState().setRewindOnResume(v); }
  /**
   * 开启/关闭常开逐句循环模式（每句 ×N 后自动下一句）。
   * @param config 遍数与每遍倍速表；传 null 关闭并恢复倍速
   */
  setSentenceLoop(config: { times: number; rates?: number[] } | null) { this.s.setSentenceLoop(config); }
  /**
   * 切换"暂缓当前句循环/暂停、播完自然进入下一句后恢复原模式"的放行状态。
   * @returns 本次操作结果：已开启放行 / 已取消放行 / 当前无生效循环或暂停模式
   */
  toggleLoopPassThrough() { return this.s.toggleLoopPassThrough(); }

  /**
   * 高频：updateExactPlayTime
   * - 来源：PlayerEngine 内部 rAF 采样原生媒体元素的 currentTime
   * - 频率：约 50ms 一次（采样间隔由 PlayerEngine 内部控制）
   * - 建议：避免在大型组件中直接订阅 s.internal.exactPlayTime，
   *   可将进度条/时间显示拆成小组件单独订阅。
   */
  updateExactPlayTime(currentTime: number) { this.s.updateExactPlayTime(currentTime); }

  /**
   * 高频读：getExactPlayTime()
   * - 仅读取当前播放时间；更推荐在 UI 中用只读状态 hook 订阅 s.internal.exactPlayTime。
   */
  getExactPlayTime() { return this.s.getExactPlayTime(); }

  // 范围辅助
  mapCurrentRange() { return this.s.mapCurrentRange(); }
  getVirtualGroupRange() { return this.s.getVirtualGroupRange(); }
  getLoopRange() { return this.s.getLoopRange(); }

  // 播放起点延迟（配合 autoPause）
  onPlaySeek(time: number | null) { this.s.onPlaySeek(time); }

  // 虚拟组
  setVirtualGroupBySentences(ss: Sentence[]) { this.s.setVirtualGroupBySentences(ss); }
  setVirtualGroupByIndexRange(startIndex: number, endIndex: number) { this.s.setVirtualGroupByIndexRange(startIndex, endIndex); }
  clearVirtualGroup() { this.s.clearVirtualGroup(); }

  // 高级 API —— 跳转/重复/调校
  nextSentence(step?: number) { this.s.nextSentence(step); }
  prevSentence(step?: number) { this.s.prevSentence(step); }
  gotoSentenceIndex(index: number) { this.s.gotoSentenceIndex(index); }
  gotoSentence(s: Sentence) { this.s.gotoSentence(s); }
  repeatCurrent(options?: { loop?: boolean }) { this.s.repeatCurrent(options); }
  clearAdjust() { return this.s.clearAdjust(); }
  seekToCurrentStart() { this.s.seekToCurrentStart(); }
  seekToCurrentEnd(epsilon?: number) { this.s.seekToCurrentEnd(epsilon); }

  adjustCurrentBegin(deltaSeconds: number) { this.s.adjustCurrentBegin(deltaSeconds); }
  adjustCurrentEnd(deltaSeconds: number, options?: { previewMs?: number }) { this.s.adjustCurrentEnd(deltaSeconds, options); }
  bumpBegin(deltaSeconds: number) { this.s.bumpBegin(deltaSeconds); }
  bumpEnd(deltaSeconds: number) { this.s.bumpEnd(deltaSeconds); }

  // 只读选择器
  getFocusedSentencePublic() { return this.s.getFocusedSentencePublic(); }
  getFocusedIndex() { return this.s.getFocusedIndex(); }
  getSentenceCount() { return this.s.getSentenceCount(); }
  isAtFirstSentence() { return this.s.isAtFirstSentence(); }
  isAtLastSentence() { return this.s.isAtLastSentence(); }
}

// 单例导出：组件与业务模块统一从这里调用动作
export const playerActions = new PlayerActions();
