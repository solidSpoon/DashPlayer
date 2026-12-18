import React, { useState } from 'react';
import { AudioLines, RotateCcw } from 'lucide-react';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import { shallow } from 'zustand/shallow';

import { Button } from '@/fronted/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/fronted/components/ui/popover';
import { Slider } from '@/fronted/components/ui/slider';
import { Switch } from '@/fronted/components/ui/switch';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import {
  CONTROL_POPOVER_PANEL,
  CONTROL_POPOVER_SEPARATOR,
} from '@/fronted/features/player/components/ControlPopover';
import {
  type LoudnessLevel,
  type SoftenLevel,
  hasActiveAudioEnhancement,
  hasCustomizedAudioEnhancement,
  useAudioEnhance,
  useAudioEnhanceStore,
} from '@/fronted/features/player/audioEnhanceStore';
import { PlaybackSegments, ParameterSwitchRow, parameterSlider, parameterSwitch } from './PlaybackParameters';
import { cn } from '@/fronted/lib/utils';

/** 音频优化弹窗控件入参。 */
export interface AudioEnhanceControlProps {
  /** 弹窗底边到触发按钮顶边的间距，按宿主控制条形状取值 */
  popoverOffset: number;
  /** 触发按钮在宿主控制条上的外观覆盖类名 */
  triggerClassName?: string;
  /** 宿主控制条色调：深色视频条传 dark，随主题适配的播客条传 adaptive */
  tone?: 'dark' | 'adaptive';
  /** 弹窗展开或收起时通知宿主控制条保持或恢复显隐状态 */
  onOpenChange?: (open: boolean) => void;
}

const LOUDNESS_OPTIONS: readonly LoudnessLevel[] = ['off', 'normal', 'strong'];
const SOFTEN_OPTIONS: readonly SoftenLevel[] = ['off', 'light', 'strong'];

/** 弹窗内分段选择器的通用渲染入参。 */
interface SegmentedRowProps<T extends string> {
  label: string;
  description: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}

/**
 * 弹窗内「标签 + 三段选择器」行组件。
 *
 * @param props 行标题、悬浮说明、当前值及候选档位
 * @returns 渲染好的分段选择行
 */
function SegmentedRow<T extends string>({
  label,
  description,
  value,
  options,
  onChange,
}: SegmentedRowProps<T>) {
  return (
    <div className="grid grid-cols-[1fr_158px] items-center gap-2 px-1 py-1" title={description}>
      <span className="text-xs text-neutral-200 select-none shrink-0">{label}</span>
      <PlaybackSegments
        compact
        label={label}
        options={options.map(option => ({
          label: option.label,
          selected: option.value === value,
          onSelect: () => onChange(option.value),
        }))}
      />
    </div>
  );
}

/**
 * 播放器控制条音频优化入口与弹出调节面板。
 * 提供总开关（便于随时 A/B 对比原声）、音量放大、响度均衡、柔和护耳、人声清晰与单声道合并。
 *
 * @param props 弹窗偏移、按钮色调及展开状态回调
 * @returns 音频优化按钮与弹窗
 */
export default function AudioEnhanceControl({
  popoverOffset,
  triggerClassName,
  tone = 'dark',
  onOpenChange,
}: AudioEnhanceControlProps) {
  const { t } = useI18nTranslation('player');
  const [open, setOpen] = useState(false);

  const config = useAudioEnhance(
    (s) => ({
      enabled: s.enabled,
      volumeBoost: s.volumeBoost,
      loudness: s.loudness,
      soften: s.soften,
      voiceClarity: s.voiceClarity,
      mono: s.mono,
    }),
    shallow
  );
  const setEnabled = useAudioEnhanceStore((s) => s.setEnabled);
  const setVolumeBoost = useAudioEnhanceStore((s) => s.setVolumeBoost);
  const setLoudness = useAudioEnhanceStore((s) => s.setLoudness);
  const setSoften = useAudioEnhanceStore((s) => s.setSoften);
  const setVoiceClarity = useAudioEnhanceStore((s) => s.setVoiceClarity);
  const setMono = useAudioEnhanceStore((s) => s.setMono);
  const reset = useAudioEnhanceStore((s) => s.reset);

  const customized = hasCustomizedAudioEnhancement(config);
  const active = hasActiveAudioEnhancement(config);
  const boostPercent = Math.round(config.volumeBoost * 100);

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };

  const activeButtonClass =
    tone === 'dark'
      ? 'text-primary bg-primary/15 hover:bg-primary/20 hover:text-primary'
      : 'text-primary bg-primary/10 ring-1 ring-primary/25 hover:bg-primary/15 hover:text-primary';

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <TooltipProvider delayDuration={300}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={t('audioEnhance.title')}
                aria-expanded={open}
                className={cn(
                  'h-8 w-8 rounded-lg text-inherit hover:bg-black/5 dark:hover:bg-white/15 transition-colors shrink-0',
                  triggerClassName,
                  active && activeButtonClass
                )}
              >
                <AudioLines className="w-4 h-4" />
              </Button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent side="top">
            {active ? t('audioEnhance.tooltipActive') : t('audioEnhance.tooltipIdle')}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>

      <PopoverContent
        side="top"
        align="end"
        sideOffset={popoverOffset}
        className={cn(CONTROL_POPOVER_PANEL, 'w-72 p-3')}
      >
        <div className="flex items-center justify-between gap-2 pb-1.5">
          <span className="ui-control text-white">{t('audioEnhance.title')}</span>
          <div className="flex items-center gap-1.5">
            {customized && (
              <button
                type="button"
                onClick={reset}
                title={t('audioEnhance.reset')}
                aria-label={t('audioEnhance.reset')}
                className="w-6 h-6 rounded-md flex items-center justify-center text-neutral-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
            <Switch
              checked={config.enabled}
              onCheckedChange={setEnabled}
              aria-label={t('audioEnhance.masterSwitch')}
              className={parameterSwitch}
            />
          </div>
        </div>

        <div className={CONTROL_POPOVER_SEPARATOR} />

        <div className={cn('flex flex-col gap-1.5 pt-1.5 transition-opacity', !config.enabled && 'opacity-60')}>
          <div className="px-1 py-1" title={t('audioEnhance.volumeBoostHint')}>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs text-neutral-200 select-none">{t('audioEnhance.volumeBoost')}</span>
              <span className="text-xs font-mono tabular-nums text-neutral-300">{boostPercent}%</span>
            </div>
            <Slider
              min={100}
              max={200}
              step={5}
              value={[boostPercent]}
              {...parameterSlider}
              onValueChange={(values) => {
                const next = values[0];
                if (typeof next === 'number') {
                  setVolumeBoost(next / 100);
                }
              }}
            />
          </div>

          <SegmentedRow
            label={t('audioEnhance.loudness')}
            description={t('audioEnhance.loudnessHint')}
            value={config.loudness}
            options={LOUDNESS_OPTIONS.map((level) => ({
              value: level,
              label: t(`audioEnhance.loudnessLevels.${level}`),
            }))}
            onChange={setLoudness}
          />

          <SegmentedRow
            label={t('audioEnhance.soften')}
            description={t('audioEnhance.softenHint')}
            value={config.soften}
            options={SOFTEN_OPTIONS.map((level) => ({
              value: level,
              label: t(`audioEnhance.softenLevels.${level}`),
            }))}
            onChange={setSoften}
          />

          <ParameterSwitchRow
            label={t('audioEnhance.voiceClarity')}
            description={t('audioEnhance.voiceClarityHint')}
            checked={config.voiceClarity}
            onCheckedChange={setVoiceClarity}
          />

          <ParameterSwitchRow
            label={t('audioEnhance.mono')}
            description={t('audioEnhance.monoHint')}
            checked={config.mono}
            onCheckedChange={setMono}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
