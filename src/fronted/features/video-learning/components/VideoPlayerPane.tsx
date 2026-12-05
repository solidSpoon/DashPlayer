import React, { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Archive,
  Volume2,
  Loader2,
  Pencil,
  Play,
  Repeat,
  Shuffle,
  Film,
  ThumbsDown
} from 'lucide-react';
import UrlUtil from '@/common/utils/UrlUtil';
import SubtitleList from './SubtitleList';
import VideoPlayerShortcut from './VideoPlayerShortcut';
import type { VideoClip } from '../types';
import type { WordItem } from './WordSidebar';
import { AspectRatio } from '@/fronted/components/ui/aspect-ratio';
import { Button } from '@/fronted/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import PlayerEngine from '@/fronted/features/player/components/PlayerEngine';
import { playerActions } from '@/fronted/features/player/components/PlayerActions';
import { usePlayerState } from '@/fronted/features/player/playerState';
import { usePlayer } from '@/fronted/features/player/playerStore';
import { clipLinesToSentences } from '@/common/utils/subtitle';
import { useVocabularyState } from '@/fronted/features/player/vocabularyStore';
import type { Sentence } from '@/common/types/SentenceC';
import type { SentenceStruct } from '@/common/types/SentenceStruct';
import { videoLearningApi } from '@/fronted/features/video-learning/videoLearningApi';
import { playerApi } from '@/fronted/features/player/playerApi';
import type { ClipVocabularyEntry } from '@/common/types/vo/VideoLearningClipVO';
import TranslatableLine from '@/fronted/features/player/components/translatable-line/translatable-line';
import { playWord, getTtsUrl, playAudioUrl } from '@/fronted/infrastructure/audio/AudioPlayer';
import { cn } from '@/fronted/lib/utils';

/**
 * 词汇工坊右侧主学习舞台参数。
 */
export interface VideoPlayerPaneProps {
  /** 当前选中待播放的学习片段。 */
  clip: VideoClip | null;
  /** 当前选中的学习单词；为空表示处于“全部片段”浏览态。 */
  selectedWord: WordItem | null;
  /** 当前激活的字幕行下标。 */
  lineIdx: number;
  /** 切换字幕行下标。 */
  onLineIdxChange: (idx: number) => void;
  /** 在“全部片段”模式下点击片段关联词芯片时的回调。 */
  onSelectVocabularyWord?: (word: string) => void;
  /** 请求编辑当前单词。 */
  onEditWord?: (word: WordItem) => void;
  /** 切换当前单词的“已掌握”状态。 */
  onToggleMastered?: (word: WordItem, mastered: boolean) => void;
  /** 是否正在提交掌握状态变更。 */
  togglingMastered?: boolean;
  /** 切换当前视频片段的“不喜欢”状态。 */
  onToggleDislikeClip?: (clip: VideoClip) => void;
  /** 是否正在提交“不喜欢”变更。 */
  dislikingClip?: boolean;
  /** 随机漫游到其他有片段的单词。 */
  onWander?: () => void;
  /** 是否存在可漫游的有片段单词。 */
  canWander?: boolean;
  /** 每次显式要求自动起播时递增的令牌。 */
  forcePlayKey?: number;
  /** 是否启用播放快捷键（编辑弹窗打开时暂停监听）。 */
  shortcutsEnabled?: boolean;
  /** 用户点击视频画面切换播放/暂停时的意图同步回调。 */
  onUserPlayStateChange?: (playing: boolean) => void;
}

/**
 * 词汇工坊主学习舞台。
 *
 * 行为说明：
 * - 顶部展示单词头卡（发音、释义与编辑）以及译文/挖空两个轻量开关；
 * - 左侧为极简 16:9 视频画面（点击画面播放/暂停，无进度条与冗余按钮）；
 * - 右侧始终展示完整上下文双语字幕流，默认聚焦目标句并处于单句循环模式；
 *   鼠标点击任意非目标句后自动退出单句循环进入整段循环，点击目标句或状态胶囊即可回归单句循环。
 */
export default function VideoPlayerPane({
  clip,
  selectedWord,
  lineIdx,
  onLineIdxChange,
  onSelectVocabularyWord,
  onEditWord,
  onToggleMastered,
  togglingMastered = false,
  onToggleDislikeClip,
  dislikingClip = false,
  onWander,
  canWander = false,
  forcePlayKey,
  shortcutsEnabled = true,
  onUserPlayStateChange,
}: VideoPlayerPaneProps) {
  const { t: tPages } = useTranslation('pages');
  const { t: tCommon } = useTranslation('common');

  const playing = usePlayerState((s) => s.playing);
  const currentSentence = usePlayerState((s) => s.currentSentence);
  const sentences = usePlayerState((s) => s.sentences);
  const singleRepeat = usePlayerState((s) => s.singleRepeat);

  const play = usePlayerState((s) => s.play);
  const pause = usePlayerState((s) => s.pause);
  const togglePlay = usePlayerState((s) => s.togglePlay);
  const seekToTarget = usePlayerState((s) => s.seekToTarget);
  const setAutoPause = usePlayerState((s) => s.setAutoPause);
  const setSingleRepeat = usePlayerState((s) => s.setSingleRepeat);
  const setSource = usePlayerState((s) => s.setSource);
  const loadSubtitles = usePlayerState((s) => s.loadSubtitles);
  const clearSubtitles = usePlayerState((s) => s.clearSubtitles);
  const repeatCurrent = usePlayerState((s) => s.repeatCurrent);

  const setVocabularyWords = useVocabularyState((s) => s.setVocabularyWords);
  const setVocabularyForms = useVocabularyState((s) => s.setVocabularyForms);
  const clearVocabularyWords = useVocabularyState((s) => s.clearVocabularyWords);

  const [wordSpeaking, setWordSpeaking] = useState(false);
  const [structsByClipKey, setStructsByClipKey] = useState<Record<string, SentenceStruct[]>>({});
  const [resolvedVocabByClipKey, setResolvedVocabByClipKey] = useState<Record<string, ClipVocabularyEntry[]>>({});

  const playerReadyRef = useRef(false);
  const loadedSrcRef = useRef<string | null>(null);
  const pendingTargetRef = useRef<{ sentence: Sentence; time: number } | null>(null);
  const pendingHighlightRef = useRef<{ fileHash?: string; index: number } | null>(null);
  const autoPlayRef = useRef(false);
  const lastForcePlayKeyRef = useRef(forcePlayKey);
  const lineIdxRef = useRef(lineIdx);
  const structsCacheRef = useRef<Record<string, SentenceStruct[]>>({});
  const resolvedVocabularyCacheRef = useRef<Record<string, ClipVocabularyEntry[]>>({});
  const initialModesRef = useRef<{ singleRepeat: boolean; autoPause: boolean } | null>(null);

  useEffect(() => {
    lineIdxRef.current = lineIdx;
  }, [lineIdx]);

  const currentSentenceRef = useRef<Sentence | null>(currentSentence);
  useEffect(() => {
    currentSentenceRef.current = currentSentence;
  }, [currentSentence]);

  const activeClipStructs = clip ? (structsByClipKey[clip.key] ?? null) : null;

  // 进入工坊时保存主播放器的循环偏好，离开时还原并释放媒体资源
  useEffect(() => {
    const initial = usePlayer.getState();
    initialModesRef.current = {
      singleRepeat: initial.singleRepeat,
      autoPause: initial.autoPause,
    };

    return () => {
      setSource(null);
      clearSubtitles();
      clearVocabularyWords();
      if (initialModesRef.current) {
        setSingleRepeat(initialModesRef.current.singleRepeat);
        setAutoPause(initialModesRef.current.autoPause);
      }
    };
  }, [setSource, clearSubtitles, clearVocabularyWords, setSingleRepeat, setAutoPause]);

  const queuePendingTarget = useCallback((sentence: Sentence | null | undefined) => {
    if (!sentence) {
      pendingTargetRef.current = null;
      pendingHighlightRef.current = null;
      return;
    }
    pendingTargetRef.current = { sentence, time: sentence.start };
    pendingHighlightRef.current = {
      fileHash: sentence.fileHash,
      index: sentence.index
    };
  }, []);

  const applyPendingTarget = useCallback(() => {
    if (!pendingTargetRef.current) {
      return;
    }
    const target = pendingTargetRef.current;
    pendingHighlightRef.current = {
      fileHash: target.sentence.fileHash,
      index: target.sentence.index
    };
    seekToTarget({ time: target.time, target: target.sentence, play: false });
    pendingTargetRef.current = null;
  }, [seekToTarget]);

  const handlePlayerReady = useCallback(() => {
    playerReadyRef.current = true;
    applyPendingTarget();
    if (autoPlayRef.current) {
      play();
      autoPlayRef.current = false;
    }
  }, [applyPendingTarget, play]);

  // 当片段或强制起播令牌变化时，加载媒体源并默认切回目标句单句循环
  useEffect(() => {
    if (clip) {
      const videoUrl = clip.videoPath ? UrlUtil.toUrl(clip.videoPath) : '';
      const isSameSource = loadedSrcRef.current === videoUrl && playerReadyRef.current;
      loadedSrcRef.current = videoUrl;
      setSource(videoUrl);
      setAutoPause(false);
      setSingleRepeat(true);

      const cachedStructs = structsCacheRef.current[clip.key] ?? null;
      const sentencesConverted = clipLinesToSentences(
        clip.clipContent,
        clip.videoPath,
        clip.key,
        cachedStructs ?? undefined
      );
      loadSubtitles(sentencesConverted);

      const shouldAutoPlay = forcePlayKey !== undefined && forcePlayKey !== lastForcePlayKeyRef.current;
      lastForcePlayKeyRef.current = forcePlayKey;

      const desiredIndex = lineIdxRef.current ?? -1;
      let targetSentence: Sentence | null = null;
      if (desiredIndex >= 0 && desiredIndex < sentencesConverted.length) {
        targetSentence = sentencesConverted[desiredIndex];
      } else if (sentencesConverted.length > 0) {
        targetSentence = sentencesConverted[0];
        if (desiredIndex !== 0) {
          onLineIdxChange(0);
        }
      }

      if (isSameSource && targetSentence) {
        pendingTargetRef.current = null;
        pendingHighlightRef.current = {
          fileHash: targetSentence.fileHash,
          index: targetSentence.index,
        };
        seekToTarget({ time: targetSentence.start, target: targetSentence, play: shouldAutoPlay });
      } else {
        playerReadyRef.current = false;
        autoPlayRef.current = shouldAutoPlay;
        if (!shouldAutoPlay) {
          pause();
        }
        queuePendingTarget(targetSentence);
      }

      if (!cachedStructs && clip.clipContent.length > 0) {
        const clipKey = clip.key;
        let disposed = false;
        playerApi.parseTextStructs(clip.clipContent.map((line) => line.contentEn))
          .then((structs) => {
            structsCacheRef.current[clipKey] = structs;
            if (!disposed) {
              setStructsByClipKey((prev) => ({ ...prev, [clipKey]: structs }));
            }
          })
          .catch(() => {
            // 句法结构解析失败时保留纯文本渲染，不阻断播放。
          });
        return () => {
          disposed = true;
        };
      }
    } else {
      loadedSrcRef.current = null;
      setSource(null);
      clearSubtitles();
      queuePendingTarget(null);
      playerReadyRef.current = false;
      autoPlayRef.current = false;
    }
  }, [
    clip,
    forcePlayKey,
    setSource,
    setAutoPause,
    setSingleRepeat,
    loadSubtitles,
    clearSubtitles,
    onLineIdxChange,
    queuePendingTarget,
    seekToTarget,
    pause
  ]);

  // 解析并缓存当前片段的完整词形映射（用于高光与挖空匹配）
  useEffect(() => {
    if (!clip) {
      return;
    }

    const baseVocabularyEntries = clip.vocabulary ?? [];
    const normalizedWords = baseVocabularyEntries
      .map((entry) => entry.word?.toLowerCase().trim())
      .filter((word): word is string => !!word);
    if (normalizedWords.length === 0 || resolvedVocabularyCacheRef.current[clip.key]) {
      return;
    }

    const clipKey = clip.key;
    let disposed = false;
    videoLearningApi.resolveClipVocabulary(clip.clipContent, normalizedWords)
      .then((result) => {
        if (!result.success || disposed) {
          return;
        }
        resolvedVocabularyCacheRef.current[clipKey] = result.data;
        setResolvedVocabByClipKey((prev) => ({ ...prev, [clipKey]: result.data }));
      })
      .catch(() => {
        // 保持基础词高亮即可，失败时不覆盖已有数据。
      });

    return () => {
      disposed = true;
    };
  }, [clip]);

  // 同步当前片段完整词汇高亮表
  useEffect(() => {
    if (!clip) {
      clearVocabularyWords();
      return;
    }

    const entries = resolvedVocabByClipKey[clip.key] ?? (clip.vocabulary ?? []);
    const baseWords: string[] = [];
    const formMap: Record<string, string> = {};
    entries.forEach((entry) => {
      const word = entry.word?.toLowerCase().trim();
      if (!word) return;
      if (!baseWords.includes(word)) {
        baseWords.push(word);
      }
      (entry.matchedForms || []).forEach((form) => {
        const normalizedForm = form?.toLowerCase().trim();
        if (normalizedForm) {
          formMap[normalizedForm] = word;
        }
      });
    });

    setVocabularyWords(baseWords);
    setVocabularyForms(formMap);
  }, [clip, resolvedVocabByClipKey, setVocabularyWords, setVocabularyForms, clearVocabularyWords]);

  // 外部 lineIdx 变化时同步到播放器 seek
  useEffect(() => {
    if (!clip || lineIdx < 0 || sentences.length === 0) {
      return;
    }

    if (lineIdx >= sentences.length) {
      const safeIndex = sentences.length - 1;
      if (safeIndex >= 0) {
        onLineIdxChange(safeIndex);
      }
      return;
    }

    const targetSentence = sentences[lineIdx];
    if (!targetSentence) {
      return;
    }

    const current = currentSentenceRef.current;
    const isSameSentence =
      current &&
      current.index === targetSentence.index &&
      current.fileHash === targetSentence.fileHash;

    if (isSameSentence) {
      return;
    }

    if (!playerReadyRef.current) {
      queuePendingTarget(targetSentence);
      return;
    }

    pendingHighlightRef.current = {
      fileHash: targetSentence.fileHash,
      index: targetSentence.index
    };
    seekToTarget({ time: targetSentence.start, target: targetSentence });
  }, [clip, lineIdx, sentences, onLineIdxChange, queuePendingTarget, seekToTarget]);

  // 播放器自然推进导致 currentSentence 变化时回写 lineIdx
  useEffect(() => {
    if (currentSentence && sentences.length > 0) {
      const pendingGuard = pendingHighlightRef.current;
      if (pendingGuard) {
        const matchesTarget =
          pendingGuard.index === currentSentence.index &&
          pendingGuard.fileHash === currentSentence.fileHash;
        if (!matchesTarget) {
          return;
        }
        pendingHighlightRef.current = null;
      }

      const currentIndex = sentences.findIndex((s) =>
        s.index === currentSentence.index && s.fileHash === currentSentence.fileHash
      );
      if (currentIndex !== lineIdx && currentIndex >= 0) {
        onLineIdxChange(currentIndex);
      }
    }
  }, [currentSentence, sentences, lineIdx, onLineIdxChange]);

  const mainSentenceIndex = useMemo(() => {
    if (!clip || clip.clipContent.length === 0) return 0;
    const idx = clip.clipContent.findIndex((line) => line.isClip);
    return idx >= 0 ? idx : 0;
  }, [clip]);

  /**
   * 跳转到指定字幕行并设定循环模式。
   *
   * @param idx 目标字幕行下标。
   * @param singleLineLoop true 为单句循环，false 为整段循环。
   */
  const jumpToLine = useCallback((idx: number, singleLineLoop: boolean) => {
    const targetSentence = sentences[idx];
    if (!targetSentence) return;

    setSingleRepeat(singleLineLoop);
    pendingHighlightRef.current = {
      fileHash: targetSentence.fileHash,
      index: targetSentence.index,
    };
    onUserPlayStateChange?.(true);
    seekToTarget({ time: targetSentence.start, target: targetSentence, play: true });
    onLineIdxChange(idx);
  }, [sentences, setSingleRepeat, onUserPlayStateChange, seekToTarget, onLineIdxChange]);

  /**
   * 播放鼠标选中的字幕行。
   *
   * 行为说明：
   * - 点击目标句时保持/回归单句循环模式；
   * - 点击非目标上下文句时退出单句循环，进入当前视频整段循环模式。
   *
   * @param idx 被点击的字幕行下标。
   */
  const handlePickLine = useCallback((idx: number) => {
    jumpToLine(idx, idx === mainSentenceIndex);
  }, [jumpToLine, mainSentenceIndex]);

  /**
   * 点击状态胶囊在单句循环与整段循环之间切换。
   */
  const handleToggleLoopMode = useCallback(() => {
    if (singleRepeat) {
      setSingleRepeat(false);
      if (!playing) {
        onUserPlayStateChange?.(true);
        play();
      }
      return;
    }
    handlePickLine(mainSentenceIndex);
  }, [singleRepeat, setSingleRepeat, playing, onUserPlayStateChange, play, handlePickLine, mainSentenceIndex]);

  /**
   * 快捷键上一句：自动退出单句循环进入整段循环并在当前片段内循环切句。
   */
  const handlePrevSentenceShortcut = useCallback(() => {
    if (sentences.length === 0) return;
    const currentIdx = Math.max(0, Math.min(lineIdxRef.current, sentences.length - 1));
    const targetIdx = currentIdx > 0 ? currentIdx - 1 : sentences.length - 1;
    jumpToLine(targetIdx, false);
  }, [sentences.length, jumpToLine]);

  /**
   * 快捷键下一句：自动退出单句循环进入整段循环并在当前片段内循环切句。
   */
  const handleNextSentenceShortcut = useCallback(() => {
    if (sentences.length === 0) return;
    const currentIdx = Math.max(0, Math.min(lineIdxRef.current, sentences.length - 1));
    const targetIdx = currentIdx < sentences.length - 1 ? currentIdx + 1 : 0;
    jumpToLine(targetIdx, false);
  }, [sentences.length, jumpToLine]);

  /**
   * 快捷键播放/暂停：同步用户播放意图，供后续切词沿用。
   */
  const handlePlayPauseShortcut = useCallback(() => {
    const nextPlaying = !usePlayer.getState().playing;
    onUserPlayStateChange?.(nextPlaying);
    togglePlay();
  }, [onUserPlayStateChange, togglePlay]);

  /**
   * 快捷键重播当前句：保持当前循环模式并从头播放本句。
   */
  const handleRepeatSentenceShortcut = useCallback(() => {
    onUserPlayStateChange?.(true);
    repeatCurrent({ loop: false });
  }, [onUserPlayStateChange, repeatCurrent]);

  /**
   * 视频播完末尾时的循环处理：单句模式重播当前句，整段模式回到首句循环当前片段。
   */
  const handlePlayerEnded = useCallback(() => {
    if (usePlayer.getState().singleRepeat) {
      repeatCurrent({ loop: true });
      return;
    }
    const first = sentences[0];
    if (!first) return;
    pendingHighlightRef.current = {
      fileHash: first.fileHash,
      index: first.index,
    };
    seekToTarget({ time: first.start, target: first, play: true });
    onLineIdxChange(0);
  }, [repeatCurrent, sentences, seekToTarget, onLineIdxChange]);

  /**
   * 播放当前选中单词的发音。
   */
  const handleSpeakWord = useCallback(async () => {
    if (!selectedWord || wordSpeaking) return;
    setWordSpeaking(true);
    try {
      const ttsUrl = await getTtsUrl(selectedWord.word);
      if (ttsUrl) {
        await playAudioUrl(ttsUrl);
      } else {
        await playWord(selectedWord.word);
      }
    } catch {
      // 发音失败时不打断浏览。
    } finally {
      setWordSpeaking(false);
    }
  }, [selectedWord, wordSpeaking]);

  const initialIndex = currentSentence && sentences.length > 0
    ? sentences.findIndex((s) => s.index === currentSentence.index && s.fileHash === currentSentence.fileHash)
    : lineIdx >= 0 ? lineIdx : 0;
  const activeLineIndex = Math.max(0, lineIdx >= 0 ? lineIdx : initialIndex);

  /**
   * 构造指定字幕行对应的 Sentence（附带句法分词结构，用于交互式查词）。
   *
   * @param idx 字幕行下标。
   * @returns 可传入 TranslatableLine 的句子对象。
   */
  const getSentenceForLine = useCallback((idx: number): Sentence | null => {
    if (!clip) return null;
    const line = clip.clipContent[idx];
    if (!line) return null;
    const baseSentence = sentences[idx]
      ?? clipLinesToSentences([line], clip.videoPath, clip.key)[0];
    const parsedStruct = activeClipStructs?.[idx];
    return parsedStruct ? { ...baseSentence, struct: parsedStruct } : baseSentence;
  }, [clip, sentences, activeClipStructs]);

  // 主播放器同款 Emerald 生词高亮，替代偏浅的黄色高亮以保证浅深色模式下清晰可读
  const vocabHighlightClass =
    'text-emerald-700 dark:text-emerald-400 font-semibold bg-emerald-500/12 dark:bg-emerald-400/15 rounded px-1 underline decoration-emerald-600/50 dark:decoration-emerald-400/50 underline-offset-[0.22em] transition-colors';

  const wordHoverClass = 'hover:bg-muted rounded px-0.5 transition-colors';

  /**
   * 渲染顶部单词头卡（单词、发音、编辑、释义与已掌握开关）。
   */
  const renderHeaderBar = () => (
    <TooltipProvider delayDuration={300}>
      <div className="flex flex-wrap items-start justify-between gap-4 pb-3.5 border-b border-border/40 shrink-0">
        {selectedWord ? (
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h2 className="text-2xl font-bold tracking-tight text-foreground leading-none mr-0.5">
                {selectedWord.word}
              </h2>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 rounded-lg text-muted-foreground hover:text-primary"
                    onClick={handleSpeakWord}
                    disabled={wordSpeaking}
                    aria-label={tPages('vocabularyStudio.stage.pronounce')}
                  >
                    {wordSpeaking
                      ? <Loader2 className="w-4 h-4 animate-spin" />
                      : <Volume2 className="w-4 h-4" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{tPages('vocabularyStudio.stage.pronounce')}</TooltipContent>
              </Tooltip>

              {onEditWord && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground"
                      onClick={() => onEditWord(selectedWord)}
                      aria-label={tCommon('editWord')}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{tCommon('editWord')}</TooltipContent>
                </Tooltip>
              )}

              {onToggleMastered && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={togglingMastered}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onToggleMastered(selectedWord, !selectedWord.mastered);
                      }}
                      aria-label={
                        selectedWord.mastered
                          ? tPages('vocabularyStudio.stage.masteredBadge')
                          : tPages('vocabularyStudio.stage.markMastered')
                      }
                      className={cn(
                        'h-7 w-7 rounded-lg transition-colors',
                        selectedWord.mastered
                          ? 'text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {togglingMastered
                        ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        : <Archive className="w-3.5 h-3.5" />}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {selectedWord.mastered
                      ? tPages('vocabularyStudio.stage.unmarkMasteredHint')
                      : tPages('vocabularyStudio.stage.markMasteredHint')}
                  </TooltipContent>
                </Tooltip>
              )}
            </div>

            <p className="text-sm text-muted-foreground leading-relaxed line-clamp-2">
              {selectedWord.translate || tCommon('noDefinition')}
            </p>
          </div>
        ) : (
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="text-base font-semibold tracking-tight text-foreground">
              {tPages('vocabularyStudio.stage.allClipsTitle')}
            </div>
            {clip && clip.vocabulary.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {clip.vocabulary.map((entry) => (
                  <button
                    key={entry.word}
                    type="button"
                    onClick={() => onSelectVocabularyWord?.(entry.word)}
                    className="px-2 py-0.5 rounded-md text-xs font-medium bg-primary/10 text-primary hover:bg-primary/20 transition-colors cursor-pointer"
                  >
                    {entry.word}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </TooltipProvider>
  );

  // 选中了单词但该单词还没有任何视频片段
  if (!clip) {
    return (
      <div className="h-full flex flex-col min-h-0">
        {selectedWord && renderHeaderBar()}
        <div className="flex-1 min-h-0 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-dashed border-border/60 bg-muted/15 p-8 flex flex-col items-center text-center gap-3">
            <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center text-muted-foreground">
              <Film className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-foreground">
                {selectedWord
                  ? tPages('vocabularyStudio.stage.wordEmptyTitle', { word: selectedWord.word })
                  : tPages('vocabularyStudio.empty.title')}
              </h3>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {tPages('vocabularyStudio.stage.wordEmptyDesc')}
              </p>
            </div>
            {canWander && onWander && (
              <Button type="button" variant="outline" size="sm" className="h-8 text-xs gap-1.5 mt-1" onClick={onWander}>
                <Shuffle className="w-3.5 h-3.5" />
                {tPages('vocabularyStudio.wanderWithClips')}
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const videoTitle = clip.videoName.split(/[\\/]/).pop() || clip.videoName;

  return (
    <div className="h-full flex flex-col gap-4 min-h-0">
      {renderHeaderBar()}

      {/* 主学习舞台：左侧纯净 16:9 画面，右侧始终展示完整上下文双语字幕流 */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1.2fr)_minmax(300px,1fr)] gap-5 items-stretch">
        {/* 左列：纯净视频画面（点击画面播放/暂停）+ 极简来源文件名 */}
        <div className="flex flex-col justify-center min-w-0 min-h-0 gap-2">
          <AspectRatio ratio={16 / 9} className="w-full max-h-full">
            <div className="relative w-full h-full rounded-xl overflow-hidden bg-black shadow-sm border border-black/10 group">
              <PlayerEngine
                width="100%"
                height="100%"
                onReady={handlePlayerReady}
                onEnded={handlePlayerEnded}
              />
              <button
                type="button"
                onClick={(e) => {
                  const nextPlaying = !playing;
                  onUserPlayStateChange?.(nextPlaying);
                  e.currentTarget.blur();
                  togglePlay();
                }}
                aria-label={tPages('vocabularyStudio.stage.togglePlayVideo')}
                className={cn(
                  'absolute inset-0 w-full h-full flex items-center justify-center cursor-pointer transition-opacity focus:outline-none',
                  playing ? 'bg-transparent opacity-0' : 'bg-black/15 opacity-100'
                )}
              >
                {!playing && (
                  <span className="w-12 h-12 rounded-full bg-black/55 backdrop-blur-xs text-white flex items-center justify-center shadow-md group-hover:scale-105 transition-transform">
                    <Play className="w-5 h-5 fill-current translate-x-0.5" />
                  </span>
                )}
              </button>
            </div>
          </AspectRatio>

          <div className="px-1 text-[11px] text-muted-foreground/75 truncate" title={clip.videoName}>
            {tPages('vocabularyStudio.stage.sourceFile', { name: videoTitle })}
          </div>
        </div>

        {/* 右列：静态清爽上下文双语字幕列表 */}
        <div className="flex-1 min-h-0 flex flex-col rounded-xl bg-muted/20 border border-border/50 px-3.5 py-3 gap-2">
          <TooltipProvider delayDuration={300}>
            <div className="flex items-center justify-between gap-2 px-1 shrink-0">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={handleToggleLoopMode}
                    className={cn(
                      'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer',
                      singleRepeat
                        ? 'bg-primary/10 text-primary hover:bg-primary/15'
                        : 'bg-muted text-muted-foreground hover:text-foreground hover:bg-muted/80'
                    )}
                  >
                    <Repeat className="w-3 h-3" />
                    <span>
                      {singleRepeat
                        ? tPages('vocabularyStudio.stage.sentenceLoop')
                        : tPages('vocabularyStudio.stage.clipLoop')}
                    </span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {singleRepeat
                    ? tPages('vocabularyStudio.stage.sentenceLoopHint')
                    : tPages('vocabularyStudio.stage.clipLoopHint')}
                </TooltipContent>
              </Tooltip>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-muted-foreground/70">
                  {tPages('vocabularyStudio.stage.clickLineHint')}
                </span>
                {clip.sourceType !== 'local' && onToggleDislikeClip && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={dislikingClip}
                        onClick={(e) => {
                          e.currentTarget.blur();
                          onToggleDislikeClip(clip);
                        }}
                        aria-label={
                          clip.disliked
                            ? tPages('vocabularyStudio.stage.undoDislikeClip')
                            : tPages('vocabularyStudio.stage.dislikeClip')
                        }
                        className={cn(
                          'h-6 w-6 rounded-md transition-colors',
                          clip.disliked
                            ? 'text-amber-600/85 dark:text-amber-400/85 hover:text-amber-700'
                            : 'text-muted-foreground/45 hover:text-foreground'
                        )}
                      >
                        <ThumbsDown className="w-3.5 h-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {clip.disliked
                        ? tPages('vocabularyStudio.stage.undoDislikeClip')
                        : tPages('vocabularyStudio.stage.dislikeClip')}
                    </TooltipContent>
                  </Tooltip>
                )}
              </div>
            </div>
          </TooltipProvider>

          <div className="flex-1 min-h-0">
            <SubtitleList
              clipKey={clip.key}
              lines={clip.clipContent}
              activeIndex={activeLineIndex}
              renderInteractiveLine={(_line, idx, isTargetLine) => {
                const sentence = getSentenceForLine(idx);
                if (!sentence) return null;
                return (
                  <TranslatableLine
                    sentence={sentence}
                    show={true}
                    className={cn(
                      'w-full max-w-full p-0 text-left leading-relaxed break-words whitespace-normal',
                      isTargetLine
                        ? 'text-base sm:text-[17px] font-semibold text-foreground'
                        : 'text-sm font-medium text-foreground'
                    )}
                    wordClassNames={{
                      hover: wordHoverClass,
                      vocab: vocabHighlightClass,
                    }}
                  />
                );
              }}
              onPickLine={handlePickLine}
            />
          </div>
        </div>
      </div>

      {shortcutsEnabled && (
        <VideoPlayerShortcut
          onPlayPause={handlePlayPauseShortcut}
          onPrevSentence={handlePrevSentenceShortcut}
          onNextSentence={handleNextSentenceShortcut}
          onRepeatSentence={handleRepeatSentenceShortcut}
          onChangeSingleRepeat={handleToggleLoopMode}
          onChangeAutoPause={() => {}}
          onPassThroughNextSentence={() => {
            playerActions.toggleLoopPassThrough();
          }}
        />
      )}
    </div>
  );
}
