import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import type { EnglishTextAnalyzer } from './gateways/language/EnglishTextAnalyzer';
import { thumbnailIntervalStart } from '@/common/utils/thumbnail-timestamp';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inject, injectable } from 'inversify';

import TYPES from '@/backend/ioc/types';
import { getMainLogger } from '@/backend/infrastructure/logger';
import MobileWebServer from '@/backend/infrastructure/mobile/MobileWebServer';
import { getRuntimeResourcePath } from '@/backend/utils/runtimeEnv';
import MediaUtil from '@/common/utils/MediaUtil';
import type {
    MobileAccessSettingDetailVO,
    MobileAccessSettingSaveVO,
} from '@/common/contracts/mobile-access-setting-vo';
import type {
    MobileRecentItem,
    MobileSubtitleLine,
    MobileVocabularyWordItem,
    MobileWanderWordItem,
    MobileWatchDetail,
    MobileWordClipsDetail,
    MobileWordMasteredResult,
} from '@/common/contracts/mobile-web';
import type { SettingsStore } from '@/backend/services/gateways/SettingsStore';
import type WatchHistoryService from '@/backend/services/WatchHistoryService';
import type SubtitleService from '@/backend/services/SubtitleService';
import type TranslateService from '@/backend/services/TranslateService';
import type MediaService from '@/backend/services/MediaService';
import type SubtitleTranslationService from '@/backend/services/subtitle-translation/SubtitleTranslationService';
import type { VideoLearningService } from '@/backend/services/VideoLearningService';
import type VocabularyService from '@/backend/services/VocabularyService';
import type PiDownloadService from '@/backend/services/PiDownloadService';
import type AiFuncService from '@/backend/services/AiFuncService';
import type SettingService from '@/backend/services/SettingService';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import MobileDownloadAdapter from '@/backend/services/mobile/MobileDownloadAdapter';
import MobileTranscriptionAdapter from '@/backend/services/mobile/MobileTranscriptionAdapter';
import type { PlaybackModeConfigSnapshot } from '@/common/contracts/playback-mode';
import { buildSentenceStorageKey } from '@/backend/services/subtitle-translation/SubtitleTranslationCacheKey';

/** 列表与播放页使用同一张进度封面，跨预览区间才更新图片地址。 */
function watchThumbnailUrl(id: string, position: number): string {
    return `/api/videos/${encodeURIComponent(id)}/thumb?t=${thumbnailIntervalStart(position)}`;
}

/** 最近播放列表最多返回的条数；手机页不需要加载完整历史。 */
const RECENT_LIMIT = 50;

/** 词汇漫游页跳句预卷提前量（秒），用于让封面图截帧时间与实际起播首帧精确对齐。 */
const WANDER_CLIP_PREROLL_SEC = 0.08;

/**
 * 计算词汇片段默认起播时间（单位秒，保留两位小数），与漫游页单句模式初始 seek 位置保持一致。
 *
 * @param lines 片段双语字幕行列表。
 * @returns 精确到百分之一秒的默认起播时间；无字幕行时返回 0。
 */
const resolveClipThumbnailStartSec = (
    lines: ReadonlyArray<{ start: number; isClip: boolean }>,
): number => {
    if (lines.length === 0) {
        return 0;
    }
    const found = lines.findIndex((line) => line.isClip);
    const mainLine = lines[found >= 0 ? found : Math.floor(lines.length / 2)];
    if (!mainLine || !Number.isFinite(mainLine.start)) {
        return 0;
    }
    return Math.round(Math.max(0, mainLine.start - WANDER_CLIP_PREROLL_SEC) * 100) / 100;
};

/**
 * 手机访问设置与 HTTP 服务的生命周期。
 */
export default interface MobileAccessService {
    /**
     * 读取设置详情、运行状态和当前可用地址。
     *
     * @returns 设置页需要的完整状态；配置有问题时通过 `lastError` 显式暴露。
     */
    getDetail(): MobileAccessSettingDetailVO;

    /**
     * 保存设置并按需启动、重启或停止 HTTP 服务。
     *
     * 只有服务成功监听后才会写入设置；端口被占用等失败会抛给调用方，由设置页展示。
     *
     * @param settings 待保存的设置。
     */
    saveSettings(settings: MobileAccessSettingSaveVO): Promise<void>;

    /**
     * 按已持久化的设置启动服务；应用启动时调用。
     *
     * 启动失败只记录日志并写入 `lastError`，不阻塞应用启动。
     */
    startFromSettings(): Promise<void>;

    /**
     * 退出前停止监听。
     */
    shutdown(): Promise<void>;
}

/**
 * 去掉文件扩展名，用于最近播放列表的标题展示。
 *
 * @param fileName 文件名。
 * @returns 不含扩展名的文件名。
 */
const stripExtension = (fileName: string): string => {
    const extension = path.extname(fileName);
    return extension === '' ? fileName : fileName.slice(0, -extension.length);
};

/**
 * 判断端口是否为合法整数。
 *
 * @param port 待校验端口。
 * @returns 在 1-65535 范围内时为 true。
 */
const isValidPort = (port: number): boolean => {
    return Number.isInteger(port) && port >= 1 && port <= 65535;
};

/**
 * 校验端口是否为合法整数。
 *
 * @param port 待校验端口。
 * @throws 不在 1-65535 范围内时抛出。
 */
const assertValidPort = (port: number): void => {
    if (!isValidPort(port)) {
        throw new Error('端口需在 1-65535 之间');
    }
};

/**
 * 收集本机所有可用的 IPv4 局域网地址。
 *
 * 过滤回环、链路本地和重复项；虚拟网卡地址也会保留，由用户自行选择能连通的那个。
 *
 * @param port 当前监听端口。
 * @returns 形如 http://192.168.1.2:27182 的地址列表。
 */
const collectLanUrls = (port: number): string[] => {
    const urls = new Set<string>();
    for (const addresses of Object.values(os.networkInterfaces())) {
        for (const address of addresses ?? []) {
            if (address.family !== 'IPv4' || address.internal) {
                continue;
            }
            if (address.address.startsWith('169.254.')) {
                continue;
            }
            urls.add(`http://${address.address}:${port}`);
        }
    }
    return [...urls];
};

/**
 * 管理手机访问设置和手机页 HTTP 服务。
 */
@injectable()
export class MobileAccessServiceImpl implements MobileAccessService {
    private readonly logger = getMainLogger('MobileAccessServiceImpl');
    private readonly settingsStore: SettingsStore;
    private readonly watchHistoryService: WatchHistoryService;
    private readonly subtitleService: SubtitleService;
    private readonly translateService: TranslateService;
    private readonly mediaService: MediaService;
    private readonly subtitleTranslationService: SubtitleTranslationService;
    private readonly videoLearningService: VideoLearningService;
    private readonly vocabularyService: VocabularyService;
    private readonly settingService: SettingService;
    private readonly rendererGateway: RendererGateway;
    private readonly downloadAdapter: MobileDownloadAdapter;
    private readonly transcriptionAdapter: MobileTranscriptionAdapter;

    /** 正在运行的服务；null 表示没有监听。 */
    private server: MobileWebServer | null = null;
    /** 当前实际监听的端口；服务未运行时为 null。 */
    private serverPort: number | null = null;
    /** 最近一次启动失败的原因，供设置页展示。 */
    private lastError: string | null = null;

    /**
     * 创建手机访问服务。
     *
     * @param settingsStore 设置读写入口。
     * @param watchHistoryService 观看历史与播放源解析。
     * @param subtitleService 字幕解析。
     * @param translateService 单词查词。
     * @param analyzer 根据字幕原句识别单词原形。
     * @param mediaService 视频大图生成。
     * @param subtitleTranslationService 字幕批量翻译。
     * @param videoLearningService 词汇工坊学习片段服务。
     * @param vocabularyService 单词表及掌握状态管理服务。
     * @param piDownloadService 桌面端下载会话服务。
     * @param aiFuncService 字幕转录编排服务。
     * @param settingService 设置服务，用于读写共享播放模式预设并实时推送到桌面端窗口。
     * @param rendererGateway 渲染进程事件推送网关，用于把手机端播放进度同步给暂停中的电脑播放器。
     */
    public constructor(
        @inject(TYPES.SettingsStore) settingsStore: SettingsStore,
        @inject(TYPES.WatchHistoryService) watchHistoryService: WatchHistoryService,
        @inject(TYPES.SubtitleService) subtitleService: SubtitleService,
        @inject(TYPES.EnglishTextAnalyzer) private readonly analyzer: EnglishTextAnalyzer,
        @inject(TYPES.TranslateService) translateService: TranslateService,
        @inject(TYPES.MediaService) mediaService: MediaService,
        @inject(TYPES.SubtitleTranslationService) subtitleTranslationService: SubtitleTranslationService,
        @inject(TYPES.VideoLearningService) videoLearningService: VideoLearningService,
        @inject(TYPES.VocabularyService) vocabularyService: VocabularyService,
        @inject(TYPES.PiDownloadService) piDownloadService: PiDownloadService,
        @inject(TYPES.AiFuncService) aiFuncService: AiFuncService,
        @inject(TYPES.SettingService) settingService: SettingService,
        @inject(TYPES.RendererGateway) rendererGateway: RendererGateway,
    ) {
        this.settingsStore = settingsStore;
        this.watchHistoryService = watchHistoryService;
        this.subtitleService = subtitleService;
        this.translateService = translateService;
        this.mediaService = mediaService;
        this.subtitleTranslationService = subtitleTranslationService;
        this.videoLearningService = videoLearningService;
        this.vocabularyService = vocabularyService;
        this.settingService = settingService;
        this.rendererGateway = rendererGateway;
        this.downloadAdapter = new MobileDownloadAdapter(piDownloadService, watchHistoryService);
        this.transcriptionAdapter = new MobileTranscriptionAdapter(watchHistoryService, aiFuncService);
    }

    /** {@inheritDoc MobileAccessService.getDetail} */
    public getDetail(): MobileAccessSettingDetailVO {
        const settings = this.readSettings();
        const runningPort = this.server !== null ? this.serverPort : null;
        const running = runningPort !== null;
        const port = runningPort ?? settings.port;
        return {
            enabled: settings.enabled,
            keepRunningOnClose: settings.keepRunningOnClose,
            port,
            running,
            lanUrls: running ? collectLanUrls(port) : [],
            lastError: this.lastError ?? settings.error,
        };
    }

    /** 保存手机访问设置，仅在支持托盘驻留的系统上写入关窗偏好。 */
    public async saveSettings(settings: MobileAccessSettingSaveVO): Promise<void> {
        if (process.platform === 'win32' && typeof settings.keepRunningOnClose !== 'boolean') {
            throw new Error('关窗后继续运行的开关值无效');
        }
        if (!settings.enabled) {
            // 关闭优先：端口填错了也不该拦着用户停服务。
            await this.stopServer();
        } else {
            assertValidPort(settings.port);
            if (this.server === null || this.serverPort !== settings.port) {
                await this.restartServer(settings.port);
            }
        }

        this.settingsStore.set('mobileAccess.enabled', String(settings.enabled));
        if (isValidPort(settings.port)) {
            this.settingsStore.set('mobileAccess.port', String(settings.port));
        }
        if (process.platform === 'win32') {
            this.settingsStore.set('mobileAccess.keepRunningOnClose', String(settings.keepRunningOnClose));
        }
        this.lastError = null;
    }

    /** {@inheritDoc MobileAccessService.startFromSettings} */
    public async startFromSettings(): Promise<void> {
        const settings = this.readSettings();
        if (settings.error !== null) {
            this.lastError = settings.error;
            this.logger.warn('mobile access settings invalid', { error: settings.error });
            return;
        }
        if (!settings.enabled || this.server !== null) {
            return;
        }

        try {
            await this.startServer(settings.port);
            this.lastError = null;
            this.logger.info('mobile access started from settings', { port: settings.port });
        } catch (error) {
            this.lastError = error instanceof Error ? error.message : String(error);
            this.logger.error('failed to start mobile access', {
                port: settings.port,
                error: this.lastError,
            });
        }
    }

    /** {@inheritDoc MobileAccessService.shutdown} */
    public async shutdown(): Promise<void> {
        await this.stopServer();
    }

    /**
     * 读取并校验持久化设置。
     *
     * 配置损坏时不抛错，而是把问题放进 `error` 并由设置页展示，
     * 这样用户还能在页面里改回合法端口；启动流程也不会因为一个坏值崩掉。
     *
     * @returns 设置值与配置问题。
     */
    private readSettings(): MobileAccessSettingSaveVO & { error: string | null } {
        let error: string | null = null;
        let keepRunningOnClose: boolean | null = null;
        if (process.platform === 'win32') {
            const raw = this.settingsStore.get('mobileAccess.keepRunningOnClose');
            if (raw !== 'true' && raw !== 'false') {
                error = `关窗后继续运行的开关配置非法：${raw}`;
            }
            keepRunningOnClose = raw === 'true';
        }
        const rawEnabled = this.settingsStore.get('mobileAccess.enabled');
        const rawPort = this.settingsStore.get('mobileAccess.port');

        if (rawEnabled !== 'true' && rawEnabled !== 'false') {
            error = `手机访问开关配置非法：${rawEnabled}`;
        }

        const parsedPort = Number(rawPort);
        const portValid = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535;
        if (!portValid) {
            error = `手机访问端口配置非法：${rawPort}`;
        }

        return {
            keepRunningOnClose,
            enabled: rawEnabled === 'true',
            port: portValid ? parsedPort : 0,
            error,
        };
    }

    /**
     * 创建并启动手机访问服务，向客户端提供当前应用版本。
     *
     * @param port 监听端口。
     */
    private async startServer(port: number): Promise<void> {
        const staticDirectory = getRuntimeResourcePath('resources', 'mobile');
        // 构建产物缺失是打包/安装问题，直接失败让设置页显式报错，不要起一个打不开的服务。
        const indexFile = path.join(staticDirectory, 'index.html');
        if (!fs.existsSync(indexFile)) {
            throw new Error(`手机页资源缺失：${indexFile}`);
        }

        const server = new MobileWebServer({
            staticDirectory,
            source: {
                getVersion: () => app.getVersion(),
                listRecent: () => this.listRecent(),
                getWatchDetail: (id) => this.getWatchDetail(id),
                tryAutoClipOnWatch: (id) => this.tryAutoClipOnWatch(id),
                resolveVideoFile: (id) => this.watchHistoryService.videoPath(id),
                getThumbnail: (id, time) => this.getThumbnail(id, time),
                getProgress: (id) => this.getProgress(id),
                saveProgress: (id, position) => this.saveProgress(id, position),
                lookupWord: (word) => this.translateService.transWord(word),
                /** 按整句还原词形。只有电脑已开启语境释义时，才向词典引擎提供字幕。 */
                lookupSubtitle: async (target, mode) => {
                    const token = this.analyzer.analyze(target.sentence).find(part =>
                        part.start === target.start && part.text === target.surface);
                    const word = token?.kind === 'word' ? token.lemma : target.surface;
                    const context = this.settingsStore.get('player.dictionaryContext') === 'true' ? target : undefined;
                    const card = await this.translateService.lookup({ requestId: randomUUID(), word, mode, context });
                    const needsGeneration = mode === 'preview' && !!card.provider && (!card.entry || (!!context && !card.context));
                    return { ...card, needsGeneration };
                },
                translateTexts: (texts) => this.translateTexts(texts),
                listWanderWords: () => this.listWanderWords(),
                getWordClips: (word) => this.getWordClips(word),
                resolveClipVideoFile: (key) => this.videoLearningService.getClipVideoPath(key),
                getClipThumbnail: (key, timestamp) => this.getClipThumbnail(key, timestamp),
                setWordMastered: (word, mastered) => this.setWordMastered(word, mastered),
                listAllWords: () => this.listAllWords(),
                getDownloadContext: () => this.downloadAdapter.getContext(),
                listDownloadSessions: () => this.downloadAdapter.listSessions(),
                getDownloadSession: (sessionId) => this.downloadAdapter.getSession(sessionId),
                startDownload: (url) => this.downloadAdapter.startDownload(url),
                sendDownloadMessage: (sessionId, message, choiceReply) => this.downloadAdapter.sendMessage(sessionId, message, choiceReply),
                abortDownloadSession: (sessionId) => this.downloadAdapter.abort(sessionId),
                deleteDownloadSession: (sessionId) => this.downloadAdapter.deleteSession(sessionId),
                openDownloadedVideo: (sessionId, itemId) => this.downloadAdapter.openDownloadedVideo(sessionId, itemId),
                getVideoTranscriptionStatus: (id, currentPosition) => this.transcriptionAdapter.getStatus(id, currentPosition),
                startVideoTranscription: (id, currentPosition) => this.transcriptionAdapter.start(id, currentPosition),
                cancelVideoTranscription: (id) => this.transcriptionAdapter.cancel(id),
                getPlaybackModeConfig: async () => this.settingService.getPlaybackModeConfig(),
                savePlaybackModeConfig: async (config: PlaybackModeConfigSnapshot) => {
                    await this.settingService.savePlaybackModeConfig(config);
                },
            },
        });
        await server.start(port);
        this.server = server;
        this.serverPort = port;
    }

    /**
     * 停止当前服务；没有运行时直接返回。
     */
    private async stopServer(): Promise<void> {
        const server = this.server;
        this.server = null;
        this.serverPort = null;
        if (server !== null) {
            await server.stop();
        }
    }

    /**
     * 切换监听端口。
     *
     * 新端口起不来时尝试把旧端口恢复回来，避免一次改错让手机页整体不可用；
     * 无论恢复是否成功都会把新端口的失败原因抛给设置页。
     *
     * @param port 目标端口。
     */
    private async restartServer(port: number): Promise<void> {
        const previousPort = this.serverPort;
        await this.stopServer();
        try {
            await this.startServer(port);
            this.lastError = null;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.lastError = message;
            if (previousPort !== null) {
                try {
                    await this.startServer(previousPort);
                } catch (restoreError) {
                    this.logger.error('failed to restore previous mobile access port', {
                        port: previousPort,
                        error: restoreError,
                    });
                }
            }
            throw new Error(`端口 ${port} 启动失败：${message}`);
        }
    }

    /**
     * 读取最近播放列表。
     *
     * @returns 按最近观看时间倒序的列表，最多 RECENT_LIMIT 条。
     */
    private async listRecent(): Promise<MobileRecentItem[]> {
        const histories = await this.watchHistoryService.list('');
        return histories.slice(0, RECENT_LIMIT).map((history) => {
            const displayName = history.fileName;
            const fileName = stripExtension(displayName);
            const folderName = path.basename(history.basePath);
            return {
                id: history.id,
                title: history.isFolder ? folderName : fileName,
                subtitle: history.isFolder ? fileName : folderName,
                isFolder: history.isFolder,
                isAudio: MediaUtil.isAudio(displayName),
                updatedAt: history.updatedAt.toISOString(),
                position: history.current_position,
                thumbnailUrl: watchThumbnailUrl(history.id, history.current_position),
            };
        });
    }

    /**
     * 生成或读取观看记录的大图。
     *
     * 与电脑端共用进度分段，手机列表使用宽度为 800 像素的预览图。
     *
     * @param id 观看记录标识。
     * @param time 预览区间起点，单位为秒。
     * @returns 缩略图文件的绝对路径。
     */
    private async getThumbnail(id: string, time: number): Promise<string> {
        const filePath = await this.watchHistoryService.videoPath(id);
        return this.mediaService.thumbnail(filePath, time, {
            quality: 'medium',
            width: 800,
            format: 'jpg',
        });
    }

    /**
     * 生成或读取词汇学习片段的精确时间封面图（用于抖音式翻页时与视频起播首帧无缝对齐）。
     *
     * @param key 片段唯一键。
     * @param timestamp 可选的精确截帧时间（秒）；未提供时默认取第 0 秒首帧。
     * @returns 缩略图文件的绝对路径。
     */
    private async getClipThumbnail(key: string, timestamp?: number): Promise<string> {
        const filePath = await this.videoLearningService.getClipVideoPath(key);
        return this.mediaService.thumbnail(filePath, timestamp ?? 0, {
            quality: 'medium',
            width: 640,
            format: 'jpg',
            exact: true,
        });
    }

    /**
     * 批量翻译字幕行。
     *
     * 直接用现有的字幕翻译服务，命中缓存时不会再次请求模型；返回结果按入参顺序
     * 排列，空行保持空字符串。
     *
     * @param texts 待翻译的字幕文本。
     * @returns 与入参顺序一致的译文。
     */
    private async translateTexts(texts: string[]): Promise<string[]> {
        const normalized = texts.map((text) => text.trim());
        const unique = Array.from(new Set(normalized.filter((text) => text !== '')));
        if (unique.length === 0) {
            return normalized.map(() => '');
        }

        const result = await this.subtitleTranslationService.translateTexts(unique);
        const byText = new Map<string, string>();
        for (const text of unique) {
            byText.set(text, result.get(buildSentenceStorageKey(text)) ?? '');
        }
        return normalized.map((text) => (text === '' ? '' : byText.get(text) ?? ''));
    }

    /**
     * 读取手机播放页所需的详情与字幕。
     *
     * @param id 观看记录 ID。
     * @returns 播放详情；字幕文件不存在或没有字幕时 `subtitles` 为空数组。
     */
    private async getWatchDetail(id: string): Promise<MobileWatchDetail> {
        const detail = await this.watchHistoryService.basicDetail(id);
        if (detail === null) {
            throw new Error(`观看记录不存在：${id}`);
        }

        const subtitle = await this.watchHistoryService.playerSubtitle(id);
        let subtitles: MobileSubtitleLine[] = [];
        if (subtitle.subtitlePath !== '') {
            const parsed = await this.subtitleService.parseSrt(subtitle.subtitlePath);
            subtitles = parsed.sentences.map((sentence) => ({
                start: sentence.adjustedStart ?? sentence.start,
                end: sentence.adjustedEnd ?? sentence.end,
                en: sentence.text,
                zh: sentence.textZH,
            }));
        }

        const displayName = detail.fileName;
        const fileName = stripExtension(displayName);
        const folderName = path.basename(detail.basePath);
        return {
            id: detail.id,
            title: detail.isFolder ? folderName : fileName,
            subtitle: detail.isFolder ? fileName : folderName,
            isAudio: MediaUtil.isAudio(displayName),
            streamUrl: `/api/videos/${encodeURIComponent(detail.id)}/stream`,
            thumbnailUrl: watchThumbnailUrl(detail.id, detail.current_position),
            currentPosition: detail.current_position,
            subtitles,
            subtitleMismatchSuspected: subtitle.mismatchSuspected,
        };
    }

    /** 观看达标后仅使用电脑端解析的媒体和正式字幕，沿用桌面端开关与去重规则。 */
    private async tryAutoClipOnWatch(id: string): Promise<boolean> {
        if (this.settingsStore.get('player.autoClipOnWatch') !== 'true') {
            return false;
        }
        const detail = await this.watchHistoryService.basicDetail(id);
        if (!detail) {
            throw new Error(`观看记录不存在：${id}`);
        }
        const { subtitlePath } = await this.watchHistoryService.playerSubtitle(id);
        if (!subtitlePath) {
            return false;
        }
        const { fileHash } = await this.subtitleService.parseSrt(subtitlePath);
        const result = await this.videoLearningService.tryAutoClipOnWatch(
            path.join(detail.basePath, detail.fileName), fileHash, subtitlePath,
        );
        return result.triggered;
    }

    /**
     * 读取指定观看记录的当前播放位置（单位秒），供手机端恢复或切回前台时同步电脑端最新进度。
     *
     * @param id 观看记录 ID。
     * @returns 当前已记录的播放位置（秒）。
     */
    private async getProgress(id: string): Promise<number> {
        const detail = await this.watchHistoryService.basicDetail(id);
        if (detail === null) {
            throw new Error(`观看记录不存在：${id}`);
        }
        return detail.current_position;
    }

    /**
     * 把手机端播放位置写回观看历史，并通知桌面端暂停中的同视频播放器同步进度。
     *
     * @param id 观看记录 ID。
     * @param position 播放位置，单位秒。
     */
    private async saveProgress(id: string, position: number): Promise<void> {
        const normalizedPos = Math.floor(position);
        const filePath = await this.watchHistoryService.videoPath(id);
        await this.watchHistoryService.updateProgress(filePath, normalizedPos);
        this.rendererGateway.fireAndForget('watch-history/remote-progress', {
            videoId: id,
            position: normalizedPos,
        });
    }

    /**
     * 列出所有可用于随机漫游的词汇（仅保留未标为已熟悉且至少有一条有效片段的单词）。
     *
     * @returns 候选单词及有效片段数量列表。
     */
    private async listWanderWords(): Promise<MobileWanderWordItem[]> {
        const [stats, wordsResult] = await Promise.all([
            this.videoLearningService.getWordClipStats(),
            this.vocabularyService.getAllWords({}),
        ]);
        if (!wordsResult.success || !wordsResult.data) {
            throw new Error(wordsResult.error || '读取词库状态失败');
        }
        const masteredWords = new Set<string>();
        for (const item of wordsResult.data) {
            if (typeof item === 'object' && item !== null) {
                const candidate = item as { word?: unknown; mastered?: unknown };
                if (candidate.mastered === true && typeof candidate.word === 'string') {
                    masteredWords.add(candidate.word.trim().toLowerCase());
                }
            }
        }
        return Object.entries(stats)
            .filter(([word, stat]) => stat.activeCount > 0 && !masteredWords.has(word.trim().toLowerCase()))
            .map(([word, stat]) => ({
                word,
                clipCount: stat.activeCount,
            }));
    }

    /**
     * 切换指定单词的“已熟悉”状态。
     *
     * @param word 目标单词。
     * @param mastered 是否标记为已熟悉。
     * @returns 更新后的单词与掌握状态。
     */
    private async setWordMastered(word: string, mastered: boolean): Promise<MobileWordMasteredResult> {
        const result = await this.vocabularyService.setWordMastered({ word, mastered });
        if (!result.success || !result.data) {
            throw new Error(result.error || '更新单词熟悉状态失败');
        }
        return result.data;
    }

    /**
     * 列出词表全部单词（含学习中与已掌握状态、释义及可用片段数）。
     *
     * @returns 全部词汇条目列表。
     */
    private async listAllWords(): Promise<MobileVocabularyWordItem[]> {
        const [wordsResult, stats] = await Promise.all([
            this.vocabularyService.getAllWords({}),
            this.videoLearningService.getWordClipStats(),
        ]);
        if (!wordsResult.success || !wordsResult.data) {
            throw new Error(wordsResult.error || '读取词汇表失败');
        }
        const clipCountByWord = new Map<string, number>();
        for (const [key, stat] of Object.entries(stats)) {
            clipCountByWord.set(key.trim().toLowerCase(), stat.activeCount);
        }

        const items: MobileVocabularyWordItem[] = [];
        for (const entry of wordsResult.data) {
            if (typeof entry !== 'object' || entry === null) {
                continue;
            }
            const candidate = entry as {
                word?: unknown;
                translate?: unknown;
                mastered?: unknown;
                updated_at?: unknown;
            };
            if (typeof candidate.word !== 'string' || candidate.word.trim() === '') {
                continue;
            }
            const word = candidate.word;
            items.push({
                word,
                translate: typeof candidate.translate === 'string' ? candidate.translate : '',
                mastered: candidate.mastered === true,
                clipCount: clipCountByWord.get(word.trim().toLowerCase()) ?? 0,
                updatedAt: typeof candidate.updated_at === 'string' ? candidate.updated_at : '',
            });
        }
        return items;
    }

    /**
     * 查询指定单词的词典释义及有效学习片段列表。
     *
     * 仅返回已归档且未被标为不喜欢的片段，供手机端随机浏览与播放。
     *
     * @param word 目标基础单词。
     * @returns 单词释义与学习片段详情。
     */
    private async getWordClips(word: string): Promise<MobileWordClipsDetail> {
        const [definition, page] = await Promise.all([
            this.translateService.transWord(word),
            this.videoLearningService.search({ word, page: 1, pageSize: 100 }),
        ]);

        const clips = page.items
            .filter((item) => item.sourceType === 'oss' && !item.disliked)
            .map((item) => {
                const startSec = resolveClipThumbnailStartSec(item.clipContent);
                return {
                    key: item.key,
                    videoName: stripExtension(path.basename(item.videoName)),
                    streamUrl: `/api/vocabulary/clips/${encodeURIComponent(item.key)}/stream`,
                    thumbnailUrl: `/api/vocabulary/clips/${encodeURIComponent(item.key)}/thumb?t=${startSec}`,
                    clipContent: item.clipContent.map((line) => ({
                        index: line.index,
                        start: line.start,
                        end: line.end,
                        en: line.contentEn,
                        zh: line.contentZh,
                        isClip: line.isClip,
                    })),
                    vocabulary: item.vocabulary,
                };
            });

        return {
            word,
            definition,
            clips,
        };
    }
}
