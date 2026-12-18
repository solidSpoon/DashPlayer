import React from 'react';
import { useTranslation } from 'react-i18next';
import {
    CheckCircle2,
    Copy,
    Download,
    ExternalLink,
    FolderOpen,
    Gauge,
    Loader2,
    Square,
    Trash2,
    XCircle,
} from 'lucide-react';
import { InstallationBadge } from './InstallationBadge';
import { Button } from '@/fronted/components/ui/button';
import { Progress } from '@/fronted/components/ui/progress';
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
import { ManualDownloadGuide } from '@/fronted/components/shared/ManualDownloadGuide';
import type { LocalAiModelStatus, LocalAiStatus } from '@/common/contracts/local-ai';

/** 增强包的可用模型、运行状态和管理操作。 */
export interface LocalLlmCardProps {
    capabilities: React.ReactNode;
    status: LocalAiStatus | null;
    busy: boolean;
    testingModelId: string | null;
    /** 硬件条件提示；不传时不展示。 */
    hardwareHint?: React.ReactNode;
    /** 删除按钮文案；不传时用设置页通用文案（删除模型）。 */
    deleteLabel?: string;
    /** 删除确认弹窗标题；不传时用设置页通用文案。 */
    deleteConfirmTitle?: string;
    testResultsMap: Record<string, {
        success: boolean;
        warmSec: string;
        tps: string;
        errorMessage?: string;
    } | null>;
    onUseModel: (modelId: string) => void;
    onTestModel: (modelId: string) => void;
    onDownloadModel: (modelId: string) => void;
    onCancelDownload: () => void;
    onDeleteModel: (modelId: string) => void;
    onOpenFolder: (path?: string) => void;
    onCopy: (text: string) => void;
    /** 打开外部下载链接（手动下载教程用）。 */
    onOpenUrl: (url: string) => void;
}

/** 单模型时状态和大小跟随资源标题，多模型时分别标注在各模型名旁。 */
function ModelStatus({ model }: { model: LocalAiModelStatus }) {
    const { t } = useTranslation('settings');
    return (
        <>
            <InstallationBadge installed={model.ready} />
            <span className="shrink-0 text-xs text-muted-foreground">
                {t('serviceCredentials.localAi.aboutSize', { size: model.sizeLabel })}
            </span>
        </>
    );
}

/**
 * 本地增强资源包卡片：模型下载/启用/删除，以及手动导入指南。
 *
 * 显示模型状态、大小及硬件提示；手动导入步骤按需展开。
 */
export const LocalLlmCard: React.FC<LocalLlmCardProps> = ({
    capabilities,
    status,
    busy,
    testingModelId,
    hardwareHint,
    deleteLabel,
    deleteConfirmTitle,
    testResultsMap,
    onUseModel,
    onTestModel,
    onDownloadModel,
    onCancelDownload,
    onDeleteModel,
    onOpenFolder,
    onCopy,
    onOpenUrl,
}) => {
    const { t } = useTranslation('settings');

    const singleModel = status?.models.length === 1 ? status.models[0] : undefined;
    /** 官方目录中的内置模型；手动下载教程以它为示例。 */
    const builtinModel = status?.models.find((model) => !model.custom);

    return (
        <div className="space-y-2">
            <div className="flex items-start justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="text-[15px] font-semibold">{t('resources.enhance.title')}</h3>
                    {singleModel && (
                        <ModelStatus model={singleModel} />
                    )}
                </div>
                {capabilities}
            </div>
            <p className="text-[13px] leading-5 text-muted-foreground">{t('resources.enhance.description')} {hardwareHint}</p>
            {/* 模型列表 */}
            <div className="space-y-3">
                {status?.models.map((model) => {
                    const anyDownloading = status?.models.some((item) => item.phase !== 'idle') ?? false;
                    const isActive = model.ready && model.modelId === status.activeModelId;
                    const isTestingThisModel = testingModelId === model.modelId;
                    const testResult = testResultsMap[model.modelId];

                    return (
                        <div key={model.modelId} className="space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex min-w-0 flex-[1_1_210px] flex-wrap items-center gap-x-2 gap-y-1">
                                    <span className="text-xs text-muted-foreground">{t('resources.enhance.modelLabel')}</span>
                                    <span className="truncate text-[13px]" title={model.name}>{model.name}</span>
                                    {!singleModel && <ModelStatus model={model} />}

                                    {/* 测速结果内联展示，不新增行高，避免卡片内元素跳动 */}
                                    {testResult && (
                                        testResult.success ? (
                                            <span className="flex items-center gap-3 min-w-0 truncate text-xs text-muted-foreground">
                                                <span className="flex items-center gap-1">
                                                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-green-600 dark:text-green-400" />
                                                    {t('serviceCredentials.localAi.speedWarm')}
                                                    <span className="font-mono font-medium text-foreground">{testResult.warmSec}s</span>
                                                </span>
                                                <span className="flex items-center gap-1">
                                                    {t('serviceCredentials.localAi.speedTps')}
                                                    <span className="font-mono font-semibold text-primary">{testResult.tps} {t('serviceCredentials.localAi.speedTpsUnit')}</span>
                                                </span>
                                            </span>
                                        ) : (
                                            <span
                                                className="flex items-center gap-1 min-w-0 truncate text-xs text-destructive"
                                                title={testResult.errorMessage || t('common.testFailed')}
                                            >
                                                <XCircle className="h-3.5 w-3.5 shrink-0" />
                                                <span className="truncate">{testResult.errorMessage || t('common.testFailed')}</span>
                                            </span>
                                        )
                                    )}
                                </div>

                                <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                                    {!model.ready && model.phase === 'idle' && (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            disabled={busy || anyDownloading}
                                            onClick={() => onDownloadModel(model.modelId)}
                                        >
                                            <Download className="mr-1.5 h-3.5 w-3.5" />
                                            {t('common.download')}
                                        </Button>
                                    )}
                                    {!model.ready && model.phase !== 'idle' && (
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            disabled={busy}
                                            onClick={onCancelDownload}
                                        >
                                            <Square className="mr-1.5 h-3.5 w-3.5 text-destructive" />
                                            {t('serviceCredentials.localAi.cancelDownload')}
                                        </Button>
                                    )}
                                    {model.ready && !isActive && (
                                        <Button
                                            type="button"
                                            size="sm"
                                            disabled={busy || testingModelId !== null}
                                            onClick={() => onUseModel(model.modelId)}
                                        >
                                            <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                                            {t('serviceCredentials.localAi.use')}
                                        </Button>
                                    )}
                                    {model.ready && (
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            className="min-w-24 justify-center whitespace-nowrap"
                                            disabled={busy || testingModelId !== null}
                                            onClick={() => onTestModel(model.modelId)}
                                        >
                                            {isTestingThisModel ? (
                                                <>
                                                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin text-primary" />
                                                    {t('serviceCredentials.localAi.testing')}
                                                </>
                                            ) : (
                                                <>
                                                    <Gauge className="mr-1.5 h-3.5 w-3.5" />
                                                    {t('serviceCredentials.localAi.test')}
                                                </>
                                            )}
                                        </Button>
                                    )}
                                    {model.ready && (
                                        <AlertDialog>
                                            <AlertDialogTrigger asChild>
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    className="text-muted-foreground hover:text-destructive"
                                                    disabled={busy || testingModelId !== null}
                                                >
                                                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                                                    {deleteLabel ?? t('serviceCredentials.localModel.deleteModel')}
                                                </Button>
                                            </AlertDialogTrigger>
                                            <AlertDialogContent>
                                                <AlertDialogHeader>
                                                    <AlertDialogTitle>{deleteConfirmTitle ?? t('serviceCredentials.localAi.deleteConfirmTitle')}</AlertDialogTitle>
                                                    <AlertDialogDescription>{t('serviceCredentials.localAi.deleteConfirmDescription')}</AlertDialogDescription>
                                                </AlertDialogHeader>
                                                <AlertDialogFooter>
                                                    <AlertDialogCancel>{t('serviceCredentials.localAi.cancelDelete')}</AlertDialogCancel>
                                                    <AlertDialogAction onClick={() => onDeleteModel(model.modelId)}>
                                                        {t('serviceCredentials.localAi.confirmDelete')}
                                                    </AlertDialogAction>
                                                </AlertDialogFooter>
                                            </AlertDialogContent>
                                        </AlertDialog>
                                    )}
                                </div>
                            </div>

                            {/* 下载/校验进度条 */}
                            {!model.ready && model.phase !== 'idle' && (
                                <div className="mt-3 space-y-1.5 rounded-lg border border-border/40 bg-muted/30 p-2.5">
                                    <div className="flex justify-between text-xs font-medium text-muted-foreground">
                                        <span>{model.phase === 'verifying' ? t('serviceCredentials.localAi.phaseVerifying') : t('serviceCredentials.localAi.phaseDownloading')}</span>
                                        <span>{Math.min(100, Math.floor(model.downloaded / (model.total || 1) * 100))}%</span>
                                    </div>
                                    <Progress value={(model.downloaded / (model.total || 1)) * 100} className="h-1.5" />
                                </div>
                            )}

                            {model.error && (
                                <div className="mt-2 text-xs text-destructive">{model.error}</div>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* 手动下载与导入教程：仅内置模型未就绪时出现，技术细节只在这里 */}
            {builtinModel && !builtinModel.ready && (
                <ManualDownloadGuide variant="inline" title={t('serviceCredentials.localAi.customGuideTitle')}>
                    <div className="space-y-1.5">
                        <div className="font-semibold text-foreground">{t('serviceCredentials.localModel.step1Title')}</div>
                        {builtinModel.downloadUrls.length > 0 ? (
                            <>
                                <div className="text-muted-foreground/90">
                                    {t('serviceCredentials.localModel.modelToDownload', {
                                        model: `${builtinModel.name}（${t('serviceCredentials.localAi.aboutSize', { size: builtinModel.sizeLabel })}）`,
                                    })}
                                </div>
                                <div className="bg-background/80 rounded border border-border/60 p-2 space-y-2 font-mono text-[11px] break-all select-text">
                                    {/* 首个为官方地址，其余为备用镜像；网络受限时可改用镜像地址手动下载 */}
                                    {builtinModel.downloadUrls.map((url, index) => (
                                        <div key={url} className="space-y-1">
                                            <div className="flex items-start gap-1.5">
                                                {index > 0 && (
                                                    <span className="shrink-0 mt-0.5 rounded bg-amber-500/10 px-1.5 py-0.5 font-sans text-[10px] font-medium text-amber-600 dark:text-amber-400">
                                                        {t('serviceCredentials.localModel.backupSource')}
                                                    </span>
                                                )}
                                                <span className="text-muted-foreground/70 break-all">{url}</span>
                                            </div>
                                            <div className="flex items-center gap-1 font-sans">
                                                <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => onCopy(url)}>
                                                    <Copy className="w-3 h-3 mr-1" />
                                                    {t('serviceCredentials.localModel.copyDownloadUrl')}
                                                </Button>
                                                <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => onOpenUrl(url)}>
                                                    <ExternalLink className="w-3 h-3 mr-1" />
                                                    {t('serviceCredentials.localModel.openInBrowser')}
                                                </Button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </>
                        ) : (
                            <p className="leading-relaxed">{t('serviceCredentials.localAi.customGuideStep1')}</p>
                        )}
                    </div>

                    <div className="space-y-1.5">
                        <div className="font-semibold text-foreground">{t('serviceCredentials.localModel.step2Title')}</div>
                        <div className="bg-background/80 rounded border border-border/60 p-2.5 space-y-2 font-mono text-[11px] break-all select-text">
                            <div className="text-muted-foreground/70">{status?.modelsDirectory ?? ''}</div>
                            <div className="flex items-center gap-2 pt-1 font-sans">
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-7 text-xs"
                                    disabled={!status}
                                    onClick={() => status && onCopy(status.modelsDirectory)}
                                >
                                    <Copy className="w-3 h-3 mr-1" />
                                    {t('serviceCredentials.localAi.copyPath')}
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-7 text-xs"
                                    disabled={!status}
                                    onClick={() => status && onOpenFolder(status.modelsDirectory)}
                                >
                                    <FolderOpen className="w-3 h-3 mr-1" />
                                    {t('common.openFolder')}
                                </Button>
                            </div>
                        </div>
                    </div>

                    <div className="space-y-0.5 text-muted-foreground/90 bg-muted/30 p-2 rounded">
                        <div className="font-semibold text-foreground">{t('serviceCredentials.localModel.step3Title')}</div>
                        <div>{t('serviceCredentials.localAi.customGuideStep3')}</div>
                    </div>
                </ManualDownloadGuide>
            )}

            {/* 运行时不可用时的显式提示 */}
            {status && !status.runtimeReady && (
                <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-400">
                    <span className="inline-block w-2 h-2 rounded-full bg-amber-500" />
                    <span>{t('serviceCredentials.localAi.runtimeMissing')}</span>
                </div>
            )}
        </div>
    );
};
