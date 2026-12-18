import React, { useState, useCallback } from 'react';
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
  ThumbsDown,
} from 'lucide-react';
import SubtitleList from './SubtitleList';
import VideoPlayerShortcut from './VideoPlayerShortcut';
import type { VideoClip } from '../types';
import type { WordItem } from './WordSidebar';
import { Button } from '@/fronted/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import PlayerEngine from '@/fronted/features/player/components/PlayerEngine';
import TranslatableLine from '@/fronted/features/player/components/translatable-line/translatable-line';
import { playWord, getTtsUrl, playAudioUrl } from '@/fronted/infrastructure/audio/AudioPlayer';
import { useClipPlayerSync } from '@/fronted/features/video-learning/hooks/useClipPlayerSync';
import { cn } from '@/fronted/lib/utils';

/**
 * 词汇工坊右侧主学习舞台参数。
 */
export interface VideoPlayerPaneProps {
  /** 当前选中待播放的学习片段。 */
  clip: VideoClip | null;
  /** 正在确定首个片段时保持播放控制挂载，避免丢失切词时的播放意图。 */
  waitingForClip: boolean;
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
 * - 顶部展示单词头卡（发音、释义、编辑与已掌握开关）；
 * - 左侧为极简 16:9 视频画面（点击画面播放/暂停，无进度条与冗余按钮）；
 * - 右侧始终展示完整上下文双语字幕流，默认聚焦目标句并处于单句循环模式；
 *   鼠标点击任意非目标句后自动退出单句循环进入整段循环，点击目标句或状态胶囊即可回归单句循环。
 */
export default function VideoPlayerPane({
  clip,
  waitingForClip,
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
  const [wordSpeaking, setWordSpeaking] = useState(false);

  const {
    playing,
    singleRepeat,
    activeLineIndex,
    togglePlay,
    handlePlayerReady,
    handlePlayerEnded,
    handlePickLine,
    handleToggleLoopMode,
    handlePlayPauseShortcut,
    handlePrevSentenceShortcut,
    handleNextSentenceShortcut,
    handleRepeatSentenceShortcut,
    handlePassThroughShortcut,
    getSentenceForLine,
  } = useClipPlayerSync({
    clip,
    lineIdx,
    onLineIdxChange,
    forcePlayKey,
    onUserPlayStateChange,
  });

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

  // 主播放器同款 Emerald 生词高亮，替代偏浅的黄色高亮以保证浅深色模式下清晰可读
  const vocabHighlightClass =
    'text-emerald-700 dark:text-emerald-400 font-semibold bg-emerald-500/12 dark:bg-emerald-400/15 rounded px-1 underline decoration-emerald-600/50 dark:decoration-emerald-400/50 underline-offset-[0.22em] transition-colors';

  const wordHoverClass = 'hover:bg-muted rounded px-0.5 transition-colors';

  /**
   * 渲染顶部单词头卡（单词、发音、编辑、释义与已掌握开关）。
   */
  const renderHeaderBar = () => (
    <TooltipProvider delayDuration={300}>
      <div className="flex flex-wrap items-start justify-between gap-4 shrink-0">
        {selectedWord ? (
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h2 className="text-[clamp(26px,2.3vw,38px)] font-semibold tracking-tight text-foreground leading-tight break-all mr-1">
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

            {/* 预留两行释义，切词或刷新释义时保持视频和字幕的位置。 */}
            <p className="min-h-[2lh] text-[15px] text-foreground/75 leading-relaxed line-clamp-2">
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
                    className="px-2 py-0.5 rounded-md text-xs font-medium bg-primary/20 text-foreground hover:bg-primary/35 transition-colors cursor-pointer"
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

  if (waitingForClip) {
    return (
      <div className="h-full flex flex-col gap-4 min-h-0">
        {selectedWord && renderHeaderBar()}
        <div className="flex flex-1 items-center justify-center" role="status" aria-label={tCommon('loading')}>
          <Loader2 className="size-5 text-muted-foreground motion-safe:animate-spin" />
        </div>
      </div>
    );
  }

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

      {/* 宽屏并排显示视频和字幕，窄屏上下排列 */}
      <div className="studio-media">
        {/* 左列：纯净视频画面（点击画面播放/暂停）+ 极简来源文件名 */}
        <div className="studio-video-column">
          <div className="studio-video-frame">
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
                  <span className="w-12 h-12 rounded-full bg-black/60 text-white flex items-center justify-center shadow-md group-hover:scale-105 transition-transform">
                    <Play className="w-5 h-5 fill-current translate-x-0.5" />
                  </span>
                )}
              </button>
            </div>
          </div>

          <div className="w-full px-1 text-xs text-muted-foreground truncate" title={clip.videoName}>
            {tPages('vocabularyStudio.stage.sourceFile', { name: videoTitle })}
          </div>
        </div>

        {/* 右列：静态清爽上下文双语字幕列表 */}
        <div className="min-w-0 min-h-0 flex flex-col gap-2">
          <TooltipProvider delayDuration={300}>
            <div className="flex items-center justify-between gap-2 px-1 shrink-0">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={handleToggleLoopMode}
                    className={cn(
                      'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer',
                      singleRepeat
                        ? 'bg-primary/25 text-foreground hover:bg-primary/40'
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
                <span className="text-xs text-muted-foreground">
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
              renderInteractiveLine={(_line, idx, isTargetLine, isActive) => {
                const sentence = getSentenceForLine(idx);
                if (!sentence) return null;
                return (
                  <TranslatableLine
                    sentence={sentence}
                    show={true}
                    className={cn(
                      'w-full max-w-full p-0 text-left leading-relaxed break-words whitespace-normal',
                      isTargetLine
                        ? 'text-[17px] font-semibold text-foreground'
                        : isActive
                          ? 'text-[15px] font-normal text-foreground'
                          : 'text-[15px] font-normal text-foreground/70'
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
          onPassThroughNextSentence={handlePassThroughShortcut}
        />
      )}
    </div>
  );
}
