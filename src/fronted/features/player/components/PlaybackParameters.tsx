import { useRef, useState, type KeyboardEvent } from 'react';
import { Minus, Plus } from 'lucide-react';
import { Switch } from '@/fronted/components/ui/switch';
import { cn } from '@/fronted/lib/utils';

/** 一行互斥的快捷档位。自定义数值不匹配任何档位时，全部保持未选中。 */
interface PlaybackSegmentsProps {
    label: string;
    options: readonly {
        label: string;
        selected: boolean;
        onSelect: () => void;
        title?: string;
    }[];
    compact?: boolean;
}

/** 等宽选项共用一个滑块，切换时只移动滑块，不改变文字尺寸和布局。 */
export function PlaybackSegments({ label, options, compact }: PlaybackSegmentsProps) {
    const active = options.findIndex(option => option.selected);

    /** 方向键在本组内循环选择，避免同时触发播放器切句。 */
    const navigate = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
        const delta = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (!delta) return;
        event.preventDefault();
        event.stopPropagation();
        const next = (index + delta + options.length) % options.length;
        event.currentTarget.parentElement?.querySelectorAll('button')[next].focus();
        options[next].onSelect();
    };

    return (
        <div
            role="radiogroup"
            aria-label={label}
            className={cn(
                'grid grid-flow-col auto-cols-fr relative isolate min-w-0 rounded-lg bg-white/[0.065] border-2 border-transparent select-none',
                compact ? 'h-6 text-[11px]' : 'h-7 text-xs',
            )}
        >
            {active >= 0 && (
                <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 rounded-md bg-[#e5e5e7] shadow-sm motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out"
                    style={{ width: `${100 / options.length}%`, transform: `translateX(${active * 100}%)` }}
                />
            )}
            {options.map((option, index) => (
                <button
                    key={option.label}
                    type="button"
                    role="radio"
                    aria-checked={option.selected}
                    tabIndex={index === Math.max(active, 0) ? 0 : -1}
                    title={option.title}
                    onKeyDown={event => navigate(event, index)}
                    onClick={option.onSelect}
                    className={cn(
                        'relative truncate rounded-md font-medium tabular-nums cursor-pointer focus-visible:outline-2 focus-visible:outline-primary',
                        compact ? 'px-1.5' : 'px-0.5',
                        option.selected ? 'text-neutral-900' : 'text-neutral-300 hover:text-white hover:bg-white/[0.07]',
                    )}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}

/** 数值与边界由使用方控制，保留倍速、遍数、停顿各自的步长。 */
interface StepperProps {
    label: string;
    value: number;
    /** 非编辑状态下带单位的显示文本。 */
    valueText: string;
    min: number;
    max: number;
    /** 加减按钮的步长，直接输入可精确到指定小数位。 */
    step: number;
    decimals: number;
    onChange: (value: number) => void;
}

const stepButton = 'size-6 grid place-items-center rounded-md text-neutral-300 enabled:hover:bg-white/10 enabled:hover:text-white disabled:opacity-30 enabled:cursor-pointer transition-colors';

/** 直接键入时只更新草稿，失焦提交合法值，取消或输入无效时保留原参数。 */
export function InlineStepper({ label, value, valueText, min, max, step, decimals, onChange }: StepperProps) {
    const [draft, setDraft] = useState<string | null>(null);
    const cancelled = useRef(false);
    const text = draft?.trim() ?? String(value);
    const parsed = Number(text);
    const valid = /^([0-9]+[.]?[0-9]*|[.][0-9]+)$/.test(text)
        && parsed >= min && parsed <= max && Number(parsed.toFixed(decimals)) === parsed;

    /** 步进仅在边界处截停，沿用各参数原有的精度。 */
    const adjust = (direction: number) => {
        const next = Number((value + direction * step).toFixed(decimals));
        onChange(Math.max(min, Math.min(max, next)));
    };

    return (
        <div className="inline-flex shrink-0 items-center rounded-lg bg-white/[0.065]">
            <button type="button" disabled={value <= min} onClick={() => adjust(-1)} aria-label="−" className={stepButton}>
                <Minus className="size-3.5" />
            </button>
            <div className="relative w-12 text-xs tabular-nums text-white font-medium text-center">
                <input
                    data-playback-value
                    type="text"
                    inputMode={decimals ? 'decimal' : 'numeric'}
                    aria-label={label}
                    aria-invalid={draft !== null && !valid}
                    title={`${label} · ${min}–${max}`}
                    className="peer h-6 w-full rounded-md text-center text-transparent cursor-text select-text outline-none hover:bg-white/10 focus:bg-black/30 focus:text-white focus:ring-1 focus:ring-white/50 focus:aria-invalid:ring-amber-400"
                    value={draft ?? String(value)}
                    onFocus={event => {
                        cancelled.current = false;
                        event.currentTarget.select();
                    }}
                    onChange={event => setDraft(event.target.value)}
                    onBlur={() => {
                        if (!cancelled.current && draft !== null && valid && parsed !== value) onChange(parsed);
                        setDraft(null);
                    }}
                    onKeyDown={event => {
                        event.stopPropagation();
                        if (event.nativeEvent.isComposing) return;
                        if (event.key === 'Escape' || event.key === 'Enter') {
                            event.preventDefault();
                            if (event.key === 'Enter' && !valid) {
                                event.currentTarget.select();
                                return;
                            }
                            cancelled.current = event.key === 'Escape';
                            event.currentTarget.blur();
                        }
                    }}
                />
                <span aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center peer-focus:hidden">
                    {valueText}
                </span>
                {draft !== null && !valid && (
                    <span role="status" className="absolute top-full right-0 mt-1 z-10 rounded bg-neutral-950 px-2 py-1 text-amber-300 whitespace-nowrap pointer-events-none">
                        {min} – {max}
                    </span>
                )}
            </div>
            <button type="button" disabled={value >= max} onClick={() => adjust(1)} aria-label="+" className={stepButton}>
                <Plus className="size-3.5" />
            </button>
        </div>
    );
}

/** 两个深色菜单共用的调节轨道，保留可见的拖动点。 */
export const parameterSlider = {
    trackClassName: 'h-[3px] group-hover:h-1 bg-white/20 dark:bg-white/20',
    thumbClassName: 'scale-100 opacity-100 bg-white border-0 shadow-sm',
};

/** 播放器菜单始终为深色，亮暗主题下均保持白色开关滑块。 */
export const parameterSwitch = 'scale-75 origin-right data-[state=unchecked]:bg-white/25 [&>span]:bg-white [&>span[data-state=checked]]:bg-primary-foreground';

/** 一项可独立切换的播放参数。 */
interface SwitchRowProps {
    label: string;
    description: string;
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
}

/** 标签和开关共享一个点击区域，键盘只需聚焦一次。 */
export function ParameterSwitchRow({ label, description, checked, onCheckedChange }: SwitchRowProps) {
    return (
        <label className="flex items-center justify-between gap-2 px-1 py-1 rounded-lg hover:bg-white/5 cursor-pointer select-none" title={description}>
            <span className="text-xs text-neutral-200">{label}</span>
            <Switch checked={checked} onCheckedChange={onCheckedChange} aria-label={label} className={parameterSwitch} />
        </label>
    );
}
