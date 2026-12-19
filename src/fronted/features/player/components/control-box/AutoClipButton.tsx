import React, { useEffect, useRef } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import toast from 'react-hot-toast';
import { codeBlock } from 'common-tags';
import { CircleStop, Scissors } from 'lucide-react';
import TooltippedButton from '@/fronted/components/shared/common/TooltippedButton';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import useFile from '@/fronted/features/file-browser/fileStore';
import useSetting from '@/fronted/features/settings/settingsStore';
import { cn } from '@/fronted/lib/utils';
import type { GlobalVideoLearningClipQueueStatusVO } from '@/common/types/vo/VideoLearningClipStatusVO';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import { videoLearningApi } from '@/fronted/features/video-learning/videoLearningApi';
import { useVocabularyState } from '@/fronted/features/player/vocabularyStore';
import {
  CLIP_STATUS_SWR_PREFIX,
  type ClipStatusState,
} from '@/fronted/features/video-learning/videoLearningEvents';
import { useTranslation as useI18nTranslation } from 'react-i18next';

const logger = getRendererLogger('AutoClipButton');

interface AutoClipButtonProps {
  className?: string;
}

/**
 * 生词视频自动裁切按钮。
 *
 * 展示规则：
 * - 优先展示全局裁切队列状态。
 * - 全局无裁切任务时，再展示当前视频自己的分析/待裁切状态。
 */
export default function AutoClipButton({ className }: AutoClipButtonProps) {
  const { t } = useI18nTranslation('player');
  const { mutate: mutateSWRCache } = useSWRConfig();
  const videoPath = useFile((state) => state.videoPath);
  const srtHash = useFile((state) => state.srtHash);
  const subtitlePath = useFile((state) => state.subtitlePath);
  const autoClipOnWatch = useSetting((state) => state.setting('player.autoClipOnWatch')) === 'true';
  const setSetting = useSetting((state) => state.setSetting);
  const canQuery = !!(videoPath && srtHash && subtitlePath);

  const { data: globalQueueStatus, mutate: mutateGlobalQueueStatus } = useSWR<GlobalVideoLearningClipQueueStatusVO>(
    'video-learning/clip-queue-status',
    async () => {
      return await videoLearningApi.getClipQueueStatus();
    },
    {
      revalidateOnMount: true,
      revalidateIfStale: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      refreshInterval: (data: GlobalVideoLearningClipQueueStatusVO | undefined) => (data?.hasQueuedTasks ? 1000 : 0),
      shouldRetryOnError: true,
      errorRetryCount: 3,
      errorRetryInterval: 1500,
      onError: (error) => {
        logger.error('检测全局裁切队列状态失败', { error });
      }
    }
  );

  // 使用 SWR 获取当前视频裁切状态
  const { data: clipStatus, mutate: mutateClipStatus } = useSWR<ClipStatusState>(
    videoPath && srtHash && subtitlePath
      ? [CLIP_STATUS_SWR_PREFIX, videoPath, srtHash, subtitlePath]
      : null,
    async ([, videoPathParam, srtHashParam, subtitlePathParam]: [string, string, string, string]) => {
      const result = await videoLearningApi.getClipStatus(
        videoPathParam,
        srtHashParam,
        subtitlePathParam || undefined,
      );
      return result as ClipStatusState;
    },
    {
      // 切回已访问过的视频时，SWR 默认可能直接复用旧 cache（比如初始 0%），这里强制重新拉一次
      revalidateOnMount: true,
      revalidateIfStale: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      refreshInterval: (data) => (data?.status === 'analyzing' ? 1000 : 0),
      shouldRetryOnError: true,
      errorRetryCount: 3,
      errorRetryInterval: 1500,
      onError: (error) => {
        logger.error('检测裁切状态失败', { error });
      }
    }
  );

  /**
   * 词表变化后重新检测当前视频的裁切状态。
   *
   * 收藏生词等改动会让后端词表快照失效，但不会主动重跑检测；
   * 这里监听前端词表版本，变化时主动拉一次状态，
   * 让新收录的生词能及时反映为“待裁切”而非等用户手点。
   */
  const vocabularyVersion = useVocabularyState((state) => state.version);
  const lastVocabularyVersionRef = useRef<number | null>(null);
  useEffect(() => {
    const prev = lastVocabularyVersionRef.current;
    lastVocabularyVersionRef.current = vocabularyVersion;
    if (prev === null || prev === vocabularyVersion || !canQuery) {
      return;
    }
    void mutateClipStatus();
  }, [vocabularyVersion, canQuery, mutateClipStatus]);

  const pendingCount = clipStatus?.pendingCount ?? 0;
  const inProgressCount = clipStatus?.inProgressCount ?? 0;
  const globalQueuedCount = globalQueueStatus?.queuedCount ?? 0;
  const isGlobalClipping = globalQueuedCount > 0;

  const canClip = !isGlobalClipping && clipStatus?.status === 'pending' && pendingCount > 0;

  /**
   * 返回当前操作的完整说明，供读屏和悬停提示使用。全局队列只报告剩余数量。
   */
  const getButtonText = () => {
    if (isGlobalClipping) {
      return t('autoClip.cancelInProgress', { count: globalQueuedCount });
    }
    if (!clipStatus?.status) return canQuery ? t('autoClip.detecting') : t('autoClip.button');
    switch (clipStatus.status) {
      case 'analyzing':
        return t('autoClip.analyzing');
      case 'in_progress':
        return t('autoClip.inProgress', { count: inProgressCount });
      case 'pending':
        return pendingCount > 0 ? t('autoClip.pendingCount', { count: pendingCount }) : t('autoClip.empty');
      case 'completed':
      default:
        return t('autoClip.empty');
    }
  };

  const isDisabled = !isGlobalClipping && !canClip;
  const statusText = getButtonText();
  const actionText = isGlobalClipping ? t('autoClip.cancelAll') : t('autoClip.extract');
  const count = isGlobalClipping ? globalQueuedCount : pendingCount;

  const disabledReason = (() => {
    if (isGlobalClipping) return t('autoClip.clickToCancel');
    if (!clipStatus?.status) return canQuery ? t('autoClip.disabledDetecting') : t('autoClip.disabledWaitingAnalysis');
    if (clipStatus.status === 'analyzing') return t('autoClip.disabledAnalyzing');
    if (!canClip) return t('autoClip.noneAvailable');
    return '';
  })();

  /**
   * 处理按钮点击。
   *
   * 行为说明：
   * - 全局裁切队列非空时，点击即清空队列。
   * - 否则对当前视频发起自动裁切。
   * - 全局队列状态等待后端确认，避免取消请求先于任务入队。
   * - 取消成功后清除全部视频状态缓存，切回旧视频时重新检测。
   */
  const handleClick = async () => {
    if (isGlobalClipping) {
      try {
        toast(t('autoClip.cancelling'), { icon: '🛑' });
        await videoLearningApi.cancelAllAutoClip();
        await mutateGlobalQueueStatus();
        await mutateSWRCache(
          (key) => Array.isArray(key) && key[0] === CLIP_STATUS_SWR_PREFIX,
          undefined,
          { revalidate: false },
        );
        void mutateClipStatus();
        toast.success(t('autoClip.cancelled'));
      } catch (error) {
        logger.error('取消全局生词视频裁切队列失败', { error });
        void mutateGlobalQueueStatus();
        void mutateClipStatus();
        toast.error(t('autoClip.cancelFailed'));
      }
      return;
    }

    if (!videoPath || !srtHash || !subtitlePath) {
      toast.error(t('autoClip.noVideoOrSubtitle'));
      return;
    }
    if (!canClip) {
      toast(t('autoClip.noneAvailable'), { icon: 'ℹ️' });
      return;
    }
    try {
      toast(t('autoClip.starting'), { icon: '✂️' });
      await mutateClipStatus(
        (prev) => prev ? {
          ...prev,
          status: 'in_progress',
          pendingCount: 0,
          inProgressCount: pendingCount,
        } : prev,
        { revalidate: false }
      );
      await videoLearningApi.startAutoClip(videoPath, srtHash, subtitlePath);
      await mutateGlobalQueueStatus();
    } catch (error) {
      logger.error('生词视频裁切失败', { error });
      void mutateGlobalQueueStatus();
      void mutateClipStatus();
      toast.error(t('autoClip.failed'));
    }
  };

  const tooltipStatus = isGlobalClipping
    ? t('autoClip.globalQueueStatus', { count: globalQueuedCount })
    : (clipStatus ? statusText : t('autoClip.statusWaiting'));

  const tooltipMd = codeBlock`
  #### ${t('autoClip.tooltipTitle')}
  _${t('autoClip.tooltipSubtitle')}_

  ${t('autoClip.currentStatus', { status: tooltipStatus })}
  ${disabledReason ? `\n**${t('autoClip.noticePrefix', { reason: disabledReason })}**` : ''}

  ${t('autoClip.workflowTitle')}
  1. ${t('autoClip.workflow1')}
  2. ${t('autoClip.workflow2')}
  3. ${t('autoClip.workflow3')}
  4. ${t('autoClip.workflow4')}

  ${t('autoClip.suitableTitle')}
  - ${t('autoClip.suitable1')}
  - ${t('autoClip.suitable2')}
  `;

  /** 独立切换自动提取偏好，不中断已入队的片段。 */
  const handleToggleAutoClipOnWatch = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.currentTarget.blur();
    const next = !autoClipOnWatch;
    try {
      await setSetting('player.autoClipOnWatch', next ? 'true' : 'false');
    } catch (error) {
      logger.error('切换智能自动剪裁开关失败', { error });
      toast.error(t('autoClip.autoToggleFailed'));
    }
  };

  return (
    <div
      className={cn(
        'flex items-center w-full h-9 rounded-xl border border-border/70 bg-muted/25 hover:border-border transition-colors shadow-none',
        className,
      )}
    >
      <TooltippedButton
        icon={isGlobalClipping ? CircleStop : Scissors}
        iconClassName="h-4 w-4 shrink-0"
        aria-label={statusText}
        text={isDisabled ? (
          <span className="truncate">{statusText}</span>
        ) : (
          <>
            <span className="truncate">{actionText}</span>
            <span className="shrink-0 rounded-full bg-foreground/10 px-1.5 text-[11px] leading-5 tabular-nums">
              {count}
            </span>
          </>
        )}
        disabled={isDisabled}
        onClick={!isDisabled ? handleClick : undefined}
        tooltipMd={tooltipMd}
        variant="ghost"
        className={cn(
          'flex-1 min-w-0 h-full rounded-l-[11px] rounded-r-none border-0 bg-transparent hover:bg-muted/50 gap-1.5 pl-2.5 pr-1 text-xs font-medium text-foreground/80 hover:text-foreground transition-colors shadow-none',
          isGlobalClipping && 'text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 hover:text-rose-700 dark:hover:text-rose-300',
        )}
      />

      <span
        className={cn(
          'h-4 w-px shrink-0 transition-colors',
          autoClipOnWatch ? 'bg-transparent' : 'bg-border/70',
        )}
        aria-hidden
      />

      <TooltipProvider delayDuration={250}>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-pressed={autoClipOnWatch}
              aria-label={t('autoClip.autoToggleAria')}
              onClick={handleToggleAutoClipOnWatch}
              className={cn(
                'h-full rounded-r-[11px] rounded-l-none px-2 text-xs font-medium transition-colors inline-flex items-center justify-center select-none shrink-0 whitespace-nowrap cursor-pointer',
                autoClipOnWatch
                  ? 'bg-[#ffcf51] text-[#30230d] shadow-none'
                  : 'bg-transparent text-foreground/80 hover:text-foreground hover:bg-muted/50',
              )}
            >
              {t('autoClip.autoToggleLabel')}
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs text-xs leading-relaxed">
            {autoClipOnWatch
              ? t('autoClip.autoToggleOnHint')
              : t('autoClip.autoToggleOffHint')}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </div>
  );
}
