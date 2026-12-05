import * as React from 'react';
import useSWR from 'swr';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { Loader2, Scissors, Sparkles, Trash2 } from 'lucide-react';
import { SettingCard, SettingRow } from '@/fronted/features/settings/components/form';
import { Button } from '@/fronted/components/ui/button';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/fronted/components/ui/select';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from '@/fronted/components/ui/alert-dialog';
import { settingsApi } from '@/fronted/features/settings/settingsApi';
import { swrApiMutate } from '@/fronted/lib/swr-util';
import type { PruneClipsPreviewVO } from '@/common/contracts/video-learning';

/** 支持选择的单词片段保留上限选项（8 / 10 / 12 个）。 */
const KEEP_LIMIT_OPTIONS = [8, 10, 12] as const;

/**
 * 将字节数格式化为紧凑的可读容量文本。
 */
function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) {
        return '0 B';
    }
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
        value /= 1024;
        unitIndex += 1;
    }
    const decimals = unitIndex === 0 ? 0 : value >= 100 ? 0 : 1;
    return `${value.toFixed(decimals)} ${units[unitIndex]}`;
}

export interface WordClipsCleanupCardProps {
    /** 当前媒体库目录是否可用且未处于脏状态。 */
    enabled: boolean;
    /** 清理完成后的回调，用于刷新存储用量统计。 */
    onCleaned: () => void;
}

/**
 * 存储设置页「词汇工坊片段精简」卡片：
 * 为每个单词设置保留片段上限（8 / 10 / 12 个），预览可清理规模并确认后安全删除多余片段。
 */
const WordClipsCleanupCard = ({ enabled, onCleaned }: WordClipsCleanupCardProps) => {
    const { t } = useTranslation('settings');
    const [maxClipsPerWord, setMaxClipsPerWord] = React.useState<number>(12);
    const [cleaning, setCleaning] = React.useState(false);

    const {
        data: previewRes,
        isLoading: previewLoading,
        mutate: mutatePreview,
    } = useSWR(
        enabled ? ['video-learning/preview-prune-clips', maxClipsPerWord] : null,
        ([, limit]) => settingsApi.previewPruneWordClips(limit),
        { dedupingInterval: 0, revalidateOnFocus: false },
    );

    const preview: PruneClipsPreviewVO | null = previewRes?.success ? previewRes.data : null;
    const removableCount = preview?.removableClipCount ?? 0;
    const canClean = enabled && !previewLoading && !cleaning && removableCount > 0;

    /**
     * 执行清理并刷新用量统计及词汇工坊缓存。
     */
    const handlePrune = async () => {
        if (!canClean) {
            return;
        }
        setCleaning(true);
        try {
            const result = await settingsApi.pruneWordClips(maxClipsPerWord);
            if (!result?.success || !result.data) {
                throw new Error('prune failed');
            }
            toast.success(
                t('storage.wordClipsCleanup.success', {
                    count: result.data.deletedClipCount,
                    size: formatBytes(result.data.freedBytes),
                }),
            );
            await Promise.all([
                mutatePreview(),
                swrApiMutate('video-learning/search'),
            ]);
            onCleaned();
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            toast.error(t('storage.wordClipsCleanup.error', { message }));
        } finally {
            setCleaning(false);
        }
    };

    const previewText = React.useMemo(() => {
        if (!enabled) {
            return t('storage.wordClipsCleanup.unavailable');
        }
        if (previewLoading) {
            return t('storage.wordClipsCleanup.calculating');
        }
        if (!preview) {
            return t('storage.wordClipsCleanup.previewFailed');
        }
        if (preview.removableClipCount === 0) {
            return t('storage.wordClipsCleanup.nothingToClean', { limit: maxClipsPerWord });
        }
        return t('storage.wordClipsCleanup.previewSummary', {
            removable: preview.removableClipCount,
            words: preview.affectedWordCount,
            size: formatBytes(preview.reclaimableBytes),
        });
    }, [enabled, previewLoading, preview, maxClipsPerWord, t]);

    return (
        <SettingCard
            title={t('storage.wordClipsCleanup.title')}
            description={t('storage.wordClipsCleanup.description')}
            icon={Scissors}
        >
            <SettingRow
                title={t('storage.wordClipsCleanup.limitTitle')}
                description={t('storage.wordClipsCleanup.limitDescription')}
                icon={Sparkles}
            >
                <Select
                    value={String(maxClipsPerWord)}
                    onValueChange={(value) => setMaxClipsPerWord(Number(value))}
                    disabled={!enabled || cleaning}
                >
                    <SelectTrigger className="w-36 h-8 text-xs">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {KEEP_LIMIT_OPTIONS.map((option) => (
                            <SelectItem key={option} value={String(option)}>
                                {t('storage.wordClipsCleanup.limitOption', { count: option })}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </SettingRow>

            <SettingRow
                title={t('storage.wordClipsCleanup.actionTitle')}
                description={previewText}
                icon={Trash2}
            >
                <AlertDialog>
                    <AlertDialogTrigger asChild>
                        <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            disabled={!canClean}
                        >
                            {cleaning ? (
                                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                            ) : (
                                <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                            )}
                            {t('storage.wordClipsCleanup.button')}
                        </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>
                                {t('storage.wordClipsCleanup.confirmTitle', {
                                    count: removableCount,
                                    size: formatBytes(preview?.reclaimableBytes ?? 0),
                                })}
                            </AlertDialogTitle>
                            <AlertDialogDescription>
                                {t('storage.wordClipsCleanup.confirmDescription', {
                                    limit: maxClipsPerWord,
                                    words: preview?.affectedWordCount ?? 0,
                                })}
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel>{t('storage.resetConfirmCancel')}</AlertDialogCancel>
                            <AlertDialogAction
                                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                                onClick={() => void handlePrune()}
                            >
                                {t('storage.wordClipsCleanup.confirmOk')}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            </SettingRow>
        </SettingCard>
    );
};

export default WordClipsCleanupCard;
