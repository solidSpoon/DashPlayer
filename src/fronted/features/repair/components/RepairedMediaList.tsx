import React, { useState } from 'react';
import useSWR from 'swr';
import { useTranslation } from 'react-i18next';
import {
    ChevronDown,
    Film,
    Folder,
    Music,
    Play,
    RotateCcw,
    Trash2,
} from 'lucide-react';
import type { RepairedMediaItem, RepairRecipe } from '@/common/contracts/playback-repair';
import MediaUtil from '@/common/utils/MediaUtil';
import TimeUtil from '@/common/utils/TimeUtil';
import { SWR_KEY } from '@/fronted/lib/swr-util';
import HoverVideoThumbnail from '@/fronted/components/shared/common/HoverVideoThumbnail';
import { Button } from '@/fronted/components/ui/button';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/fronted/components/ui/alert-dialog';
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from '@/fronted/components/ui/tooltip';
import i18n from '@/fronted/i18n';
import { repairApi } from '../repairApi';
import { formatRepairBytes, ReRepairPopover } from './RepairItem';

export interface RepairedMediaListProps {
    /** 当前生效中的全部修复版条目。 */
    items: RepairedMediaItem[];
    /** 点击「去播放」跳转播放页。 */
    onPlay: (filePath: string) => Promise<void>;
    /** 点击「重新修复」切换音轨或执行深度修复。 */
    onReRepair: (filePath: string, recipe: RepairRecipe, audioStreamIndex?: number) => Promise<void>;
    /** 确认删除单个修复版（恢复使用原文件播放）。 */
    onDiscard: (item: RepairedMediaItem) => Promise<void>;
}

/**
 * 单条「已修复视频」总账卡片：只展示文件名、原路径、状态与占用体积，不暴露技术配方术语。
 */
function RepairedMediaCard({
    item,
    onPlay,
    onReRepair,
    onRequestDiscard,
}: {
    item: RepairedMediaItem;
    onPlay: (filePath: string) => Promise<void>;
    onReRepair: (filePath: string, recipe: RepairRecipe, audioStreamIndex?: number) => Promise<void>;
    onRequestDiscard: (item: RepairedMediaItem) => void;
}) {
    const { t } = useTranslation('pages');
    const [hover, setHover] = useState(false);

    const mediaPathForDisplay = item.filePath || item.outputPath;
    const isAudio = MediaUtil.isAudio(mediaPathForDisplay) || MediaUtil.isAudio(item.outputPath);
    const displayName = mediaPathForDisplay.split(/[/\\]/).pop() || mediaPathForDisplay;
    const sizeText = formatRepairBytes(item.sizeBytes);

    const { data: thumbnail } = useSWR(
        !isAudio ? [SWR_KEY.SPLIT_VIDEO_THUMBNAIL, item.outputPath, 5] : null,
        async ([, path, time]) => repairApi.getThumbnail(path, time),
        { shouldRetryOnError: false },
    );
    const { data: duration } = useSWR(
        ['duration', item.outputPath],
        async ([, f]) => repairApi.getDuration(f),
        { revalidateOnFocus: false, shouldRetryOnError: false },
    );

    return (
        <div
            onMouseEnter={() => setHover(true)}
            onMouseLeave={() => setHover(false)}
            className="media-task-row min-w-0 rounded-xl transition-colors select-none"
        >
            {/* 缩略图：直接使用受管目录中已兼容的修复版输出，悬停支持静音预览 */}
            <HoverVideoThumbnail
                hovered={hover}
                previewPath={!isAudio ? item.outputPath : null}
                thumbnailPath={thumbnail}
                thumbnailTime={5}
                alt={displayName}
                className="media-task-preview shrink-0 rounded-lg bg-muted aspect-video"
                fallback={
                    <div className="flex h-full w-full items-center justify-center">
                        {isAudio ? (
                            <Music className="w-6 h-6 text-muted-foreground/60" />
                        ) : (
                            <Film className="w-6 h-6 text-muted-foreground/60" />
                        )}
                    </div>
                }
            >
                {duration !== undefined && (
                    <div className="z-10 pointer-events-none absolute bottom-1 right-1 text-white bg-black/70 rounded px-1.5 py-0.5 text-[10px] font-mono leading-none">
                        {TimeUtil.secondToTimeStrCompact(duration)}
                    </div>
                )}
            </HoverVideoThumbnail>

            {/* 信息与操作区 */}
            <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                        <span
                            className="text-sm font-semibold text-foreground line-clamp-2 [overflow-wrap:anywhere] leading-snug"
                            title={mediaPathForDisplay}
                        >
                            {displayName}
                        </span>
                        <span
                            className="text-xs text-muted-foreground truncate"
                            title={item.filePath || t('playbackRepair.repairedList.unknownSource')}
                        >
                            {item.filePath
                                ? item.sourceExists
                                    ? item.filePath
                                    : `${item.filePath} · ${t('playbackRepair.repairedList.sourceMissing')}`
                                : t('playbackRepair.repairedList.unknownSource')}
                        </span>
                    </div>

                    {item.sourceExists && (
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    aria-label={t('playbackRepair.playAction')}
                                    className="size-8 shrink-0 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
                                    onClick={() => void onPlay(item.filePath)}
                                >
                                    <Play className="h-3.5 w-3.5 fill-current" />
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom">{t('playbackRepair.playAction')}</TooltipContent>
                        </Tooltip>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-2">
                    {/* 极简状态徽章：只显示「修复版 · 体积」 */}
                    <div className="inline-flex items-center text-xs font-medium tabular-nums text-emerald-700 dark:text-emerald-400 min-w-0">
                        <span className="truncate">
                            {sizeText
                                ? `${t('playbackRepair.status.cached')} · ${sizeText}`
                                : t('playbackRepair.status.cached')}
                        </span>
                    </div>

                    <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
                        {item.sourceExists && (
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        className="size-8 text-muted-foreground hover:text-foreground"
                                        aria-label={i18n.t('common:showInExplorer')}
                                        onClick={() => void repairApi.openFolder(item.filePath)}
                                    >
                                        <Folder className="h-3.5 w-3.5" />
                                    </Button>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">{i18n.t('common:showInExplorer')}</TooltipContent>
                            </Tooltip>
                        )}

                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="size-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                                    aria-label={t('playbackRepair.clearItemCacheTooltip')}
                                    onClick={() => onRequestDiscard(item)}
                                >
                                    <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom">
                                {t('playbackRepair.clearItemCacheTooltip')}
                            </TooltipContent>
                        </Tooltip>

                        {item.sourceExists && (
                            <ReRepairPopover
                                file={item.filePath}
                                isAudio={isAudio}
                                onSelect={(recipe, audioStreamIndex) => {
                                    void onReRepair(item.filePath, recipe, audioStreamIndex);
                                }}
                                trigger={(
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="secondary"
                                        className="h-8 rounded-lg px-2.5 text-xs gap-1"
                                    >
                                        <RotateCcw className="h-3 w-3" />
                                        <span>{t('playbackRepair.reRepair')}</span>
                                        <ChevronDown className="h-3 w-3 opacity-60" />
                                    </Button>
                                )}
                            />
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

/**
 * 修复页「已修复视频」区块：直接展示在任务队列下方，统一列出所有正在接管播放的修复版及体积，
 * 支持去播放、切换音轨 / 深度重修，以及带二次确认的删除修复版（恢复原文件播放）。
 */
export default function RepairedMediaList({
    items,
    onPlay,
    onReRepair,
    onDiscard,
}: RepairedMediaListProps) {
    const { t } = useTranslation('pages');
    const [pendingDiscard, setPendingDiscard] = useState<RepairedMediaItem | null>(null);
    const [discarding, setDiscarding] = useState(false);

    if (items.length === 0) {
        return null;
    }

    const handleConfirmDiscard = async () => {
        if (!pendingDiscard || discarding) {
            return;
        }
        setDiscarding(true);
        try {
            await onDiscard(pendingDiscard);
            setPendingDiscard(null);
        } finally {
            setDiscarding(false);
        }
    };

    const totalBytes = items.reduce((sum, item) => sum + item.sizeBytes, 0);
    const totalSizeText = formatRepairBytes(totalBytes) || '0 B';
    const pendingName = pendingDiscard
        ? ((pendingDiscard.filePath || pendingDiscard.outputPath).split(/[/\\]/).pop()
            || pendingDiscard.filePath
            || pendingDiscard.outputPath)
        : '';
    const pendingSize = pendingDiscard ? formatRepairBytes(pendingDiscard.sizeBytes) || '0 B' : '0 B';

    return (
        <TooltipProvider delayDuration={300}>
            <section className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5 px-2">
                    <div className="flex items-center gap-2">
                        <h2 className="text-base font-semibold tracking-tight">
                            {t('playbackRepair.repairedList.sectionTitle')}
                        </h2>
                        <span className="text-xs tabular-nums text-muted-foreground">
                            {items.length} · {totalSizeText}
                        </span>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                        {t('playbackRepair.repairedList.summaryHint')}
                    </p>
                </div>

                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,440px),1fr))] gap-1">
                    {items.map((item) => (
                        <RepairedMediaCard
                            key={item.outputPath}
                            item={item}
                            onPlay={onPlay}
                            onReRepair={onReRepair}
                            onRequestDiscard={setPendingDiscard}
                        />
                    ))}
                </div>
            </section>

            <AlertDialog
                open={pendingDiscard !== null}
                onOpenChange={(open) => {
                    if (!open && !discarding) {
                        setPendingDiscard(null);
                    }
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {t('playbackRepair.repairedList.discardDialogTitle', {
                                name: pendingName,
                                size: pendingSize,
                            })}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {t('playbackRepair.repairedList.discardDialogDesc')}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={discarding}>
                            {t('playbackRepair.cancel')}
                        </AlertDialogCancel>
                        <AlertDialogAction
                            disabled={discarding}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            onClick={(e) => {
                                e.preventDefault();
                                void handleConfirmDiscard();
                            }}
                        >
                            {t('playbackRepair.repairedList.discardConfirmOk')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </TooltipProvider>
    );
}
