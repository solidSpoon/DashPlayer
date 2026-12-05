import type {DpTask} from '@/common/contracts/dp-task';
import type { LocalAiSpeedTestResult, LocalAiStatus } from '@/common/contracts/local-ai';
import type { LocalMtStatus } from '@/common/contracts/local-mt';
import type { ResourceFallbackSnapshot } from '@/common/contracts/resource-fallback';
import type { ResourceStatusSnapshot } from '@/common/contracts/resource-status';
import type { MigrationFailureDetail } from '@/common/contracts/migration-failure';
import type { GpuAcceleration } from '@/common/contracts/system-info';
import type { SubtitleResolution } from '@/common/contracts/subtitle-resolution';
import type {OpenAIDictionaryResult} from '@/common/types/DictionaryResult';
import type {SrtSentence, Sentence} from '@/common/types/SentenceC';
import type {SentenceStruct} from '@/common/types/SentenceStruct';
import type {WindowState} from '@/common/types/Types';
import type {SubtitleTimestampAdjustmentInput} from '@/common/contracts/subtitle-timestamp-adjustment';
import type { UpdateCheckResult } from '@/common/types/update-check';
import type {
    FolderVideos,
    PlaybackEvidenceInput,
    PlaybackRepairDiagnosis,
    PlaybackRepairDiscardRequest,
    PlaybackRepairStartRequest,
    PlaybackRepairStartResult,
    RepairCacheClearResult,
    RepairCacheSummary,
    RepairedMediaItem,
    RepairEnqueueRequest,
    RepairEnqueueResult,
    RepairGroup,
} from '@/common/contracts/playback-repair';

import type {Tag} from '@/common/contracts/tag';
import type {ClipQuery, SimpleClipQuery} from '@/common/api/dto';
import type {ClipMeta, OssBaseMeta} from '@/common/types/clipMeta';
import type WatchHistoryVO from '@/common/types/WatchHistoryVO';
import type {
    PruneClipsPreviewVO,
    PruneClipsResultVO,
    SourceVideoSummaryVO,
    VideoLearningClipPage,
} from '@/common/contracts/video-learning';
import type { GlobalVideoLearningClipQueueStatusVO, VideoLearningClipStatusVO } from '@/common/types/vo/VideoLearningClipStatusVO';
import type {
    ServiceCredentialSettingDetailVO,
    ServiceCredentialSettingSaveVO,
} from '@/common/types/vo/service-credentials-setting-vo';
import type { EngineSelectionSettingVO } from '@/common/types/vo/engine-selection-setting-vo';
import type { TranscriptionEngine } from '@/common/contracts/transcription-engine';
import type { ShortcutSettingDetailVO, ShortcutSettingSaveVO } from '@/common/types/vo/shortcut-setting-vo';
import type { ProxySettingDetailVO, ProxySettingSaveVO } from '@/common/contracts/proxy-setting-vo';
import type { AppearanceSettingVO } from '@/common/contracts/appearance-setting-vo';
import type { StorageSettingVO } from '@/common/contracts/storage-setting-vo';
import type {
    MobileAccessSettingDetailVO,
    MobileAccessSettingSaveVO,
} from '@/common/contracts/mobile-access-setting-vo';
import type { StorageUsageVO } from '@/common/contracts/storage-usage-vo';
import type {
    RuntimeSettingSaveRequest,
    RuntimeSettingsSnapshot,
} from '@/common/contracts/runtime-settings';
import type { ModelInstallationStatusVO } from '@/common/types/vo/model-installation-vo';
import type { VideoInfo } from '@/common/types/video-info';
import type { StorageStatusVO } from '@/common/types/vo/StorageStatusVO';
import type { TranscriptTask } from '@/common/contracts/transcript/transcript-task';
import type { DubbingExportStatus, DubbingLibraryEntry, DubbingManifest, DubbingPreview, DubbingTakeVO } from '@/common/contracts/dubbing';
import type { PiRuntimeStatusVO } from '@/common/contracts/pi-runtime';
import type {
    PiDownloadContextVO,
    PiDownloadSendMessageRequest,
    PiDownloadSessionActionRequest,
    PiDownloadSessionDetailVO,
    PiDownloadSessionVO,
    PiDownloadStartRequest,
} from '@/common/contracts/pi-download';
import type {
    PiLearningContextVO,
    PiLearningSendMessageRequest,
    PiLearningSendMessageResponse,
    PiLearningSessionActionRequest,
    PiLearningSessionDetailVO,
    PiLearningSessionVO,
} from '@/common/contracts/pi-learning';

/** 跨进程请求与返回值契约。 */
interface ApiDefinition {
    'local-ai/status': { params: void, return: LocalAiStatus };
    'local-ai/use': { params: { modelId: string }, return: void };
    'local-ai/download': { params: { modelId: string }, return: void };
    'local-ai/cancel-download': { params: void, return: void };
    'local-ai/delete': { params: { modelId: string }, return: void };
    'local-ai/speed-test': { params: { modelId: string }, return: LocalAiSpeedTestResult };
    'local-mt/status': { params: void, return: LocalMtStatus };
    'local-mt/download': { params: void, return: void };
    'local-mt/cancel-download': { params: void, return: void };
    'local-mt/delete': { params: void, return: void };
    'eg': { params: string, return: number },
}

// 定义额外的接口
interface AiFuncDef {
    'ai-func/tts': { params: string, return: string };
}

interface TranscriptDef {
    'transcript/list': { params: void, return: TranscriptTask[] };
    'transcript/enqueue': { params: { filePath: string }, return: TranscriptTask };
    'transcript/remove': { params: { filePath: string }, return: void };
    'transcript/clear': { params: void, return: void };
    'transcript/start': { params: { filePath: string; currentPosition?: number }, return: 'started' | 'model_missing' };
    'transcript/update-demand': { params: { filePath: string; currentPosition: number }, return: void };
    'transcript/session-snapshot': { params: { filePath: string }, return: { sessionId: string; sentences: Sentence[] } | null };
    'transcript/cancel': { params: { filePath: string }, return: boolean };
}

interface SherpaTtsModelDef {
    'sherpa-tts/models/status': { params: void, return: ModelInstallationStatusVO };
    'sherpa-tts/models/download': { params: void, return: { success: boolean; message: string } };
    'sherpa-tts/models/cancel-download': { params: void, return: { cancelled: boolean } };
    'sherpa-tts/models/delete': { params: void, return: { success: boolean; message: string } };
}

interface DpTaskDef {
    'dp-task/detail': { params: number, return: DpTask | null };
    'dp-task/cancel': { params: number, return: void };
    'dp-task/details': { params: number[], return: Map<number, DpTask> };
}

interface SystemDef {
    'system/info': {
        params: void, return: {
            isWindows: boolean,
            isMac: boolean,
            isLinux: boolean,
            pathSeparator: string,
            /** 物理内存总量（GB，保留一位小数）。 */
            totalMemoryGb: number,
            /** 逻辑 CPU 核数。 */
            cpuCount: number,
            /** 可用的 GPU 推理后端；none 表示会走 CPU 推理。 */
            gpuAcceleration: GpuAcceleration,
            /**
             * 是否为开发/未打包运行（与 main 进程 `isDevelopmentMode()` 同源）。
             * renderer 没有同步可知的 dev 标志，调试/QA 能力一律以它为准，生产构建为 false。
             */
            devMode: boolean,
        }
    };
    'system/select-file': {
        params: string[],
        return: string[]
    };
    'system/select-folder': {
        params: { defaultPath?: string, createDirectory?: boolean },
        return: string[]
    };
    'system/path-info': {
        params: string, return: {
            /**
             * e.g. 'index.html'
             */
            baseName: string,
            /**
             * e.g. '/home/user/dir'
             */
            dirName: string,
            /**
             * e.g. '.html'
             */
            extName: string
        }
    };
    'system/reset-db': { params: void, return: void };
    'system/open-folder': { params: { path: string; createDirectory?: boolean }, return: void };
    'system/open-folder/cache': { params: void, return: void };
    'system/window-size/change': { params: WindowState, return: void };
    'system/window-size': { params: void, return: WindowState };
    'system/window-buttons/visibility': { params: boolean, return: void };
    'system/check-update': { params: { mode?: 'toast' }, return: UpdateCheckResult };
    'system/open-url': { params: string, return: void };
    'system/app-version': { params: void, return: string };
    /**
     * 确保 macOS 麦克风授权已就绪（未决定时主进程弹系统授权框）；仅 'granted' 表示可以录音。
     */
    'system/ensure-microphone': {
        params: void,
        return: 'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown';
    };
    'system/test-renderer-api': { params: void, return: void };
    'system/config/get': { params: string, return: string | null };
    'system/config/set': { params: { key: string; value: string }, return: void };
}

interface AiTransDef {
    'ai-trans/word': {
        params: { word: string; forceRefresh?: boolean; requestId?: string },
        return: OpenAIDictionaryResult | null
    };
    /** 更新当前字幕播放位置，后端异步处理当前批次与预取批次。 */
    'ai-trans/update-subtitle-demand': {
        params: {
            fileHash: string,
            currentIndex: number,
            demandId: number,
            rendererSessionId: string,
        },
        return: void
    };
    /** 释放字幕文件对应的后端翻译会话。 */
    'ai-trans/release-subtitle-session': {
        params: {
            fileHash: string,
            rendererSessionId: string,
        },
        return: void
    };
    /** 清除当前字幕翻译配置（引擎、模型、风格一致）的翻译缓存。 */
    'ai-trans/clear-subtitle-translation-cache': { params: void, return: { deleted: number } };
    /** 清除当前词典配置的查询缓存。 */
    'ai-trans/clear-dictionary-cache': { params: void, return: { deleted: number } };
    // 测试腾讯翻译API
    'ai-trans/test-tencent': { params: void, return: void };
    // 测试新的翻译流程
    'ai-trans/test-new-flow': { params: void, return: void };
}

interface WatchHistoryDef {
    'watch-history/list': { params: string, return: WatchHistoryVO[] };
    'watch-history/list/basic': { params: string, return: WatchHistoryVO[] };
    'watch-history/progress/update': {
        params: { file: string, currentPosition: number },
        return: void
    };
    'watch-history/create': { params: string[], return: string[] };
    'watch-history/create/from-library': { params: string[], return: string[] };
    'watch-history/group-delete': { params: string, return: void };
    'watch-history/detail': { params: string, return: WatchHistoryVO | null };
    'watch-history/player-detail': { params: string, return: WatchHistoryVO | null };
    'watch-history/player-subtitle': { params: string, return: SubtitleResolution };
    'watch-history/attach-srt': { params: { videoPath: string, srtPath: string | 'same' }, return: void };
    'watch-history/suggest-srt': { params: string, return: string[] };
    'watch-history/get-next-video': { params: string, return: WatchHistoryVO | null };
    'watch-history/set-podcast-mode-preference': {
        params: { videoId: string, podcastMode: boolean },
        return: void
    };
}

interface SubtitleControllerDef {
    'subtitle/srt/parse-to-sentences': {
        params: {
            subtitlePath: string | null;
            videoId: string;
            playbackSessionId: string;
        };
        return: SrtSentence | null;
    };
    'subtitle/srt/match-vocabulary': {
        params: {
            fileHash: string;
            videoId: string;
            playbackSessionId: string;
        };
        return: {
            videoId: string;
            playbackSessionId: string;
            fileHash: string;
            vocabularyWords: string[];
            cancelled: boolean;
        };
    };
    'subtitle/text/parse-structs': {
        params: string[];
        return: SentenceStruct[];
    };
}

interface SubtitleTimestampAdjustmentControllerDef {
    'subtitle-timestamp/delete/by-file-hash': { params: string, return: void };
    'subtitle-timestamp/delete/by-key': { params: string, return: void };
    'subtitle-timestamp/update': { params: SubtitleTimestampAdjustmentInput, return: void };
}

interface StorageDef {
    'storage/usage': { params: void, return: StorageUsageVO };
    'storage/status': { params: void, return: StorageStatusVO };
    'storage/collection/paths': { params: void, return: string[] };
}

interface SettingsDef {
    'settings/runtime/detail': { params: void, return: RuntimeSettingsSnapshot };
    'settings/runtime/save': { params: RuntimeSettingSaveRequest, return: void };
    'settings/service-credentials/detail': { params: void, return: ServiceCredentialSettingDetailVO };
    'settings/service-credentials/save': { params: ServiceCredentialSettingSaveVO, return: void };
    'settings/service-credentials/test-openai': { params: { model: string }, return: { success: boolean, message: string } };
    'settings/service-credentials/test-tencent': { params: void, return: { success: boolean, message: string } };
    'settings/engine-selection/detail': { params: void, return: EngineSelectionSettingVO };
    'settings/resource-fallback/detail': { params: void, return: ResourceFallbackSnapshot };
    'settings/resource-status/detail': { params: void, return: ResourceStatusSnapshot };
    'settings/engine-selection/save': { params: EngineSelectionSettingVO, return: void };
    'settings/transcription-engine/save': { params: TranscriptionEngine, return: void };
    'migration-failure/detail': { params: void, return: MigrationFailureDetail };
    'migration-failure/retry': { params: void, return: void };
    'migration-failure/reset-and-relaunch': { params: void, return: void };
    'settings/shortcuts/detail': { params: void, return: ShortcutSettingDetailVO };
    'settings/shortcuts/save': { params: ShortcutSettingSaveVO, return: void };
    'settings/appearance/detail': { params: void, return: AppearanceSettingVO };
    'settings/appearance/save': { params: AppearanceSettingVO, return: void };
    'settings/storage/detail': { params: void, return: StorageSettingVO };
    'settings/storage/save': { params: StorageSettingVO, return: void };
    'settings/proxy/detail': { params: void, return: ProxySettingDetailVO };
    'settings/proxy/save': { params: ProxySettingSaveVO, return: void };
    'settings/mobile-access/detail': { params: void, return: MobileAccessSettingDetailVO };
    'settings/mobile-access/save': { params: MobileAccessSettingSaveVO, return: void };
}

interface ParakeetModelDef {
    'parakeet/models/status': { params: void, return: ModelInstallationStatusVO };
    'parakeet/models/download': { params: void, return: { success: boolean; message: string } };
    'parakeet/models/cancel-download': { params: void, return: { cancelled: boolean } };
    'parakeet/models/delete': { params: void, return: { success: boolean; message: string } };
}

interface WhisperCppModelDef {
    'whisper-cpp/models/status': { params: void, return: ModelInstallationStatusVO };
    'whisper-cpp/models/download': { params: void, return: { success: boolean; message: string } };
    'whisper-cpp/models/cancel-download': { params: void, return: { cancelled: boolean } };
    'whisper-cpp/models/delete': { params: void, return: { success: boolean; message: string } };
}

/** 通用媒体信息和缩略图 IPC 定义。 */
interface MediaDef {
    'media/thumbnail': {
        params: {
            filePath: string,
            time: number,
            quality?: 'low' | 'medium' | 'high' | 'ultra',
            width?: number,
            format?: 'jpg' | 'png'
        },
        return: string
    };
    'media/duration': { params: string, return: number };
    'media/info': { params: string, return: VideoInfo };
}

interface PlaybackRepairDef {
    'repair/diagnose': { params: string, return: PlaybackRepairDiagnosis };
    'repair/start': { params: PlaybackRepairStartRequest, return: PlaybackRepairStartResult };
    'repair/cancel': { params: string, return: void };
    'repair/list-folder-videos': { params: string[], return: FolderVideos[] };
    'repair/enqueue': { params: RepairEnqueueRequest, return: RepairEnqueueResult };
    'repair/groups': { params: void, return: RepairGroup[] };
    'repair/probe': { params: string, return: PlaybackRepairDiagnosis };
    'repair/remove-group': { params: string, return: void };
    'repair/remove-task': { params: string, return: void };
    'repair/discard': { params: PlaybackRepairDiscardRequest, return: boolean };
    'repair/record-playback-evidence': { params: PlaybackEvidenceInput, return: void };
    'repair/cache-summary': { params: void, return: RepairCacheSummary };
    'repair/clear-cache': { params: void, return: RepairCacheClearResult };
    'repair/check-cached-files': { params: string[], return: string[] };
    'repair/clear-completed': { params: void, return: void };
    'repair/list-repaired': { params: void, return: RepairedMediaItem[] };
}

interface FavoriteClipsDef {
    'favorite-clips/add': { params: { videoPath: string, srtKey: string, indexInSrt: number }, return: void };
    'favorite-clips/search': { params: ClipQuery, return: (ClipMeta & OssBaseMeta)[] };
    'favorite-clips/query-clip-tags': { params: string, return: Tag[] };
    'favorite-clips/add-clip-tag': { params: { key: string, tagId: number }, return: void };
    'favorite-clips/delete-clip-tag': { params: { key: string, tagId: number }, return: void };
    'favorite-clips/cancel-add': { params: { srtKey: string, indexInSrt: number }, return: void };
    'favorite-clips/exists': { params: { srtKey: string, linesInSrt: number[] }, return: Map<number, boolean> };
    'favorite-clips/task-info': { params: void, return: number };
    'favorite-clips/delete': { params: string, return: void };
    'favorite-clips/translate': { params: string[], return: Map<string, string> };
    'favorite-clips/sync-from-oss': { params: void, return: void };
    // 'favorite-clips/get': { params: string, return: { metadata: MetaData, clipPath: string } };
}

interface TagDef {
    'tag/add': { params: string, return: Tag };
    'tag/delete': { params: number, return: void };
    'tag/update': { params: { id: number, name: string }, return: void };
    'tag/search': { params: string, return: Tag[] };
}

interface VocabularyDef {
    'vocabulary/get-all': {
        params: { search?: string; page?: number; pageSize?: number },
        return: { success: boolean; data?: unknown[]; error?: string }
    };
    'vocabulary/export-template': {
        params: void,
        return: { success: boolean; data?: string; error?: string }
    };
    'vocabulary/import': {
        params: { filePath: string },
        return: { success: boolean; message?: string; error?: string }
    };
    'vocabulary/favorite': {
        params: { word: string; translate?: string },
        return: {
            success: boolean;
            data?: { word: string; translate: string; alreadyExists: boolean };
            error?: string
        }
    };
    'vocabulary/update': {
        params: { oldWord: string; word: string; translate: string },
        return: { success: boolean; error?: string }
    };
    'vocabulary/set-mastered': {
        params: { word: string; mastered: boolean },
        return: { success: boolean; data?: { word: string; mastered: boolean }; error?: string }
    };
    'vocabulary/delete': {
        params: { word: string },
        return: { success: boolean; data?: { word: string }; error?: string }
    };
    'vocabulary/generate-definition': {
        params: { word: string },
        return: { success: boolean; data?: string; error?: string }
    };
}

interface VideoLearningDef {
    'video-learning/detect-clip-status': {
        params: { videoPath: string; srtKey: string; srtPath?: string },
        return: VideoLearningClipStatusVO
    };
    'video-learning/clip-queue-status': {
        params: void,
        return: GlobalVideoLearningClipQueueStatusVO
    };
    'video-learning/auto-clip': {
        params: { videoPath: string; srtKey: string; srtPath?: string },
        return: { success: boolean }
    };
    'video-learning/cancel-auto-clip-all': {
        params: void,
        return: { success: boolean; clearedCount: number }
    };
    'video-learning/delete': {
        params: { key: string },
        return: { success: boolean }
    };
    'video-learning/search': {
        params: SimpleClipQuery,
        return: { success: boolean; data: VideoLearningClipPage }
    };
    'video-learning/resolve-clip-vocabulary': {
        params: { lines: ClipMeta['clip_content']; words: string[] },
        return: { success: boolean; data: VideoLearningClipPage['items'][number]['vocabulary'] }
    };
    'video-learning/sync-from-oss': {
        params: void,
        return: { success: boolean }
    };
    'video-learning/word-clip-stats': {
        params: void,
        return: { success: boolean; data: Record<string, { count: number; activeCount: number; lastAddedAt: string }> }
    };
    'video-learning/set-disliked': {
        params: { key: string; disliked: boolean },
        return: { success: boolean }
    };
    'video-learning/source-videos': {
        params: void,
        return: {
            success: boolean;
            data: SourceVideoSummaryVO[];
        }
    };
    'video-learning/delete-by-video': {
        params: { videoName: string },
        return: { success: boolean; deletedCount: number }
    };
    'video-learning/try-auto-clip-on-watch': {
        params: { videoPath: string; srtKey: string; srtPath?: string },
        return: {
            triggered: boolean;
            reason: 'started' | 'already_triggered' | 'no_pending' | 'already_in_progress';
        }
    };
    'video-learning/preview-prune-clips': {
        params: { maxClipsPerWord: number },
        return: { success: boolean; data: PruneClipsPreviewVO }
    };
    'video-learning/prune-clips': {
        params: { maxClipsPerWord: number },
        return: { success: boolean; data: PruneClipsResultVO }
    };
}


interface DubbingDef {
    'dubbing/save-take': {
        params: {
            videoKey: string;
            sentenceIndex: number;
            audio: Uint8Array;
            /** 录音时正在播放的视频绝对路径，记入清单供导出页定位。 */
            videoPath: string;
            /** 录音时绑定的字幕文件绝对路径；转录会话期间可能为空。 */
            subtitlePath: string | null;
        },
        /** 整段无有效声音（空录音，用户没开口）时返回 null，属正常结果而非错误。 */
        return: DubbingTakeVO | null
    };
    'dubbing/list': { params: { videoKey: string }, return: DubbingManifest | null };
    'dubbing/preview': { params: { videoKey: string }, return: DubbingPreview };
    'dubbing/list-library': { params: void, return: DubbingLibraryEntry[] };
    'dubbing/clear-sentence': { params: { videoKey: string; sentenceIndex: number }, return: void };
    'dubbing/clear-video': { params: { videoKey: string }, return: void };
    'dubbing/export': {
        params: {
            videoKey: string;
            outputFolder: string;
        },
        return: string
    };
    'dubbing/export-status': { params: void, return: DubbingExportStatus | null };
}

/** Pi 二进制运行环境管理 IPC 定义。 */
interface PiRuntimeDef {
    'pi-runtime/status': { params: void, return: PiRuntimeStatusVO };
    'pi-runtime/download': { params: void, return: { success: boolean; message: string } };
    'pi-runtime/cancel-download': { params: void, return: void };
    'pi-runtime/remove': { params: void, return: void };
}

/** Pi 下载 Agent 会话 IPC 定义。 */
interface PiDownloadDef {
    'pi-download/start': { params: PiDownloadStartRequest, return: PiDownloadSessionDetailVO };
    'pi-download/send-message': { params: PiDownloadSendMessageRequest, return: void };
    'pi-download/abort': { params: PiDownloadSessionActionRequest, return: void };
    'pi-download/close': { params: PiDownloadSessionActionRequest, return: void };
    'pi-download/list-sessions': { params: void, return: PiDownloadSessionVO[] };
    'pi-download/get-session': { params: { sessionId: string }, return: PiDownloadSessionDetailVO | null };
    'pi-download/delete-session': { params: PiDownloadSessionActionRequest, return: void };
    'pi-download/context': { params: void, return: PiDownloadContextVO };
}

/** Pi 视频学习 Agent 会话 IPC 定义。 */
interface PiLearningDef {
    'pi-learning/context': { params: void, return: PiLearningContextVO };
    'pi-learning/list-sessions': { params: void, return: PiLearningSessionVO[] };
    'pi-learning/get-session': { params: { sessionId: string }, return: PiLearningSessionDetailVO | null };
    'pi-learning/send-message': { params: PiLearningSendMessageRequest, return: PiLearningSendMessageResponse };
    'pi-learning/abort': { params: PiLearningSessionActionRequest, return: void };
    'pi-learning/delete-session': { params: PiLearningSessionActionRequest, return: void };
}

// 使用交叉类型合并 ApiDefinitions 和 ExtraApiDefinition
export type ApiDefinitions = ApiDefinition
    & AiFuncDef
    & TranscriptDef
    & DpTaskDef
    & SystemDef
    & AiTransDef
    & WatchHistoryDef
    & SubtitleControllerDef
    & SherpaTtsModelDef
    & MediaDef
    & SubtitleTimestampAdjustmentControllerDef
    & StorageDef
    & SettingsDef
    & ParakeetModelDef
    & WhisperCppModelDef
    & PlaybackRepairDef
    & FavoriteClipsDef
    & TagDef
    & VocabularyDef
    & VideoLearningDef
    & DubbingDef
    & PiRuntimeDef
    & PiDownloadDef
    & PiLearningDef;

// 更新 ApiMap 类型以使用 CombinedApiDefinitions
export type ApiMap = {
    [K in keyof ApiDefinitions]: ApiFunction<ApiDefinitions[K]['params'], Promise<ApiDefinitions[K]['return']>>;
}

// 定义函数类型
type ApiFunction<P, R> = (params: P) => R;
