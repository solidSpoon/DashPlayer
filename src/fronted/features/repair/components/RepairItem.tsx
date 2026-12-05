import useSWR from 'swr';
import { cn } from '@/fronted/lib/utils';
import React, { useEffect, useState } from 'react';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import { SWR_KEY } from '@/fronted/lib/swr-util';
import {
    Check,
    ChevronDown,
    Film,
    Folder,
    Music,
    Play,
    RotateCcw,
    Trash2,
    Wrench,
    X,
} from 'lucide-react';
import TimeUtil from '@/common/utils/TimeUtil';
import { Progress } from '@/fronted/components/ui/progress';
import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuItem,
    ContextMenuSeparator,
    ContextMenuTrigger,
} from '@/fronted/components/ui/context-menu';
import { Button } from '@/fronted/components/ui/button';
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@/fronted/components/ui/popover';
import { Separator } from '@/fronted/components/ui/separator';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import {
    type AudioTrackInfo,
    type PlaybackRepairDiagnosis,
    type RepairRecipe,
    type RepairTask,
    RepairTaskState,
} from '@/common/contracts/playback-repair';
import useRepairEventStore from '@/fronted/features/repair/repairEvents';
import UrlUtil from '@/common/utils/UrlUtil';
import { repairApi } from '../repairApi';
import i18n from '@/fronted/i18n';
import MediaUtil from '@/common/utils/MediaUtil';

/** 各状态的配色：绿色表示没问题，琥珀表示要处理，红色表示失败。 */
const STATUS_STYLE: Record<string, string> = {
    init: 'bg-muted text-muted-foreground',
    todo: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
    in_progress: 'bg-sky-500/15 text-sky-700 dark:text-sky-400',
    done: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
    playable: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
    cancelled: 'bg-muted text-muted-foreground',
    failed: 'bg-destructive/15 text-destructive',
    discarded: 'bg-muted text-muted-foreground/70',
};

/** 状态圆点颜色。 */
const STATUS_DOT: Record<string, string> = {
    init: 'bg-muted-foreground/50',
    todo: 'bg-amber-500',
    in_progress: 'bg-sky-500',
    done: 'bg-emerald-500',
    playable: 'bg-emerald-500',
    cancelled: 'bg-muted-foreground/50',
    failed: 'bg-destructive',
    discarded: 'bg-muted-foreground/40',
};

/**
 * 将缓存字节数格式化为紧凑文本（例如 `420 MB`、`1.6 GB`）。
 */
export function formatRepairBytes(bytes?: number): string {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
        return '';
    }
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
        value /= 1024;
        unitIndex += 1;
    }
    const decimals = unitIndex <= 1 ? 0 : value >= 100 ? 0 : 1;
    return `${value.toFixed(decimals)} ${units[unitIndex]}`;
}

/**
 * 格式化音轨展示文案。
 */
/**
 * 将音轨信息整理为普通人易懂的展示文案，不暴露底层编解码参数。
 */
export function formatAudioTrackLabel(track: AudioTrackInfo, indexLabel: string): string {
    const parts: string[] = [];
    if (track.language) {
        parts.push(track.language.toUpperCase());
    }
    if (track.title) {
        parts.push(track.title);
    }
    return parts.length > 0 ? parts.join(' · ') : indexLabel;
}

/**
 * 判断这条记录能不能就地预览播放：已有有效受管缓存或本身可播时才行。
 */
const previewSource = (task: RepairTask): string | null => {
    if (task.hasFreshCache && task.outputPath) {
        return task.outputPath;
    }
    if (task.status === RepairTaskState.DONE && task.reason === 'playable') {
        return task.file;
    }
    return null;
};

/**
 * 兜底重修与切换音轨浮层：
 * - 多音轨媒体允许切换目标音轨并快速重修；
 * - 兜底仅提供唯一的「深度修复」，不再暴露底层容器/重封装/编码选项。
 */
export function ReRepairPopover({
    file,
    isAudio,
    trigger,
    onSelect,
}: {
    file: string;
    isAudio: boolean;
    trigger: React.ReactNode;
    onSelect: (recipe: RepairRecipe, audioStreamIndex?: number) => void;
}) {
    const { t: tPages } = useI18nTranslation('pages');
    const { t: tPlayer } = useI18nTranslation('player');
    const [open, setOpen] = useState(false);
    const [diagnosis, setDiagnosis] = useState<PlaybackRepairDiagnosis | null>(null);
    const [selectedAudioStream, setSelectedAudioStream] = useState<number | undefined>(undefined);

    useEffect(() => {
        if (!open || diagnosis) {
            return;
        }
        let cancelled = false;
        void repairApi.diagnose(file)
            .then((result) => {
                if (cancelled) {
                    return;
                }
                setDiagnosis(result);
                if (result.selectedAudioStreamIndex !== undefined) {
                    setSelectedAudioStream(result.selectedAudioStreamIndex);
                }
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [open, file, diagnosis]);

    const audioTracks = diagnosis?.audioTracks ?? [];

    const handleTrigger = (recipe: RepairRecipe) => {
        setOpen(false);
        onSelect(recipe, selectedAudioStream);
    };

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                {trigger}
            </PopoverTrigger>
            <PopoverContent align="end" className="w-64 p-3 text-xs" onClick={(e) => e.stopPropagation()}>
                <div className="space-y-2.5">
                    {audioTracks.length > 1 && (
                        <>
                            <div className="space-y-1.5">
                                <div className="font-medium text-foreground/90">
                                    {tPlayer('repair.audioTrackLabel')}
                                </div>
                                <div className="max-h-24 space-y-1 overflow-y-auto pr-0.5">
                                    {audioTracks.map((track) => {
                                        const selected = selectedAudioStream === track.streamIndex;
                                        return (
                                            <button
                                                key={track.streamIndex}
                                                type="button"
                                                onClick={() => setSelectedAudioStream(track.streamIndex)}
                                                className={cn(
                                                    'flex w-full items-center justify-between gap-2 rounded-lg border px-2 py-1 text-left text-[11px] transition-colors',
                                                    selected
                                                        ? 'border-primary bg-primary/10 text-foreground font-medium'
                                                        : 'border-border/60 bg-muted/20 text-muted-foreground hover:bg-muted/50 hover:text-foreground',
                                                )}
                                            >
                                                <span className="truncate">
                                                    {formatAudioTrackLabel(
                                                        track,
                                                        tPlayer('repair.trackNumber', { index: track.audioOrdinal + 1 }),
                                                    )}
                                                </span>
                                                {selected && <Check className="h-3 w-3 shrink-0 text-primary" />}
                                            </button>
                                        );
                                    })}
                                </div>
                                {!isAudio && (
                                    <Button
                                        type="button"
                                        variant="secondary"
                                        size="sm"
                                        className="h-7 w-full text-[11px] font-medium"
                                        onClick={() => handleTrigger('video-copy-audio-transcode')}
                                    >
                                        {tPages('playbackRepair.applyAudioTrack')}
                                    </Button>
                                )}
                            </div>
                            <Separator />
                        </>
                    )}

                    <div className="space-y-1.5">
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7.5 w-full justify-center gap-1.5 text-xs font-medium"
                            onClick={() => handleTrigger(isAudio ? 'audio-transcode' : 'full-transcode')}
                        >
                            <Wrench className="h-3 w-3" />
                            <span>{tPages('playbackRepair.deepRepair')}</span>
                        </Button>
                        <p className="text-[11px] leading-relaxed text-muted-foreground">
                            {tPages('playbackRepair.deepRepairDesc')}
                        </p>
                    </div>
                </div>
            </PopoverContent>
        </Popover>
    );
}

/**
 * 展示一条修复记录：缩略图（悬停时静音预览）、受管缓存状态/体积、按状态分发的清晰主动作，
 * 并明确区分「移出列表」与「清除缓存（恢复原文件）」。
 */
const RepairItem = ({
    id,
    task,
    className,
    highlighted,
    onRepair,
    onForceRepair,
    onRemove,
    onClearCache,
    onPlay,
}: {
    id?: string;
    task: RepairTask;
    className?: string;
    highlighted?: boolean;
    onRepair: () => void;
    onForceRepair: (recipe: RepairRecipe, audioStreamIndex?: number) => void;
    onRemove: () => void;
    onClearCache?: () => void;
    onPlay?: () => void;
}) => {
    const { t } = useI18nTranslation('pages');
    const file = task.file;
    const isAudio = MediaUtil.isAudio(file);
    const [hover, setHover] = useState(false);

    const { data: url } = useSWR(
        file ? [SWR_KEY.SPLIT_VIDEO_THUMBNAIL, file, 5] : null,
        async ([, path, time]) => repairApi.getThumbnail(path, time),
        { shouldRetryOnError: false },
    );
    const { data: videoLength } = useSWR(
        file ? ['duration', file] : null,
        async ([, f]) => repairApi.getDuration(f),
        { revalidateOnFocus: false, shouldRetryOnError: false },
    );

    const event = useRepairEventStore((state) => state.events.get(file));
    const progress = event?.progress ?? 0;

    const isProbing = task.status === RepairTaskState.INIT;
    const isRunning = task.status === RepairTaskState.IN_PROGRESS
        || event?.status === RepairTaskState.IN_PROGRESS;
    const hasFreshCache = Boolean(task.hasFreshCache && task.outputPath);
    const cacheSizeText = hasFreshCache ? formatRepairBytes(task.cachedSizeBytes) : '';
    const isTodo = task.status === RepairTaskState.TODO;
    const isRetryable = task.status === RepairTaskState.FAILED
        || task.status === RepairTaskState.CANCELLED
        || task.status === RepairTaskState.DISCARDED;
    const isPlayableOriginal = task.status === RepairTaskState.DONE && !hasFreshCache;
    const canPlay = !isRunning && !isProbing;
    const preview = previewSource(task);

    /**
     * 生成状态徽章文案。
     */
    const statusText = (): string => {
        if (isRunning) {
            return event?.status === RepairTaskState.IN_PROGRESS
                ? `${t('playbackRepair.status.inProgress')} ${Math.round(progress)}%`
                : t('playbackRepair.status.inProgress');
        }
        if (hasFreshCache) {
            return cacheSizeText
                ? `${t('playbackRepair.status.cached')} · ${cacheSizeText}`
                : t('playbackRepair.status.cached');
        }
        switch (task.status) {
            case RepairTaskState.INIT:
                return t('playbackRepair.status.init');
            case RepairTaskState.TODO:
                return t('playbackRepair.status.todo');
            case RepairTaskState.DONE:
                return task.recipe || (task.reason !== undefined && task.reason !== 'playable')
                    ? t('playbackRepair.status.done')
                    : t('playbackRepair.status.playable');
            case RepairTaskState.CANCELLED:
                return t('playbackRepair.status.cancelled');
            case RepairTaskState.FAILED:
                return t('playbackRepair.status.failed');
            case RepairTaskState.DISCARDED:
                return t('playbackRepair.status.discarded');
            default:
                return t('playbackRepair.status.init');
        }
    };

    /**
     * 取状态配色键。
     */
    const statusKey = (): string => {
        if (isRunning) {
            return RepairTaskState.IN_PROGRESS;
        }
        if (hasFreshCache) {
            return 'done';
        }
        if (task.status !== RepairTaskState.DONE) {
            return task.status ?? 'init';
        }
        return task.recipe || (task.reason !== undefined && task.reason !== 'playable') ? 'done' : 'playable';
    };

    /**
     * 生成第二行说明文本。
     */
    const detailText = (): string => {
        if ((task.status === RepairTaskState.FAILED || task.status === RepairTaskState.CANCELLED) && task.error) {
            return task.error;
        }
        if (task.status === RepairTaskState.TODO && task.reason) {
            return t(`playbackRepair.reason.${task.reason}`);
        }
        return file;
    };

    return (
        <TooltipProvider delayDuration={300}>
            <ContextMenu>
                <ContextMenuTrigger asChild>
                <div
                    id={id}
                    onMouseEnter={() => setHover(true)}
                    onMouseLeave={() => setHover(false)}
                    className={cn(
                        'group flex gap-3.5 p-3 relative rounded-xl overflow-hidden transition-all text-foreground select-none',
                        highlighted && 'ring-2 ring-primary/60 bg-primary/5',
                        className,
                    )}
                >
                    {/* 缩略图：已有受管缓存或确认可播的媒体支持悬停静音预览 */}
                    <div className="relative w-32 sm:w-36 shrink-0 rounded-lg overflow-hidden bg-muted/60 border border-border/40 aspect-video flex items-center justify-center">
                        {hover && preview && !isAudio ? (
                            <video
                                className="w-full h-full object-cover pointer-events-none"
                                src={UrlUtil.toUrl(preview)}
                                muted
                                autoPlay
                                loop
                                playsInline
                            />
                        ) : url ? (
                            <img
                                src={UrlUtil.toUrl(url)}
                                className="w-full h-full object-cover"
                                alt={file}
                            />
                        ) : isAudio ? (
                            <Music className="w-6 h-6 text-muted-foreground/60" />
                        ) : (
                            <Film className="w-6 h-6 text-muted-foreground/60" />
                        )}
                        {videoLength !== undefined && (
                            <div className="absolute bottom-1 right-1 text-white bg-black/75 backdrop-blur-xs rounded px-1.5 py-0.5 text-[10px] font-mono leading-none">
                                {TimeUtil.secondToTimeStrCompact(videoLength)}
                            </div>
                        )}
                    </div>

                    {/* 信息与动作区 */}
                    <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                        <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                                <span className="text-xs font-medium text-foreground line-clamp-1 break-all leading-snug" title={file}>
                                    {file.split(/[/\\]/).pop() || file}
                                </span>
                                <span className="text-[11px] text-muted-foreground truncate" title={detailText()}>
                                    {detailText()}
                                </span>
                            </div>

                            {canPlay && onPlay && (
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <Button
                                            type="button"
                                            size="icon"
                                            variant="ghost"
                                            className="h-6.5 w-6.5 shrink-0 rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                onPlay();
                                            }}
                                        >
                                            <Play className="h-3.5 w-3.5 fill-current" />
                                        </Button>
                                    </TooltipTrigger>
                                    <TooltipContent side="bottom">{t('playbackRepair.playAction')}</TooltipContent>
                                </Tooltip>
                            )}
                        </div>

                        <div className="w-full flex items-center justify-between gap-2 mt-2 pt-1">
                            {/* 状态徽章 */}
                            <div
                                className={cn(
                                    'inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium truncate min-w-0',
                                    STATUS_STYLE[statusKey()] ?? STATUS_STYLE.init,
                                )}
                                title={statusText()}
                            >
                                <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', STATUS_DOT[statusKey()] ?? STATUS_DOT.init)} />
                                <span className="truncate">{statusText()}</span>
                            </div>

                            {/* 右侧动作区：依据当前状态提供真实主动作，不再出现灰掉的禁用主按钮 */}
                            <div className="flex items-center gap-1 shrink-0">
                                {isRunning ? (
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="h-6.5 px-2.5 text-xs"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onRemove();
                                        }}
                                    >
                                        {t('playbackRepair.cancel')}
                                    </Button>
                                ) : isProbing ? (
                                    <Button type="button" size="sm" variant="secondary" disabled className="h-6.5 px-2.5 text-xs">
                                        {t('playbackRepair.status.init')}
                                    </Button>
                                ) : (
                                    <>
                                        {/* 移出列表 */}
                                        <Tooltip>
                                            <TooltipTrigger asChild>
                                                <Button
                                                    type="button"
                                                    size="icon"
                                                    variant="ghost"
                                                    className="h-6.5 w-6.5 text-muted-foreground hover:text-foreground"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        onRemove();
                                                    }}
                                                >
                                                    <X className="h-3.5 w-3.5" />
                                                </Button>
                                            </TooltipTrigger>
                                            <TooltipContent side="bottom">
                                                {t('playbackRepair.removeFromList')}
                                            </TooltipContent>
                                        </Tooltip>

                                        {/* 根据状态决定主操作 */}
                                        {hasFreshCache ? (
                                            <ReRepairPopover
                                                file={file}
                                                isAudio={isAudio}
                                                onSelect={onForceRepair}
                                                trigger={(
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        className="h-6.5 px-2.5 text-xs gap-1"
                                                        onClick={(e) => e.stopPropagation()}
                                                    >
                                                        <RotateCcw className="h-3 w-3" />
                                                        <span>{t('playbackRepair.reRepair')}</span>
                                                        <ChevronDown className="h-3 w-3 opacity-60" />
                                                    </Button>
                                                )}
                                            />
                                        ) : isPlayableOriginal ? (
                                            <ReRepairPopover
                                                file={file}
                                                isAudio={isAudio}
                                                onSelect={onForceRepair}
                                                trigger={(
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        className="h-6.5 px-2.5 text-xs gap-1"
                                                        onClick={(e) => e.stopPropagation()}
                                                    >
                                                        <Wrench className="h-3 w-3" />
                                                        <span>{t('playbackRepair.deepRepair')}</span>
                                                    </Button>
                                                )}
                                            />
                                        ) : (
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="default"
                                                className="h-6.5 px-2.5 text-xs font-medium"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    onRepair();
                                                }}
                                            >
                                                {isTodo ? t('playbackRepair.fix') : isRetryable ? t('playbackRepair.retry') : t('playbackRepair.fix')}
                                            </Button>
                                        )}
                                    </>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* 底部进度条 */}
                    {isRunning && (
                        <Progress
                            className="absolute bottom-0 left-0 w-full rounded-none h-1 bg-muted/40 [&>*]:transition-transform [&>*]:duration-500"
                            value={progress}
                        />
                    )}
                </div>
            </ContextMenuTrigger>
            <ContextMenuContent>
                {canPlay && onPlay && (
                    <ContextMenuItem onClick={onPlay}>
                        <Play className="mr-2 h-3.5 w-3.5" />
                        {t('playbackRepair.playAction')}
                    </ContextMenuItem>
                )}
                {hasFreshCache && onClearCache && (
                    <ContextMenuItem onClick={onClearCache}>
                        <Trash2 className="mr-2 h-3.5 w-3.5" />
                        {cacheSizeText
                            ? t('playbackRepair.clearItemCacheWithSize', { size: cacheSizeText })
                            : t('playbackRepair.clearItemCache')}
                    </ContextMenuItem>
                )}
                {!isRunning && (
                    <ContextMenuItem onClick={onRemove}>
                        <X className="mr-2 h-3.5 w-3.5" />
                        {t('playbackRepair.removeFromList')}
                    </ContextMenuItem>
                )}
                <ContextMenuSeparator />
                <ContextMenuItem
                    onClick={async () => {
                        await repairApi.openFolder(file);
                    }}
                >
                    <Folder className="mr-2 h-3.5 w-3.5" />
                    {i18n.t('common:showInExplorer')}
                </ContextMenuItem>
            </ContextMenuContent>
            </ContextMenu>
        </TooltipProvider>
    );
};

export default RepairItem;
