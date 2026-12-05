import React, { useEffect, useRef } from 'react';
import { Play, Info, ChevronLeft, ChevronRight, ThumbsDown } from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from '@/fronted/components/ui/tooltip';
import { Button } from '@/fronted/components/ui/button';
import ConfirmDeleteButton from '@/fronted/components/shared/common/ConfirmDeleteButton';
import type { VideoClip } from '../types';
import UrlUtil from '@/common/utils/UrlUtil';
import TimeUtil from '@/common/utils/TimeUtil';
import { cn } from '@/fronted/lib/utils';
import { useTranslation } from 'react-i18next';

/**
 * 底部片段胶片条参数。
 */
export interface ClipFilmstripProps {
  /** 当前页的片段列表。 */
  clips: VideoClip[];
  /** 当前正在播放或选中的片段键。 */
  playingKey?: string;
  /** 已生成的片段缩略图映射，键为片段 key。 */
  thumbnails?: Record<string, string>;
  /** 筛选后的片段总数。 */
  totalClips: number;
  /** 每页片段容量，用于准确计算分页区间展示。 */
  pageSize: number;
  /** 当前页码，从 1 开始。 */
  page: number;
  /** 总页数。 */
  totalPages: number;
  /** 是否正在翻页加载。 */
  isPageSwitching?: boolean;
  /** 切换分页回调。 */
  onPageChange: (nextPage: number) => void;
  /** 点击某个片段卡片回调。 */
  onClickClip: (index: number) => void;
  /** 正在执行删除的片段键。 */
  deletingKey?: string | null;
  /** 删除指定下标片段的回调。 */
  onDeleteClip: (index: number) => void;
  /** 正在切换“不喜欢”状态的片段键。 */
  dislikingKey?: string | null;
  /** 切换指定下标片段“不喜欢”状态的回调。 */
  onToggleDislike?: (index: number) => void;
}

/**
 * 解析片段缩略图地址：优先直接复用已落盘的 `clip.thumbnailPath`，
 * 仅排队中本地片段回退到按需生成的临时缩略图缓存。
 *
 * @param clip 视频片段数据。
 * @param thumbnails 排队中片段的缩略图路径缓存映射。
 * @returns 可直接用于图片标签的地址，缺失时返回空字符串。
 */
const resolveThumbnailUrl = (clip: VideoClip, thumbnails?: Record<string, string>): string => {
  const raw = clip.thumbnailPath || thumbnails?.[clip.key];
  if (!raw) return '';
  if (raw.startsWith('file://') || raw.startsWith('data:') || raw.startsWith('http://') || raw.startsWith('https://')) {
    return raw;
  }
  return UrlUtil.toUrl(raw);
};

/**
 * 从完整视频路径中提取可读的文件名。
 *
 * @param videoName 源视频路径或名称。
 * @returns 文件名部分。
 */
const extractVideoTitle = (videoName: string): string => {
  return videoName.split(/[\\/]/).pop() || 'Unknown';
};

/**
 * 词汇工坊底部横向片段胶片条。
 *
 * 行为说明：
 * - 以单行紧凑卡片展示当前词或全部列表的视频来源片段；
 * - 选中片段变化时自动平滑滚动到可见区域；
 * - 支持鼠标滚轮横向浏览与左右快捷滚动，多页时在右侧提供紧凑翻页控制。
 */
export default function ClipFilmstrip({
  clips,
  playingKey,
  thumbnails,
  totalClips,
  pageSize,
  page,
  totalPages,
  isPageSwitching = false,
  onPageChange,
  onClickClip,
  deletingKey,
  onDeleteClip,
  dislikingKey,
  onToggleDislike,
}: ClipFilmstripProps) {
  const { t: tCommon } = useTranslation('common');
  const { t: tPages } = useTranslation('pages');
  const stripRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (!playingKey) return;
    const container = stripRef.current;
    const activeEl = cardRefs.current[playingKey];
    if (!container || !activeEl) return;

    // 边缘预露滚动：点击靠近可视区左右边缘的卡片时，保留约 0.85 张卡片宽度的邻近预露区，方便直接连续点下一个
    const containerRect = container.getBoundingClientRect();
    const cardRect = activeEl.getBoundingClientRect();
    const viewportWidth = containerRect.width;
    const maxScrollLeft = Math.max(0, container.scrollWidth - viewportWidth);
    if (viewportWidth <= 0 || maxScrollLeft <= 0) return;

    const cardLeftInContent = cardRect.left - containerRect.left + container.scrollLeft;
    const cardRightInContent = cardLeftInContent + cardRect.width;
    const peekMargin = Math.min(
      Math.round(cardRect.width * 0.85),
      Math.floor(Math.max(0, viewportWidth - cardRect.width) / 2),
    );

    const visibleLeft = container.scrollLeft;
    const visibleRight = visibleLeft + viewportWidth;

    let targetScrollLeft: number | null = null;
    if (cardRightInContent > visibleRight - peekMargin) {
      targetScrollLeft = Math.min(maxScrollLeft, cardRightInContent + peekMargin - viewportWidth);
    } else if (cardLeftInContent < visibleLeft + peekMargin) {
      targetScrollLeft = Math.max(0, cardLeftInContent - peekMargin);
    }

    if (targetScrollLeft !== null && Math.abs(targetScrollLeft - visibleLeft) > 1) {
      container.scrollTo({ left: targetScrollLeft, behavior: 'smooth' });
    }
  }, [playingKey]);

  /**
   * 纵向滚轮映射为横向滚动，方便无触控板用户浏览胶片条。
   */
  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    const el = stripRef.current;
    if (!el) return;
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && el.scrollWidth > el.clientWidth) {
      el.scrollLeft += event.deltaY;
    }
  };

  /**
   * 按方向横向平缓滚动胶片条。
   *
   * @param direction 滚动方向，左为 -1，右为 1。
   */
  const scrollStrip = (direction: -1 | 1) => {
    const el = stripRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * 380, behavior: 'smooth' });
  };

  const safePageSize = Math.max(pageSize, 1);
  const rangeStart = totalClips === 0 ? 0 : (page - 1) * safePageSize + 1;
  const rangeEnd = totalClips === 0 ? 0 : Math.min(rangeStart + clips.length - 1, totalClips);

  return (
    <div className="flex flex-col gap-2">
      {/* 顶部微信息栏：片段总数与紧凑翻页 */}
      <div className="flex items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-medium text-foreground/90">
            {tPages('vocabularyStudio.filmstrip.title')}
          </span>
          <span className="text-muted-foreground tabular-nums">
            {totalPages > 1
              ? tPages('vocabularyStudio.filmstrip.rangeSummary', {
                start: rangeStart,
                end: rangeEnd,
                total: totalClips,
              })
              : tPages('vocabularyStudio.filmstrip.countSummary', { count: totalClips })}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {clips.length > 3 && (
            <div className="flex items-center gap-0.5 mr-1">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6 rounded-md text-muted-foreground hover:text-foreground"
                onClick={() => scrollStrip(-1)}
                aria-label={tPages('vocabularyStudio.filmstrip.scrollLeft')}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6 rounded-md text-muted-foreground hover:text-foreground"
                onClick={() => scrollStrip(1)}
                aria-label={tPages('vocabularyStudio.filmstrip.scrollRight')}
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </Button>
            </div>
          )}

          {totalPages > 1 && (
            <div className="flex items-center gap-1 rounded-lg border border-border/60 bg-muted/30 px-1 py-0.5 tabular-nums">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-5 w-5 rounded text-muted-foreground hover:text-foreground"
                disabled={page <= 1 || isPageSwitching}
                onClick={() => onPageChange(page - 1)}
                aria-label={tPages('vocabularyStudio.filmstrip.prevPage')}
              >
                <ChevronLeft className="w-3 h-3" />
              </Button>
              <span className="px-1.5 text-[11px] text-muted-foreground">
                {page} / {totalPages}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-5 w-5 rounded text-muted-foreground hover:text-foreground"
                disabled={page >= totalPages || isPageSwitching}
                onClick={() => onPageChange(page + 1)}
                aria-label={tPages('vocabularyStudio.filmstrip.nextPage')}
              >
                <ChevronRight className="w-3 h-3" />
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* 横向片段胶片轨道 */}
      <div
        ref={stripRef}
        onWheel={handleWheel}
        className="flex gap-2.5 overflow-x-auto pb-1 pt-0.5 px-0.5 scrollbar-thin"
      >
        {clips.map((clip, idx) => {
          const title = extractVideoTitle(clip.videoName);
          const thumb = resolveThumbnailUrl(clip, thumbnails);
          const mainClip = clip.clipContent.find((c) => c.isClip) || clip.clipContent[0];
          const sentencePreview = mainClip?.contentEn || '';
          const isPlaying = clip.key === playingKey;
          const isDisliked = Boolean(clip.disliked);
          const isDisliking = dislikingKey === clip.key;

          return (
            <div
              key={clip.key}
              ref={(el) => {
                cardRefs.current[clip.key] = el;
              }}
              role="button"
              tabIndex={0}
              className={cn(
                'w-44 shrink-0 overflow-hidden rounded-xl cursor-pointer transition-all duration-150 group bg-card text-card-foreground border border-border/60 flex flex-col',
                isPlaying
                  ? 'ring-2 ring-primary border-transparent shadow-xs'
                  : 'hover:border-border hover:shadow-xs',
                clip.sourceType === 'local' && !isPlaying
                  ? 'border-dashed border-amber-400/80 dark:border-amber-500/80'
                  : undefined,
                isDisliked && !isPlaying && 'opacity-55 hover:opacity-90 border-border/40 bg-muted/30'
              )}
              onClick={(e) => {
                e.currentTarget.blur();
                onClickClip(idx);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onClickClip(idx);
                }
              }}
            >
              {/* 缩略图区域 */}
              <div className="relative bg-muted/60 aspect-[16/9] flex items-center justify-center overflow-hidden">
                {thumb ? (
                  <img
                    src={thumb}
                    alt={title}
                    className={cn(
                      'w-full h-full object-cover transition-transform duration-300 group-hover:scale-105',
                      isDisliked && 'grayscale-[60%]'
                    )}
                    loading="lazy"
                  />
                ) : (
                  <div
                    className={cn(
                      'w-full h-full flex items-center justify-center text-white/80',
                      clip.sourceType === 'local'
                        ? 'bg-gradient-to-br from-amber-400 to-orange-600'
                        : 'bg-gradient-to-br from-slate-600 to-slate-800',
                      isDisliked && 'grayscale-[60%]'
                    )}
                  >
                    <Play className="w-5 h-5" />
                  </div>
                )}

                <div className="absolute inset-0 bg-black/20 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                  <div className="w-7 h-7 rounded-full bg-background/90 text-foreground flex items-center justify-center shadow-sm">
                    <Play className="w-3.5 h-3.5 fill-current translate-x-0.5" />
                  </div>
                </div>

                {/* 左上角状态标识 */}
                {isPlaying && (
                  <div className="absolute top-1.5 left-1.5 bg-primary text-primary-foreground text-[10px] font-medium px-1.5 py-0.5 rounded shadow-2xs">
                    {tCommon('clipGridPlaying')}
                  </div>
                )}
                {clip.sourceType === 'local' && !isPlaying && (
                  <div className="absolute top-1.5 left-1.5 bg-amber-500/90 text-white text-[10px] font-medium px-1.5 py-0.5 rounded flex items-center gap-1 shadow-2xs">
                    <div className="w-1.5 h-1.5 bg-current rounded-full animate-pulse" />
                    {tCommon('clipGridProcessing')}
                  </div>
                )}
                {isDisliked && !isPlaying && clip.sourceType !== 'local' && (
                  <div className="absolute top-1.5 left-1.5 bg-black/45 backdrop-blur-xs text-white/85 text-[10px] font-medium px-1.5 py-0.5 rounded flex items-center gap-1 shadow-2xs">
                    <ThumbsDown className="w-2.5 h-2.5" />
                    <span>{tPages('vocabularyStudio.filmstrip.dislikedTag')}</span>
                  </div>
                )}

                {/* 右上角悬停操作区（已标记不喜欢时保持柔和可见，便于撤销） */}
                <div
                  className={cn(
                    'absolute top-1.5 right-1.5 flex items-center gap-1 transition-opacity',
                    isDisliked ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  )}
                >
                  {clip.sourceType !== 'local' && onToggleDislike && (
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            disabled={isDisliking}
                            className={cn(
                              'p-1 rounded-md backdrop-blur-xs transition-colors cursor-pointer',
                              isDisliked
                                ? 'bg-amber-500/85 text-white hover:bg-amber-600'
                                : 'bg-black/45 text-white/85 hover:bg-black/70 hover:text-white',
                              isDisliking && 'opacity-50 cursor-not-allowed'
                            )}
                            onClick={(e) => {
                              e.stopPropagation();
                              e.currentTarget.blur();
                              onToggleDislike(idx);
                            }}
                            aria-label={
                              isDisliked
                                ? tPages('vocabularyStudio.stage.undoDislikeClip')
                                : tPages('vocabularyStudio.stage.dislikeClip')
                            }
                          >
                            <ThumbsDown className="w-3 h-3" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent className="text-xs">
                          {isDisliked
                            ? tPages('vocabularyStudio.stage.undoDislikeClip')
                            : tPages('vocabularyStudio.stage.dislikeClip')}
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  )}
                  {clip.sourceType !== 'local' && (
                    <ConfirmDeleteButton
                      title={tCommon('deleteClip')}
                      confirmLabel={tCommon('confirmDelete')}
                      deleting={deletingKey === clip.key}
                      onConfirm={() => onDeleteClip(idx)}
                      triggerClassName="bg-black/45 backdrop-blur-xs text-white/85 hover:bg-black/70 hover:text-white"
                    />
                  )}
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="bg-black/45 backdrop-blur-xs text-white/85 p-1 rounded-md cursor-default hover:bg-black/70 hover:text-white transition-colors"
                          onClick={(e) => e.stopPropagation()}
                          aria-label={tCommon('status')}
                        >
                          <Info className="w-3 h-3" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-xs text-xs">
                        <div className="space-y-1">
                          <div>
                            <strong>{tCommon('status')}:</strong>{' '}
                            {clip.sourceType === 'local' ? tCommon('clipGridProcessing') : tCommon('clipGridDone')}
                          </div>
                          <div>
                            <strong>{tCommon('videoName')}:</strong> {title}
                          </div>
                          <div>
                            <strong>{tCommon('timeRange')}:</strong> {TimeUtil.secondToTimeStrCompact(mainClip?.start || 0)} -{' '}
                            {TimeUtil.secondToTimeStrCompact(mainClip?.end || 0)}
                          </div>
                          <div>
                            <strong>{tCommon('createdAt')}:</strong> {new Date(clip.createdAt).toLocaleString()}
                          </div>
                        </div>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </div>
              </div>

              {/* 来源视频名与目标句单行预览 */}
              <div className="px-2 py-1.5 flex flex-col gap-0.5 min-w-0">
                <div className="text-[11px] font-medium text-foreground/90 truncate" title={title}>
                  {title}
                </div>
                <div className="text-[11px] text-muted-foreground truncate" title={sentencePreview}>
                  {sentencePreview || tCommon('noResults')}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
