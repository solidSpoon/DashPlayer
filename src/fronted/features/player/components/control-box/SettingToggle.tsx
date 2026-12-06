import React from 'react';
import WithMarkdownTooltip from '@/fronted/components/shared/common/WithMarkdownTooltip';
import { cn } from '@/fronted/lib/utils';

type IconType = React.ComponentType<React.SVGProps<SVGSVGElement>>;

interface SettingToggleProps {
  id: string;
  label: string;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  icon?: IconType;
  tooltipMd?: string;
  className?: string;
  labelClassName?: string;
}

/**
 * 播放控制面板中的磁贴开关：左侧图标 + 文案，开启态以主题主色高亮。
 */
export default function SettingToggle({
  id,
  label,
  checked,
  onCheckedChange,
  icon: Icon,
  tooltipMd,
  className,
  labelClassName,
}: SettingToggleProps) {
  const tile = (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'group flex w-full items-center justify-start gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all duration-150 select-none cursor-pointer',
        checked
          ? 'border-border/70 bg-primary/15 text-foreground hover:bg-primary/20 hover:border-border'
          : 'border-border/70 bg-muted/25 text-foreground/80 hover:bg-muted/50 hover:border-border hover:text-foreground',
        className,
      )}
    >
      {Icon && (
        <Icon
          className={cn(
            'h-4 w-4 shrink-0 transition-colors',
            checked && 'text-amber-600 dark:text-primary',
          )}
        />
      )}
      <span className={cn('truncate leading-none', labelClassName)}>{label}</span>
    </button>
  );

  return tooltipMd ? (
    <WithMarkdownTooltip md={tooltipMd}>{tile}</WithMarkdownTooltip>
  ) : (
    tile
  );
}
