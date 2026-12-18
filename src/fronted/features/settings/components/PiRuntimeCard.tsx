import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Loader2, RefreshCw, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { InstallationBadge } from './InstallationBadge';
import { Button } from '@/fronted/components/ui/button';
import { Progress } from '@/fronted/components/ui/progress';
import { settingsApi } from '@/fronted/features/settings/settingsApi';
import type {
    PiRuntimeDownloadProgress,
    PiRuntimeStatusVO,
} from '@/common/contracts/pi-runtime';

/**
 * 格式化字节数显示。
 */
const formatBytes = (bytes: number): string => {
    if (bytes <= 0) {
        return '0 B';
    }
    const mb = bytes / (1024 * 1024);
    if (mb >= 1) {
        return `${mb.toFixed(1)} MB`;
    }
    return `${Math.round(bytes / 1024)} KB`;
};

/**
 * 管理运行环境，标题右侧始终展示支持的功能。
 */
export const PiRuntimeCard: React.FC<{ capabilities: React.ReactNode }> = ({ capabilities }) => {
    const { t } = useTranslation('settings', { keyPrefix: 'resources.agent' });
    const [status, setStatus] = useState<PiRuntimeStatusVO | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState<PiRuntimeDownloadProgress | null>(null);

    const loadStatus = useCallback(async () => {
        try {
            const nextStatus = await settingsApi.getPiRuntimeStatus();
            setStatus(nextStatus);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        let active = true;
        settingsApi.getPiRuntimeStatus()
            .then((nextStatus) => {
                if (active) {
                    setStatus(nextStatus);
                }
            })
            .catch((error) => {
                if (active) {
                    toast.error(error instanceof Error ? error.message : String(error));
                }
            })
            .finally(() => {
                if (active) {
                    setLoading(false);
                }
            });
        const handleProgress = (event: Event) => {
            const customEvent = event as CustomEvent<PiRuntimeDownloadProgress>;
            setProgress(customEvent.detail);
        };
        window.addEventListener('pi-runtime-download-progress', handleProgress);
        return () => {
            active = false;
            window.removeEventListener('pi-runtime-download-progress', handleProgress);
        };
    }, []);

    const handleDownload = async () => {
        setBusy(true);
        try {
            const res = await settingsApi.downloadPiRuntime();
            if (res.success) {
                toast.success(res.message);
            } else {
                toast.error(res.message);
            }
            await loadStatus();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        } finally {
            setBusy(false);
            setProgress(null);
        }
    };

    const handleCancel = async () => {
        try {
            await settingsApi.cancelPiRuntimeDownload();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        }
    };

    /** 卸载应用管理的运行环境，并重新读取安装状态。 */
    const handleRemove = async () => {
        setBusy(true);
        try {
            await settingsApi.removePiRuntime();
            toast.success(t('removed'));
            await loadStatus();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        } finally {
            setBusy(false);
        }
    };

    const isDownloading = Boolean(busy || status?.downloading);
    const activePhase = progress?.phase && progress.phase !== 'idle'
        ? progress.phase
        : status?.phase && status.phase !== 'idle'
            ? status.phase
            : 'idle';
    const activePercent = progress?.percent ?? status?.percent ?? 0;

    return (
        <div className="space-y-2 text-sm">
            <div className="flex items-start justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="text-[15px] font-semibold">{t('title')}</h3>
                    {loading && !status && (
                        <span className="inline-flex items-center gap-2 text-muted-foreground">
                            <Loader2 className="size-4 animate-spin" />
                            {t('checking')}
                        </span>
                    )}
                    {status && <InstallationBadge installed={status.installed} />}
                    {status?.installed && status.version && (
                        <span className="text-xs text-muted-foreground">{status.version}</span>
                    )}
                </div>
                {capabilities}
            </div>
            {status && (
                <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="min-w-0 flex-[1_1_200px] text-[13px] leading-5 text-muted-foreground">{t('description')}</p>
                        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                            {isDownloading ? (
                                <Button type="button" variant="outline" size="sm" onClick={handleCancel}>
                                    <X className="mr-1.5 h-3.5 w-3.5" />
                                    {t('cancel')}
                                </Button>
                            ) : (
                                <>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={!status.platformSupported || busy}
                                        type="button"
                                        onClick={handleDownload}
                                    >
                                        {status.installed ? (
                                            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                                        ) : (
                                            <Download className="mr-1.5 h-3.5 w-3.5" />
                                        )}
                                        {status.installed ? t('update') : t('install')}
                                    </Button>
                                    {status.installed && (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            disabled={busy}
                                            type="button"
                                            onClick={handleRemove}
                                        >
                                            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                                            {t('uninstall')}
                                        </Button>
                                    )}
                                </>
                            )}
                        </div>
                    </div>

                    {status.message && <p className="text-xs text-destructive">{status.message}</p>}
                    {isDownloading && (
                        <div className="space-y-1.5 border-t pt-3">
                            <div className="flex items-center justify-between text-xs text-muted-foreground">
                                <span>{t(activePhase)}</span>
                                <span>
                                    {progress && progress.total > 0
                                        ? `${formatBytes(progress.downloaded)} / ${formatBytes(progress.total)} (${activePercent}%)`
                                        : `${activePercent}%`}
                                </span>
                            </div>
                            <Progress value={activePercent} className="h-2" />
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default PiRuntimeCard;
