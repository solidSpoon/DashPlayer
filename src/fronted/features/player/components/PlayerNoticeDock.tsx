import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'framer-motion';
import {
    AlertCircle,
    AlertTriangle,
    Captions,
    ChevronDown,
    Cpu,
    Loader2,
    Sparkles,
    Wrench,
    X,
} from 'lucide-react';
import { Progress } from '@/fronted/components/ui/progress';
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from '@/fronted/components/ui/tooltip';
import { cn } from '@/fronted/lib/utils';
import useLayout from '@/fronted/hooks/useLayout';
import useChatPanel from '@/fronted/features/chat/chatStore';
import useFile from '@/fronted/features/file-browser/fileStore';
import {
    CAPTION_CARD_BUTTON_CLASS,
    CAPTION_CARD_CLASS,
    CAPTION_CARD_IDLE_CLASS,
    CAPTION_ICON_SLOT_CLASS,
    captionCardActiveClass,
} from '@/fronted/features/player/components/captionCardShell';
import {
    type RepairBannerReason,
    usePlayerRepairStore,
} from '@/fronted/features/player/playerRepairStore';
import { cancelActiveRepair, repairPlayback } from '@/fronted/features/player/repairPlayback';
import {
    type SubtitleSuspicionReason,
    useSubtitleSuspicion,
} from '@/fronted/features/player/subtitleSuspicion';
import { useCurrentVideoTranscription } from '@/fronted/features/player/hooks/useCurrentVideoTranscription';
import { startTranscriptionForCurrentVideo } from '@/fronted/features/player/startTranscription';
import type { PlaybackRepairDiagnosis, RepairEffortTier } from '@/common/contracts/playback-repair';

/** 字幕可疑状态稳定延迟：等异步解析合并 `chinese-only` 后再亮相。 */
const SUBTITLE_NOTICE_DELAY_MS = 1000;

/** 通知卡片共享的半透明亮面毛玻璃壳样式：与环境光底色清晰分层，避免灰底顺色。 */
const NOTICE_CARD_CLASS = cn(
    'pointer-events-auto relative w-[312px] max-w-[calc(100vw-2rem)] rounded-2xl px-3.5 py-2.5',
    'bg-white/92 dark:bg-neutral-900/90 backdrop-blur-xl',
    'ring-1 ring-black/[0.06] dark:ring-white/12',
    'shadow-[0_10px_28px_-6px_rgba(0,0,0,0.12),0_2px_6px_-2px_rgba(0,0,0,0.05)]',
    'dark:shadow-[0_12px_32px_-6px_rgba(0,0,0,0.55)]',
    'text-stone-800 dark:text-neutral-100',
);

/** 卡片主动作（修复 / 生成字幕）的半透明琥珀胶囊按钮。 */
const CARD_ACTION_CLASS = cn(
    'h-6.5 shrink-0 rounded-full px-3 text-[11px] font-medium inline-flex items-center gap-1',
    'bg-amber-500/20 text-amber-900 hover:bg-amber-500/30',
    'dark:bg-amber-400/20 dark:text-amber-200 dark:hover:bg-amber-400/30',
    'transition-colors cursor-pointer active:scale-95',
);

/** 次要动作（取消进行中的任务）胶囊按钮。 */
const CARD_SECONDARY_CLASS = cn(
    'h-6.5 shrink-0 rounded-full px-2.5 text-[11px] font-medium inline-flex items-center',
    'text-stone-700 bg-stone-100 hover:bg-stone-200/80 hover:text-stone-900',
    'dark:text-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 dark:hover:text-white',
    'disabled:opacity-50 transition-colors cursor-pointer',
);

/** 右上角单条关闭按钮样式。 */
const CARD_DISMISS_CLASS = cn(
    'absolute top-2.5 right-2.5 w-5.5 h-5.5 rounded-full flex items-center justify-center',
    'text-stone-400 hover:text-stone-800 hover:bg-stone-100',
    'dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-800',
    'transition-colors cursor-pointer',
);

/** 字幕可疑原因对应的完整说明文案键。 */
const SUBTITLE_REASON_KEYS: Record<SubtitleSuspicionReason, string> = {
    'no-subtitle': 'subtitleMismatch.noSubtitleDescription',
    'name-mismatch': 'subtitleMismatch.nameMismatchDescription',
    'chinese-only': 'subtitleMismatch.chineseOnlyDescription',
};

/** 堆栈卡片项结构。 */
interface NoticeCardEntry {
    /** 稳定键值，用于帧动画与移除补位。 */
    key: string;
    /** 通知卡片节点。 */
    node: React.ReactNode;
}

/**
 * 格式化估算产物大小，用于修复前透明展示存储占用预期。
 *
 * @param bytes 字节数。
 * @returns 可读大小文本。
 */
function formatEstimatedBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) {
        return '';
    }
    const mb = bytes / (1024 * 1024);
    if (mb >= 1024) {
        return `${(mb / 1024).toFixed(1)} GB`;
    }
    return `${Math.max(1, Math.round(mb))} MB`;
}

/**
 * 将工作量分级映射为简明的时间预期文案键。
 */
function effortHintKey(tier?: RepairEffortTier, hardwareAccelerated?: boolean): string {
    if (tier === 'fast') {
        return 'repair.effortFast';
    }
    if (tier === 'medium') {
        return 'repair.effortMedium';
    }
    if (hardwareAccelerated) {
        return 'repair.effortHeavyHw';
    }
    return 'repair.effortHeavy';
}

/**
 * 根据播放修复原因选定提示标题与说明文案键。
 */
function resolveBannerCopyKeys(reason: RepairBannerReason): { title: string; description: string } {
    switch (reason) {
        case 'mp3-seek-imprecise':
            return { title: 'repair.seekTitle', description: 'repair.seekDescription' };
        case 'unsupported-audio':
            return { title: 'repair.silentTitle', description: 'repair.silentDescription' };
        case 'stall':
            return { title: 'repair.stallTitle', description: 'repair.stallDescription' };
        case 'unsupported-container':
        case 'undecodable-video':
        case 'playable':
        case 'already-repaired':
        default:
            return { title: 'repair.unplayableTitle', description: 'repair.unplayableDescription' };
    }
}

/**
 * 生成修复前预期标签文本（耗时预期 + 估算缓存大小）。
 */
function buildExpectationLabel(
    t: ReturnType<typeof useTranslation<'player'>>['t'],
    diagnosis: PlaybackRepairDiagnosis | null,
): string | null {
    if (!diagnosis?.effortTier) {
        return null;
    }
    const effort = t(effortHintKey(diagnosis.effortTier, diagnosis.hardwareAccelerated));
    const sizeText = diagnosis.estimatedOutputBytes
        ? formatEstimatedBytes(diagnosis.estimatedOutputBytes)
        : '';
    return sizeText ? `${effort} · ~${sizeText}` : effort;
}

/**
 * 播放页左下角通知堆栈：
 * - 底部保留与右侧当前句胶囊完全等高同质的 30px 锚点胶囊（展开时提供「收起 | 清空」，收起时缩成徽章）；
 * - 上方弹出同系半透明毛玻璃的舒展通知卡片（固定 312px 宽），信息直观可读、不截断也不叠压按钮；
 * - 支持默认展开、鼠标点外部任意位置即收起、按 Esc 收起以及一键清空。
 */
export default function PlayerNoticeDock() {
    const { t } = useTranslation('player');
    const showSideBar = useLayout((s) => s.showSideBar);
    const fullScreen = useLayout((s) => s.fullScreen);
    const learningVisible = useChatPanel((s) => s.learningVisible);

    const repairFilePath = usePlayerRepairStore((s) => s.filePath);
    const diagnosis = usePlayerRepairStore((s) => s.diagnosis);
    const bannerReason = usePlayerRepairStore((s) => s.bannerReason);
    const repairDismissed = usePlayerRepairStore((s) => s.dismissed);
    const activeRepair = usePlayerRepairStore((s) => s.activeRepair);
    const dismissRepairBanner = usePlayerRepairStore((s) => s.dismissBanner);

    const videoId = useFile((s) => s.videoId);
    const videoPath = useFile((s) => s.videoPath);
    const videoLoaded = useFile((s) => s.videoLoaded);
    const subtitleReasons = useSubtitleSuspicion((s) => s.reasons);
    const { showSubtitleNudge: subtitleNudge } = useCurrentVideoTranscription();

    const currentFilePath = repairFilePath ?? videoPath ?? null;

    // 字幕可疑状态经短暂防抖后再亮相，避开刚切视频时的增量解析竞态
    const [settledVideoId, setSettledVideoId] = useState<string | null>(null);
    useEffect(() => {
        if (!videoId || !videoLoaded || !subtitleNudge) {
            return undefined;
        }
        const timer = window.setTimeout(() => {
            setSettledVideoId(videoId);
        }, SUBTITLE_NOTICE_DELAY_MS);
        return () => {
            window.clearTimeout(timer);
        };
    }, [videoId, videoLoaded, subtitleNudge, subtitleReasons]);

    // 记录主动收起的文件路径：默认展开，切视频后自动恢复展开
    const [collapsedForFile, setCollapsedForFile] = useState<string | null>(null);
    const dockRef = useRef<HTMLDivElement>(null);

    const isCurrentFileRepairing = Boolean(
        activeRepair && currentFilePath && activeRepair.filePath === currentFilePath,
    );
    const hasRepairIssue = Boolean(
        !isCurrentFileRepairing && currentFilePath && bannerReason && !repairDismissed,
    );
    const hasSubtitleIssue = Boolean(
        videoId
        && videoLoaded
        && currentFilePath
        && videoPath === currentFilePath
        && subtitleNudge
        && subtitleReasons.length > 0
        && settledVideoId === videoId,
    );

    const repairProgress = Math.max(0, Math.min(100, Math.round(activeRepair?.progress ?? 0)));
    const repairCopy = bannerReason ? resolveBannerCopyKeys(bannerReason) : null;
    const repairExpectation = buildExpectationLabel(t, diagnosis);
    const hasDismissibleNotices = hasRepairIssue || hasSubtitleIssue;

    // 从下到上依次堆叠通知卡片，统一定宽 312px 保持舒展留白
    const entries: NoticeCardEntry[] = [];
    if (isCurrentFileRepairing && activeRepair) {
        entries.push({
            key: 'repair-progress',
            node: (
                <div
                    data-testid="playback-repair-progress-banner"
                    className={cn(NOTICE_CARD_CLASS, 'flex flex-col gap-2')}
                >
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                            <span className={cn('w-7 h-7 shrink-0 rounded-full flex items-center justify-center', captionCardActiveClass('amber'))}>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            </span>
                            <span className="text-xs font-medium truncate tabular-nums">
                                {activeRepair.cancelling
                                    ? t('repair.cancelling')
                                    : t('repair.inProgressPercent', { progress: repairProgress })}
                            </span>
                            {activeRepair.hardwareAccelerated && (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-stone-100 dark:bg-neutral-800 px-1.5 py-0.5 text-[10px] font-medium text-stone-600 dark:text-neutral-300">
                                    <Cpu className="w-2.5 h-2.5" />
                                    {t('repair.hwBadge')}
                                </span>
                            )}
                        </div>
                        <button
                            type="button"
                            disabled={activeRepair.cancelling}
                            onClick={() => void cancelActiveRepair(activeRepair.filePath)}
                            className={CARD_SECONDARY_CLASS}
                        >
                            {t('repair.cancel')}
                        </button>
                    </div>
                    <Progress value={repairProgress} className="h-1.5 bg-stone-400/30 dark:bg-neutral-600/50" />
                </div>
            ),
        });
    } else if (hasRepairIssue && currentFilePath && repairCopy) {
        entries.push({
            key: 'repair-issue',
            node: (
                <div
                    data-testid="playback-repair-banner"
                    className={cn(NOTICE_CARD_CLASS, 'flex flex-col gap-2')}
                >
                    <div className="flex items-start gap-2.5 pr-5">
                        <span className={cn('mt-0.5 w-7 h-7 shrink-0 rounded-full flex items-center justify-center', captionCardActiveClass('amber'))}>
                            <AlertTriangle className="w-3.5 h-3.5" />
                        </span>
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="text-xs font-semibold leading-snug">
                                {t(repairCopy.title)}
                            </div>
                            <p className="text-[11px] leading-relaxed text-stone-600 dark:text-neutral-300">
                                {t(repairCopy.description)}
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        title={t('repair.ignore')}
                        aria-label={t('repair.ignore')}
                        onClick={dismissRepairBanner}
                        className={CARD_DISMISS_CLASS}
                    >
                        <X className="w-3 h-3" />
                    </button>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                        {repairExpectation ? (
                            <span className="inline-flex min-w-0 items-center gap-1 truncate rounded-full bg-stone-100 dark:bg-neutral-800 px-2 py-0.5 text-[10px] font-medium text-stone-600 dark:text-neutral-300">
                                <Sparkles className="w-2.5 h-2.5 shrink-0" />
                                <span className="truncate">{repairExpectation}</span>
                            </span>
                        ) : (
                            <span />
                        )}
                        <button
                            type="button"
                            onClick={() => void repairPlayback(currentFilePath)}
                            className={CARD_ACTION_CLASS}
                        >
                            <Wrench className="w-3 h-3" />
                            <span>{t('repair.action')}</span>
                        </button>
                    </div>
                </div>
            ),
        });
    }

    if (hasSubtitleIssue) {
        entries.push({
            key: 'subtitle-suspicion',
            node: (
                <div
                    data-testid="subtitle-suspicion-notice"
                    className={cn(NOTICE_CARD_CLASS, 'flex flex-col gap-2')}
                >
                    <div className="flex items-start gap-2.5 pr-5">
                        <span className={cn('mt-0.5 w-7 h-7 shrink-0 rounded-full flex items-center justify-center', captionCardActiveClass('amber'))}>
                            <Captions className="w-3.5 h-3.5" />
                        </span>
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="text-xs font-semibold leading-snug">
                                {t('subtitleMismatch.title')}
                            </div>
                            {subtitleReasons.map((reason) => (
                                <p
                                    key={reason}
                                    className="text-[11px] leading-relaxed text-stone-600 dark:text-neutral-300"
                                >
                                    {t(SUBTITLE_REASON_KEYS[reason])}
                                </p>
                            ))}
                        </div>
                    </div>

                    <button
                        type="button"
                        title={t('subtitleMismatch.ignore')}
                        aria-label={t('subtitleMismatch.ignore')}
                        onClick={() => useSubtitleSuspicion.getState().setReasons([])}
                        className={CARD_DISMISS_CLASS}
                    >
                        <X className="w-3 h-3" />
                    </button>

                    <div className="flex items-center justify-end pt-0.5">
                        <button
                            type="button"
                            onClick={() => void startTranscriptionForCurrentVideo()}
                            className={CARD_ACTION_CLASS}
                        >
                            {t('subtitleMismatch.generate')}
                        </button>
                    </div>
                </div>
            ),
        });
    }

    const noticeCount = entries.length;
    const visible = !showSideBar && !fullScreen && !learningVisible && Boolean(currentFilePath) && noticeCount > 0;
    const isOpen = visible && collapsedForFile !== currentFilePath;

    // 展开态下：鼠标点 dock 外部任意处立即收起（捕获阶段触发且不阻断原点击），或按 Esc 收起
    useEffect(() => {
        if (!isOpen || !currentFilePath) {
            return undefined;
        }
        const handlePointerDown = (event: PointerEvent) => {
            if (dockRef.current && !dockRef.current.contains(event.target as Node)) {
                setCollapsedForFile(currentFilePath);
            }
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setCollapsedForFile(currentFilePath);
            }
        };
        document.addEventListener('pointerdown', handlePointerDown, { capture: true });
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown, { capture: true });
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isOpen, currentFilePath]);

    /** 一次性清空全部可忽略的提示；进行中的修复保留不动。 */
    const handleClearAll = () => {
        if (hasRepairIssue) {
            dismissRepairBanner();
        }
        if (hasSubtitleIssue) {
            useSubtitleSuspicion.getState().setReasons([]);
        }
    };

    const collapsedTooltip = isCurrentFileRepairing
        ? t('noticeDock.tooltipRepairing', { progress: repairProgress })
        : t('noticeDock.tooltipCount', { count: noticeCount });

    return (
        <TooltipProvider delayDuration={300}>
            <AnimatePresence>
                {visible && (
                    <div
                        ref={dockRef}
                        className="fixed bottom-3 left-3 z-40 pointer-events-none select-none"
                    >
                        {/* macOS Dock Stack 风格通知堆栈：从锚点胶囊上方按序向上弹簧弹出 */}
                        <div className="pointer-events-none absolute bottom-[38px] left-0 flex flex-col-reverse items-start gap-2">
                            <AnimatePresence>
                                {isOpen && entries.map((entry, index) => (
                                    <motion.div
                                        key={entry.key}
                                        layout
                                        style={{ transformOrigin: '24px calc(100% + 18px)' }}
                                        initial={{
                                            opacity: 0,
                                            y: (index + 1) * 44,
                                            scale: 0.35,
                                        }}
                                        animate={{
                                            opacity: 1,
                                            y: 0,
                                            scale: 1,
                                            transition: {
                                                delay: index * 0.04,
                                                type: 'spring',
                                                stiffness: 420,
                                                damping: 28,
                                                mass: 0.65,
                                            },
                                        }}
                                        exit={{
                                            opacity: [1, 1, 0],
                                            y: (index + 1) * 44,
                                            scale: 0.3,
                                            transition: {
                                                delay: Math.max(0, (entries.length - 1 - index) * 0.025),
                                                duration: 0.2,
                                                ease: [0.36, 0, 0.66, -0.1],
                                                opacity: {
                                                    duration: 0.2,
                                                    times: [0, 0.72, 1],
                                                    ease: 'easeOut',
                                                },
                                            },
                                        }}
                                        transition={{
                                            layout: {
                                                type: 'spring',
                                                stiffness: 440,
                                                damping: 32,
                                            },
                                        }}
                                    >
                                        {entry.node}
                                    </motion.div>
                                ))}
                            </AnimatePresence>
                        </div>

                        {/* 左下角 30px 锚点胶囊：展开态提供「收起 | 清空」，收起态仅作紧凑徽章提示 */}
                        <motion.div
                            initial={{ scale: 0.6, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.6, opacity: 0 }}
                            transition={{ duration: 0.16 }}
                            className="pointer-events-auto inline-flex"
                        >
                            {isOpen ? (
                                <div className={CAPTION_CARD_CLASS}>
                                    <button
                                        type="button"
                                        title={t('noticeDock.collapse')}
                                        aria-label={t('noticeDock.collapse')}
                                        aria-expanded
                                        onClick={() => {
                                            if (currentFilePath) {
                                                setCollapsedForFile(currentFilePath);
                                            }
                                        }}
                                        className={cn(CAPTION_CARD_BUTTON_CLASS, CAPTION_CARD_IDLE_CLASS, 'cursor-pointer')}
                                    >
                                        <ChevronDown className="w-3.5 h-3.5" />
                                    </button>

                                    {hasDismissibleNotices && (
                                        <>
                                            <span
                                                aria-hidden="true"
                                                className="w-px h-3 bg-stone-400/35 dark:bg-neutral-500/40 shrink-0"
                                            />
                                            <Tooltip>
                                                <TooltipTrigger asChild>
                                                    <button
                                                        type="button"
                                                        onClick={handleClearAll}
                                                        className={cn(
                                                            'h-6 pl-1.5 pr-2 rounded-full inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors',
                                                            CAPTION_CARD_IDLE_CLASS,
                                                        )}
                                                    >
                                                        <X className="w-3 h-3" />
                                                        <span>{t('noticeDock.clearAll')}</span>
                                                    </button>
                                                </TooltipTrigger>
                                                <TooltipContent side="right" sideOffset={8} className="text-xs">
                                                    {t('noticeDock.clearAllTooltip')}
                                                </TooltipContent>
                                            </Tooltip>
                                        </>
                                    )}
                                </div>
                            ) : (
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <button
                                            type="button"
                                            aria-label={collapsedTooltip}
                                            aria-expanded={false}
                                            onClick={() => setCollapsedForFile(null)}
                                            className={cn(CAPTION_CARD_CLASS, 'cursor-pointer hover:brightness-95 dark:hover:brightness-110 transition-[filter]')}
                                        >
                                            <span className={cn(CAPTION_ICON_SLOT_CLASS, 'rounded-full', captionCardActiveClass('amber'))}>
                                                {isCurrentFileRepairing ? (
                                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                ) : (
                                                    <AlertCircle className="w-3.5 h-3.5" />
                                                )}
                                            </span>
                                            <span className="pr-1.5 text-[11px] font-semibold tabular-nums text-stone-700 dark:text-neutral-200">
                                                {isCurrentFileRepairing ? `${repairProgress}%` : noticeCount}
                                            </span>
                                        </button>
                                    </TooltipTrigger>
                                    <TooltipContent side="right" sideOffset={8} className="text-xs">
                                        {collapsedTooltip}
                                    </TooltipContent>
                                </Tooltip>
                            )}
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>
        </TooltipProvider>
    );
}
