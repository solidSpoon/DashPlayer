import type { RuntimeSettingSaveRequest } from '@/common/contracts/runtime-settings';
import type { ProxySettingSaveVO } from '@/common/contracts/proxy-setting-vo';
import type { AppearanceSettingVO } from '@/common/contracts/appearance-setting-vo';
import type { EngineSelectionSettingVO } from '@/common/types/vo/engine-selection-setting-vo';
import type { ServiceCredentialSettingSaveVO } from '@/common/types/vo/service-credentials-setting-vo';
import type { TranscriptionEngine } from '@/common/contracts/transcription-engine';
import type { ShortcutSettingSaveVO } from '@/common/types/vo/shortcut-setting-vo';
import type { MobileAccessSettingSaveVO } from '@/common/contracts/mobile-access-setting-vo';
import { backendClient } from '@/fronted/infrastructure/electron/backendClient';
import type { SWRConfiguration } from 'swr';

/**
 * 设置页详情查询统一使用的 SWR 选项。
 *
 * 必须去掉 SWR 的复用窗口：默认 `dedupingInterval` 是 2 秒，一次请求完成后这段时间内
 * 重新挂载会被判为「无需重拉」，直接复用上次的响应。设置页的写盘是自动保存，最常见的
 * 用户动作是「填完立刻切走、马上切回来核对」，两次进入恰好落在同一段窗口里，页面就会
 * 显示比磁盘更旧的详情——用户看到的现象正是「刚填的没了」。设成 0 后每次进入都真读一次。
 */
export const SETTINGS_DETAIL_SWR_OPTIONS: SWRConfiguration = { dedupingInterval: 0 };

/**
 * 设置功能调用的后端接口。
 */
export const settingsApi = {
    /**
     * 查询代理设置。
     *
     * @returns 当前代理设置。
     */
    getProxy: () => backendClient.call('settings/proxy/detail'),

    /**
     * 保存代理设置。
     *
     * @param settings 待保存的代理设置。
     * @returns 保存完成后结束。
     */
    saveProxy: (settings: ProxySettingSaveVO) => backendClient.call('settings/proxy/save', settings),

    /**
     * 查询手机访问设置、运行状态与可用地址。
     *
     * @returns 当前手机访问详情。
     */
    getMobileAccess: () => backendClient.call('settings/mobile-access/detail'),

    /**
     * 保存手机访问设置；后端会按需启动、重启或停止 HTTP 服务。
     *
     * @param settings 待保存的设置。
     * @returns 保存完成后结束。
     */
    saveMobileAccess: (settings: MobileAccessSettingSaveVO) =>
        backendClient.call('settings/mobile-access/save', settings),

    /**
     * 保存运行时设置。
     *
     * @param setting 待保存的设置键和值。
     * @returns 保存完成后结束。
     */
    saveRuntimeSetting: (setting: RuntimeSettingSaveRequest) =>
        backendClient.call('settings/runtime/save', setting),

    /**
     * 查询外观设置。
     *
     * @returns 当前外观设置。
     */
    getAppearance: () => backendClient.call('settings/appearance/detail'),

    /**
     * 保存外观设置。
     *
     * @param settings 待保存的外观设置。
     * @returns 保存完成后结束。
     */
    saveAppearance: (settings: AppearanceSettingVO) => backendClient.call('settings/appearance/save', settings),

    /**
     * 查询应用版本。
     *
     * @returns 当前版本号字符串。
     */
    getAppVersion: () => backendClient.call('system/app-version'),

    /**
     * 检查应用更新。
     *
     * @returns 更新检查结果。
     */
    checkUpdate: () => backendClient.call('system/check-update'),

    /**
     * 打开外部链接。
     *
     * @param url 待打开的链接。
     * @returns 打开完成后结束。
     */
    openUrl: (url: string) => backendClient.call('system/open-url', url),

    /**
     * 打开指定文件所在的文件夹。
     *
     * @param filePath 文件路径；后端会打开其父目录。
     */
    openFolderForFile: (filePath: string) => backendClient.call('system/open-folder', { path: filePath, createDirectory: true }),

    /**
     * 查询引擎选择设置。
     *
     * @returns 当前引擎选择设置。
     */
    getEngineSelection: () => backendClient.call('settings/engine-selection/detail'),

    /**
     * 保存引擎选择设置。
     *
     * @param settings 待保存的引擎设置。
     * @returns 保存完成后结束。
     */
    saveEngineSelection: (settings: EngineSelectionSettingVO) =>
        backendClient.call('settings/engine-selection/save', settings),

    /**
     * 查询服务凭据设置。
     *
     * @returns 当前服务凭据设置。
     */
    getServiceCredentials: () => backendClient.call('settings/service-credentials/detail'),

    /**
     * 查询资源状态聚合快照（资源包三项、本地增强、硬件与回退状态）。
     *
     * @returns 设置页所需的全部运行时状态。
     */
    getResourceStatus: () => backendClient.call('settings/resource-status/detail'),

    /**
     * 保存服务凭据设置。
     *
     * @param settings 待保存的服务凭据。
     * @returns 保存完成后结束。
     */
    saveServiceCredentials: (settings: ServiceCredentialSettingSaveVO) =>
        backendClient.call('settings/service-credentials/save', settings),

    /**
     * 查询 Parakeet 模型状态。
     *
     * @returns 当前模型状态。
     */
    getParakeetModelStatus: () => backendClient.call('parakeet/models/status'),

    /**
     * 下载 Parakeet 模型。
     *
     * @returns 下载任务结果。
     */
    downloadParakeetModel: () => backendClient.call('parakeet/models/download'),

    /**
     * 取消 Parakeet 模型下载。
     *
     * @returns 取消结果。
     */
    cancelParakeetModelDownload: () => backendClient.call('parakeet/models/cancel-download'),

    /**
     * 删除 Parakeet 模型。
     *
     * @returns 删除完成后结束。
     */
    deleteParakeetModel: () => backendClient.call('parakeet/models/delete'),

    /**
     * 查询 whisper.cpp 模型状态。
     *
     * @returns 当前模型状态。
     */
    getWhisperCppModelStatus: () => backendClient.call('whisper-cpp/models/status'),

    /**
     * 下载 whisper.cpp 模型。
     *
     * @returns 下载任务结果。
     */
    downloadWhisperCppModel: () => backendClient.call('whisper-cpp/models/download'),

    /**
     * 取消 whisper.cpp 模型下载。
     *
     * @returns 取消结果。
     */
    cancelWhisperCppModelDownload: () => backendClient.call('whisper-cpp/models/cancel-download'),

    /**
     * 删除 whisper.cpp 模型。
     *
     * @returns 删除完成后结束。
     */
    deleteWhisperCppModel: () => backendClient.call('whisper-cpp/models/delete'),

    /**
     * 保存本地语音识别引擎设置。
     *
     * @param engine 目标引擎。
     * @returns 保存完成后结束。
     */
    saveTranscriptionEngine: (engine: TranscriptionEngine) =>
        backendClient.call('settings/transcription-engine/save', engine),

    /**
     * 查询 Sherpa TTS 模型状态。
     *
     * @returns 当前模型状态。
     */
    getSherpaTtsModelStatus: () => backendClient.call('sherpa-tts/models/status'),
    /** 将全部本地功能切换到指定模型。 */
    useLocalAiModel: (modelId: string) => backendClient.call('local-ai/use', { modelId }),
    /** 清除当前字幕翻译配置（引擎、模型、风格一致）的翻译缓存，返回删除条数。 */
    clearSubtitleTranslationCache: () => backendClient.call('ai-trans/clear-subtitle-translation-cache'),
    /** 清除当前词典配置的查询缓存，返回删除条数。 */
    clearDictionaryCache: () => backendClient.call('ai-trans/clear-dictionary-cache'),
    /** 下载指定本地 Qwen 模型。 */
    downloadLocalAi: (modelId: string) => backendClient.call('local-ai/download', { modelId }),
    /** 取消本地 Qwen 模型下载。 */
    cancelLocalAiDownload: () => backendClient.call('local-ai/cancel-download'),
    /** 删除指定本地 Qwen 模型。 */
    deleteLocalAi: (modelId: string) => backendClient.call('local-ai/delete', { modelId }),
    /** 对指定本地模型执行稳态速度测试（两轮固定批量生成，取热身轮吞吐）。 */
    speedTestLocalAi: (modelId: string) => backendClient.call('local-ai/speed-test', { modelId }),
    /** 查询轻量翻译模型（opus-mt）安装状态。 */
    getLocalMtStatus: () => backendClient.call('local-mt/status'),
    /** 下载轻量翻译模型（可续传）。 */
    downloadLocalMt: () => backendClient.call('local-mt/download'),
    /** 取消轻量翻译模型下载。 */
    cancelLocalMtDownload: () => backendClient.call('local-mt/cancel-download'),
    /** 删除轻量翻译模型。 */
    deleteLocalMt: () => backendClient.call('local-mt/delete'),

    /**
     * 下载 Sherpa TTS 模型。
     *
     * @returns 下载任务结果。
     */
    downloadSherpaTtsModel: () => backendClient.call('sherpa-tts/models/download'),

    /**
     * 取消 Sherpa TTS 模型下载。
     *
     * @returns 取消结果。
     */
    cancelSherpaTtsModelDownload: () => backendClient.call('sherpa-tts/models/cancel-download'),

    /**
     * 删除 Sherpa TTS 模型。
     *
     * @returns 删除完成后结束。
     */
    deleteSherpaTtsModel: () => backendClient.call('sherpa-tts/models/delete'),

    /**
     * 测试指定 OpenAI 模型的连通性。
     *
     * @param model 待测试的模型标识，必须是当前可用模型列表中的一项。
     * @returns 测试结果。
     */
    testOpenAi: (model: string) =>
        backendClient.call('settings/service-credentials/test-openai', { model }),

    /**
     * 查询快捷键设置。
     *
     * @returns 当前快捷键设置。
     */
    getShortcuts: () => backendClient.call('settings/shortcuts/detail'),

    /**
     * 保存快捷键设置。
     *
     * @param settings 待保存的快捷键设置。
     * @returns 保存完成后结束。
     */
    saveShortcuts: (settings: ShortcutSettingSaveVO) => backendClient.call('settings/shortcuts/save', settings),

    /**
     * 查询存储设置。
     *
     * @returns 当前存储设置。
     */
    getStorage: () => backendClient.call('settings/storage/detail'),

    /**
     * 查询存储状态。
     *
     * @returns 当前存储状态。
     */
    getStorageStatus: () => backendClient.call('storage/status'),

    /**
     * 查询存储用量明细。
     *
     * @returns 媒体库各分类占用大小与总大小。
     */
    getStorageUsage: () => backendClient.call('storage/usage'),

    /**
     * 保存存储设置。
     *
     * @param path 存储路径。
     * @returns 保存完成后结束。
     */
    saveStorage: (path: string) => backendClient.call('settings/storage/save', { path }),

    /**
     * 从远端同步收藏片段。
     *
     * @returns 同步完成后结束。
     */
    syncFavouriteFromOss: () => backendClient.call('favorite-clips/sync-from-oss'),

    /**
     * 从远端同步视频学习数据。
     *
     * @returns 同步结果。
     */
    syncVideoLearningFromOss: () => backendClient.call('video-learning/sync-from-oss'),

    /**
     * 预览清理超出每个单词保留上限的词汇工坊片段。
     *
     * @param maxClipsPerWord 每个单词保留的最大片段数。
     * @returns 预览统计结果。
     */
    previewPruneWordClips: (maxClipsPerWord: number) =>
        backendClient.call('video-learning/preview-prune-clips', { maxClipsPerWord }),

    /**
     * 清理超出每个单词保留上限的词汇工坊片段并释放磁盘空间。
     *
     * @param maxClipsPerWord 每个单词保留的最大片段数。
     * @returns 清理结果。
     */
    pruneWordClips: (maxClipsPerWord: number) =>
        backendClient.call('video-learning/prune-clips', { maxClipsPerWord }),

    /**
     * 查询播放修复受管缓存占用摘要。
     */
    getRepairCacheSummary: () => backendClient.call('repair/cache-summary'),

    /**
     * 清理所有闲置的播放修复受管缓存并释放磁盘空间。
     */
    clearRepairCache: () => backendClient.call('repair/clear-cache'),

    /**
     * 重置数据库。
     *
     * @returns 重置完成后结束。
     */
    resetDatabase: () => backendClient.call('system/reset-db'),

    /**
     * 打开缓存目录。
     *
     * @returns 打开完成后结束。
     */
    openCacheFolder: () => backendClient.call('system/open-folder/cache'),

    /**
     * 查询受管 Pi 二进制运行环境状态。
     */
    getPiRuntimeStatus: () => backendClient.call('pi-runtime/status'),

    /**
     * 下载并安装官方 Pi 二进制运行环境。
     */
    downloadPiRuntime: () => backendClient.call('pi-runtime/download'),

    /**
     * 取消正在进行的 Pi 运行环境下载。
     */
    cancelPiRuntimeDownload: () => backendClient.call('pi-runtime/cancel-download'),

    /**
     * 删除受管 Pi 二进制运行环境。
     */
    removePiRuntime: () => backendClient.call('pi-runtime/remove'),

    /**
     * 选择存储目录。
     *
     * @param options 文件夹选择选项。
     * @returns 用户选择的目录路径列表。
     */
    selectStorageFolder: (options: { defaultPath?: string; createDirectory?: boolean }) =>
        backendClient.call('system/select-folder', options),

};
