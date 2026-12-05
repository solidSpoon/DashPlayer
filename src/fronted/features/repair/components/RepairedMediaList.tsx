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
import UrlUtil from '@/common/utils/UrlUtil';
import { SWR_KEY } from '@/fronted/lib/swr-util';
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
            className="group flex gap-3.5 p-3 relative rounded-xl border border-border/60 bg-card hover:bg-muted/25 transition-colors text-foreground select-none"
        >
            {/* 缩略图：直接使用受管目录中已兼容的修复版输出，悬停支持静音预览 */}
            <div className="relative w-32 sm:w-36 shrink-0 rounded-lg overflow-hidden bg-muted/60 border border-border/40 aspect-video flex items-center justify-center">
                {hover && !isAudio ? (
                    <video
                        className="w-full h-full object-cover pointer-events-none"
                        src={UrlUtil.toUrl(item.outputPath)}
                        muted
                        autoPlay
                        loop
                        playsInline
                    />
                ) : thumbnail ? (
                    <img
                        src={UrlUtil.toUrl(thumbnail)}
                        className="w-full h-full object-cover"
                        alt={displayName}
                    />
                ) : isAudio ? (
                    <Music className="w-6 h-6 text-muted-foreground/60" />
                ) : (
                    <Film className="w-6 h-6 text-muted-foreground/60" />
                )}
                {duration !== undefined && (
                    <div className="absolute bottom-1 right-1 text-white bg-black/75 backdrop-blur-xs rounded px-1.5 py-0.5 text-[10px] font-mono leading-none">
                        {TimeUtil.secondToTimeStrCompact(duration)}
                    </div>
                )}
            </div>

            {/* 信息与操作区 */}
            <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                        <span
                            className="text-xs font-medium text-foreground line-clamp-1 break-all leading-snug"
                            title={mediaPathForDisplay}
                        >
                            {displayName}
                        </span>
                        <span
                            className="text-[11px] text-muted-foreground truncate"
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
                                    className="h-6.5 w-6.5 shrink-0 rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10"
                                    onClick={() => void onPlay(item.filePath)}
                                >
                                    <Play className="h-3.5 w-3.5 fill-current" />
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom">{t('playbackRepair.playAction')}</TooltipContent>
                        </Tooltip>
                    )}
                </div>

                <div className="w-full flex items-center justify-between gap-2 mt-2 pt-1">
                    {/* 极简状态徽章：只显示「修复版 · 体积」 */}
                    <div className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 truncate min-w-0">
                        <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-emerald-500" />
                        <span className="truncate">
                            {sizeText
                                ? `${t('playbackRepair.status.cached')} · ${sizeText}`
                                : t('playbackRepair.status.cached')}
                        </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                        {item.sourceExists && (
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        className="h-6.5 w-6.5 text-muted-foreground hover:text-foreground"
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
                                    className="h-6.5 w-6.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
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
                                        variant="outline"
                                        className="h-6.5 px-2.5 text-xs gap-1"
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
                <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
                    <div className="flex items-center gap-2">
                        <h2 className="text-xs font-semibold text-foreground tracking-wide">
                            {t('playbackRepair.repairedList.sectionTitle')}
                        </h2>
                        <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                            {items.length} · {totalSizeText}
                        </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                        {t('playbackRepair.repairedList.summaryHint')}
                    </p>
                </div>

                <div className="grid grid-cols-1 2xl:grid-cols-2 gap-2.5">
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
