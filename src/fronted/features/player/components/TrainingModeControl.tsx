import { useEffect, useRef, useState } from 'react';
import {
    BookmarkPlus,
    Check,
    Minus,
    Plus,
    RotateCcw,
    Save,
    SlidersHorizontal,
    Trash2,
    X,
} from 'lucide-react';
import { useTranslation as useI18nTranslation } from 'react-i18next';

import { Input } from '@/fronted/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/fronted/components/ui/popover';
import { Slider } from '@/fronted/components/ui/slider';
import { Switch } from '@/fronted/components/ui/switch';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import { CONTROL_POPOVER_PANEL } from '@/fronted/features/player/components/ControlPopover';
import { playerActions } from '@/fronted/features/player/components/PlayerActions';
import { usePlayerState } from '@/fronted/features/player/playerState';
import { usePlayer } from '@/fronted/features/player/playerStore';
import {
    createBuiltinTrainingPresets,
    type TrainingGapSpec,
    type TrainingPreset,
    type TrainingRepeatSpec,
    type TrainingSpeedSpec,
    useTrainingModeStore,
} from '@/fronted/features/player/trainingStore';
import useSetting from '@/fronted/features/settings/settingsStore';
import { cn } from '@/fronted/lib/utils';

/** 深色控制条上按钮的 hover 外观（与 PlaybackGlobalControls 保持一致）。 */
const DARK_BAR_BUTTON_HOVER = 'hover:bg-white/15 hover:text-white';

/** 深色控制条上带文字/徽章的按钮外观。 */
const TEXT_BUTTON_CLASS =
    'flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium leading-none transition-colors shrink-0';

/** 控制条按钮上的状态徽章（倍速 / 第 N 遍 / 停顿倒计时 / 等待）。 */
const MODE_BADGE_CLASS =
    'font-mono text-[10px] font-medium leading-none bg-white/15 text-white/90 px-1.5 py-0.5 rounded';

/** 倍速常用档位（固定模式与递进模式共用，最高可通过步进器或滑块调至 4.0x）。 */
const SPEED_QUICK_CHOICES = [0.5, 0.75, 0.8, 1.0, 1.25, 1.5, 1.75, 2.0] as const;

/** 每句遍数常用档位。 */
const REPEAT_PRESETS = [1, 2, 3, 5] as const;

/** 句末固定停顿常用秒数。 */
const FIXED_GAP_PRESETS = [1, 2, 3, 5] as const;

/** 跟读留白常用倍率。 */
const DYNAMIC_GAP_PRESETS = [1.0, 1.5, 2.0] as const;

/** 出厂内置预设快照（用于判断内置预设是否被修改过以显示恢复按钮）。 */
const FACTORY_BUILTINS = new Map(
    createBuiltinTrainingPresets().map((p) => [p.id, p])
);

/**
 * 格式化数字标签：整数省略小数位，小数保留最多两位去尾零。
 */
function formatNum(value: number): string {
    return Number(value.toFixed(2)).toString();
}

/**
 * 把快捷键配置渲染成提示后缀。
 */
function formatShortcut(key?: string): string {
    return key ? ` (${key})` : '';
}

/**
 * 比较两份播放模式参数是否完全一致（忽略 id / name / builtin）。
 */
function isSameModeSpec(
    a: Pick<TrainingPreset, 'speed' | 'repeat' | 'gap' | 'skipGap' | 'rewindOnResume'>,
    b: Pick<TrainingPreset, 'speed' | 'repeat' | 'gap' | 'skipGap' | 'rewindOnResume'>
): boolean {
    if (a.skipGap !== b.skipGap || a.rewindOnResume !== b.rewindOnResume) return false;

    if (a.speed.mode !== b.speed.mode) return false;
    if (a.speed.mode === 'fixed' && b.speed.mode === 'fixed') {
        if (Math.abs(a.speed.rate - b.speed.rate) > 0.001) return false;
    } else if (a.speed.mode === 'progressive' && b.speed.mode === 'progressive') {
        const bRates = b.speed.rates;
        if (
            a.speed.rates.length !== bRates.length ||
            a.speed.rates.some((r, i) => Math.abs(r - bRates[i]) > 0.001)
        ) {
            return false;
        }
    }

    // 递进倍速时遍数由序列长度决定，无需额外比对 repeat
    if (a.speed.mode === 'fixed') {
        if (a.repeat.type !== b.repeat.type) return false;
        if (a.repeat.type === 'count' && b.repeat.type === 'count' && a.repeat.times !== b.repeat.times) {
            return false;
        }
    }

    if (a.gap.mode !== b.gap.mode) return false;
    if (a.gap.mode === 'fixed' && b.gap.mode === 'fixed' && Math.abs(a.gap.seconds - b.gap.seconds) > 0.01) {
        return false;
    }
    if (a.gap.mode === 'dynamic' && b.gap.mode === 'dynamic' && Math.abs(a.gap.ratio - b.gap.ratio) > 0.01) {
        return false;
    }

    return true;
}

/** 播放模式控制面板入参。 */
export interface TrainingModeControlProps {
    /** 弹窗底边到触发按钮顶边的间距，按宿主控制条形状取值 */
    popoverOffset: number;
    /** 弹窗展开/收起时回调，供宿主控制条保持可见 */
    onOpenChange?: (open: boolean) => void;
}

/**
 * 播放器控制条「播放模式」一体化控制面板（合并了原播放倍速与精听训练）：
 * - 左栏：预设方案列表，点击即切换并加载全部参数；
 * - 右栏：倍速（固定/递进）、每句遍数、句末停顿（最高 30s）、辅助开关全部平铺实时微调，高度恒定零跳动；
 * - 底部：支持不保存直接临时生效，也可一键「更新当前预设」或原地「存为新预设」。
 *
 * @returns 播放模式按钮与左右分栏一体化面板。
 */
export function TrainingModeControl({ popoverOffset, onOpenChange }: TrainingModeControlProps) {
    const { t } = useI18nTranslation('player');
    const [open, setOpen] = useState(false);
    const [selectedRateIdx, setSelectedRateIdx] = useState(0);
    const [savingNew, setSavingNew] = useState(false);
    const [newPresetName, setNewPresetName] = useState('');
    const [confirmRestore, setConfirmRestore] = useState(false);
    const saveInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        onOpenChange?.(open);
    }, [open, onOpenChange]);

    const handleOpenChange = (nextOpen: boolean) => {
        setOpen(nextOpen);
        if (!nextOpen) {
            setSavingNew(false);
            setNewPresetName('');
            setConfirmRestore(false);
        }
    };

    const playbackRate = usePlayerState((s) => s.playbackRate);
    const activePresetId = usePlayer((s) => s.activePresetId);
    const singleRepeat = usePlayer((s) => s.singleRepeat);
    const sentenceGapMode = usePlayer((s) => s.sentenceGapMode);
    const sentenceGapPause = usePlayer((s) => s.sentenceGapPause);
    const sentenceLoop = usePlayer((s) => s.sentenceLoop);
    const activePlan = usePlayer((s) => s.activePlan);
    const loopPassThrough = usePlayer((s) => s.loopPassThrough);

    const presets = useTrainingModeStore((s) => s.presets);
    const trainingConfig = useTrainingModeStore((s) => s.config);
    const updateTrainingConfig = useTrainingModeStore((s) => s.updateConfig);
    const addPreset = useTrainingModeStore((s) => s.addPreset);
    const updatePreset = useTrainingModeStore((s) => s.updatePreset);
    const deletePreset = useTrainingModeStore((s) => s.deletePreset);
    const togglePresetInCycle = useTrainingModeStore((s) => s.togglePresetInCycle);
    const restoreBuiltinPresets = useTrainingModeStore((s) => s.restoreBuiltinPresets);
    const skipGap = useTrainingModeStore((s) => s.skipGap);
    const rewindOnResume = useTrainingModeStore((s) => s.rewindOnResume);

    const repeatShortcut = useSetting((s) => s.setting('shortcut.repeatSingleSentence'));
    const autoPauseShortcut = useSetting((s) => s.setting('shortcut.autoPause'));
    const passThroughShortcut = useSetting((s) => s.setting('shortcut.passThroughNextSentence'));
    const cyclePresetShortcut = useSetting((s) => s.setting('shortcut.nextPlaybackRate'));

    const loopTimesActive = sentenceLoop !== null && !sentenceLoop.rates;
    const loopRatesActive = sentenceLoop !== null && !!sentenceLoop.rates;
    const gapActive = sentenceGapMode !== 'off';
    const isNormalFlow = !singleRepeat && sentenceLoop === null && !gapActive;
    const hasNonDefaultPlayback =
        !isNormalFlow || Math.abs(playbackRate - 1.0) > 0.001 || skipGap || rewindOnResume;
    const canPassThrough = !isNormalFlow;

    // 实时播放态快照（用于与当前选中的预设比对是否经过微调，以及保存为预设）
    const liveRates = loopRatesActive && sentenceLoop.rates
        ? sentenceLoop.rates
        : trainingConfig.progressiveRates;
    const safeSelectedRateIdx = Math.min(selectedRateIdx, Math.max(liveRates.length - 1, 0));

    const liveSpeed: TrainingSpeedSpec = loopRatesActive
        ? { mode: 'progressive', rates: [...liveRates] }
        : { mode: 'fixed', rate: Number(playbackRate.toFixed(2)) };
    const liveRepeat: TrainingRepeatSpec = singleRepeat
        ? { type: 'infinite' }
        : { type: 'count', times: loopTimesActive ? sentenceLoop.times : loopRatesActive ? liveRates.length : 1 };
    const liveGap: TrainingGapSpec =
        sentenceGapMode === 'fixed'
            ? { mode: 'fixed', seconds: trainingConfig.gapFixedSeconds }
            : sentenceGapMode === 'dynamic'
            ? { mode: 'dynamic', ratio: trainingConfig.gapDynamicRatio }
            : sentenceGapMode === 'manual'
            ? { mode: 'manual' }
            : { mode: 'off' };
    const liveSpec = {
        speed: liveSpeed,
        repeat: liveRepeat,
        gap: liveGap,
        skipGap,
        rewindOnResume,
    };

    const activePreset = activePresetId ? presets.find((p) => p.id === activePresetId) ?? null : null;
    const isModifiedFromPreset = activePreset ? !isSameModeSpec(liveSpec, activePreset) : hasNonDefaultPlayback;

    /**
     * 解析预设显示名称。
     */
    const getPresetDisplayName = (preset: TrainingPreset): string =>
        preset.name || (preset.builtin ? t(`playbackMode.builtin.${preset.id}`) : preset.id);

    /**
     * 生成预设单行摘要（例：`1.25x · ×3 · 停顿 2s`、`0.75→1→1.25x`）。
     */
    const getPresetSummary = (preset: TrainingPreset): string => {
        const parts: string[] = [];
        if (preset.speed.mode === 'progressive') {
            parts.push(preset.speed.rates.map((r) => `${formatNum(r)}x`).join('→'));
        } else {
            if (Math.abs(preset.speed.rate - 1.0) > 0.001 || (preset.repeat.type === 'count' && preset.repeat.times === 1 && preset.gap.mode === 'off')) {
                parts.push(`${formatNum(preset.speed.rate)}x`);
            }
            if (preset.repeat.type === 'infinite') {
                parts.push('∞');
            } else if (preset.repeat.times > 1) {
                parts.push(`×${preset.repeat.times}`);
            } else if (preset.gap.mode !== 'off') {
                parts.push(t('playbackMode.summaryOne'));
            }
        }
        if (preset.gap.mode === 'fixed') {
            parts.push(t('playbackMode.summaryFixed', { seconds: formatNum(preset.gap.seconds) }));
        } else if (preset.gap.mode === 'dynamic') {
            parts.push(t('playbackMode.summaryDynamic', { ratio: formatNum(preset.gap.ratio) }));
        } else if (preset.gap.mode === 'manual') {
            parts.push(t('playbackMode.summaryManual'));
        } else if (parts.length <= 1 && preset.speed.mode === 'fixed' && !preset.skipGap && !preset.rewindOnResume) {
            parts.push(t('playbackMode.summaryGapOff'));
        }
        if (preset.skipGap) {
            parts.push(t('playbackMode.summarySkipGap'));
        }
        if (preset.rewindOnResume) {
            parts.push(t('playbackMode.summaryRewind'));
        }
        return parts.join(' · ');
    };

    // 控制条按钮展示文本与徽章
    const buttonLabel = !isNormalFlow
        ? activePreset && activePreset.id !== 'normal'
            ? getPresetDisplayName(activePreset)
            : singleRepeat
            ? t('controlBar.modeSingleRepeat')
            : loopTimesActive
            ? t('controlBar.modeLoopTimes', { times: sentenceLoop.times })
            : loopRatesActive
            ? t('controlBar.modeLoopRates')
            : sentenceGapMode === 'manual'
            ? t('controlBar.modeAutoPause')
            : sentenceGapMode === 'dynamic'
            ? t('controlBar.modeShadowing')
            : t('controlBar.modeGapFixed')
        : t('playbackMode.buttonIdle');

    const loopCountText = activePlan
        ? `${String(activePlan.loopDone + 1).padStart(String(activePlan.loopTotal).length, '0')}/${activePlan.loopTotal}`
        : '';

    // 右侧实时调节动作
    const handleSelectFixedSpeed = (rate: number) => {
        const clamped = Math.max(Math.min(Number(rate.toFixed(2)), 4.0), 0.25);
        if (loopRatesActive) {
            playerActions.setSentenceLoop(null);
        }
        playerActions.setPlaybackRate(clamped);
    };

    const handleSwitchToProgressive = () => {
        const rates = trainingConfig.progressiveRates.length >= 2
            ? [...trainingConfig.progressiveRates]
            : [0.75, 1.0, 1.25];
        playerActions.setSentenceLoop({ times: rates.length, rates });
    };

    const handleUpdateProgressiveRates = (nextRates: number[]) => {
        updateTrainingConfig({ progressiveRates: nextRates });
        playerActions.setSentenceLoop({ times: nextRates.length, rates: nextRates });
    };

    const handleAdjustSelectedRate = (nextRate: number) => {
        const clamped = Math.max(Math.min(Number(nextRate.toFixed(2)), 4.0), 0.25);
        const next = liveRates.map((v, i) => (i === safeSelectedRateIdx ? clamped : v));
        handleUpdateProgressiveRates(next);
    };

    const handleSelectRepeatCount = (count: number) => {
        if (count === Infinity) {
            playerActions.setSingleRepeat(true);
            return;
        }
        const safe = Math.max(Math.min(Math.round(count), 20), 1);
        updateTrainingConfig({ repeatTimes: safe });
        if (safe === 1) {
            if (singleRepeat) playerActions.setSingleRepeat(false);
            if (sentenceLoop) playerActions.setSentenceLoop(null);
        } else {
            playerActions.setSentenceLoop({ times: safe });
        }
    };

    const handleSetFixedGap = (seconds: number) => {
        const safe = Math.max(Math.min(Number(seconds.toFixed(1)), 30.0), 0.5);
        updateTrainingConfig({ gapFixedSeconds: safe });
        playerActions.setSentenceGapMode('fixed');
    };

    const handleSetDynamicGap = (ratio: number) => {
        const safe = Math.max(Math.min(Number(ratio.toFixed(1)), 3.0), 0.5);
        updateTrainingConfig({ gapDynamicRatio: safe });
        playerActions.setSentenceGapMode('dynamic');
    };

    // 保存 / 更新预设
    const handleUpdateActivePreset = () => {
        if (!activePreset) return;
        const updated = updatePreset(activePreset.id, {
            name: activePreset.name,
            inCycle: activePreset.inCycle,
            ...liveSpec,
        });
        if (updated) {
            playerActions.applyTrainingPreset(updated);
        }
    };

    const handleStartSaveNew = () => {
        setSavingNew(true);
        setNewPresetName('');
        window.setTimeout(() => saveInputRef.current?.focus(), 0);
    };

    const handleConfirmSaveNew = () => {
        const fallback = getPresetSummary({
            id: 'tmp',
            name: '',
            inCycle: true,
            ...liveSpec,
        });
        const created = addPreset({
            name: newPresetName.trim() || fallback,
            inCycle: true,
            ...liveSpec,
        });
        playerActions.applyTrainingPreset(created);
        setSavingNew(false);
        setNewPresetName('');
    };

    const handleDeletePreset = (preset: TrainingPreset) => {
        if (preset.id === 'normal') return;
        deletePreset(preset.id);
        if (activePresetId === preset.id) {
            playerActions.clearTrainingPreset();
        }
    };

    const handleRestoreBuiltins = () => {
        restoreBuiltinPresets();
        setConfirmRestore(false);
        const factory = activePresetId ? FACTORY_BUILTINS.get(activePresetId) : undefined;
        if (factory) {
            playerActions.applyTrainingPreset(factory);
        }
    };

    // 检查官方预置是否被删除或修改过（仅当有变动时显示「还原预置」按钮）
    const hasBuiltinChanges = Array.from(FACTORY_BUILTINS.entries()).some(([id, factory]) => {
        const current = presets.find((p) => p.id === id);
        if (!current) return true;
        return current.name !== '' || !isSameModeSpec(current, factory);
    });

    return (
        <Popover open={open} onOpenChange={handleOpenChange}>
            <TooltipProvider delayDuration={300}>
                <Tooltip>
                    <TooltipTrigger asChild>
                        <PopoverTrigger asChild>
                            <button
                                type="button"
                                aria-expanded={open}
                                className={cn(
                                    TEXT_BUTTON_CLASS,
                                    hasNonDefaultPlayback
                                        ? 'text-white bg-white/15 ring-1 ring-white/20 hover:bg-white/20'
                                        : cn('text-white/80', DARK_BAR_BUTTON_HOVER)
                                )}
                            >
                                <SlidersHorizontal
                                    className={cn(
                                        'w-3.5 h-3.5 shrink-0 transition-colors',
                                        hasNonDefaultPlayback && 'text-primary'
                                    )}
                                />
                                <span className="font-sans max-w-[7rem] truncate">{buttonLabel}</span>

                                {/* 统一徽章区：放行态 > 循环/倒计时/倍速 */}
                                {loopPassThrough ? (
                                    <span className={cn(MODE_BADGE_CLASS, 'bg-primary/25 text-primary animate-pulse')}>
                                        {t('controlBar.badgePassThrough')}
                                    </span>
                                ) : (
                                    <span className="inline-flex items-center gap-1">
                                        {loopTimesActive && activePlan ? (
                                            <span className={MODE_BADGE_CLASS}>{loopCountText}</span>
                                        ) : loopRatesActive && activePlan ? (
                                            <>
                                                <span className={MODE_BADGE_CLASS}>{playbackRate.toFixed(2)}x</span>
                                                <span className="text-[10px] font-mono text-white/65">{`(${loopCountText})`}</span>
                                            </>
                                        ) : (
                                            <span className={cn(MODE_BADGE_CLASS, Math.abs(playbackRate - 1.0) > 0.001 && 'text-primary bg-primary/15')}>
                                                {`${formatNum(playbackRate)}x`}
                                            </span>
                                        )}
                                        {sentenceGapPause ? (
                                            sentenceGapPause.untilTs !== null ? (
                                                <GapCountdown
                                                    key={sentenceGapPause.untilTs}
                                                    untilTs={sentenceGapPause.untilTs}
                                                />
                                            ) : (
                                                <span className={cn(MODE_BADGE_CLASS, 'bg-primary/20 text-primary')}>
                                                    {t('playbackMode.badgeManualWait')}
                                                </span>
                                            )
                                        ) : null}
                                    </span>
                                )}
                            </button>
                        </PopoverTrigger>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-xs">
                        <div>
                            {activePreset
                                ? `${getPresetDisplayName(activePreset)}${isModifiedFromPreset ? ` (${t('playbackMode.modifiedTag')})` : ''} · ${getPresetSummary({ id: 'live', name: '', inCycle: true, ...liveSpec })}`
                                : getPresetSummary({ id: 'live', name: '', inCycle: true, ...liveSpec })}
                        </div>
                        {canPassThrough && passThroughShortcut && (
                            <div className="text-[11px] opacity-80 mt-0.5">
                                {t('controlBar.tooltipPassThroughHint', { shortcut: passThroughShortcut })}
                            </div>
                        )}
                    </TooltipContent>
                </Tooltip>
            </TooltipProvider>

            <PopoverContent
                side="top"
                align="end"
                sideOffset={popoverOffset}
                className={cn('w-[652px] max-w-[92vw] p-0 overflow-hidden', CONTROL_POPOVER_PANEL)}
            >
                <div className="flex min-h-[372px]">
                    {/* 左栏：预设方案列表 */}
                    <div className="w-[228px] shrink-0 border-r border-white/10 p-3 flex flex-col">
                        <div className="flex items-center justify-between gap-1 px-1 pb-2 h-6">
                            {confirmRestore ? (
                                <div className="flex items-center justify-between gap-1.5 w-full">
                                    <span className="text-[11px] text-amber-300 truncate">
                                        {t('playbackMode.confirmRestorePrompt')}
                                    </span>
                                    <div className="flex items-center gap-1 shrink-0">
                                        <button
                                            type="button"
                                            onClick={handleRestoreBuiltins}
                                            className="px-1.5 py-0.5 rounded bg-primary text-primary-foreground text-[10px] font-semibold hover:opacity-90 cursor-pointer"
                                        >
                                            {t('playbackMode.confirmRestoreYes')}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setConfirmRestore(false)}
                                            className="px-1.5 py-0.5 rounded text-[10px] text-neutral-400 hover:text-white hover:bg-white/10 cursor-pointer"
                                        >
                                            {t('playbackMode.cancel')}
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <>
                                    <span className="text-xs font-semibold text-white">
                                        {t('playbackMode.panelTitle')}
                                    </span>
                                    {hasBuiltinChanges && (
                                        <button
                                            type="button"
                                            onClick={() => setConfirmRestore(true)}
                                            title={t('playbackMode.restoreBuiltinsHint')}
                                            className="inline-flex items-center gap-1 text-[11px] text-neutral-400 hover:text-white transition-colors cursor-pointer"
                                        >
                                            <RotateCcw className="w-3 h-3" />
                                            <span>{t('playbackMode.restoreBuiltins')}</span>
                                        </button>
                                    )}
                                </>
                            )}
                        </div>

                        <div className="flex-1 flex flex-col gap-0.5 overflow-y-auto pr-1 max-h-[304px] [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.2)_transparent] [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/20 hover:[&::-webkit-scrollbar-thumb]:bg-white/35">
                            {presets.map((preset) => {
                                const selected = activePresetId === preset.id;
                                const displayName = getPresetDisplayName(preset);
                                const summary = getPresetSummary(preset);

                                return (
                                    <div
                                        key={preset.id}
                                        className={cn(
                                            'group flex items-center justify-between gap-1 rounded-lg transition-colors',
                                            selected
                                                ? 'bg-white/12 text-white'
                                                : 'text-neutral-300 hover:bg-white/[0.08] hover:text-white'
                                        )}
                                    >
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setSavingNew(false);
                                                setConfirmRestore(false);
                                                playerActions.applyTrainingPreset(preset);
                                            }}
                                            className="flex-1 min-w-0 flex items-center gap-2 px-2 py-1.5 text-left cursor-pointer"
                                        >
                                            <span className="w-3.5 shrink-0 flex items-center justify-center">
                                                {selected && <Check className="w-3.5 h-3.5 text-primary stroke-[2.5]" />}
                                            </span>
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-1 min-w-0">
                                                    <span className="text-xs font-medium truncate">
                                                        {displayName}
                                                    </span>
                                                    {selected && isModifiedFromPreset && (
                                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" title={t('playbackMode.modifiedTag')} />
                                                    )}
                                                </div>
                                                <div className="text-[10px] font-mono text-neutral-400 truncate">
                                                    {summary}
                                                </div>
                                            </div>
                                        </button>

                                        <div className="flex items-center gap-1 pr-1.5 shrink-0">
                                            {preset.id !== 'normal' && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeletePreset(preset)}
                                                    title={t('playbackMode.deletePreset')}
                                                    aria-label={t('playbackMode.deletePreset')}
                                                    className="w-5 h-5 rounded flex items-center justify-center text-neutral-500 opacity-0 group-hover:opacity-100 hover:bg-red-500/20 hover:text-red-300 transition-all cursor-pointer"
                                                >
                                                    <Trash2 className="w-3 h-3" />
                                                </button>
                                            )}
                                            <TooltipProvider delayDuration={250}>
                                                <Tooltip>
                                                    <TooltipTrigger asChild>
                                                        <button
                                                            type="button"
                                                            aria-pressed={preset.inCycle}
                                                            aria-label={t('playbackMode.cycleToggleAria', { name: displayName })}
                                                            onClick={() => togglePresetInCycle(preset.id)}
                                                            className={cn(
                                                                'h-[18px] min-w-[18px] px-1 rounded text-[10px] font-mono leading-none inline-flex items-center justify-center transition-all cursor-pointer select-none',
                                                                preset.inCycle
                                                                    ? 'bg-white/10 text-neutral-300 border border-white/15 hover:bg-white/20 hover:text-white'
                                                                    : 'opacity-0 group-hover:opacity-45 hover:!opacity-100 text-neutral-400 border border-dashed border-white/25'
                                                            )}
                                                        >
                                                            {(cyclePresetShortcut || 'P').toUpperCase()}
                                                        </button>
                                                    </TooltipTrigger>
                                                    <TooltipContent side="left" className="text-[11px]">
                                                        {preset.inCycle
                                                            ? t('playbackMode.cycleToggleRemoveHint', {
                                                                shortcut: (cyclePresetShortcut || 'P').toUpperCase(),
                                                            })
                                                            : t('playbackMode.cycleToggleAddHint', {
                                                                shortcut: (cyclePresetShortcut || 'P').toUpperCase(),
                                                            })}
                                                    </TooltipContent>
                                                </Tooltip>
                                            </TooltipProvider>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        {cyclePresetShortcut && (
                            <div className="pt-2 mt-1 border-t border-white/10 px-1 text-[10px] text-neutral-400 leading-snug select-none">
                                {t('playbackMode.cycleFooterTip', { shortcut: cyclePresetShortcut.toUpperCase() })}
                            </div>
                        )}
                    </div>

                    {/* 右栏：全部控制项实时微调（高度恒定，不跳转弹窗） */}
                    <div className="flex-1 min-w-0 p-3.5 flex flex-col justify-between gap-3">
                        <div className="flex flex-col gap-3">
                            {/* 1. 播放倍速（固定倍速 / 递进倍速二选一，彻底消除冲突） */}
                            <div className="flex flex-col gap-2">
                                <div className="flex items-center justify-between gap-2 h-6">
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-medium text-neutral-200 select-none">
                                            {t('playbackMode.speedLabel')}
                                        </span>
                                        <div
                                            role="radiogroup"
                                            aria-label={t('playbackMode.speedLabel')}
                                            className="inline-flex items-center rounded-md bg-white/10 p-0.5 gap-0.5"
                                        >
                                            <MiniTab
                                                selected={!loopRatesActive}
                                                label={t('playbackMode.speedFixed')}
                                                onClick={() => handleSelectFixedSpeed(playbackRate)}
                                            />
                                            <MiniTab
                                                selected={loopRatesActive}
                                                label={t('playbackMode.speedProgressive')}
                                                onClick={handleSwitchToProgressive}
                                            />
                                        </div>
                                    </div>

                                    {!loopRatesActive ? (
                                        <InlineStepper
                                            valueText={`${playbackRate.toFixed(2)}x`}
                                            onDec={() => handleSelectFixedSpeed(playbackRate - 0.05)}
                                            onInc={() => handleSelectFixedSpeed(playbackRate + 0.05)}
                                            decDisabled={playbackRate <= 0.25}
                                            incDisabled={playbackRate >= 4.0}
                                        />
                                    ) : (
                                        <InlineStepper
                                            valueText={`${(liveRates[safeSelectedRateIdx] ?? 1).toFixed(2)}x`}
                                            onDec={() => handleAdjustSelectedRate((liveRates[safeSelectedRateIdx] ?? 1) - 0.05)}
                                            onInc={() => handleAdjustSelectedRate((liveRates[safeSelectedRateIdx] ?? 1) + 0.05)}
                                            decDisabled={(liveRates[safeSelectedRateIdx] ?? 1) <= 0.25}
                                            incDisabled={(liveRates[safeSelectedRateIdx] ?? 1) >= 4.0}
                                        />
                                    )}
                                </div>

                                {/* 固定与递进共用恒定高度（58px）容器，互相切换绝不跳动 */}
                                <div className="h-[58px] flex flex-col justify-between">
                                    {!loopRatesActive ? (
                                        <>
                                            <div className="grid grid-cols-8 gap-1">
                                                {SPEED_QUICK_CHOICES.map((rate) => (
                                                    <button
                                                        key={rate}
                                                        type="button"
                                                        onClick={() => handleSelectFixedSpeed(rate)}
                                                        className={cn(
                                                            'h-6 rounded-md text-[10px] font-mono transition-colors cursor-pointer select-none',
                                                            Math.abs(playbackRate - rate) < 0.001
                                                                ? 'bg-primary text-primary-foreground font-semibold'
                                                                : 'bg-white/[0.06] text-neutral-300 hover:bg-white/15 hover:text-white'
                                                        )}
                                                    >
                                                        {formatNum(rate)}x
                                                    </button>
                                                ))}
                                            </div>
                                            <div className="h-6 flex items-center gap-2 px-0.5">
                                                <span className="text-[10px] font-mono text-neutral-500 shrink-0">0.25x</span>
                                                <Slider
                                                    min={0.25}
                                                    max={4.0}
                                                    step={0.05}
                                                    value={[Math.min(Math.max(playbackRate, 0.25), 4.0)]}
                                                    trackClassName="bg-white/20"
                                                    thumbClassName="scale-90 opacity-100 bg-white border-primary"
                                                    onValueChange={([v]) => {
                                                        if (typeof v === 'number') handleSelectFixedSpeed(v);
                                                    }}
                                                />
                                                <span className="text-[10px] font-mono text-neutral-500 shrink-0">4x</span>
                                            </div>
                                        </>
                                    ) : (
                                        <>
                                            {/* 可点倍速芯片链 */}
                                            <div className="h-6 flex items-center gap-1 overflow-x-auto">
                                                {liveRates.map((r, idx) => {
                                                    const active = idx === safeSelectedRateIdx;
                                                    return (
                                                        <div key={`${idx}-${r}`} className="inline-flex items-center gap-1 shrink-0">
                                                            {idx > 0 && <span className="text-[10px] text-neutral-500">→</span>}
                                                            <div
                                                                className={cn(
                                                                    'inline-flex items-center rounded-md border text-[11px] font-mono transition-colors',
                                                                    active
                                                                        ? 'border-primary bg-primary/20 text-white'
                                                                        : 'border-white/15 bg-white/[0.06] text-neutral-200 hover:bg-white/12'
                                                                )}
                                                            >
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setSelectedRateIdx(idx)}
                                                                    className="px-1.5 py-0.5 cursor-pointer"
                                                                >
                                                                    {formatNum(r)}x
                                                                </button>
                                                                {liveRates.length > 2 && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            const next = liveRates.filter((_, i) => i !== idx);
                                                                            handleUpdateProgressiveRates(next);
                                                                            setSelectedRateIdx(Math.min(safeSelectedRateIdx, next.length - 1));
                                                                        }}
                                                                        aria-label="remove"
                                                                        className="pr-1 text-neutral-400 hover:text-red-300 cursor-pointer"
                                                                    >
                                                                        <X className="w-2.5 h-2.5" />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                                {liveRates.length < 6 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            const next = [...liveRates, liveRates[liveRates.length - 1] ?? 1.0];
                                                            handleUpdateProgressiveRates(next);
                                                            setSelectedRateIdx(next.length - 1);
                                                        }}
                                                        className="h-6 px-1.5 rounded-md border border-dashed border-white/20 text-neutral-400 hover:text-white hover:border-white/40 inline-flex items-center shrink-0 cursor-pointer"
                                                        aria-label="add"
                                                    >
                                                        <Plus className="w-3 h-3" />
                                                    </button>
                                                )}
                                            </div>
                                            {/* 选中步骤的快捷倍速点选（超过 2x 可用右上角步进器调至 4x） */}
                                            <div className="grid grid-cols-8 gap-1">
                                                {SPEED_QUICK_CHOICES.map((choice) => (
                                                    <button
                                                        key={choice}
                                                        type="button"
                                                        onClick={() => handleAdjustSelectedRate(choice)}
                                                        className={cn(
                                                            'h-6 rounded-md text-[10px] font-mono transition-colors cursor-pointer select-none',
                                                            Math.abs((liveRates[safeSelectedRateIdx] ?? 1) - choice) < 0.001
                                                                ? 'bg-primary text-primary-foreground font-semibold'
                                                                : 'bg-white/[0.06] text-neutral-300 hover:bg-white/15 hover:text-white'
                                                        )}
                                                    >
                                                        {formatNum(choice)}x
                                                    </button>
                                                ))}
                                            </div>
                                        </>
                                    )}
                                </div>
                            </div>

                            {/* 2. 每句遍数（常驻 − / + 步进器，高度恒定） */}
                            <div className={cn('flex flex-col gap-2 transition-opacity', loopRatesActive && 'opacity-55')}>
                                <div className="flex items-center justify-between gap-2 h-6">
                                    <span className="text-xs font-medium text-neutral-200 select-none">
                                        {t('playbackMode.repeatLabel')}
                                    </span>
                                    {loopRatesActive ? (
                                        <span className="text-[11px] text-neutral-400">
                                            {t('playbackMode.repeatByRates', { count: liveRates.length })}
                                        </span>
                                    ) : singleRepeat ? (
                                        <span className="text-[11px] text-neutral-400">
                                            {t('playbackMode.repeatInfiniteHint')}{formatShortcut(repeatShortcut)}
                                        </span>
                                    ) : (
                                        <InlineStepper
                                            valueText={t('playbackMode.timesLabel', {
                                                times: loopTimesActive ? sentenceLoop.times : 1,
                                            })}
                                            onDec={() => handleSelectRepeatCount((loopTimesActive ? sentenceLoop.times : 1) - 1)}
                                            onInc={() => handleSelectRepeatCount((loopTimesActive ? sentenceLoop.times : 1) + 1)}
                                            decDisabled={!loopTimesActive || sentenceLoop.times <= 1}
                                            incDisabled={loopTimesActive && sentenceLoop.times >= 20}
                                        />
                                    )}
                                </div>
                                <div className="grid grid-cols-5 gap-1.5">
                                    {REPEAT_PRESETS.map((n) => (
                                        <OptionPill
                                            key={n}
                                            selected={!loopRatesActive && !singleRepeat && (loopTimesActive ? sentenceLoop.times : 1) === n}
                                            label={n === 1 ? t('playbackMode.summaryOne') : `×${n}`}
                                            onClick={() => handleSelectRepeatCount(n)}
                                        />
                                    ))}
                                    <OptionPill
                                        selected={singleRepeat}
                                        label="∞"
                                        title={repeatShortcut ? `${t('controlBar.rowSingleRepeat')} (${repeatShortcut})` : t('controlBar.rowSingleRepeat')}
                                        onClick={() => handleSelectRepeatCount(Infinity)}
                                    />
                                </div>
                            </div>

                            {/* 3. 句末停顿（常驻 − / + 步进器，固定最高 30s，高度恒定） */}
                            <div className="flex flex-col gap-2">
                                <div className="flex items-center justify-between gap-2 h-6">
                                    <span className="text-xs font-medium text-neutral-200 select-none">
                                        {t('playbackMode.gapLabel')}
                                    </span>
                                    {sentenceGapMode === 'fixed' ? (
                                        <InlineStepper
                                            valueText={`${trainingConfig.gapFixedSeconds.toFixed(1)}s`}
                                            onDec={() => handleSetFixedGap(trainingConfig.gapFixedSeconds - 0.5)}
                                            onInc={() => handleSetFixedGap(trainingConfig.gapFixedSeconds + 0.5)}
                                            decDisabled={trainingConfig.gapFixedSeconds <= 0.5}
                                            incDisabled={trainingConfig.gapFixedSeconds >= 30.0}
                                        />
                                    ) : sentenceGapMode === 'dynamic' ? (
                                        <InlineStepper
                                            valueText={`${trainingConfig.gapDynamicRatio.toFixed(1)}x`}
                                            onDec={() => handleSetDynamicGap(trainingConfig.gapDynamicRatio - 0.1)}
                                            onInc={() => handleSetDynamicGap(trainingConfig.gapDynamicRatio + 0.1)}
                                            decDisabled={trainingConfig.gapDynamicRatio <= 0.5}
                                            incDisabled={trainingConfig.gapDynamicRatio >= 3.0}
                                        />
                                    ) : (
                                        <span className="text-[11px] text-neutral-400">
                                            {sentenceGapMode === 'manual'
                                                ? `${t('playbackMode.gapManualHint')}${formatShortcut(autoPauseShortcut)}`
                                                : t('playbackMode.gapOffHint')}
                                        </span>
                                    )}
                                </div>
                                <div className="flex flex-col gap-1.5">
                                    <div className="grid grid-cols-6 gap-1.5">
                                        <OptionPill
                                            selected={sentenceGapMode === 'off'}
                                            label={t('playbackMode.gapOff')}
                                            onClick={() => playerActions.setSentenceGapMode('off')}
                                        />
                                        {FIXED_GAP_PRESETS.map((sec) => (
                                            <OptionPill
                                                key={sec}
                                                selected={sentenceGapMode === 'fixed' && Math.abs(trainingConfig.gapFixedSeconds - sec) < 0.01}
                                                label={`${sec}s`}
                                                onClick={() => handleSetFixedGap(sec)}
                                            />
                                        ))}
                                        <OptionPill
                                            selected={sentenceGapMode === 'manual'}
                                            label={t('playbackMode.gapManual')}
                                            onClick={() => playerActions.setSentenceGapMode('manual')}
                                        />
                                    </div>
                                    <div className="grid grid-cols-3 gap-1.5">
                                        {DYNAMIC_GAP_PRESETS.map((ratio) => (
                                            <OptionPill
                                                key={ratio}
                                                selected={sentenceGapMode === 'dynamic' && Math.abs(trainingConfig.gapDynamicRatio - ratio) < 0.01}
                                                label={t('playbackMode.gapDynamicChip', { ratio: formatNum(ratio) })}
                                                onClick={() => handleSetDynamicGap(ratio)}
                                            />
                                        ))}
                                    </div>
                                </div>
                            </div>

                            {/* 4. 辅助行为（合并进预设，双列平铺） */}
                            <div className="grid grid-cols-2 gap-2 pt-0.5">
                                <CompactSwitchCard
                                    label={t('controlBar.rowSkipGap')}
                                    description={t('controlBar.skipGapTitle')}
                                    checked={skipGap}
                                    onCheckedChange={(v) => playerActions.setSkipGap(v)}
                                />
                                <CompactSwitchCard
                                    label={t('controlBar.rowRewindOnResume')}
                                    description={t('controlBar.rewindTitle')}
                                    checked={rewindOnResume}
                                    onCheckedChange={(v) => playerActions.setRewindOnResume(v)}
                                />
                            </div>
                        </div>

                        {/* 底部操作栏（高度固定 32px，点击「存为新预设」原地变为名称输入框，绝不跳动） */}
                        <div className="pt-2.5 border-t border-white/10 flex items-center justify-between gap-2 h-[42px]">
                            {savingNew ? (
                                <div className="flex items-center gap-1.5 w-full">
                                    <Input
                                        ref={saveInputRef}
                                        value={newPresetName}
                                        onChange={(e) => setNewPresetName(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') handleConfirmSaveNew();
                                            if (e.key === 'Escape') {
                                                e.stopPropagation();
                                                setSavingNew(false);
                                            }
                                        }}
                                        placeholder={t('playbackMode.saveNamePlaceholder')}
                                        className="h-7 flex-1 text-xs bg-white/10 border-white/20 text-white placeholder:text-neutral-500"
                                    />
                                    <button
                                        type="button"
                                        onClick={handleConfirmSaveNew}
                                        className="h-7 px-2.5 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 transition-opacity cursor-pointer shrink-0"
                                    >
                                        {t('playbackMode.confirmSave')}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setSavingNew(false)}
                                        className="h-7 px-2 rounded-md text-xs text-neutral-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                                    >
                                        {t('playbackMode.cancel')}
                                    </button>
                                </div>
                            ) : (
                                <>
                                    <span className="text-[11px] text-neutral-400 truncate select-none">
                                        {canPassThrough && passThroughShortcut
                                            ? t('playbackMode.passThroughInlineTip', { shortcut: passThroughShortcut })
                                            : isModifiedFromPreset
                                            ? t('playbackMode.liveTweakedHint')
                                            : t('playbackMode.liveInstantHint')}
                                    </span>

                                    <div className="flex items-center gap-1.5 shrink-0">
                                        {isModifiedFromPreset && activePreset && activePreset.id !== 'normal' && (
                                            <button
                                                type="button"
                                                onClick={handleUpdateActivePreset}
                                                className="h-7 px-2 rounded-md inline-flex items-center gap-1 text-[11px] font-medium bg-white/10 text-neutral-100 hover:bg-white/20 transition-colors cursor-pointer"
                                            >
                                                <Save className="w-3 h-3" />
                                                <span>{t('playbackMode.updatePreset')}</span>
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={handleStartSaveNew}
                                            className={cn(
                                                'h-7 px-2.5 rounded-md inline-flex items-center gap-1 text-[11px] font-medium transition-colors cursor-pointer',
                                                isModifiedFromPreset
                                                    ? 'bg-primary text-primary-foreground hover:opacity-90'
                                                    : 'bg-white/10 text-neutral-200 hover:bg-white/20 hover:text-white'
                                            )}
                                        >
                                            <BookmarkPlus className="w-3 h-3" />
                                            <span>{t('playbackMode.saveAsPreset')}</span>
                                        </button>
                                    </div>
                                </>
                            )}
                        </div>
                    </div>
                </div>
            </PopoverContent>
        </Popover>
    );
}

/**
 * 标题行内的微型两段切换标签（固定 / 递进）。
 */
function MiniTab({
    selected,
    label,
    onClick,
}: {
    selected: boolean;
    label: string;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={onClick}
            className={cn(
                'px-2 py-0.5 rounded text-[10px] font-medium leading-none transition-colors cursor-pointer select-none',
                selected
                    ? 'bg-primary text-primary-foreground'
                    : 'text-neutral-300 hover:text-white'
            )}
        >
            {label}
        </button>
    );
}

/**
 * 标题行右侧常驻紧凑步进器（− 值 +），永远不撑高面板。
 */
function InlineStepper({
    valueText,
    onDec,
    onInc,
    decDisabled,
    incDisabled,
}: {
    valueText: string;
    onDec: () => void;
    onInc: () => void;
    decDisabled?: boolean;
    incDisabled?: boolean;
}) {
    return (
        <div className="inline-flex items-center gap-1">
            <button
                type="button"
                disabled={decDisabled}
                onClick={onDec}
                aria-label="-"
                className="w-5 h-5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center text-white transition-colors cursor-pointer"
            >
                <Minus className="w-3 h-3" />
            </button>
            <span className="font-mono text-[11px] tabular-nums text-white font-medium min-w-[2.9rem] text-center select-none">
                {valueText}
            </span>
            <button
                type="button"
                disabled={incDisabled}
                onClick={onInc}
                aria-label="+"
                className="w-5 h-5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center text-white transition-colors cursor-pointer"
            >
                <Plus className="w-3 h-3" />
            </button>
        </div>
    );
}

/**
 * 平铺选项胶囊按钮。
 */
function OptionPill({
    selected,
    label,
    title,
    onClick,
}: {
    selected: boolean;
    label: string;
    title?: string;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            title={title}
            onClick={onClick}
            className={cn(
                'h-7 px-1.5 rounded-lg text-[11px] font-medium truncate transition-colors cursor-pointer select-none',
                selected
                    ? 'bg-primary text-primary-foreground shadow-sm font-semibold'
                    : 'bg-white/[0.07] text-neutral-200 hover:bg-white/14 hover:text-white'
            )}
        >
            {label}
        </button>
    );
}

/**
 * 双列平铺的紧凑开关卡片。
 */
function CompactSwitchCard({
    label,
    description,
    checked,
    onCheckedChange,
}: {
    label: string;
    description: string;
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
}) {
    return (
        <div
            role="switch"
            tabIndex={0}
            aria-checked={checked}
            title={description}
            onClick={() => onCheckedChange(!checked)}
            onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onCheckedChange(!checked);
                }
            }}
            className={cn(
                'flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg cursor-pointer select-none transition-colors outline-none focus-visible:ring-1 focus-visible:ring-white/40',
                checked ? 'bg-white/12 text-white' : 'bg-white/[0.05] text-neutral-300 hover:bg-white/10 hover:text-white'
            )}
        >
            <span className="text-[11px] truncate">{label}</span>
            <Switch
                checked={checked}
                onCheckedChange={onCheckedChange}
                onClick={(event) => event.stopPropagation()}
                aria-label={label}
                className="scale-[0.68] origin-right shrink-0 data-[state=unchecked]:bg-white/25"
            />
        </div>
    );
}

/**
 * 句末停顿剩余秒数徽章：按 200ms tick 派生渲染剩余时间。
 * 独立成子组件以隔离高频刷新；setState 仅在定时器回调中发生，挂载阶段无同步写状态。
 *
 * @param untilTs 停顿结束的时间戳（毫秒）
 */
function GapCountdown({ untilTs }: { untilTs: number }) {
    const [secondsLeft, setSecondsLeft] = useState(() => Math.max(Math.ceil((untilTs - Date.now()) / 1000), 0));
    useEffect(() => {
        const intervalId = setInterval(() => {
            setSecondsLeft(Math.max(Math.ceil((untilTs - Date.now()) / 1000), 0));
        }, 200);
        return () => clearInterval(intervalId);
    }, [untilTs]);
    return (
        <span className={cn(MODE_BADGE_CLASS, 'animate-pulse')}>
            {String(secondsLeft).padStart(2, '0')}s
        </span>
    );
}
