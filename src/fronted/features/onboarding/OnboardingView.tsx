import { TTS_FILES } from '@/common/contracts/local-tts';
import React, { useEffect, useState } from 'react';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import logoLight from '../../../../assets/logo-light.png';
import logoDark from '../../../../assets/logo-dark.png';
import { LOCAL_MT_MODEL_FILES } from '@/common/contracts/local-mt';
import { Button } from '@/fronted/components/ui/button';
import { Progress } from '@/fronted/components/ui/progress';
import TitleBar from '@/fronted/components/layout/TitleBar/TitleBar';
import {
    CheckCircle2,
    Copy,
    Download,
    ExternalLink,
    FileVideo,
    Folder,
    FolderOpen,
    Volume2,
    Captions,
    Languages,
    HardDrive,
    Loader2,
    ArrowLeft,
    ArrowRight,
} from 'lucide-react';
import { settingsApi } from '@/fronted/features/settings/settingsApi';
import { markOnboardingCompleted } from '@/fronted/features/onboarding/onboardingApi';
import type { ModelInstallationStatusVO } from '@/common/types/vo/model-installation-vo';
import type { ModelDownloadPhase } from '@/common/contracts/model-download-phase';
import type { FileModelStatus } from '@/common/contracts/file-model';
import toast from 'react-hot-toast';

export const CURRENT_ONBOARDING_VERSION = '2';

/** 离线资源包内三项资源的标识；数组顺序即下载顺序（先小后大）。 */
type BundleItemKey = 'tts' | 'transcription' | 'mt';

/** 网速的指数滑动平均系数，抑制进度事件抖动。 */
const SPEED_SMOOTHING = 0.3;
/**
 * 进度与网速刷新到 UI 的最小间隔（毫秒）。
 *
 * 主进程的进度事件每 100~200 毫秒就来一次，直接写进 state 会让百分比与网速
 * 疯狂跳动；这里先累积到 ref，按固定节奏刷新，数字看起来稳定得多。
 */
const PROGRESS_RENDER_INTERVAL_MS = 500;

/** 下载完成后的收尾阶段文案；未收录的阶段回落到通用下载提示。 */
const PHASE_LABEL_KEYS: Partial<Record<ModelDownloadPhase, string>> = {
    verifying: 'steps.download.verifying',
    extracting: 'steps.download.extracting',
    installing: 'steps.download.installing',
};

/** 把字节/秒格式化为网速文案。 */
function formatSpeed(bytesPerSecond: number): string {
    const megabytes = bytesPerSecond / 1024 / 1024;
    return megabytes >= 1
        ? `${Math.round(megabytes)} MB/s`
        : `${Math.max(1, Math.round(bytesPerSecond / 1024))} KB/s`;
}

/** 升级模式只处理发音资源，不修改首次配置。 */
export interface OnboardingViewProps {
    upgrade?: boolean;
    onCompleted?: () => void;
}

/** 资源包内单项资源的展示信息与下载动作。 */
interface BundleEntry {
    key: BundleItemKey;
    /** 手动下载教程里展示的名字。 */
    title: string;
    ready: boolean;
    /** 有序候选下载地址（首个为主源，其余为备用镜像）。 */
    urls: readonly string[] | null;
    /** 手动下载后应保存到的路径。 */
    targetPath: string | null;
    /** 执行该项下载；失败时抛出。 */
    run: () => Promise<void>;
    /** 取消该项下载。 */
    cancel: () => Promise<void>;
}


/** 共用首次设置和升级引导，升级完成后直接返回主界面。 */
export const OnboardingView: React.FC<OnboardingViewProps> = ({ onCompleted, upgrade = false }) => {
    const { t } = useI18nTranslation('onboarding');

    /** 当前屏幕：选择保存位置 → 下载运行环境 →（手动下载）→ 上手技巧。 */
    const [screen, setScreen] = useState<'storage' | 'download' | 'manual' | 'done'>(upgrade ? 'download' : 'storage');
    const [manualKey, setManualKey] = useState<BundleItemKey>('tts');
    const [finishing, setFinishing] = useState(false);

    // 存储位置（页面左下角的小元素，默认值可直接用）
    const [storagePath, setStoragePath] = useState('');
    const [storageAvailable, setStorageAvailable] = useState(false);
    const [statusError, setStatusError] = useState<string | null>(null);
    const [choosingStorage, setChoosingStorage] = useState(false);

    // 资源包内三项资源的状态（识别一项固定检测 whisper.cpp 核显引擎，GPU 优先）
    const [ttsStatus, setTtsStatus] = useState<FileModelStatus | null>(null);
    const [transcriptionStatus, setTranscriptionStatus] = useState<ModelInstallationStatusVO | null>(null);
    const [localMtStatus, setLocalMtStatus] = useState<FileModelStatus | null>(null);

    // 下载过程
    const [downloadingBundle, setDownloadingBundle] = useState(false);
    const [activeItem, setActiveItem] = useState<BundleItemKey | null>(null);
    const [activePhase, setActivePhase] = useState<ModelDownloadPhase | null>(null);
    /** 整体进度按项数均分：已完成项数 + 当前项的完成比例。 */
    const [packProgress, setPackProgress] = useState({ completed: 0, count: 0 });
    /** 展示用的进度与网速；由 liveRef 按固定间隔刷新，避免数字频繁跳动。 */
    const [live, setLive] = useState({ percent: 0, downloaded: 0, total: 0, speed: 0 });
    /** 进度事件写入的原始快照。 */
    const liveRef = React.useRef({ percent: 0, downloaded: 0, total: 0, speed: 0 });
    const [bundleError, setBundleError] = useState<string | null>(null);
    /** 用户是否点了取消：用于中断串行队列，并区分"取消"与"失败"。 */
    const cancelRequestedRef = React.useRef(false);
    /** 最近一次进度采样，用于估算网速。 */
    const speedSampleRef = React.useRef<{ at: number; downloaded: number } | null>(null);

    /** 首次与升级都读取完整资源清单，升级只跳过存储位置的检查。 */
    const refreshAllStatuses = React.useCallback(async () => {
        try {
            const [storage, tts, transcription, mt] = await Promise.all([
                upgrade ? null : settingsApi.getStorageStatus(), settingsApi.getTtsModelStatus(),
                settingsApi.getWhisperCppModelStatus(), settingsApi.getLocalMtStatus(),
            ]);
            if (storage) {
                setStoragePath(storage.resolvedPath);
                setStorageAvailable(storage.available);
            }
            setTtsStatus(tts);
            setTranscriptionStatus(transcription);
            setLocalMtStatus(mt);
            setStatusError(null);
        } catch (error) {
            setStatusError(error instanceof Error ? error.message : String(error));
        }
    }, [upgrade]);

    useEffect(() => {
        // 首次进入与窗口重新获得焦点/可见时都拉一次状态。
        // 包成异步函数再 await：refreshAllStatuses 的 setState 都在 await 之后发生，
        // 直接同步调用会被编译器当成 effect 内的同步 setState。
        const refreshOnce = async (): Promise<void> => {
            await refreshAllStatuses();
        };
        void refreshOnce();
        // 用户可能在文件管理器里删掉或移动模型目录，窗口重新获得焦点时重新检测
        const refreshOnFocus = () => { void refreshOnce(); };
        const refreshOnVisible = () => { if (!document.hidden) void refreshOnce(); };
        window.addEventListener('focus', refreshOnFocus);
        document.addEventListener('visibilitychange', refreshOnVisible);
        return () => {
            window.removeEventListener('focus', refreshOnFocus);
            document.removeEventListener('visibilitychange', refreshOnVisible);
        };
    }, [refreshAllStatuses]);

    /** 记录一次进度采样：写入原始快照，并用指数滑动平均估算网速。 */
    const trackProgress = React.useCallback((downloaded: number, total: number) => {
        const now = Date.now();
        const last = speedSampleRef.current;
        let speed = liveRef.current.speed;
        if (last && now > last.at && downloaded >= last.downloaded) {
            const instant = ((downloaded - last.downloaded) * 1000) / (now - last.at);
            speed = speed === 0 ? instant : speed * (1 - SPEED_SMOOTHING) + instant * SPEED_SMOOTHING;
        }
        speedSampleRef.current = { at: now, downloaded };
        liveRef.current = {
            percent: total > 0 ? Math.min(100, Math.floor((downloaded / total) * 100)) : 0,
            downloaded,
            total,
            speed,
        };
    }, []);

    // 按固定节奏把原始进度刷到界面上
    useEffect(() => {
        if (!downloadingBundle) return undefined;
        const timer = window.setInterval(() => {
            setLive({ ...liveRef.current });
        }, PROGRESS_RENDER_INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, [downloadingBundle]);

    // 订阅主进程推送的下载进度（initRendererApis 会把 IPC 事件转成不带前缀的 window 事件）
    useEffect(() => {
        const handleProgress = (event: Event) => {
            const detail = (event as CustomEvent<{
                downloaded: number;
                total: number;
                phase: ModelDownloadPhase;
            }>).detail;
            setActivePhase(detail.phase);
            if (detail.phase === 'downloading' && detail.total > 0) {
                trackProgress(detail.downloaded, detail.total);
            }
            if (detail.phase === 'idle') void refreshAllStatuses();
        };
        window.addEventListener('tts-model-download-progress', handleProgress);
        window.addEventListener('whisper-cpp-model-download-progress', handleProgress);
        window.addEventListener('local-mt-download-progress', handleProgress);
        return () => {
            window.removeEventListener('tts-model-download-progress', handleProgress);
            window.removeEventListener('whisper-cpp-model-download-progress', handleProgress);
            window.removeEventListener('local-mt-download-progress', handleProgress);
        };
    }, [refreshAllStatuses, trackProgress]);

    /** 复制文本到剪贴板。 */
    const copyText = async (value: string) => {
        try {
            await navigator.clipboard.writeText(value);
            toast.success(t('copied'));
        } catch {
            toast.error(t('copyFailed'));
        }
    };

    /** 在系统浏览器中打开下载地址。 */
    const openUrl = async (url: string) => {
        try {
            await settingsApi.openUrl(url);
        } catch {
            toast.error(t('openUrlFailed'));
        }
    };

    /** 打开模型文件所在文件夹。 */
    const openFolder = async (path: string) => {
        try {
            await settingsApi.openFolderForFile(path);
        } catch {
            toast.error(t('openFolderFailed'));
        }
    };

    /** 选择媒体库与模型存放目录，并立即生效。 */
    const handleChooseStorage = async () => {
        setChoosingStorage(true);
        try {
            const picked = await settingsApi.selectStorageFolder({ createDirectory: true });
            if (picked.length === 0) {
                return;
            }
            await settingsApi.saveStorage(picked[0]);
            await refreshAllStatuses();
            toast.success(t('steps.storage.saved'));
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        } finally {
            setChoosingStorage(false);
        }
    };

    /** 资源包内的三项资源；顺序即下载顺序。 */
    const resources: BundleEntry[] = [
        {
            key: 'tts',
            title: t('steps.models.ttsTitle'),
            ready: ttsStatus?.ready ?? false,
            urls: ttsStatus?.downloadUrls ?? null,
            targetPath: ttsStatus?.modelPath ?? null,
            run: async () => { await settingsApi.downloadTtsModel(); },
            cancel: async () => { await settingsApi.cancelTtsModelDownload(); },
        },
        {
            // 字幕识别统一走 whisper.cpp（支持核显加速与 CPU 自动回退）。
            key: 'transcription',
            title: t('steps.models.transcriptionTitle'),
            ready: transcriptionStatus?.ready ?? false,
            urls: transcriptionStatus?.downloadUrls ?? null,
            targetPath: transcriptionStatus?.archivePath ?? null,
            run: async () => { await settingsApi.downloadWhisperCppModel(); },
            cancel: async () => { await settingsApi.cancelWhisperCppModelDownload(); },
        },
        {
            key: 'mt',
            title: t('steps.download.itemMt'),
            ready: localMtStatus?.ready ?? false,
            urls: localMtStatus?.downloadUrls ?? null,
            targetPath: localMtStatus?.modelPath ?? null,
            run: async () => { await settingsApi.downloadLocalMt(); },
            cancel: async () => { await settingsApi.cancelLocalMtDownload(); },
        },
    ];
    // 三项始终展示，升级只将发音加入下载队列。
    const bundleEntries = upgrade ? resources.filter(entry => entry.key === 'tts') : resources;
    const pendingEntries = bundleEntries.filter((entry) => !entry.ready);
    const allReady = pendingEntries.length === 0;
    /** 整体进度百分比：已完成项按整项计入，当前项按其自身进度折算。 */
    const overallPercent = packProgress.count > 0
        ? Math.min(100, Math.floor(((packProgress.completed + live.percent / 100) / packProgress.count) * 100))
        : 0;
    /** 当前这一项的剩余时间文案；网速未知时为 null。 */
    const remainingLabel = (() => {
        if (live.speed <= 0 || live.total <= live.downloaded) return null;
        const seconds = (live.total - live.downloaded) / live.speed;
        // 低速下按秒数推算会得到毫无意义的大数，超过一小时只给个模糊说法
        if (seconds >= 3600) return t('steps.download.etaLong');
        return seconds >= 60
            ? t('steps.download.etaMinutes', {
                minutes: Math.floor(seconds / 60),
                seconds: Math.round(seconds % 60),
            })
            : t('steps.download.etaSeconds', { seconds: Math.max(1, Math.round(seconds)) });
    })();
    /** 下载中展示的阶段文案：优先收尾阶段，其次统一的"正在下载运行环境"。 */
    const progressLabel = activePhase && PHASE_LABEL_KEYS[activePhase]
        ? t(PHASE_LABEL_KEYS[activePhase] as string)
        : t('steps.download.downloadingEnv');

    /**
     * 首次设置保存引擎并展示使用技巧，升级只记录版本并返回首页。
     *
     * 字幕翻译只在轻量模型确实就绪时才指向它，否则关闭：避免存下一个指向未下载模型的引擎。
     * 词典固定走内置词库（引擎关闭），超出词库的查询留到设置页再配。
     */
    const finishOnboarding = async () => {
        setFinishing(true);
        try {
            if (upgrade) {
                await markOnboardingCompleted(CURRENT_ONBOARDING_VERSION);
                onCompleted?.();
                return;
            }
            const [current, localMt] = await Promise.all([
                settingsApi.getEngineSelection(),
                settingsApi.getLocalMtStatus(),
            ]);
            await settingsApi.saveEngineSelection({
                ...current,
                providers: {
                    ...current.providers,
                    subtitleTranslationEngine: localMt.ready ? 'local-mt' : 'none',
                    dictionaryEngine: 'none',
                },
            });
            await markOnboardingCompleted(CURRENT_ONBOARDING_VERSION);
            setScreen('done');
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        } finally {
            setFinishing(false);
        }
    };

    /**
     * 依次下载资源包里尚未完成的项，全部成功后保存配置并进入完成页。
     *
     * 串行而非并发：同时下载会互相抢带宽，进度也难以理解。
     * 任一项失败即停下（原因展示在主按钮下方），已完成的部分保留。
     */
    const downloadBundle = async () => {
        cancelRequestedRef.current = false;
        setBundleError(null);
        setDownloadingBundle(true);
        setPackProgress({ completed: 0, count: pendingEntries.length });
        try {
            for (const entry of pendingEntries) {
                setActiveItem(entry.key);
                setActivePhase(null);
                liveRef.current = { percent: 0, downloaded: 0, total: 0, speed: 0 };
                setLive({ percent: 0, downloaded: 0, total: 0, speed: 0 });
                speedSampleRef.current = null;
                await entry.run();
                if (cancelRequestedRef.current) break;
                setPackProgress((previous) => ({ ...previous, completed: previous.completed + 1 }));
            }
            if (!cancelRequestedRef.current) {
                await finishOnboarding();
            }
        } catch (error) {
            if (!cancelRequestedRef.current) {
                setBundleError(error instanceof Error ? error.message : String(error));
            }
        } finally {
            setActiveItem(null);
            setActivePhase(null);
            setDownloadingBundle(false);
        }
    };

    /**
     * 打开手动下载页。
     *
     * 下载中先中断当前下载：手动下载与自动下载同时进行会互相抢带宽，
     * 而且用户之所以要看手动教程，多半就是自动下载走不通。
     */
    const openManualGuide = async () => {
        if (downloadingBundle) {
            await cancelBundleDownload();
        }
        const first = pendingEntries[0];
        if (!first) return;
        setManualKey(first.key);
        setScreen('manual');
    };

    /** 取消当前项的下载并中断队列。 */
    const cancelBundleDownload = async () => {
        cancelRequestedRef.current = true;
        const entry = bundleEntries.find((item) => item.key === activeItem);
        if (!entry) return;
        try {
            await entry.cancel();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        }
    };

    const step = screen === 'storage' ? 1 : screen === 'done' ? 3 : 2;
    const busy = finishing || downloadingBundle;
    const icons = { tts: Volume2, transcription: Captions, mt: Languages };
    const panel = 'rounded-2xl bg-foreground/[0.04] px-5 dark:bg-white/[0.06]';
    const description = screen === 'download' && upgrade ? 'upgrade' : screen;
    const intro = screen === 'storage' || screen === 'download';
    const message = statusError || bundleError;
    const manualEntry = resources.find(entry => entry.key === manualKey);
    const targetPath = manualEntry?.targetPath;
    const files = manualKey === 'tts' ? TTS_FILES : manualKey === 'mt' ? LOCAL_MT_MODEL_FILES : [];

    return (
        <div className="flex h-screen w-full flex-col bg-background text-foreground select-none">
            <header className="relative z-20 h-9 shrink-0">
                <TitleBar className="top-0 left-0 h-9 w-full" />
            </header>
            <main className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges] px-6 pb-8">
                <div className="mx-auto w-full max-w-[580px] pt-[clamp(16px,calc(45vh-220px),240px)]">
                    <div className="mb-7 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                            <img src={logoLight} alt="" className="size-8 dark:hidden" draggable={false} />
                            <img src={logoDark} alt="" className="hidden size-8 dark:block" draggable={false} />
                            <span className="ui-section tracking-tight">DashPlayer</span>
                        </div>
                        {upgrade ? <span className="ui-caption">{t('steps.upgrade.label')}</span> : (
                            <div className="flex items-center gap-3">
                                <span className="ui-meta tabular-nums">{step} / 3</span>
                                <div className="flex gap-1" aria-hidden="true">
                                    {[1, 2, 3].map(n => <span key={n} className={'h-1 w-6 rounded-full ' + (n <= step ? 'bg-foreground' : 'bg-foreground/10')} />)}
                                </div>
                            </div>
                        )}
                    </div>

                    <h1 className="text-2xl font-semibold tracking-tight">
                        {t('steps.' + screen + (intro ? '.heroTitle' : '.title'))}
                    </h1>
                    <p className="ui-caption mt-2 h-14 overflow-y-auto">
                        {t('steps.' + description + (intro ? '.heroDesc' : '.desc'))}
                    </p>

                    <div className="grid grid-cols-1 grid-rows-[222px_72px_auto]">
                        {screen === 'storage' && (
                            <>
                                <section className={panel + ' flex flex-col justify-center gap-4 py-5'}>
                                    <h2 className="ui-body flex items-center gap-2 font-medium">
                                        <HardDrive className="size-4" />{t('steps.storage.pathLabel')}
                                    </h2>
                                    <div className="flex flex-col items-start gap-5">
                                        <span title={storagePath} className="ui-body flex h-14 w-full items-center overflow-auto rounded-xl bg-background px-4 break-all select-text">
                                            {storagePath || t('steps.storage.pathLoading')}
                                        </span>
                                        <Button variant="outline" size="sm" disabled={choosingStorage} onClick={handleChooseStorage}>
                                            {choosingStorage ? <Loader2 className="size-4 animate-spin" /> : <FolderOpen className="size-4" />}
                                            {t('steps.storage.chooseFolder')}
                                        </Button>
                                    </div>
                                </section>
                                <p className="ui-caption mt-4 h-14 overflow-y-auto" role="status">
                                    {statusError || (storagePath && !storageAvailable
                                        ? t('steps.storage.unavailable') : t('steps.storage.note'))}
                                </p>
                                <div className="row-start-3 flex justify-end">
                                    {statusError ? <Button className="w-32" onClick={refreshAllStatuses}>{t('steps.download.retry')}</Button> : (
                                        <Button className="w-32" disabled={!storageAvailable || choosingStorage} onClick={() => setScreen('download')}>
                                            {t('nextStep')}<ArrowRight className="size-4" />
                                        </Button>
                                    )}
                                </div>
                            </>
                        )}

                        {screen === 'download' && (
                            <>
                                <section className={panel + ' divide-y divide-border/60'}>
                                    {resources.map(entry => {
                                        const Icon = icons[entry.key];
                                        const active = activeItem === entry.key;
                                        return (
                                            <div key={entry.key} className="flex h-[74px] items-center gap-3">
                                                <Icon className="size-5 shrink-0" />
                                                <div className="min-w-0 flex-1">
                                                    <h2 className="ui-body truncate font-medium">{entry.title}</h2>
                                                    <p className="ui-caption truncate">{t('steps.models.' + entry.key + 'Desc')}</p>
                                                </div>
                                                <span className="ui-meta flex w-20 shrink-0 items-center justify-end gap-1.5 tabular-nums">
                                                    {!ttsStatus ? <Loader2 className="size-4 animate-spin" /> : entry.ready ? <><CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />{t('steps.download.ready')}</>
                                                        : active ? <><Loader2 className="size-4 animate-spin" />{live.percent}%</>
                                                            : upgrade && entry.key !== 'tts' ? t('steps.download.notInstalled')
                                                                : t('steps.models.' + entry.key + 'Size')}
                                                </span>
                                            </div>
                                        );
                                    })}
                                </section>
                                <div className="mt-4 h-14" aria-live="polite">
                                    {message ? (
                                        <p role="alert" className="h-full overflow-y-auto text-xs break-all text-destructive select-text">{message}</p>
                                    ) : downloadingBundle ? (
                                        <>
                                            <Progress value={overallPercent} className="h-1.5" />
                                            <div className="ui-meta mt-2 flex justify-between gap-2 tabular-nums">
                                                <span>{progressLabel}</span>
                                                <span>{[live.speed > 0 && formatSpeed(live.speed), remainingLabel].filter(Boolean).join(' · ')}</span>
                                            </div>
                                        </>
                                    ) : !allReady && <p className="ui-caption">{t('steps.download.later')}</p>}
                                </div>
                                <div className="row-start-3 flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-1">
                                        {!upgrade && (
                                            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setScreen('storage')}>
                                                <ArrowLeft className="size-4" />{t('steps.manual.back')}
                                            </Button>
                                        )}
                                        {!allReady && <Button variant="ghost" size="sm" className="text-muted-foreground"
                                            disabled={finishing || !ttsStatus} onClick={openManualGuide}>{t('steps.models.manualGuideTitle')}</Button>}
                                    </div>
                                    <div className="ml-auto flex items-center gap-2">
                                        {!allReady && <Button variant="ghost" disabled={busy} onClick={finishOnboarding}>{t('steps.download.skip')}</Button>}
                                        <Button className="w-32" disabled={finishing || (!ttsStatus && !statusError)}
                                            variant={downloadingBundle ? 'outline' : 'default'}
                                            onClick={downloadingBundle ? cancelBundleDownload : statusError ? refreshAllStatuses : allReady ? finishOnboarding : downloadBundle}>
                                            {downloadingBundle ? t('steps.download.cancel') : statusError ? t('steps.download.retry')
                                                : allReady ? t('steps.download.finish') : (
                                                    <><Download className="size-4" />{t(bundleError ? 'steps.download.retry' : 'steps.download.action')}</>
                                                )}
                                        </Button>
                                    </div>
                                </div>
                            </>
                        )}

                        {screen === 'manual' && manualEntry && (
                            <div className="contents">
                                <div className={panel + ' flex min-h-0 flex-col py-3'}>
                                    <div className="mb-2 flex shrink-0 gap-1 overflow-x-auto">
                                        {bundleEntries.map(entry => (
                                            <Button key={entry.key} size="sm" variant="ghost" aria-pressed={manualKey === entry.key}
                                                className="h-7 shrink-0 px-2 text-xs text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground"
                                                onClick={() => setManualKey(entry.key)}>
                                                {entry.title}
                                            </Button>
                                        ))}
                                    </div>
                                    <section className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
                                        {manualEntry.urls?.map((url, index) => (
                                            <div key={url} className="flex shrink-0 items-center gap-2">
                                                <span className="ui-control">{t(index ? 'steps.models.backupSource' : 'steps.manual.addressLabel')}</span>
                                                <span title={url} className="ui-meta min-w-0 flex-1 truncate select-text">{new URL(url).hostname}</span>
                                                <Button size="icon" variant="ghost" title={t('steps.models.copyLink')} aria-label={t('steps.models.copyLink')} onClick={() => copyText(url)}><Copy /></Button>
                                                <Button variant="outline" size="sm" onClick={() => openUrl(url)}><ExternalLink />{t('steps.models.openInBrowser')}</Button>
                                            </div>
                                        ))}
                                        {targetPath && (
                                            <div className="mt-auto flex shrink-0 items-center gap-2 border-t border-border/60 pt-2">
                                                <span className="ui-control">{t('steps.manual.targetLabel')}</span>
                                                <span title={targetPath} className="ui-meta min-w-0 flex-1 truncate select-text">{targetPath}</span>
                                                <Button size="icon" variant="ghost" aria-label={t('steps.models.copyPath')} title={t('steps.models.copyPath')} onClick={() => copyText(targetPath)}><Copy /></Button>
                                                <Button variant="outline" size="sm" onClick={() => openFolder(files.length ? targetPath + '/' + files[0].path : targetPath)}>
                                                    <FolderOpen />{t('steps.models.openFolder')}
                                                </Button>
                                            </div>
                                        )}
                                    </section>
                                </div>
                                <p className="ui-meta mt-3 h-14 overflow-y-auto break-words select-text">
                                    {files.length > 0 ? files.map(file => file.path).join(', ') : t('steps.manual.footer')}
                                </p>
                                <div className="row-start-3 flex h-9 items-center justify-start">
                                    <Button variant="ghost" size="sm" onClick={() => setScreen('download')}><ArrowLeft />{t('steps.manual.back')}</Button>
                                </div>
                            </div>
                        )}

                        {screen === 'done' && (
                            <>
                                <section className={panel + ' grid auto-rows-fr divide-y divide-border/60 overflow-y-auto'}>
                                    {[Folder, FileVideo].map((Icon, i) => (
                                        <div key={i} className="flex items-start gap-3 pt-4">
                                            <Icon className="size-5 shrink-0" />
                                            <div>
                                                <h2 className="ui-body font-medium">{t('steps.tutorial.method' + (i + 1) + 'Title')}</h2>
                                                <p className="ui-caption mt-1">{t('steps.tutorial.method' + (i + 1) + 'Desc')}</p>
                                            </div>
                                        </div>
                                    ))}
                                </section>
                                <div className="row-start-3 flex justify-end">
                                    <Button className="w-32" onClick={onCompleted}>{t('startUsing')}<ArrowRight /></Button>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            </main>
        </div>
    );
};

export default OnboardingView;
