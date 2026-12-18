import useFavouriteClip from '@/fronted/features/favourite/favouriteStore';
import { useTranslation } from 'react-i18next';
import { usePlayerState } from '@/fronted/features/player/playerState';
import { playerActions } from '@/fronted/features/player/components/PlayerActions';
import PlayerEngine from '@/fronted/features/player/components/PlayerEngine';
import { usePlayer } from '@/fronted/features/player/playerStore';
import { shallow } from 'zustand/shallow';
import React, { useCallback, useEffect, useRef, useState, memo } from 'react';
import { AspectRatio } from '@/fronted/components/ui/aspect-ratio';
import TagSelector from '@/fronted/features/favourite/components/TagSelector';
import FavouriteMainSrt from './FavouriteMainSrt';
import VideoPlayerShortcut from '@/fronted/features/video-learning/components/VideoPlayerShortcut';
import { Button } from '@/fronted/components/ui/button';
import { Play, Pause, RotateCcw, SkipBack, SkipForward } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import { clipLinesToSentences } from '@/common/utils/subtitle';
import type { ClipMeta, OssBaseMeta } from '@/common/types/clipMeta';
import TimeUtil from '@/common/utils/TimeUtil';
import UrlUtil from '@/common/utils/UrlUtil';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import { playerApi } from '@/fronted/features/player/playerApi';

const logger = getRendererLogger('FavouritePlayer');

// 进度条子组件：只订阅 currentTime 和 duration，其他部分不受影响
const FavouriteProgress = memo(function FavouriteProgress() {
  const currentTime = usePlayerState((s) => s.internal.exactPlayTime);
  const duration = usePlayerState((s) => s.duration);

  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;

  return (
    <div className="flex-1 flex items-center gap-2">
      <span className="text-xs text-muted-foreground w-10 text-right">
        {TimeUtil.secondToTimeStrCompact(currentTime)}
      </span>
      <div className="flex-1 relative">
        <div className="absolute inset-0 bg-muted rounded-full h-1.5" />
        <div
          className="absolute inset-y-0 left-0 bg-primary rounded-full h-1.5 transition-all duration-100"
          style={{ width: `${progress}%` }}
        />
      </div>
      <span className="text-xs text-muted-foreground w-10">
        {TimeUtil.secondToTimeStrCompact(duration)}
      </span>
    </div>
  );
});

interface FavouritePlayerProps {
  /** 当前列表展示的收藏片段（已应用筛选条件），用于上下切换片段。 */
  clips: Array<OssBaseMeta & ClipMeta>;
}

/**
 * 收藏片段右侧播放器：承载视频渲染、进度控制、标签管理与单句精读字幕。
 */
const FavouritePlayer = ({ clips }: FavouritePlayerProps) => {
  const { t } = useTranslation('player');
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const loadedKeyRef = useRef<string | null>(null);
  const readyKeyRef = useRef<string | null>(null);
  const pendingBootRef = useRef<{ videoKey: string; time: number; sentenceIndex?: number } | null>(null);

  const playInfo = useFavouriteClip((state) => state.playInfo);
  const setPlayInfo = useFavouriteClip((state) => state.setPlayInfo);
  const ready = playInfo !== null && readyKey === playInfo.video.key;

  // 低频状态：数值/布尔，变化不频繁
  const { playing, autoPause, singleRepeat } = usePlayerState(
    (s) => ({
      playing: s.playing,
      autoPause: s.autoPause,
      singleRepeat: s.singleRepeat
    }),
    shallow
  );

  /**
   * 在当前已加载片段内定位到目标句或目标时间并开始播放。
   */
  const seekAndPlay = useCallback((time: number, sentenceIndex?: number) => {
    const currentSentences = usePlayer.getState().sentences;
    if (typeof sentenceIndex === 'number' && currentSentences[sentenceIndex]) {
      playerActions.gotoSentenceIndex(sentenceIndex);
      logger.debug('Seek within clip by sentence index', { index: sentenceIndex });
      return;
    }
    playerActions.seekTo({ time, play: true });
    logger.debug('Seek within clip by time', { time });
  }, []);

  useEffect(() => {
    if (!playInfo) {
      loadedKeyRef.current = null;
      readyKeyRef.current = null;
      pendingBootRef.current = null;
      playerActions.setSource(null);
      playerActions.clearSubtitles();
      return;
    }

    const { video, time, sentenceIndex } = playInfo;
    const videoUrl = video?.baseDir && video?.clip_file ? UrlUtil.toUrl(video.baseDir, video.clip_file) : '';
    const videoKey = video.key;

    if (loadedKeyRef.current !== videoKey) {
      // 先清掉上一片段的字幕，避免新视频加载期间主字幕区闪现旧句子。
      playerActions.clearSubtitles();
      playerActions.setSource(videoUrl);
      loadedKeyRef.current = videoKey;
      readyKeyRef.current = null;
      pendingBootRef.current = { videoKey, time, sentenceIndex };

      if (video.clip_content) {
        const clipContent = video.clip_content;
        // 先向后端取回句法结构，再加载字幕，使当前句支持单词级词典弹窗与生词高亮。
        playerApi.parseTextStructs(clipContent.map((line) => line.contentEn))
          .then((structs) => {
            // 解析期间可能已切到其它片段，迟到结果不再加载。
            if (loadedKeyRef.current !== videoKey) {
              return;
            }
            const sentencesConv = clipLinesToSentences(clipContent, videoKey, videoKey, structs);
            playerActions.loadSubtitles(sentencesConv);
          })
          .catch((error) => {
            logger.error('failed to parse clip sentence structs', {
              videoKey,
              error: error instanceof Error ? error.message : error
            });
          });
      }
      logger.debug('Loaded new clip', { key: videoKey });
      return;
    }

    if (readyKeyRef.current === videoKey) {
      seekAndPlay(time, sentenceIndex);
    } else {
      pendingBootRef.current = { videoKey, time, sentenceIndex };
    }
  }, [playInfo, seekAndPlay]);

  /**
   * 按偏移量切换到相邻收藏片段（循环边界），并默认定位到目标片段的收藏句。
   */
  const switchClipByOffset = useCallback((offset: -1 | 1) => {
    if (!playInfo || clips.length === 0) return;

    const currentIndex = clips.findIndex((video) => video.key === playInfo.video.key);
    const targetIndex = currentIndex === -1
      ? 0
      : (currentIndex + offset + clips.length) % clips.length;
    const targetVideo = clips[targetIndex];
    const foundIndex = targetVideo.clip_content?.findIndex((line) => line.isClip) ?? -1;
    const mainSentenceIndex = foundIndex >= 0 ? foundIndex : 0;

    setPlayInfo({
      video: targetVideo,
      time: targetVideo.clip_content?.[mainSentenceIndex]?.start ?? 0,
      timeUpdated: Date.now(),
      sentenceIndex: mainSentenceIndex
    });
    logger.debug('Switched favourite clip', { offset, videoKey: targetVideo.key, sentenceIndex: mainSentenceIndex });
  }, [playInfo, clips, setPlayInfo]);

  const goToPreviousVideo = useCallback(() => {
    switchClipByOffset(-1);
  }, [switchClipByOffset]);

  const goToNextVideo = useCallback(() => {
    switchClipByOffset(1);
  }, [switchClipByOffset]);

  // 句子导航处理边界情况
  const handlePrevSentence = useCallback(() => {
    if (playerActions.isAtFirstSentence()) {
      // 第一句再上一句：跳到上个视频
      goToPreviousVideo();
    } else {
      // 否则使用播放器内部逻辑
      playerActions.prevSentence();
    }
  }, [goToPreviousVideo]);

  const handleNextSentence = useCallback(() => {
    if (playerActions.isAtLastSentence()) {
      // 最后一句再下一句：跳到下个视频
      goToNextVideo();
    } else {
      // 否则使用播放器内部逻辑
      playerActions.nextSentence();
    }
  }, [goToNextVideo]);

  const handlePlayerReady = useCallback(() => {
    const currentPlayInfo = useFavouriteClip.getState().playInfo;
    if (!currentPlayInfo) {
      return;
    }
    const videoKey = currentPlayInfo.video.key;
    readyKeyRef.current = videoKey;
    setReadyKey(videoKey);

    const pending = pendingBootRef.current;
    if (pending && pending.videoKey === videoKey) {
      // 只在首次就绪时消费待起播目标，避免后续 canplay 重复触发导致回跳重播。
      pendingBootRef.current = null;
      seekAndPlay(pending.time, pending.sentenceIndex);
    }
  }, [seekAndPlay]);

  const handlePlayerEnded = useCallback(() => {
    logger.debug('Player ended');
  }, []);

  if (!playInfo) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center text-muted-foreground/60 text-sm">
        {t('favouritePlayer.selectClip')}
      </div>
    );
  }

  return (
    <div className="saved-player mx-auto flex flex-col gap-2 select-none" data-preview-playing={playing}>
      {/* 视频主播放窗口 */}
      <AspectRatio ratio={16 / 9} className="w-full">
        <div className="w-full h-full rounded-xl overflow-hidden bg-black shadow-xs">
          <PlayerEngine width="100%" height="100%" onReady={handlePlayerReady} onEnded={handlePlayerEnded} />
        </div>
      </AspectRatio>

      {/* 控制条：极简通透无外线框 */}
      <TooltipProvider delayDuration={300}>
        <div className="flex items-center gap-1.5 px-1 py-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant={playing ? 'secondary' : 'default'}
                size="icon"
                className="h-8 w-8 rounded-lg shrink-0 shadow-2xs"
                onClick={() => playerActions.togglePlay()}
                disabled={!ready}
              >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current ml-0.5" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {playing ? t('favouritePlayer.pause') : t('favouritePlayer.play')}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-lg shrink-0 text-muted-foreground hover:text-foreground"
                onClick={goToPreviousVideo}
                disabled={!ready || clips.length === 0}
              >
                <SkipBack className="w-4 h-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {t('favouritePlayer.prevVideo')}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-lg shrink-0 text-muted-foreground hover:text-foreground"
                onClick={goToNextVideo}
                disabled={!ready || clips.length === 0}
              >
                <SkipForward className="w-4 h-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {t('favouritePlayer.nextVideo')}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-lg shrink-0 text-muted-foreground hover:text-foreground"
                onClick={() => playerActions.repeatCurrent({ loop: false })}
                disabled={!ready}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {t('favouritePlayer.repeatSentence')}
            </TooltipContent>
          </Tooltip>

          <FavouriteProgress />
        </div>
      </TooltipProvider>

      <FavouriteMainSrt />
      <TagSelector />

      <VideoPlayerShortcut
        onPlayPause={() => playerActions.togglePlay()}
        onPrevSentence={handlePrevSentence}
        onNextSentence={handleNextSentence}
        onRepeatSentence={() => playerActions.repeatCurrent({ loop: false })}
        onChangeSingleRepeat={() => playerActions.setSingleRepeat(!singleRepeat)}
        onChangeAutoPause={() => playerActions.setAutoPause(!autoPause)}
      />
    </div>
  );
};

export default FavouritePlayer;
