import { Switch } from '@/fronted/components/ui/switch';
import useSetting from './settingsStore';
import React from 'react';
import { useForm, useWatch } from 'react-hook-form';
import useSWR from 'swr';
import toast from 'react-hot-toast';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import { AlertTriangle, BookA, Captions, Cloud, Download, Eraser, HardDrive, Languages, Loader2, Settings2, Sparkles, Terminal, Volume2 } from 'lucide-react';
import SettingsPageShell from '@/fronted/features/settings/components/form/SettingsPageShell';
import { SettingCard, SettingGroup, SettingRow, SettingsLoadingSkeleton } from '@/fronted/features/settings/components/form';
import { Button } from '@/fronted/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/fronted/components/ui/select';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import { cn } from '@/fronted/lib/utils';
import { Textarea } from '@/fronted/components/ui/textarea';
import { ResourcePackCard } from '@/fronted/features/settings/components/ResourcePackCard';
import { LocalLlmCard } from '@/fronted/features/settings/components/LocalLlmCard';
import { OpenAiCredentialCard } from '@/fronted/features/settings/components/OpenAiCredentialCard';
import { PiRuntimeCard } from '@/fronted/features/settings/components/PiRuntimeCard';
import { SETTINGS_DETAIL_SWR_OPTIONS, settingsApi } from '@/fronted/features/settings/settingsApi';
import { useAutoSaveSettingsForm } from '@/fronted/features/settings/useAutoSaveSettingsForm';
import { OPENAI_SUBTITLE_DEFAULT_STYLES } from '@/common/constants/openaiSubtitlePrompts';
import type { LocalAiModelStatus } from '@/common/contracts/local-ai';
import {
    TRANSCRIPTION_SEGMENTATION_MODES,
    type TranscriptionSegmentationMode,
} from '@/common/contracts/transcript/transcript-task';
import type { EngineSelectionSettingVO } from '@/common/types/vo/engine-selection-setting-vo';
import type { ServiceCredentialSettingDetailVO } from '@/common/types/vo/service-credentials-setting-vo';
import {
    computeCloudModelUsage,
    type OpenAiModelUsageFeature,
    OPEN_AI_MODEL_USAGE_FEATURES,
} from '@/common/utils/cloud-model-usage';

/** 内存低于该值（GB）时，本地增强模型跑起来会比较吃力。 */
const ENHANCE_MIN_MEMORY_GB = 8;

/** GPU 后端在提示文案里的显示名（专有名词，不翻译）。 */
const GPU_ACCELERATION_LABELS: Record<'metal' | 'vulkan', string> = {
    metal: 'Metal',
    vulkan: 'Vulkan',
};

/** 标注各资源支持的功能。 */
interface CapabilityIcon {
    /** 图标组件。 */
    icon: React.ElementType;
    /** 能力名文案键。 */
    labelKey: string;
    /** 是否能在下方「功能偏好」里切换（决定悬停提示文案）。 */
    configurable: boolean;
}

const CAPABILITY_TRANSLATION: CapabilityIcon = { icon: Languages, labelKey: 'resources.capability.translation', configurable: true };
const CAPABILITY_DICTIONARY: CapabilityIcon = { icon: BookA, labelKey: 'resources.capability.dictionary', configurable: true };
const CAPABILITY_DOWNLOAD: CapabilityIcon = { icon: Download, labelKey: 'resources.preference.downloadAgentLabel', configurable: true };
const CAPABILITY_SENTENCE: CapabilityIcon = { icon: Sparkles, labelKey: 'resources.capability.sentence', configurable: true };
const CAPABILITY_TRANSCRIPTION: CapabilityIcon = { icon: Captions, labelKey: 'resources.capability.transcription', configurable: false };
const CAPABILITY_TTS: CapabilityIcon = { icon: Volume2, labelKey: 'resources.capability.tts', configurable: false };

/** 本地增强模型的下载进度事件携带的数据。 */
interface LocalAiDownloadProgress {
    modelId: string;
    downloaded: number;
    total: number;
    phase: LocalAiModelStatus['phase'];
}

/**
 * 拆开下拉项的值：云端选项形如 `openai:<model>`，其余选项就是引擎枚举值本身。
 *
 * @param value 下拉项的值。
 * @returns 引擎名与云端模型；非云端选项的模型为 null。
 */
const parseEngineValue = (value: string): { engine: string; model: string | null } => {
    const separator = value.indexOf(':');
    if (separator === -1) {
        return { engine: value, model: null };
    }
    return { engine: value.slice(0, separator), model: value.slice(separator + 1) };
};

/**
 * 服务与资源设置页。翻译和查词各自成组，停用词典模型时保留语境开关偏好。
 *
 * 按本地资源、云端服务与凭据、功能偏好分组，两份表单独立保存。
 */
const ServiceResourceSetting: React.FC = () => {
    const contextEnabled = useSetting(s => s.setting('player.dictionaryContext') === 'true');
    const saveSetting = useSetting(s => s.setSetting);
    const { t } = useI18nTranslation('settings');

    const { data: settings } = useSWR(
        'settings/service-credentials/detail',
        () => settingsApi.getServiceCredentials(),
        SETTINGS_DETAIL_SWR_OPTIONS,
    );
    const { data: engineSettings } = useSWR(
        'settings/engine-selection/detail',
        () => settingsApi.getEngineSelection(),
        SETTINGS_DETAIL_SWR_OPTIONS,
    );
    /** 资源状态聚合：三项资源包、本地增强、硬件与回退状态都在这一份里。 */
    const { data: resourceStatus, mutate: refreshResourceStatus } = useSWR(
        'settings/resource-status/detail',
        () => settingsApi.getResourceStatus(),
    );
    const hardware = resourceStatus?.hardware;
    const fallbackState = resourceStatus?.fallback ?? null;
    const localAiStatus = resourceStatus?.localAi ?? null;

    const credentialForm = useForm<ServiceCredentialSettingDetailVO>();
    const preferenceForm = useForm<EngineSelectionSettingVO>();

    const {
        ready: credentialReady,
        status: credentialSaveStatus,
        error: credentialSaveError,
        initialize: initializeCredentials,
        flush: flushCredentials,
    } = useAutoSaveSettingsForm<ServiceCredentialSettingDetailVO>({
        form: credentialForm,
        detailKey: 'settings/service-credentials/detail',
        onSave: async (values) => {
            await settingsApi.saveServiceCredentials(values);
        },
    });

    const {
        ready: preferenceReady,
        status: preferenceSaveStatus,
        error: preferenceSaveError,
        initialize: initializePreferences,
        flush: flushPreferences,
    } = useAutoSaveSettingsForm<EngineSelectionSettingVO>({
        form: preferenceForm,
        detailKey: 'settings/engine-selection/detail',
        onSave: async (values) => {
            await settingsApi.saveEngineSelection(values);
        },
    });

    const { setValue } = preferenceForm;
    const watched = useWatch({ control: preferenceForm.control });
    const subtitleEngine = watched.providers?.subtitleTranslationEngine;
    const styleEnabled = subtitleEngine === 'local' || subtitleEngine === 'openai';
    // 基础翻译固定为中文，切回模型时沿用原先保存的风格。
    const subtitleMode = subtitleEngine === 'local-mt' ? 'zh' : watched.openai?.subtitleTranslationMode;
    /** 词典补充是否走本地增强资源包 / 云端模型。 */
    const dictionaryEngine = watched.providers?.dictionaryEngine;
    const dictionaryEnabled = dictionaryEngine === 'local' || dictionaryEngine === 'openai';
    /** 提示与说明共用同一格，切换到尚未安装的本地模型时按较高的文本预留空间。 */
    const engineDescription = (description: string, local: boolean) => {
        const unavailable = local && !localAiStatus?.models.some(model => model.ready);
        return (
            <span className="grid">
                <span className={cn('col-start-1 row-start-1', unavailable && 'invisible')}>{description}</span>
                <span className={cn('col-start-1 row-start-1 text-destructive', !unavailable && 'invisible')}>
                    {t('resources.preference.notReadyHint')}
                </span>
            </span>
        );
    };
    /** 哪些引擎是开启的：决定缓存清理行是否展示、清理时跳过谁。 */
    const cacheTargets = {
        subtitle: subtitleEngine !== undefined && subtitleEngine !== 'none' && subtitleEngine !== 'invalid',
        dictionary: dictionaryEngine !== undefined && dictionaryEngine !== 'none' && dictionaryEngine !== 'invalid',
    };

    // 云端密钥的连通性测试
    const [testingOpenAiModel, setTestingOpenAiModel] = React.useState<string | null>(null);
    const [openAiTestResults, setOpenAiTestResults] = React.useState<Record<string, { success: boolean; message: string } | null>>({});

    // 本地增强模型
    const [localAiBusy, setLocalAiBusy] = React.useState(false);
    const [clearingCache, setClearingCache] = React.useState(false);
    const [testingModelId, setTestingModelId] = React.useState<string | null>(null);
    const [testResultsMap, setTestResultsMap] = React.useState<Record<string, {
        success: boolean;
        warmSec: string;
        tps: string;
        errorMessage?: string;
    } | null>>({});

    React.useEffect(() => {
        if (!settings) return;
        initializeCredentials(settings);
    }, [initializeCredentials, settings]);

    React.useEffect(() => {
        if (!engineSettings) return;
        // 自定义风格留空时，实际生效的是默认风格；直接把默认值填进输入框，让用户看到真实生效的内容
        initializePreferences({
            ...engineSettings,
            openai: {
                ...engineSettings.openai,
                subtitleCustomStyle: engineSettings.openai.subtitleCustomStyle.trim()
                    || OPENAI_SUBTITLE_DEFAULT_STYLES.custom,
            },
        });
    }, [engineSettings, initializePreferences]);

    /** 云端模型列表；字幕翻译、词典与整句讲解共用。 */
    const availableModels = React.useMemo(
        () => settings?.openai.models ?? [],
        [settings],
    );

    /**
     * 按模型现算的功能占用，驱动云端模型表的「使用中」角标与删除拦截。
     *
     * 输入是功能设置区（引擎选择/整句讲解开关）的当前表单值：在下面把某功能
     * 切到某个云端模型，上面的角标立刻跟着变，不等自动保存与详情刷新；规则
     * 与后端删除拦截共用 computeCloudModelUsage。
     */
    const usageByModel = React.useMemo(() => {
        const usage = computeCloudModelUsage({
            sentenceLearningEnabled: watched.openai?.enableSentenceLearning === true,
            subtitleTranslationEngine: watched.providers?.subtitleTranslationEngine ?? '',
            dictionaryEngine: watched.providers?.dictionaryEngine ?? '',
            modelSlots: {
                sentenceLearning: watched.openai?.featureModels?.sentenceLearning ?? '',
                subtitleTranslation: watched.openai?.featureModels?.subtitleTranslation ?? '',
                dictionary: watched.openai?.featureModels?.dictionary ?? '',
                downloadAgent: watched.openai?.featureModels?.downloadAgent ?? '',
            },
        });
        const map = new Map<string, OpenAiModelUsageFeature[]>();
        for (const feature of OPEN_AI_MODEL_USAGE_FEATURES) {
            const model = usage[feature];
            if (!model) continue;
            const list = map.get(model) ?? [];
            list.push(feature);
            map.set(model, list);
        }
        return map;
    }, [watched]);

    /**
     * 本地增强模型的下载进度：只改动聚合快照里对应那一行，结束后重新拉取完整状态。
     */
    React.useEffect(() => {
        const handler = (event: Event) => {
            const progress = (event as CustomEvent<LocalAiDownloadProgress>).detail;
            void refreshResourceStatus((current) => current ? {
                ...current,
                localAi: {
                    ...current.localAi,
                    models: current.localAi.models.map((model) => model.modelId === progress.modelId
                        ? { ...model, downloaded: progress.downloaded, total: progress.total, phase: progress.phase }
                        : model),
                },
            } : current, { revalidate: false });
            if (progress.phase === 'idle') void refreshResourceStatus();
        };
        window.addEventListener('local-ai-model-download-progress', handler);
        return () => window.removeEventListener('local-ai-model-download-progress', handler);
    }, [refreshResourceStatus]);

    /**
     * 清除当前配置产生的字幕翻译与查词缓存。
     *
     * 只清已启用的引擎：关闭的档位没有缓存，对应接口会直接报"未启用"，
     * 与旧页面按引擎分别渲染按钮的行为一致。
     */
    const clearCaches = async () => {
        setClearingCache(true);
        try {
            const [subtitle, dictionary] = await Promise.all([
                cacheTargets.subtitle ? settingsApi.clearSubtitleTranslationCache() : { deleted: 0 },
                cacheTargets.dictionary ? settingsApi.clearDictionaryCache() : { deleted: 0 },
            ]);
            toast.success(t('resources.preference.clearCacheDone', {
                count: subtitle.deleted + dictionary.deleted,
            }));
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        } finally {
            setClearingCache(false);
        }
    };

    /** 内置模型在提示里统一显示为「内置模型」，自定义模型显示用户自己的文件名。 */
    const localAiDisplayName = (model: LocalAiModelStatus): string =>
        model.custom ? model.name : t('serviceCredentials.localAi.builtinModelName');

    /** 对指定本地增强模型执行操作并提示结果。 */
    const runLocalAiAction = async (model: LocalAiModelStatus, action: () => Promise<unknown>, successMessage: string) => {
        setLocalAiBusy(true);
        try {
            await action();
            toast.success(`${localAiDisplayName(model)}: ${successMessage}`);
        } catch (error) {
            toast.error(`${localAiDisplayName(model)}: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            setLocalAiBusy(false);
            await refreshResourceStatus();
        }
    };

    /** 下载指定本地增强模型。 */
    const downloadLocalAi = async (modelId: string) => {
        const model = localAiStatus?.models.find((item) => item.modelId === modelId);
        void refreshResourceStatus((current) => current ? {
            ...current,
            localAi: {
                ...current.localAi,
                models: current.localAi.models.map((item) => item.modelId === modelId ? { ...item, phase: 'downloading' } : item),
            },
        } : current, { revalidate: false });
        try {
            await settingsApi.downloadLocalAi(modelId);
            toast.success(t('common.downloadDone'));
        } catch (error) {
            // 状态未加载完时找不到模型名，也要把失败显式露出来，不能静默吞掉。
            const prefix = model ? `${localAiDisplayName(model)}: ` : '';
            toast.error(`${prefix}${error instanceof Error ? error.message : String(error)}`);
        } finally {
            await refreshResourceStatus();
        }
    };

    /** 对本地增强模型测速。 */
    const testLocalAiModel = async (modelId: string) => {
        setTestingModelId(modelId);
        try {
            const result = await settingsApi.speedTestLocalAi(modelId);
            setTestResultsMap((prev) => ({
                ...prev,
                [modelId]: {
                    success: true,
                    warmSec: (result.warmMs / 1000).toFixed(1),
                    tps: result.tokensPerSecond === null ? '—' : result.tokensPerSecond.toFixed(1),
                },
            }));
        } catch (error) {
            setTestResultsMap((prev) => ({
                ...prev,
                [modelId]: {
                    success: false,
                    warmSec: '—',
                    tps: '—',
                    errorMessage: error instanceof Error ? error.message : String(error),
                },
            }));
        } finally {
            setTestingModelId(null);
            await refreshResourceStatus();
        }
    };

    /** 复制文本到剪贴板。 */
    const copyText = async (value: string) => {
        try {
            await navigator.clipboard.writeText(value);
            toast.success(t('common.copied'));
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        }
    };

    /** 在系统浏览器中打开地址。 */
    const openUrl = async (url: string) => {
        try {
            await settingsApi.openUrl(url);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        }
    };

    /** 打开文件所在文件夹。 */
    const openFolder = async (path?: string) => {
        if (!path) return;
        try {
            await settingsApi.openFolderForFile(path);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        }
    };

    /**
     * 测试指定云端模型的连通性。
     *
     * 测试前先保存当前表单，保证测的是刚填的密钥与接口地址。
     */
    const testOpenAiModel = async (model: string) => {
        try {
            await flushCredentials();
        } catch (flushError) {
            toast.error(`${t('common.saveFailed')}\n${flushError instanceof Error ? flushError.message : String(flushError)}`);
            return;
        }

        setTestingOpenAiModel(model);
        setOpenAiTestResults((prev) => ({ ...prev, [model]: null }));
        try {
            const result = await settingsApi.testOpenAi(model);
            setOpenAiTestResults((prev) => ({ ...prev, [model]: result }));
        } catch (error) {
            setOpenAiTestResults((prev) => ({
                ...prev,
                [model]: { success: false, message: error instanceof Error ? error.message : String(error) },
            }));
        } finally {
            setTestingOpenAiModel(null);
        }
    };

    /**
     * 写回字幕翻译或词典的引擎选择，并同步该功能记着的云端模型。
     *
     * 说明：下拉项里云端选项形如 `openai:<model>`，本地与关闭选项就是枚举值本身；
     * 槽位是「上次选的模型」备忘，只在引擎落在云端时有意义，切到本地/关闭时
     * 一并清空，保持备忘与现状一致。占用判定由后端按引擎配置现算，不依赖
     * 这里是否清理。
     *
     * @param value 下拉项的值，`openai:<model>` 或引擎名。
     * @param engineKey 要写入的引擎设置键。
     * @param modelField 与该引擎配套的云端模型槽位。
     */
    const applyEngineValue = (
        value: string,
        engineKey: 'providers.subtitleTranslationEngine' | 'providers.dictionaryEngine',
        modelField: 'openai.featureModels.subtitleTranslation' | 'openai.featureModels.dictionary',
    ) => {
        const { engine, model } = parseEngineValue(value);
        setValue(engineKey, engine as 'openai' | 'local' | 'local-mt' | 'none', { shouldDirty: true });
        setValue(modelField, model ?? '', { shouldDirty: true });
    };

    /** 把引擎与云端模型拼成下拉项的值。 */
    const composeEngineValue = (engine: string | undefined, model: string | undefined): string | undefined => {
        if (!engine) return undefined;
        return engine === 'openai' ? `openai:${model ?? ''}` : engine;
    };

    /** 整句讲解当前选中的云端模型；未启用或没配云端时为空。 */
    const sentenceLearningModel = watched.openai?.featureModels?.sentenceLearning ?? '';
    /**
     * 整句讲解下拉的选中值。
     *
     * 只有云端能提供讲解，因此没配置云端模型时一律显示为禁用，不展示一个无法生效的选中项。
     */
    const sentenceLearningValue = availableModels.length > 0 && watched.openai?.enableSentenceLearning
        ? `openai:${sentenceLearningModel}`
        : 'none';

    /**
     * 写回整句讲解的选择：禁用时关掉开关，选中云端模型时同时开开关并记住模型。
     *
     * 说明：禁用时一并清空模型槽位，保持「上次选的模型」备忘与现状一致
     * （同 applyEngineValue；占用判定由后端现算，不依赖这里是否清理）。
     *
     * @param value 下拉项值，`none` 或 `openai:<model>`。
     */
    const applySentenceLearningValue = (value: string) => {
        const { model } = parseEngineValue(value);
        setValue('openai.enableSentenceLearning', model !== null, { shouldDirty: true });
        setValue('openai.featureModels.sentenceLearning', model ?? '', { shouldDirty: true });
    };

    /** 视频下载 Agent 当前选中的云端模型；未设置时为空。 */
    const downloadAgentModel = watched.openai?.featureModels?.downloadAgent ?? '';
    const downloadAgentValue = downloadAgentModel ? `openai:${downloadAgentModel}` : 'none';

    /**
     * 写回视频下载 Agent 选中的云端模型。
     *
     * @param value 下拉项值，`none` 或 `openai:<model>`。
     */
    const applyDownloadAgentValue = (value: string) => {
        const { model } = parseEngineValue(value);
        setValue('openai.featureModels.downloadAgent', model ?? '', { shouldDirty: true });
    };

    /** 渲染云端模型选项；各下拉共用，展平不分组。 */
    const renderCloudModels = (prefix: string) => availableModels.map((model) => (
        <SelectItem key={`${prefix}-${model}`} value={`openai:${model}`}>{model}</SelectItem>
    ));

    /** 本地增强资源包的硬件条件提示；硬件信息未就绪时为 undefined。 */
    const enhanceHardwareHint = React.useMemo(() => {
        if (!hardware) return undefined;
        const params = { memory: hardware.totalMemoryGb, cores: hardware.cpuCount };
        if (hardware.totalMemoryGb < ENHANCE_MIN_MEMORY_GB) {
            return t('resources.enhance.hardwareHintLowSpec', params);
        }
        if (hardware.gpuAcceleration === 'none') {
            return t('resources.enhance.hardwareHintNoGpu', params);
        }
        return t('resources.enhance.hardwareHintGpu', {
            ...params,
            gpu: GPU_ACCELERATION_LABELS[hardware.gpuAcceleration],
        });
    }, [hardware, t]);

    /** 仅在实际发生回退的资源上提示。 */
    const fallbackFrom = fallbackState?.subtitleTranslation?.from;

    /**
     * 标明每种资源能支持的功能。
     *
     * @param items 该资源支持的功能，悬停可查看说明。
     * @param showFallback 当前资源是否发生了字幕翻译回退。
     */
    const renderCapabilityIcons = (
        items: CapabilityIcon[],
        showFallback = false,
    ) => (
        <TooltipProvider delayDuration={150} disableHoverableContent>
            <div className="ml-auto flex shrink-0 self-start items-center gap-1.5 pt-0.5">
                {items.map((cap) => {
                    const Icon = cap.icon;
                    const name = t(cap.labelKey);
                    return (
                        <Tooltip key={cap.labelKey}>
                            <TooltipTrigger asChild>
                                <span className="inline-flex cursor-default items-center p-0.5">
                                    <Icon className="size-3.5 text-muted-foreground" />
                                </span>
                            </TooltipTrigger>
                            <TooltipContent>
                                {cap.configurable
                                    ? t('resources.capability.configurableHint', {
                                        name,
                                        card: t('resources.preference.title'),
                                    })
                                    : name}
                            </TooltipContent>
                        </Tooltip>
                    );
                })}
                {showFallback && (
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <span className="inline-flex cursor-default items-center p-0.5">
                                <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                            </span>
                        </TooltipTrigger>
                        <TooltipContent>{t('resources.capability.fallbackHint')}</TooltipContent>
                    </Tooltip>
                )}
            </div>
        </TooltipProvider>
    );

    // 资源状态聚合未加载完成时整页骨架：避免识别引擎等字段在无数据时猜默认值。
    if (!credentialReady || !preferenceReady || !resourceStatus) {
        return (
            <SettingsLoadingSkeleton
                title={t('resources.title')}
                description={t('resources.description')}
            />
        );
    }

    return (
        <form
            className="w-full h-full min-h-0"
            onSubmit={(event) => {
                event.preventDefault();
                Promise.all([flushCredentials(), flushPreferences()]).catch(() => null);
            }}
        >
            <SettingsPageShell
                title={t('resources.title')}
                description={t('resources.description')}
            >
                {credentialSaveStatus === 'error' && credentialSaveError && (
                    <div
                        className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
                        role="alert"
                    >
                        {credentialSaveError}
                    </div>
                )}
                {preferenceSaveStatus === 'error' && preferenceSaveError && (
                    <div
                        className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
                        role="alert"
                    >
                        {preferenceSaveError}
                    </div>
                )}

                <SettingCard title={t('resources.localTitle')} icon={HardDrive}>
                    <div className="grid gap-3 *:min-w-0 *:rounded-2xl *:bg-foreground/[0.04] *:p-4 @min-[560px]:*:px-5 dark:*:bg-white/[0.06]">
                        <ResourcePackCard
                            capabilities={renderCapabilityIcons([
                                CAPABILITY_TTS,
                                CAPABILITY_TRANSCRIPTION,
                                CAPABILITY_TRANSLATION,
                            ])}
                            ttsStatus={resourceStatus?.tts ?? null}
                            transcriptionStatus={resourceStatus?.transcription ?? null}
                            localMtStatus={resourceStatus?.localMt ?? null}
                            onRefresh={() => { void refreshResourceStatus(); }}
                        />
                        <LocalLlmCard
                            capabilities={renderCapabilityIcons([
                                CAPABILITY_TRANSLATION,
                                CAPABILITY_DICTIONARY,
                            ], subtitleEngine === 'local' && !!fallbackFrom && fallbackFrom === localAiStatus?.activeModelId)}
                            status={localAiStatus}
                            busy={localAiBusy}
                            testingModelId={testingModelId}
                            hardwareHint={enhanceHardwareHint}
                            deleteLabel={t('resources.enhance.delete')}
                            deleteConfirmTitle={t('resources.enhance.deleteConfirmTitle')}
                            testResultsMap={testResultsMap}
                            onUseModel={(modelId) => {
                                const model = localAiStatus?.models.find((item) => item.modelId === modelId);
                                if (!model) return;
                                void runLocalAiAction(
                                    model,
                                    () => settingsApi.useLocalAiModel(modelId),
                                    t('serviceCredentials.localAi.useSuccess'),
                                );
                            }}
                            onTestModel={(modelId) => testLocalAiModel(modelId).catch(() => null)}
                            onDownloadModel={(modelId) => downloadLocalAi(modelId).catch(() => null)}
                            onCancelDownload={() => {
                                setLocalAiBusy(true);
                                settingsApi.cancelLocalAiDownload()
                                    .catch((error) => toast.error(error instanceof Error ? error.message : String(error)))
                                    .finally(() => {
                                        setLocalAiBusy(false);
                                        void refreshResourceStatus();
                                    });
                            }}
                            onDeleteModel={(modelId) => {
                                const model = localAiStatus?.models.find((item) => item.modelId === modelId);
                                if (!model) return;
                                void runLocalAiAction(
                                    model,
                                    () => settingsApi.deleteLocalAi(modelId),
                                    t('serviceCredentials.localAi.deleteSuccess'),
                                );
                            }}
                            onOpenFolder={(path) => openFolder(path).catch(() => null)}
                            onCopy={(text) => copyText(text).catch(() => null)}
                            onOpenUrl={(url) => openUrl(url).catch(() => null)}
                        />
                        <PiRuntimeCard capabilities={renderCapabilityIcons([CAPABILITY_DOWNLOAD, CAPABILITY_SENTENCE])} />
                    </div>
                </SettingCard>

                <SettingCard
                    title={t('resources.cloud.title')}
                    description={t('resources.cloud.description')}
                    icon={Cloud}
                    headerAction={renderCapabilityIcons([
                        CAPABILITY_TRANSLATION,
                        CAPABILITY_DICTIONARY,
                        CAPABILITY_SENTENCE,
                    ], subtitleEngine === 'openai' && fallbackFrom === 'openai')}
                >
                    <OpenAiCredentialCard
                        form={credentialForm}
                        usageByModel={usageByModel}
                        testingModel={testingOpenAiModel}
                        testResults={openAiTestResults}
                        onTestModel={(model) => testOpenAiModel(model).catch(() => null)}
                        onModelRemoved={(model) => setOpenAiTestResults((prev) => {
                            const next = { ...prev };
                            delete next[model];
                            return next;
                        })}
                        onCopy={(text) => copyText(text).catch(() => null)}
                        onOpenUrl={(url) => openUrl(url).catch(() => null)}
                        disabled={credentialSaveStatus === 'saving'}
                    />
                </SettingCard>

                <SettingCard
                    className="service-preferences"
                    title={t('resources.preference.title')}
                    description={t('resources.preference.description')}
                    icon={Settings2}
                >
                    <SettingGroup label={t('resources.preference.subtitleLabel')}>
                        <SettingRow
                            title={t('resources.preference.subtitleLabel')}
                            description={engineDescription(t('resources.preference.subtitleDesc'), subtitleEngine === 'local')}
                            icon={Languages}
                        >
                            <Select
                                value={composeEngineValue(subtitleEngine, watched.openai?.featureModels?.subtitleTranslation)}
                                onValueChange={(value) => applyEngineValue(
                                    value,
                                    'providers.subtitleTranslationEngine',
                                    'openai.featureModels.subtitleTranslation',
                                )}
                            >
                                <SelectTrigger aria-label={t('resources.preference.subtitleLabel')} className="w-56"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    {renderCloudModels('subtitle')}
                                    {/* 存储里指向的云端模型已不在可用列表时补一个禁用项，避免下拉显示为空 */}
                                    {subtitleEngine === 'openai'
                                        && !!watched.openai?.featureModels?.subtitleTranslation
                                        && !availableModels.includes(watched.openai.featureModels.subtitleTranslation) && (
                                        <SelectItem value={`openai:${watched.openai.featureModels.subtitleTranslation}`} disabled>
                                            {watched.openai.featureModels.subtitleTranslation}
                                        </SelectItem>
                                    )}
                                    <SelectItem value="local-mt">{t('resources.preference.engineLocalBase')}</SelectItem>
                                    <SelectItem value="local">{t('resources.preference.engineLocalAi')}</SelectItem>
                                    <SelectItem value="none">{t('resources.preference.engineNone')}</SelectItem>
                                </SelectContent>
                            </Select>
                        </SettingRow>
                        <SettingRow aria-disabled={!styleEnabled} title={t('resources.preference.styleLabel')}>
                            <Select
                                disabled={!styleEnabled}
                                value={subtitleMode}
                                onValueChange={(value: 'zh' | 'simple_en' | 'custom') => {
                                    setValue('openai.subtitleTranslationMode', value, { shouldDirty: true });
                                }}
                            >
                                <SelectTrigger aria-label={t('resources.preference.styleLabel')} className="w-56"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="zh">{t('resources.preference.styleZh')}</SelectItem>
                                    <SelectItem value="simple_en">{t('resources.preference.styleSimpleEn')}</SelectItem>
                                    <SelectItem value="custom">{t('resources.preference.styleCustom')}</SelectItem>
                                </SelectContent>
                            </Select>
                        </SettingRow>
                        <Textarea
                            disabled={!styleEnabled}
                            aria-label={t('resources.preference.styleLabel')}
                            value={subtitleMode === 'custom'
                                ? watched.openai?.subtitleCustomStyle
                                : OPENAI_SUBTITLE_DEFAULT_STYLES[subtitleMode === 'simple_en' ? 'simple_en' : 'zh']}
                            onChange={(event) => {
                                setValue('openai.subtitleCustomStyle', event.target.value, { shouldDirty: true });
                            }}
                            readOnly={subtitleMode !== 'custom'}
                            placeholder={t('resources.preference.stylePlaceholder')}
                            className={cn(
                                'h-[100px] w-full resize-none text-xs',
                                subtitleMode !== 'custom' && 'cursor-default bg-muted/40 text-muted-foreground',
                            )}
                        />
                    </SettingGroup>

                    <SettingGroup label={t('resources.preference.dictionaryLabel')}>
                        <SettingRow
                            title={t('resources.preference.dictionaryLabel')}
                            description={engineDescription(t('resources.preference.dictionaryDesc'), dictionaryEngine === 'local')}
                            icon={Languages}
                        >
                            <Select
                                value={composeEngineValue(dictionaryEngine, watched.openai?.featureModels?.dictionary)}
                                onValueChange={(value) => applyEngineValue(
                                    value,
                                    'providers.dictionaryEngine',
                                    'openai.featureModels.dictionary',
                                )}
                            >
                                <SelectTrigger aria-label={t('resources.preference.dictionaryLabel')} className="w-56"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    {renderCloudModels('dictionary')}
                                    {/* 存储里指向的云端模型已不在可用列表时补一个禁用项，避免下拉显示为空 */}
                                    {dictionaryEngine === 'openai'
                                        && !!watched.openai?.featureModels?.dictionary
                                        && !availableModels.includes(watched.openai.featureModels.dictionary) && (
                                        <SelectItem value={`openai:${watched.openai.featureModels.dictionary}`} disabled>
                                            {watched.openai.featureModels.dictionary}
                                        </SelectItem>
                                    )}
                                    <SelectItem value="local">{t('resources.preference.engineLocalAi')}</SelectItem>
                                    <SelectItem value="none">{t('resources.preference.engineNoSupplement')}</SelectItem>
                                </SelectContent>
                            </Select>
                        </SettingRow>
                        <SettingRow
                            alignTop
                            aria-disabled={!dictionaryEnabled}
                            title={t('resources.preference.wordContext')}
                            description={
                                <span id="dictionary-context-description">
                                    {t('resources.preference.wordContextDesc')}
                                    <span className="block">{t('resources.preference.wordContextCloud')}</span>
                                </span>
                            }
                        >
                            <Switch
                                aria-label={t('resources.preference.wordContext')}
                                aria-describedby="dictionary-context-description"
                                disabled={!dictionaryEnabled}
                                checked={dictionaryEnabled && contextEnabled}
                                onCheckedChange={checked => {
                                    void saveSetting('player.dictionaryContext', String(checked))
                                        .catch(error => toast.error(String(error)));
                                }}
                            />
                        </SettingRow>
                    </SettingGroup>

                    <SettingRow
                        title={t('resources.preference.sentenceLabel')}
                        description={t('resources.preference.sentenceDesc')}
                        icon={Settings2}
                    >
                        <Select value={sentenceLearningValue} onValueChange={applySentenceLearningValue}>
                            <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="none">{t('resources.preference.engineDisabled')}</SelectItem>
                                {renderCloudModels('learn')}
                            </SelectContent>
                        </Select>
                    </SettingRow>

                    <SettingRow
                        title={t('resources.preference.downloadAgentLabel')}
                        description={t('resources.preference.downloadAgentDesc')}
                        icon={Terminal}
                    >
                        <Select value={downloadAgentValue} onValueChange={applyDownloadAgentValue}>
                            <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="none">{t('resources.preference.engineUnset')}</SelectItem>
                                {renderCloudModels('download')}
                                {downloadAgentModel && !availableModels.includes(downloadAgentModel) && (
                                    <SelectItem value={`openai:${downloadAgentModel}`} disabled>
                                        {downloadAgentModel}
                                    </SelectItem>
                                )}
                            </SelectContent>
                        </Select>
                    </SettingRow>

                    <SettingRow
                        title={t('resources.preference.transcriptionSegmentationLabel')}
                        description={t('resources.preference.transcriptionSegmentationDesc')}
                        icon={Captions}
                    >
                        <Select
                            value={watched.transcription?.segmentationMode}
                            onValueChange={(value: TranscriptionSegmentationMode) => {
                                if ((TRANSCRIPTION_SEGMENTATION_MODES as readonly string[]).includes(value)) {
                                    setValue('transcription.segmentationMode', value, { shouldDirty: true });
                                }
                            }}
                        >
                            <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="standard">{t('resources.preference.transcriptionSegmentationStandard')}</SelectItem>
                                <SelectItem value="sentence">{t('resources.preference.transcriptionSegmentationSentence')}</SelectItem>
                            </SelectContent>
                        </Select>
                    </SettingRow>

                    {(cacheTargets.subtitle || cacheTargets.dictionary) && (
                        <SettingRow
                            title={t('resources.preference.cacheLabel')}
                            description={t('resources.preference.cacheDesc')}
                            icon={Eraser}
                        >
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={clearingCache}
                                onClick={() => { void clearCaches(); }}
                            >
                                {clearingCache
                                    ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                    : <Eraser className="mr-1.5 h-3.5 w-3.5" />}
                                {t('resources.preference.clearCache')}
                            </Button>
                        </SettingRow>
                    )}
                </SettingCard>
            </SettingsPageShell>
        </form>
    );
};

export default ServiceResourceSetting;
