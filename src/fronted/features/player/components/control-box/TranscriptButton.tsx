import React from 'react';
import { codeBlock } from 'common-tags';
import { Captions, ChevronDown, Square } from 'lucide-react';
import toast from 'react-hot-toast';
import { mutate } from 'swr';
import { SWR_KEY } from '@/fronted/lib/swr-util';
import { transcriptApi } from '@/fronted/features/transcript/transcriptApi';
import WithMarkdownTooltip from '@/fronted/components/shared/common/WithMarkdownTooltip';
import TooltippedButton from '@/fronted/components/shared/common/TooltippedButton';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/fronted/components/ui/dropdown-menu';
import useSetting from '@/fronted/features/settings/settingsStore';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import { cn } from '@/fronted/lib/utils';
import { useCurrentVideoTranscription } from '@/fronted/features/player/hooks/useCurrentVideoTranscription';
import { startTranscriptionForCurrentVideo } from '@/fronted/features/player/startTranscription';
import {
  TRANSCRIPTION_SEGMENTATION_MODES,
  type TranscriptionSegmentationMode,
} from '@/common/contracts/transcript/transcript-task';
import { getRendererLogger } from '@/fronted/log/simple-logger';

const logger = getRendererLogger('TranscriptButton');

/** 播放器转录按钮属性。 */
interface TranscriptButtonProps {
  /** 外部样式类名。 */
  className?: string;
}

/** 当前文件的进度按钮。取消请求被接受后等待任务退出，由任务状态更新恢复生成入口。 */
function TranscriptionProgressButton({ file, status, progress, className }: {
  file: string;
  status: string;
  progress?: number;
  className: string;
}) {
  const { t } = useI18nTranslation('player');
  const [cancelling, setCancelling] = React.useState(false);
  const label = cancelling ? t('transcript.cancelling') : t('transcript.cancelHint', { status });

  /** 只取消按钮正在展示的文件。任务已结束时重新核对列表，网络异常时允许重试。 */
  const cancel = async (): Promise<void> => {
    if (cancelling) return;
    setCancelling(true);
    try {
      if (!await transcriptApi.cancelTranscription(file)) {
        toast.error(t('transcript.noActiveTask'));
        await mutate(SWR_KEY.TRANSCRIPTION_TASKS);
        setCancelling(false);
      }
    } catch (error) {
      setCancelling(false);
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <WithMarkdownTooltip md={label}>
      <button type="button" aria-label={label} disabled={cancelling} onClick={cancel}
        className={cn(className, 'group relative isolate justify-center overflow-hidden disabled:cursor-wait')}>
        <span
          aria-hidden
          className={cn(
            'absolute inset-y-0 left-0 -z-10 bg-rose-500/20 dark:bg-rose-400/25',
            progress === undefined ? 'w-full motion-safe:animate-pulse' : 'motion-safe:transition-[width] motion-safe:duration-300',
          )}
          style={progress === undefined ? undefined : { width: `${progress}%` }}
        >
          {progress !== undefined && progress > 0 && (
            <span className="absolute inset-y-0 right-0 w-0.5 bg-rose-500/80 dark:bg-rose-400" />
          )}
        </span>
        <Captions aria-hidden className="size-5 text-rose-700 dark:text-rose-300 group-hover:hidden group-focus-visible:hidden" />
        <Square aria-hidden className="hidden size-4 fill-current text-rose-700 dark:text-rose-300 group-hover:block group-focus-visible:block" />
      </button>
    </WithMarkdownTooltip>
  );
}

/**
 * 展示当前视频的后端转录状态，并允许直接启动转录或切换分句长度风格。
 *
 * 左侧主按钮按当前全局默认分句风格生成字幕；右侧下拉触发区直接展示
 * 当前分句模式名与下拉箭头，点击后可切换「标准」或「完整句」全局默认分句风格，
 * 选择后仅保存设置，不自动触发转录。生成期间整行显示进度，悬停可查看具体阶段和百分比，点按同一按钮取消当前任务。
 * 字幕可疑（可能挂错或缺失）且该视频没有排队中/运行中的转录任务时，
 * 图标右上角显示小圆点，提示用户生成字幕。
 *
 * @param props 按钮样式属性。
 * @returns 播放器转录 Split Button。
 */
export default function TranscriptButton({ className }: TranscriptButtonProps) {
  const { t } = useI18nTranslation('player');
  const rawMode = useSetting((s) => s.setting('transcription.segmentationMode'));
  const setSetting = useSetting((s) => s.setSetting);
  const { activeTask, showSubtitleNudge } = useCurrentVideoTranscription();

  const activeMode: TranscriptionSegmentationMode | null =
    (TRANSCRIPTION_SEGMENTATION_MODES as readonly string[]).includes(rawMode)
      ? (rawMode as TranscriptionSegmentationMode)
      : null;

  const containerClass = cn(
    'flex items-center w-full h-9 rounded-xl border border-border/70 bg-muted/25 hover:border-border transition-colors shadow-none',
    className,
  );

  if (activeTask) {
    const result = activeTask.result;
    // 只用已完成的分块计算进度，最后的整理阶段由后端单独通知。
    const progress = activeTask.status === 'in_progress' && result?.phase === 'generating'
      && typeof result.currentChunk === 'number' && typeof result.totalChunks === 'number' && result.totalChunks > 0
      ? Math.min(99, Math.floor((result.currentChunk / result.totalChunks) * 100))
      : undefined;

    /** 为悬停提示和读屏提供当前阶段，未报告分块数量时不显示虚构的百分比。 */
    const getStatusText = (): string => {
      if (activeTask.status === 'init') return t('transcript.statusInit');
      if (result?.phase === 'preparing') return t('transcript.statusPreparing');
      if (result?.phase === 'finishing') return t('transcript.statusFinishing');
      if (progress !== undefined) return t('transcript.statusGenerating', { progress });
      return t('transcript.statusInProgress');
    };
    return (
      <TranscriptionProgressButton key={activeTask.file} file={activeTask.file}
        status={getStatusText()} progress={progress} className={containerClass} />
    );
  }

  const tooltipMd = codeBlock`
  #### ${t('transcript.tooltipTitle')}
  ${t('transcript.tooltipBody')}
  ${activeMode ? `\n${t('transcript.tooltipCurrentMode', { mode: t(`transcript.segmentationMode.${activeMode}.label`) })}` : ''}
  `;

  /**
   * 切换并保存全局默认分句风格，不自动触发重新转录。
   *
   * @param mode 目标分句长度风格。
   */
  const handleSelectMode = async (mode: TranscriptionSegmentationMode): Promise<void> => {
    try {
      await setSetting('transcription.segmentationMode', mode);
    } catch (saveError) {
      logger.error('保存字幕分句设置失败', { mode, error: saveError });
      toast.error(t('transcript.segmentationSaveFailed'));
    }
  };

  return (
    <div className={containerClass}>
      <TooltippedButton
        icon={Captions}
        iconClassName="mr-2 h-4 w-4 shrink-0"
        text={<span className="truncate">{t('transcript.button')}</span>}
        onClick={startTranscriptionForCurrentVideo}
        tooltipMd={tooltipMd}
        variant="ghost"
        className="flex-1 min-w-0 h-full rounded-l-[11px] rounded-r-none border-0 bg-transparent hover:bg-muted/50 pl-3 pr-2 text-xs font-medium text-foreground/80 hover:text-foreground transition-colors shadow-none"
        dot={showSubtitleNudge}
      />

      <span className="h-4 w-px shrink-0 bg-border/70" aria-hidden />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t('transcript.segmentationMenuAria')}
            className="h-full rounded-r-[11px] rounded-l-none pl-2.5 pr-2 gap-1 text-xs font-medium whitespace-nowrap text-foreground/80 hover:text-foreground hover:bg-muted/50 inline-flex items-center justify-center transition-colors select-none shrink-0 cursor-pointer"
          >
            {activeMode && <span>{t(`transcript.segmentationMode.${activeMode}.label`)}</span>}
            <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel>{t('transcript.segmentationMenuTitle')}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup value={activeMode ?? undefined}>
            {TRANSCRIPTION_SEGMENTATION_MODES.map((mode) => (
              <DropdownMenuRadioItem
                key={mode}
                value={mode}
                onSelect={() => void handleSelectMode(mode)}
                className="py-2"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span>{t(`transcript.segmentationMode.${mode}.label`)}</span>
                  <span className="text-xs font-normal leading-snug text-muted-foreground">
                    {t(`transcript.segmentationMode.${mode}.desc`)}
                  </span>
                </div>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
