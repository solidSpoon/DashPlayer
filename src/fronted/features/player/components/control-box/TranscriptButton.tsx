import React from 'react';
import { codeBlock } from 'common-tags';
import { Captions, Check, ChevronDown } from 'lucide-react';
import toast from 'react-hot-toast';
import TooltippedButton from '@/fronted/components/shared/common/TooltippedButton';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/fronted/components/ui/dropdown-menu';
import useFile from '@/fronted/features/file-browser/fileStore';
import useSetting from '@/fronted/features/settings/settingsStore';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import useSWR from 'swr';
import { SWR_KEY } from '@/fronted/lib/swr-util';
import { cn } from '@/fronted/lib/utils';
import { transcriptApi } from '@/fronted/features/transcript/transcriptApi';
import { useSubtitleSuspicionNudge } from '@/fronted/features/player/hooks/useSubtitleSuspicionNudge';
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

/**
 * 展示当前视频的后端转录状态，并允许直接启动转录或切换分句长度风格。
 *
 * 左侧主按钮按当前全局默认分句风格生成字幕；右侧下拉触发区直接展示
 * 当前分句模式名与下拉箭头，点击后可切换「标准」或「完整句」全局默认分句风格，
 * 选择后仅保存设置，不自动触发转录。
 * 字幕可疑（可能挂错或缺失）且该视频没有排队中/运行中的转录任务时，
 * 图标右上角显示小圆点，提示用户生成字幕。
 *
 * @param props 按钮样式属性。
 * @returns 播放器转录 Split Button。
 */
export default function TranscriptButton({ className }: TranscriptButtonProps) {
  const { t } = useI18nTranslation('player');
  const videoPath = useFile((s) => s.videoPath);
  const rawMode = useSetting((s) => s.setting('transcription.segmentationMode'));
  const setSetting = useSetting((s) => s.setSetting);
  const showSubtitleNudge = useSubtitleSuspicionNudge();
  const { data: tasks = [], error, mutate } = useSWR(
    SWR_KEY.TRANSCRIPTION_TASKS,
    transcriptApi.listTasks,
  );
  if (error) {
    throw error;
  }

  const activeMode: TranscriptionSegmentationMode | null =
    (TRANSCRIPTION_SEGMENTATION_MODES as readonly string[]).includes(rawMode)
      ? (rawMode as TranscriptionSegmentationMode)
      : null;

  const currentVideoTask = tasks.find((task) => task.file === videoPath);
  const isInProgress =
    currentVideoTask?.status === 'in_progress' || currentVideoTask?.status === 'init';

  /**
   * 根据后端任务状态生成按钮短文案。
   *
   * @returns 当前按钮文案。
   */
  const getStatusText = (): string => {
    if (!currentVideoTask || !currentVideoTask.status) return t('transcript.button');
    switch (currentVideoTask.status) {
      case 'init':
        return t('transcript.statusInit');
      case 'in_progress': {
        const result = currentVideoTask.result;
        if (result?.phase === 'preparing') {
          return t('transcript.statusPreparing');
        }
        if (result?.phase === 'finishing') {
          return t('transcript.statusFinishing');
        }
        if (result?.phase === 'generating') {
          if (typeof result.currentChunk === 'number' && typeof result.totalChunks === 'number' && result.totalChunks > 0) {
            const percent = Math.min(99, Math.floor((result.currentChunk / result.totalChunks) * 100));
            return t('transcript.statusGenerating', { progress: percent });
          }
        }
        const message = result?.message || t('transcript.statusInProgress');
        return message.length > 10 ? message.substring(0, 10) + '...' : message;
      }
      case 'done':
      default:
        return t('transcript.button');
    }
  };

  const tooltipMd = codeBlock`
  #### ${t('transcript.tooltipTitle')}
  ${t('transcript.tooltipBody')}
  ${activeMode ? `\n${t('transcript.tooltipCurrentMode', { mode: t(`transcript.segmentationMode.${activeMode}.label`) })}` : ''}
  `;

  /**
   * 按当前默认分句风格启动当前视频的后端转录任务。
   */
  const handleClick = async (): Promise<void> => {
    await startTranscriptionForCurrentVideo();
    await mutate();
  };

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
    <div
      className={cn(
        'flex items-center w-full h-9 rounded-xl border border-border/70 bg-muted/25 hover:border-border transition-colors shadow-none',
        className,
      )}
    >
      <TooltippedButton
        icon={Captions}
        iconClassName="mr-2 h-4 w-4 shrink-0"
        text={<span className="truncate">{getStatusText()}</span>}
        disabled={isInProgress}
        onClick={handleClick}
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
            disabled={isInProgress}
            aria-label={t('transcript.segmentationMenuAria')}
            className="h-full rounded-r-[11px] rounded-l-none pl-2.5 pr-2 gap-1 text-xs font-medium whitespace-nowrap text-foreground/80 hover:text-foreground hover:bg-muted/50 disabled:pointer-events-none disabled:opacity-50 inline-flex items-center justify-center transition-colors select-none shrink-0 cursor-pointer"
          >
            {activeMode && <span>{t(`transcript.segmentationMode.${activeMode}.label`)}</span>}
            <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
            {t('transcript.segmentationMenuTitle')}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {TRANSCRIPTION_SEGMENTATION_MODES.map((mode) => {
            const isSelected = activeMode === mode;
            return (
              <DropdownMenuItem
                key={mode}
                onSelect={() => {
                  void handleSelectMode(mode);
                }}
                className="items-start gap-2 py-2 cursor-pointer"
              >
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                  {isSelected && <Check className="h-3.5 w-3.5 text-primary" />}
                </span>
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className={cn('text-xs font-medium', isSelected && 'text-primary')}>
                    {t(`transcript.segmentationMode.${mode}.label`)}
                  </span>
                  <span className="text-[11px] leading-snug text-muted-foreground">
                    {t(`transcript.segmentationMode.${mode}.desc`)}
                  </span>
                </div>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
