import React, { useEffect, useState } from 'react';
import { Check, CheckCircle2, RotateCcw, Wrench } from 'lucide-react';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import { Button } from '@/fronted/components/ui/button';
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@/fronted/components/ui/popover';
import { Separator } from '@/fronted/components/ui/separator';
import useFile from '@/fronted/features/file-browser/fileStore';
import MediaUtil from '@/common/utils/MediaUtil';
import StrUtil from '@/common/utils/str-util';
import type { RepairRecipe } from '@/common/contracts/playback-repair';
import { formatAudioTrackLabel } from '@/fronted/features/repair/components/RepairItem';
import { usePlayerRepairStore } from '@/fronted/features/player/playerRepairStore';
import {
    cancelActiveRepair,
    diagnosePlayback,
    discardCachedRepair,
    repairPlayback,
} from '@/fronted/features/player/repairPlayback';
import { cn } from '@/fronted/lib/utils';

/** 播放修复按钮属性。 */
interface RepairPlaybackButtonProps {
    /** 外部样式类名。 */
    className?: string;
}

/**
 * 播放器控制栏中的「修复播放问题」入口：
 * - 不暴露底层封装或编码术语，只提供「一键修复 / 切换音轨 / 深度修复 / 删除修复版」四个直观动作。
 */
export default function RepairPlaybackButton({ className }: RepairPlaybackButtonProps) {
    const { t } = useI18nTranslation('player');
    const videoPath = useFile((s) => s.videoPath);
    const canRepair = !StrUtil.isBlank(videoPath);

    const [open, setOpen] = useState(false);
    const diagnosis = usePlayerRepairStore((s) => s.diagnosis);
    const activeRepair = usePlayerRepairStore((s) => s.activeRepair);
    const storeFilePath = usePlayerRepairStore((s) => s.filePath);
    const [audioOverride, setAudioOverride] = useState<{ filePath: string | null; streamIndex?: number }>({
        filePath: null,
        streamIndex: undefined,
    });

    const currentDiagnosis = storeFilePath === videoPath ? diagnosis : null;
    const isRunning = Boolean(activeRepair && videoPath && activeRepair.filePath === videoPath);
    const isAudio = videoPath ? MediaUtil.isAudio(videoPath) : false;
    const audioTracks = currentDiagnosis?.audioTracks ?? [];
    const selectedAudioStream = audioOverride.filePath === videoPath && audioOverride.streamIndex !== undefined
        ? audioOverride.streamIndex
        : currentDiagnosis?.selectedAudioStreamIndex;

    useEffect(() => {
        if (!open || !videoPath || currentDiagnosis) {
            return;
        }
        void diagnosePlayback(videoPath)
            .then((result) => {
                usePlayerRepairStore.getState().setDiagnosis(videoPath, result);
            })
            .catch(() => undefined);
    }, [open, videoPath, currentDiagnosis]);

    const handleRunSymptomRepair = (recipe: RepairRecipe) => {
        if (!videoPath || StrUtil.isBlank(videoPath)) {
            return;
        }
        setOpen(false);
        void repairPlayback(videoPath, {
            forceRecipe: recipe,
            audioStreamIndex: selectedAudioStream,
        });
    };

    const handleRunAutoRepair = () => {
        if (!videoPath || StrUtil.isBlank(videoPath)) {
            return;
        }
        setOpen(false);
        void repairPlayback(videoPath, {
            audioStreamIndex: selectedAudioStream,
        });
    };

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={!canRepair}
                    title={t('repair.tooltipTitle')}
                    className={cn(
                        'flex items-center justify-center rounded-md px-2 h-8 gap-1.5 text-xs font-medium text-foreground/80 hover:text-foreground hover:bg-muted/80 transition-colors',
                        isRunning && 'text-primary',
                        className,
                    )}
                >
                    <Wrench className={cn('h-4 w-4', isRunning && 'animate-pulse')} />
                    <span className="truncate">{t('repair.action')}</span>
                </Button>
            </PopoverTrigger>

            <PopoverContent align="end" className="w-80 p-3.5 text-xs">
                <div className="space-y-3">
                    <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-sm text-foreground">
                                {t('repair.panelTitle')}
                            </span>
                            {currentDiagnosis?.usingCachedOutput && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                                    <CheckCircle2 className="h-3 w-3" />
                                    {t('repair.usingCacheTag')}
                                </span>
                            )}
                        </div>
                        <p className="text-[11px] leading-relaxed text-muted-foreground">
                            {isRunning
                                ? t('repair.inProgressPercent', { progress: Math.round(activeRepair?.progress ?? 0) })
                                : currentDiagnosis?.needsRepair
                                    ? t('repair.panelIssueFound')
                                    : t('repair.panelHealthyHint')}
                        </p>
                    </div>

                    {isRunning && activeRepair && (
                        <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            className="h-8 w-full text-xs"
                            disabled={activeRepair.cancelling}
                            onClick={() => void cancelActiveRepair(activeRepair.filePath)}
                        >
                            {activeRepair.cancelling ? t('repair.cancelling') : t('repair.cancel')}
                        </Button>
                    )}

                    {!isRunning && currentDiagnosis?.needsRepair && (
                        <Button
                            type="button"
                            size="sm"
                            className="h-8 w-full text-xs font-medium"
                            onClick={handleRunAutoRepair}
                        >
                            <Wrench className="mr-1.5 h-3.5 w-3.5" />
                            {t('repair.action')}
                        </Button>
                    )}

                    {!isRunning && audioTracks.length > 1 && (
                        <>
                            <Separator />
                            <div className="space-y-1.5">
                                <div className="font-medium text-foreground/90">
                                    {t('repair.audioTrackLabel')}
                                </div>
                                <div className="max-h-28 space-y-1 overflow-y-auto pr-0.5">
                                    {audioTracks.map((track) => {
                                        const selected = selectedAudioStream === track.streamIndex;
                                        return (
                                            <button
                                                key={track.streamIndex}
                                                type="button"
                                                onClick={() => setAudioOverride({ filePath: videoPath, streamIndex: track.streamIndex })}
                                                className={cn(
                                                    'flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition-colors',
                                                    selected
                                                        ? 'border-primary bg-primary/10 text-foreground font-medium'
                                                        : 'border-border/60 bg-muted/20 text-muted-foreground hover:bg-muted/50 hover:text-foreground',
                                                )}
                                            >
                                                <span className="truncate">
                                                    {formatAudioTrackLabel(
                                                        track,
                                                        t('repair.trackNumber', { index: track.audioOrdinal + 1 }),
                                                    )}
                                                </span>
                                                {selected && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                                            </button>
                                        );
                                    })}
                                </div>
                                {!isAudio && (
                                    <Button
                                        type="button"
                                        variant="secondary"
                                        size="sm"
                                        className="h-7.5 w-full text-xs font-medium"
                                        onClick={() => handleRunSymptomRepair('video-copy-audio-transcode')}
                                    >
                                        {t('repair.switchAudioApply')}
                                    </Button>
                                )}
                            </div>
                        </>
                    )}

                    {!isRunning && (
                        <>
                            <Separator />
                            <div className="space-y-1.5">
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-8 w-full justify-center gap-1.5 text-xs font-medium"
                                    onClick={() => handleRunSymptomRepair(isAudio ? 'audio-transcode' : 'full-transcode')}
                                >
                                    <Wrench className="h-3.5 w-3.5" />
                                    <span>{t('repair.deepRepairTitle')}</span>
                                </Button>
                                <p className="text-[11px] leading-relaxed text-muted-foreground">
                                    {t('repair.deepRepairDesc')}
                                </p>
                            </div>
                        </>
                    )}

                    {!isRunning && currentDiagnosis?.usingCachedOutput && currentDiagnosis.outputPath && videoPath && (
                        <>
                            <Separator />
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 w-full justify-start gap-2 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                                onClick={() => {
                                    setOpen(false);
                                    void discardCachedRepair(videoPath, currentDiagnosis.outputPath!);
                                }}
                            >
                                <RotateCcw className="h-3.5 w-3.5" />
                                {t('repair.restoreOriginal')}
                            </Button>
                        </>
                    )}
                </div>
            </PopoverContent>
        </Popover>
    );
}
