import * as React from 'react';
import useSWR from 'swr';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { Loader2, Trash2, Wrench } from 'lucide-react';
import { SettingCard, SettingRow } from '@/fronted/features/settings/components/form';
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
    AlertDialogTrigger,
} from '@/fronted/components/ui/alert-dialog';
import { settingsApi } from '@/fronted/features/settings/settingsApi';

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

export interface RepairCacheCleanupCardProps {
    /** 当前媒体库目录是否可用。 */
    enabled: boolean;
    /** 清理完成后的回调，用于刷新存储用量统计。 */
    onCleaned: () => void;
}

/**
 * 存储设置页「播放修复缓存」卡片：展示受管缓存文件数与占用大小，并支持一键清理。
 */
const RepairCacheCleanupCard = ({ enabled, onCleaned }: RepairCacheCleanupCardProps) => {
    const { t } = useTranslation('settings');
    const [cleaning, setCleaning] = React.useState(false);

    const {
        data: summary,
        isLoading: summaryLoading,
        mutate: mutateSummary,
    } = useSWR(
        enabled ? 'repair/cache-summary' : null,
        () => settingsApi.getRepairCacheSummary(),
        { dedupingInterval: 0, revalidateOnFocus: false },
    );

    const fileCount = summary?.fileCount ?? 0;
    const totalBytes = summary?.totalBytes ?? 0;
    const canClean = enabled && !summaryLoading && !cleaning && (fileCount > 0 || totalBytes > 0);

    const handleClear = async () => {
        if (!canClean) {
            return;
        }
        setCleaning(true);
        try {
            const result = await settingsApi.clearRepairCache();
            toast.success(
                t('storage.repairCacheCleanup.success', {
                    count: result.deletedCount,
                    size: formatBytes(result.freedBytes),
                }),
            );
            await mutateSummary();
            onCleaned();
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            toast.error(t('storage.repairCacheCleanup.error', { message }));
        } finally {
            setCleaning(false);
        }
    };

    const summaryText = React.useMemo(() => {
        if (!enabled) {
            return t('storage.repairCacheCleanup.unavailable');
        }
        if (summaryLoading) {
            return t('storage.repairCacheCleanup.calculating');
        }
        if (!summary || (summary.fileCount === 0 && summary.totalBytes === 0)) {
            return t('storage.repairCacheCleanup.empty');
        }
        return t('storage.repairCacheCleanup.summary', {
            count: summary.fileCount,
            size: formatBytes(summary.totalBytes),
        });
    }, [enabled, summaryLoading, summary, t]);

    return (
        <SettingCard
            title={t('storage.repairCacheCleanup.title')}
            description={t('storage.repairCacheCleanup.description')}
            icon={Wrench}
        >
            <SettingRow
                title={t('storage.repairCacheCleanup.actionTitle')}
                description={summaryText}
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
                            {t('storage.repairCacheCleanup.button')}
                        </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>
                                {t('storage.repairCacheCleanup.confirmTitle', {
                                    count: fileCount,
                                    size: formatBytes(totalBytes),
                                })}
                            </AlertDialogTitle>
                            <AlertDialogDescription>
                                {t('storage.repairCacheCleanup.confirmDescription')}
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel>{t('storage.resetConfirmCancel')}</AlertDialogCancel>
                            <AlertDialogAction
                                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                                onClick={() => void handleClear()}
                            >
                                {t('storage.repairCacheCleanup.confirmOk')}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            </SettingRow>
        </SettingCard>
    );
};

export default RepairCacheCleanupCard;
