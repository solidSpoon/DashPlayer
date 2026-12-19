import { useEffect, useMemo, useState } from 'react';
import { useHover } from '@uidotdev/usehooks';
import type { Sentence } from '@/common/types/SentenceC';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import { usePlayerState } from '@/fronted/features/player/playerState';
import { playerActions } from '@/fronted/features/player/components/PlayerActions';
import { usePlayer } from '@/fronted/features/player/playerStore';
import useFavouriteClip, { mapClipKey } from '@/fronted/features/favourite/favouriteStore';
import useFile from '@/fronted/features/file-browser/fileStore';
import useSetting from '@/fronted/features/settings/settingsStore';
import { Bookmark, History, RotateCcw } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@/fronted/components/ui/popover';
import { Input } from '@/fronted/components/ui/input';
import { cn } from '@/fronted/lib/utils';
import { podcastBarSurface, videoBarSurface } from '../playbackBarStyles';
import LearningModeButton from './LearningModeButton';
import {
    CAPTION_CARD_BUTTON_CLASS,
    CAPTION_CARD_CLASS,
    CAPTION_CARD_SHAPE,
    CAPTION_CARD_IDLE_CLASS,
    captionCardActiveClass,
} from '@/fronted/features/player/components/captionCardShell';
import DubbingRecordButton from '@/fronted/features/player/dubbing/components/DubbingRecordButton';
import DubbingTakeChip from '@/fronted/features/player/dubbing/components/DubbingTakeChip';

/** 各播放布局决定位置，全屏控制条还需要知道微调弹窗是否展开。 */
interface SentenceActionsProps {
    /** 贴近底部控制条时沿用对应面板，普通字幕区保留原有胶囊。 */
    surface?: 'video' | 'podcast';
    className?: string;
    onAdjustOpenChange?: (open: boolean) => void;
}

/** 绑定实际播放句的录音、收藏、时间微调和整句学习，预览进度时不切换操作目标。 */
export default function SentenceActions(props: SentenceActionsProps) {
    const sentence = usePlayerState((s) => s.currentSentence);
    return sentence ? <SentenceActionBar {...props} sentence={sentence} /> : null;
}

/** 当前句清空时卸载操作栏，同时释放临时循环和弹窗状态。 */
function SentenceActionBar({ sentence, surface, className, onAdjustOpenChange }: SentenceActionsProps & { sentence: Sentence }) {
    const { t } = useI18nTranslation('player');
    const [barRef, hovered] = useHover<HTMLDivElement>();
    const srtTender = usePlayerState((s) => s.srtTender);
    const adjusted = useMemo(() => (srtTender?.adjusted(sentence) === true), [sentence, srtTender]);

    // 当前句时间戳偏移（秒）：仅在存在调整时计算，供提示和弹窗展示
    const adjustDiff = useMemo(() => {
        if (!srtTender || !adjusted) return null;
        return srtTender.timeDiff(sentence);
    }, [sentence, srtTender, adjusted]);

    // 时间戳调整配置弹层：打开时以当前偏移初始化草稿输入
    const [adjustPopoverOpen, setAdjustPopoverOpen] = useState(false);
    const [adjustDraft, setAdjustDraft] = useState<{ start: string; end: string }>({ start: '0', end: '0' });

    /**
     * 打开时用当前句的起止偏移初始化草稿，通知全屏控制条保持可见。
     */
    const handleAdjustPopoverChange = (open: boolean) => {
        if (open) {
            const diff = srtTender && adjusted ? srtTender.timeDiff(sentence) : { start: 0, end: 0 };
            setAdjustDraft({ start: diff.start.toFixed(2), end: diff.end.toFixed(2) });
        }
        setAdjustPopoverOpen(open);
        onAdjustOpenChange?.(open);
    };

    /**
     * 应用草稿中的绝对偏移：与当前偏移求差后走增量调整动作（保留虚拟组归属与重播语义）。
     * 当前偏移从播放器实时读取，避免连续应用起点/终点时用到过期闭包值。
     *
     * @param field 要应用的偏移字段
     * @param raw 输入框原始文本
     */
    const applyAdjustDraft = (field: 'start' | 'end', raw: string) => {
        const next = Number(raw);
        if (!Number.isFinite(next)) return;
        const { srtTender: tender, currentSentence } = usePlayer.getState();
        const current = tender && currentSentence && tender.adjusted(currentSentence)
            ? tender.timeDiff(currentSentence)[field]
            : 0;
        const delta = next - current;
        if (Math.abs(delta) < 0.005) return;
        if (field === 'start') {
            playerActions.adjustCurrentBegin(delta);
        } else {
            playerActions.adjustCurrentEnd(delta);
        }
    };

    const srtHash = useFile((s) => s.srtHash);
    const isFavourite = useFavouriteClip((s) => s.lineClip.get(mapClipKey(srtHash, sentence.index)) === true);
    const changeCurrentLineClip = useFavouriteClip((s) => s.changeCurrentLineClip);

    const favShortcut = useSetting((s) => s.setting('shortcut.addClip'));
    const adjustBeginMinusShortcut = useSetting((s) => s.setting('shortcut.adjustBeginMinus'));
    const adjustBeginPlusShortcut = useSetting((s) => s.setting('shortcut.adjustBeginPlus'));
    const adjustEndMinusShortcut = useSetting((s) => s.setting('shortcut.adjustEndMinus'));
    const adjustEndPlusShortcut = useSetting((s) => s.setting('shortcut.adjustEndPlus'));
    const clearAdjustShortcut = useSetting((s) => s.setting('shortcut.clearAdjust'));

    /** 已配置的快捷键附在操作提示末尾。 */
    const formatShortcut = (k?: string) => (k ? ` (${k})` : '');

    // 按实际悬停区域判断，弹窗挂在页面外层，关闭时不一定收到鼠标移出事件。
    const repeat = hovered || adjustPopoverOpen;
    useEffect(() => {
        playerActions.setHoverRepeat(repeat);
    }, [repeat]);
    useEffect(() => () => {
        playerActions.setHoverRepeat(false);
        onAdjustOpenChange?.(false);
    }, [onAdjustOpenChange]);

    // 播客面板有一像素描边，内边距相应减小，保持胶囊高度和录音动画宽度不变。
    const cardClass = surface
        ? cn(CAPTION_CARD_SHAPE, surface === 'video' ? videoBarSurface : [podcastBarSurface, 'p-0.5'])
        : cn(CAPTION_CARD_CLASS, 'text-stone-600 dark:text-neutral-400');

    return (
        <div ref={barRef} className={cn('flex w-fit items-center gap-1.5', surface && 'transport-actions', className)}>
            <DubbingTakeChip cardClass={cardClass} />
            <div className={cardClass}>
                <TooltipProvider delayDuration={300}>
                    {/* 自配音：录制当前句；已配音句子的录音卡片展示在胶囊左侧 */}
                    <DubbingRecordButton />

                    {/* 收藏当前句 */}
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <button
                                aria-label={t('subtitle.favoriteCurrent')}
                                aria-pressed={isFavourite}
                                onClick={() => { void changeCurrentLineClip(); }}
                                className={cn(
                                    CAPTION_CARD_BUTTON_CLASS,
                                    isFavourite ? captionCardActiveClass('amber') : CAPTION_CARD_IDLE_CLASS
                                )}
                            >
                                <Bookmark className={`w-3.5 h-3.5 ${isFavourite ? 'fill-current' : ''}`} />
                            </button>
                        </TooltipTrigger>
                        <TooltipContent side="top">{t('subtitle.favoriteCurrent')}{formatShortcut(favShortcut)}</TooltipContent>
                    </Tooltip>

                    {/* 时间戳调整与重置（合并为一个触发器）：图标常驻，调整后整颗按钮高亮；
                        具体偏移量只在提示与弹窗里给出，不挤进胶囊、不改变按钮宽度 */}
                    <Popover open={adjustPopoverOpen} onOpenChange={handleAdjustPopoverChange}>
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <PopoverTrigger asChild>
                                    <button
                                        aria-label={t('subtitle.adjustTitle')}
                                        className={cn(
                                            CAPTION_CARD_BUTTON_CLASS,
                                            adjusted ? captionCardActiveClass('amber') : CAPTION_CARD_IDLE_CLASS
                                        )}
                                    >
                                        <History className="w-3.5 h-3.5 stroke-[2]" />
                                    </button>
                                </PopoverTrigger>
                            </TooltipTrigger>
                            <TooltipContent side="top">
                                {adjusted
                                    ? t('subtitle.adjustApplied', {
                                          start: `${(adjustDiff?.start ?? 0) >= 0 ? '+' : ''}${(adjustDiff?.start ?? 0).toFixed(2)}s`,
                                          end: `${(adjustDiff?.end ?? 0) >= 0 ? '+' : ''}${(adjustDiff?.end ?? 0).toFixed(2)}s`,
                                      })
                                    : t('subtitle.adjustTooltip')}
                            </TooltipContent>
                        </Tooltip>
                        <PopoverContent side="top" align="end" className="w-72 p-3.5 gap-3 shadow-xl border-border/80 bg-popover/95 backdrop-blur-md">
                            <div className="flex items-center justify-between border-b border-border/50 pb-2">
                                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                                    <History className="w-3.5 h-3.5 text-amber-500" />
                                    <span>{t('subtitle.adjustTitle')}</span>
                                </div>
                                <button
                                    onClick={() => {
                                        if (adjusted) {
                                            void playerActions.clearAdjust();
                                            setAdjustDraft({ start: '0.00', end: '0.00' });
                                        }
                                    }}
                                    disabled={!adjusted}
                                    className={`flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md transition-colors ${
                                        adjusted
                                            ? 'text-amber-600 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-950/60 font-medium cursor-pointer'
                                            : 'text-muted-foreground/40 cursor-default'
                                    }`}
                                >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>{t('subtitle.reset')}</span>
                                </button>
                            </div>

                            {/* 句首时间调整 */}
                            <div className="flex flex-col gap-1.5">
                                <div className="flex items-center justify-between text-xs">
                                    <span className="text-muted-foreground font-medium">{t('subtitle.beginLabel')}</span>
                                    <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
                                        {`${(adjustDiff?.start ?? 0) >= 0 ? '+' : ''}${(adjustDiff?.start ?? 0).toFixed(2)}s`}
                                    </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => playerActions.adjustCurrentBegin(-0.2)}
                                        className="flex-1 h-7 rounded-md border border-border/60 bg-muted/40 hover:bg-muted text-[11px] font-mono font-medium text-foreground transition-colors flex items-center justify-center active:scale-95"
                                    >
                                        -0.2s
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => playerActions.adjustCurrentBegin(0.2)}
                                        className="flex-1 h-7 rounded-md border border-border/60 bg-muted/40 hover:bg-muted text-[11px] font-mono font-medium text-foreground transition-colors flex items-center justify-center active:scale-95"
                                    >
                                        +0.2s
                                    </button>
                                    <div className="flex items-center gap-1 w-20 shrink-0">
                                        <Input
                                            type="number"
                                            step={0.05}
                                            className="h-7 text-[11px] font-mono px-1.5 text-center"
                                            value={adjustDraft.start}
                                            onChange={(e) => setAdjustDraft((d) => ({ ...d, start: e.target.value }))}
                                            onBlur={() => applyAdjustDraft('start', adjustDraft.start)}
                                            onKeyDown={(e) => { if (e.key === 'Enter') applyAdjustDraft('start', adjustDraft.start); }}
                                        />
                                        <span className="text-[10px] text-muted-foreground">s</span>
                                    </div>
                                </div>
                            </div>

                            {/* 句尾时间调整 */}
                            <div className="flex flex-col gap-1.5">
                                <div className="flex items-center justify-between text-xs">
                                    <span className="text-muted-foreground font-medium">{t('subtitle.endLabel')}</span>
                                    <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
                                        {`${(adjustDiff?.end ?? 0) >= 0 ? '+' : ''}${(adjustDiff?.end ?? 0).toFixed(2)}s`}
                                    </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => playerActions.adjustCurrentEnd(-0.2)}
                                        className="flex-1 h-7 rounded-md border border-border/60 bg-muted/40 hover:bg-muted text-[11px] font-mono font-medium text-foreground transition-colors flex items-center justify-center active:scale-95"
                                    >
                                        -0.2s
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => playerActions.adjustCurrentEnd(0.2)}
                                        className="flex-1 h-7 rounded-md border border-border/60 bg-muted/40 hover:bg-muted text-[11px] font-mono font-medium text-foreground transition-colors flex items-center justify-center active:scale-95"
                                    >
                                        +0.2s
                                    </button>
                                    <div className="flex items-center gap-1 w-20 shrink-0">
                                        <Input
                                            type="number"
                                            step={0.05}
                                            className="h-7 text-[11px] font-mono px-1.5 text-center"
                                            value={adjustDraft.end}
                                            onChange={(e) => setAdjustDraft((d) => ({ ...d, end: e.target.value }))}
                                            onBlur={() => applyAdjustDraft('end', adjustDraft.end)}
                                            onKeyDown={(e) => { if (e.key === 'Enter') applyAdjustDraft('end', adjustDraft.end); }}
                                        />
                                        <span className="text-[10px] text-muted-foreground">s</span>
                                    </div>
                                </div>
                            </div>

                            {/* 快捷键指引 */}
                            <div className="border-t border-border/50 pt-2 text-[10px] text-muted-foreground/80 flex flex-col gap-1 leading-normal">
                                <div className="flex items-center justify-between">
                                    <span>{t('subtitle.beginShortcutHint')}</span>
                                    <span className="font-mono text-[10px] text-foreground/80">
                                        {adjustBeginMinusShortcut || '['} / {adjustBeginPlusShortcut || ']'}
                                    </span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span>{t('subtitle.endShortcutHint')}</span>
                                    <span className="font-mono text-[10px] text-foreground/80">
                                        {adjustEndMinusShortcut || '{'} / {adjustEndPlusShortcut || '}'}
                                    </span>
                                </div>
                                {clearAdjustShortcut && (
                                    <div className="flex items-center justify-between">
                                        <span>{t('subtitle.resetShortcutHint')}</span>
                                        <span className="font-mono text-[10px] text-foreground/80">{clearAdjustShortcut}</span>
                                    </div>
                                )}
                            </div>
                        </PopoverContent>
                    </Popover>

                    {/* 整句学习开关与学习界面共用 */}
                    <LearningModeButton />
                </TooltipProvider>
            </div>
        </div>
    );
}
