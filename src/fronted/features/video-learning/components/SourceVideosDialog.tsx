import React, { useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { Film, Loader2, Scissors, Search, X, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/fronted/components/ui/dialog';
import { Button } from '@/fronted/components/ui/button';
import { Input } from '@/fronted/components/ui/input';
import ConfirmDeleteButton from '@/fronted/components/shared/common/ConfirmDeleteButton';
import { videoLearningApi } from '@/fronted/features/video-learning/videoLearningApi';
import type { SourceVideoSummaryVO } from '@/common/contracts/video-learning';
import type { GlobalVideoLearningClipQueueStatusVO } from '@/common/types/vo/VideoLearningClipStatusVO';

/** 来源视频默认展示的最近添加条数，超出后可搜索或一键展开查看历史。 */
const RECENT_VISIBLE_LIMIT = 20;

/** 来源视频汇总弹窗属性。 */
export interface SourceVideosDialogProps {
  /** 是否打开弹窗。 */
  open: boolean;
  /** 控制开关状态。 */
  onOpenChange: (open: boolean) => void;
  /** 按视频批量删除或队列状态变更后刷新页面数据的回调。 */
  onChanged: (deletedVideoName?: string) => Promise<void> | void;
}

/**
 * 从路径或完整名称提取可读视频文件名。
 *
 * @param videoName 源视频路径或名称。
 * @returns 文件名部分。
 */
const extractFileName = (videoName: string): string => {
  return videoName.split(/[\\/]/).pop() || videoName;
};

/**
 * 将字节数格式化为紧凑易读的文件体积文本。
 *
 * @param bytes 字节数。
 * @returns 格式化后的容量字符串，例如 `128.4 MB`。
 */
const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  const decimals = unitIdx === 0 ? 0 : value >= 100 ? 0 : 1;
  return `${value.toFixed(decimals)} ${units[unitIdx]}`;
};

/**
 * 格式化数据库时间文本为本地简明日期时间。
 *
 * @param value UTC 或 ISO 时间字符串。
 * @returns 可读时间文本。
 */
const formatAddedTime = (value: string): string => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString();
};

/**
 * 词汇工坊「来源视频与提取任务」管理弹窗。
 *
 * 行为说明：
 * - 展示当前进行中的后台提取队列（若有），支持一键停止剩余队列；
 * - 按最近添加时间倒序列出已采集片段的来源视频，支持按视频整批删除片段。
 */
export default function SourceVideosDialog({
  open,
  onOpenChange,
  onChanged,
}: SourceVideosDialogProps) {
  const { t: tPages } = useTranslation('pages');
  const { t: tCommon } = useTranslation('common');
  const [deletingVideo, setDeletingVideo] = useState<string | null>(null);
  const [cancellingQueue, setCancellingQueue] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [showAll, setShowAll] = useState(false);

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setSearchTerm('');
      setShowAll(false);
    }
    onOpenChange(nextOpen);
  };

  const {
    data: sourceVideosResponse,
    isLoading,
    mutate: mutateSourceVideos,
  } = useSWR(
    open ? 'video-learning/source-videos' : null,
    () => videoLearningApi.listSourceVideos(),
    { revalidateOnMount: true },
  );

  const {
    data: queueStatus,
    mutate: mutateQueueStatus,
  } = useSWR<GlobalVideoLearningClipQueueStatusVO>(
    open ? 'video-learning/clip-queue-status' : null,
    () => videoLearningApi.getClipQueueStatus(),
    {
      revalidateOnMount: true,
      refreshInterval: (data) => (data?.hasQueuedTasks ? 1000 : 0),
    },
  );

  const prevQueuedRef = useRef<boolean>(false);
  useEffect(() => {
    const hasQueued = Boolean(queueStatus?.hasQueuedTasks);
    const prev = prevQueuedRef.current;
    prevQueuedRef.current = hasQueued;
    // 后台队列从“运行中”归零时自动刷新来源视频清单与页面数据
    if (open && prev && !hasQueued) {
      void mutateSourceVideos();
      void onChanged();
    }
  }, [open, queueStatus?.hasQueuedTasks, mutateSourceVideos, onChanged]);

  const sourceVideos: SourceVideoSummaryVO[] = useMemo(
    () => (
      sourceVideosResponse?.success && Array.isArray(sourceVideosResponse.data)
        ? sourceVideosResponse.data
        : []
    ),
    [sourceVideosResponse],
  );

  const trimmedSearch = searchTerm.trim().toLowerCase();
  const filteredVideos = useMemo(() => {
    if (!trimmedSearch) {
      return sourceVideos;
    }
    return sourceVideos.filter((item) => {
      const fileName = extractFileName(item.videoName).toLowerCase();
      return fileName.includes(trimmedSearch) || item.videoName.toLowerCase().includes(trimmedSearch);
    });
  }, [sourceVideos, trimmedSearch]);

  const displayedVideos = useMemo(() => {
    if (trimmedSearch || showAll) {
      return filteredVideos;
    }
    return filteredVideos.slice(0, RECENT_VISIBLE_LIMIT);
  }, [filteredVideos, trimmedSearch, showAll]);

  const hiddenCount = !trimmedSearch && !showAll
    ? Math.max(0, filteredVideos.length - RECENT_VISIBLE_LIMIT)
    : 0;

  /** 批量删除指定来源视频关联的全部片段。 */
  const handleDeleteByVideo = async (videoName: string) => {
    if (deletingVideo) return;
    setDeletingVideo(videoName);
    try {
      const result = await videoLearningApi.deleteByVideoName(videoName);
      if (!result?.success) {
        toast.error(tPages('vocabularyStudio.sourceVideos.deleteFailed'));
        return;
      }
      toast.success(
        tPages('vocabularyStudio.sourceVideos.deleteSuccess', {
          count: result.deletedCount,
        }),
      );
      await mutateSourceVideos();
      await onChanged(videoName);
    } catch {
      toast.error(tPages('vocabularyStudio.sourceVideos.deleteFailed'));
    } finally {
      setDeletingVideo(null);
    }
  };

  /** 停止当前后台尚未开始的提取任务。 */
  const handleCancelQueue = async () => {
    if (cancellingQueue) return;
    setCancellingQueue(true);
    try {
      await videoLearningApi.cancelAllAutoClip();
      await mutateQueueStatus();
      toast.success(tPages('vocabularyStudio.sourceVideos.queueCancelled'));
      await mutateSourceVideos();
      await onChanged();
    } catch {
      toast.error(tPages('vocabularyStudio.sourceVideos.queueCancelFailed'));
    } finally {
      setCancellingQueue(false);
    }
  };

  const hasQueuedTasks = Boolean(queueStatus?.hasQueuedTasks);
  const queuedCount = queueStatus?.queuedCount ?? 0;

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Film className="w-4 h-4 text-primary" />
            <span>{tPages('vocabularyStudio.sourceVideos.title')}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            {tPages('vocabularyStudio.sourceVideos.description')}
          </DialogDescription>
        </DialogHeader>

        {hasQueuedTasks && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary/8 px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2 min-w-0 text-foreground">
              <Scissors className="w-3.5 h-3.5 text-primary shrink-0 animate-pulse" />
              <span className="truncate">
                {tPages('vocabularyStudio.sourceVideos.queueRunning', { count: queuedCount })}
              </span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={cancellingQueue}
              onClick={() => void handleCancelQueue()}
              className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive shrink-0 gap-1"
            >
              {cancellingQueue
                ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                : <XCircle className="w-3.5 h-3.5" />}
              <span>{tPages('vocabularyStudio.sourceVideos.cancelQueue')}</span>
            </Button>
          </div>
        )}

        {sourceVideos.length > 0 && (
          <div className="flex items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground w-3.5 h-3.5" />
              <Input
                className="pl-8 pr-7 h-8 text-xs rounded-xl bg-muted/30 focus-visible:bg-background border-border/60"
                placeholder={tPages('vocabularyStudio.sourceVideos.searchPlaceholder')}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer"
                  aria-label={tCommon('close')}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
              {!trimmedSearch && !showAll && sourceVideos.length > RECENT_VISIBLE_LIMIT
                ? tPages('vocabularyStudio.sourceVideos.recentCountSummary', {
                  recent: RECENT_VISIBLE_LIMIT,
                  total: sourceVideos.length,
                })
                : tPages('vocabularyStudio.sourceVideos.totalSummary', {
                  count: filteredVideos.length,
                })}
            </span>
          </div>
        )}

        <div className="flex-1 min-h-[280px] max-h-[58vh] overflow-y-auto scrollbar-thin pr-1 space-y-2 py-1">
          {isLoading ? (
            <div className="flex items-center justify-center h-56 text-xs text-muted-foreground gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{tCommon('loading')}</span>
            </div>
          ) : sourceVideos.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-56 text-center px-4 text-xs text-muted-foreground gap-1.5 rounded-xl border border-dashed border-border/60">
              <p className="font-medium text-foreground/80">
                {tPages('vocabularyStudio.sourceVideos.emptyTitle')}
              </p>
              <p className="leading-relaxed max-w-sm">
                {tPages('vocabularyStudio.sourceVideos.emptyDesc')}
              </p>
            </div>
          ) : displayedVideos.length === 0 ? (
            <div className="flex items-center justify-center h-44 text-center px-4 text-xs text-muted-foreground rounded-xl border border-dashed border-border/60">
              {tPages('vocabularyStudio.sourceVideos.noMatch')}
            </div>
          ) : (
            <>
              {displayedVideos.map((item) => {
                const title = extractFileName(item.videoName);
                const isDeleting = deletingVideo === item.videoName;
                return (
                  <div
                    key={item.videoName}
                    className="flex items-center justify-between gap-4 rounded-xl border border-border/60 bg-muted/20 px-4 py-3 hover:bg-muted/35 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-[13px] font-medium text-foreground truncate" title={item.videoName}>
                        {title}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                        <span>
                          {tPages('vocabularyStudio.sourceVideos.itemStats', {
                            clips: item.clipCount,
                            words: item.wordCount,
                          })}
                        </span>
                        {item.dislikedCount > 0 && (
                          <span>
                            {tPages('vocabularyStudio.sourceVideos.dislikedCount', {
                              count: item.dislikedCount,
                            })}
                          </span>
                        )}
                        {item.totalBytes > 0 && (
                          <span>· {formatBytes(item.totalBytes)}</span>
                        )}
                        {item.lastAddedAt && (
                          <span>· {formatAddedTime(item.lastAddedAt)}</span>
                        )}
                      </div>
                    </div>

                    <ConfirmDeleteButton
                      title={tPages('vocabularyStudio.sourceVideos.deleteVideo')}
                      confirmLabel={tCommon('confirmDelete')}
                      deleting={isDeleting}
                      onConfirm={() => void handleDeleteByVideo(item.videoName)}
                      triggerClassName="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                    />
                  </div>
                );
              })}

              {hiddenCount > 0 && (
                <div className="pt-1 flex justify-center">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowAll(true)}
                    className="h-8 text-xs text-muted-foreground hover:text-foreground"
                  >
                    {tPages('vocabularyStudio.sourceVideos.showMore', { count: hiddenCount })}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
