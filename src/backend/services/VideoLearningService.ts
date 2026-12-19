import path from 'path';
import { inject, injectable } from 'inversify';
import TYPES from '@/backend/ioc/types';
import { getMainLogger } from '@/backend/infrastructure/logger';
import type { SimpleClipQuery } from '@/common/api/dto';
import ErrorConstants from '@/common/constants/error-constants';
import { isUserCancellation } from '@/common/utils/cancellation';
import MediaUtil from '@/common/utils/MediaUtil';
import StrUtil from '@/common/utils/str-util';
import TimeUtil from '@/common/utils/TimeUtil';
import type { ClipMeta, ClipSrtLine, OssBaseMeta } from '@/common/types/clipMeta';
import type { SrtSentence } from '@/common/types/SentenceC';
import type {
    ClipVocabularyEntry,
    PruneClipsPreviewVO,
    PruneClipsResultVO,
    SourceVideoSummaryVO,
    VideoLearningClipPage,
    VideoLearningClipVO,
} from '@/common/contracts/video-learning';
import type {
    GlobalVideoLearningClipQueueStatusVO,
    VideoLearningClipStatusVO,
} from '@/common/types/vo/VideoLearningClipStatusVO';
import type CacheService from '@/backend/services/CacheService';
import type FfmpegService from '@/backend/services/FfmpegService';
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import type { ClipOssService } from '@/backend/services/OssService';
import type VideoLearningClipRepository from '@/backend/services/repositories/VideoLearningClipRepository';
import type {
    NewVideoLearningClip,
    NewVideoLearningClipWord,
    VideoLearningClipRecord,
} from '@/backend/services/repositories/VideoLearningClipRepository';
import type VideoLearningClipWordRepository from '@/backend/services/repositories/VideoLearningClipWordRepository';
import { type WordClipStats } from '@/backend/services/repositories/VideoLearningClipWordRepository';
import type SysConfRepository from '@/backend/services/repositories/SysConfRepository';
import type SubtitleService from '@/backend/services/SubtitleService';
import type { SubtitleVocabularyAnalysisService } from '@/backend/services/SubtitleVocabularyAnalysisService';
import VideoLearningClipAnalysis, { type ClipCandidate } from '@/backend/services/VideoLearningClipAnalysis';
import VideoLearningClipTaskQueue, {
    type LearningClipTask,
    type LearningClipTaskResult,
} from '@/backend/services/VideoLearningClipTaskQueue';
import type { WordMatchService } from '@/backend/services/WordMatchService';
import AutoClipTriggerRegistry from '@/backend/services/video-learning/AutoClipTriggerRegistry';
import VideoLearningClipStatusTracker from '@/backend/services/video-learning/VideoLearningClipStatusTracker';
import {
    buildClipMetaAndRange,
    buildVocabularyEntriesFromMatchedWords,
    convertToVideoLearningClipVO,
    mapWithConcurrency,
    resolveClipCreatedAtUtc,
} from '@/backend/services/video-learning/VideoLearningClipMapper';
import {
    assertValidMaxClipsPerWord,
    selectPrunableClipKeys,
} from '@/backend/services/video-learning/VideoLearningClipPruner';
import { concurrency } from '@/backend/utils/concurrency';

/** OSS 并发读取/删除及目录大小统计的并发上限。 */
const IO_CONCURRENCY_LIMIT = 16;

/**
 * 观看触发自动剪裁的结果状态。
 */
export interface AutoClipOnWatchResult {
    /** 本次是否实际触发了自动剪裁任务。 */
    triggered: boolean;
    /** 触发或跳过的原因。 */
    reason: 'started' | 'already_triggered' | 'no_pending' | 'already_in_progress';
}

/**
 * 视频学习服务接口。
 */
export interface VideoLearningService {
    /**
     * 自动根据单词表裁切视频片段。
     *
     * @param videoPath 视频文件路径。
     * @param srtKey 字幕文件键。
     * @param srtPath 可选字幕路径。
     */
    autoClip(videoPath: string, srtKey: string, srtPath?: string): Promise<void>;

    /**
     * 删除学习片段。
     *
     * @param key 片段键。
     */
    deleteLearningClip(key: string): Promise<void>;

    /**
     * 搜索学习片段。
     *
     * @param query 查询参数。
     */
    search(query: SimpleClipQuery): Promise<VideoLearningClipPage>;

    /**
     * 为当前片段解析词汇高亮所需的词形映射。
     *
     * @param lines 当前片段字幕行。
     * @param words 片段关联的基础词列表。
     */
    resolveClipVocabulary(lines: ClipSrtLine[], words: string[]): Promise<ClipVocabularyEntry[]>;

    /**
     * 从本地存储目录重建学习片段索引。
     */
    syncFromOss(): Promise<void>;

    /**
     * 统计每个单词关联的视频片段数量及最近一次被添加视频的时间。
     */
    getWordClipStats(): Promise<Record<string, WordClipStats>>;

    /**
     * 解析已归档学习片段的视频文件绝对路径。
     *
     * @param key 片段唯一键。
     * @returns 片段视频文件绝对路径。
     */
    getClipVideoPath(key: string): Promise<string>;

    /**
     * 检测视频裁切状态。
     */
    detectClipStatus(videoPath: string, srtKey: string, srtPath?: string): Promise<VideoLearningClipStatusVO>;

    /**
     * 获取全局自动裁切队列状态。
     */
    getGlobalClipQueueStatus(): Promise<GlobalVideoLearningClipQueueStatusVO>;

    /**
     * 清空全局队列中尚未开始的自动裁切任务并中止当前运行任务。
     */
    cancelAllAutoClipTasks(): Promise<number>;

    /**
     * 设置学习片段的“不喜欢”状态。
     */
    setClipDisliked(key: string, disliked: boolean): Promise<boolean>;

    /**
     * 按来源视频聚合已添加的学习片段摘要（含磁盘空间占用），按最近添加时间倒序排列。
     */
    listSourceVideos(): Promise<SourceVideoSummaryVO[]>;

    /**
     * 按来源视频批量删除学习片段，并记录该视频不再自动剪裁。
     */
    deleteClipsByVideoName(videoName: string): Promise<number>;

    /**
     * 观看时长达标后保守地触发一次自动生词剪裁。
     */
    tryAutoClipOnWatch(videoPath: string, srtKey: string, srtPath?: string): Promise<AutoClipOnWatchResult>;

    /**
     * 预览按单卡单词上限精简多余学习片段的统计信息（不删除数据）。
     *
     * @param maxClipsPerWord 每个单词保留的最大片段数。
     */
    previewPruneClips(maxClipsPerWord: number): Promise<PruneClipsPreviewVO>;

    /**
     * 删除超出单卡单词上限的多余学习片段及磁盘文件。
     *
     * @param maxClipsPerWord 每个单词保留的最大片段数。
     */
    pruneClips(maxClipsPerWord: number): Promise<PruneClipsResultVO>;

    /**
     * 应用退出前停止裁切队列并等待正在收尾的子进程退出。
     */
    shutdown(): Promise<void>;
}

/** 视频学习流程使用的字幕缓存。 */
type SrtCache = SrtSentence;

/**
 * 编排学习片段的分析、裁切、查询和同步。
 */
@injectable()
export class VideoLearningServiceImpl implements VideoLearningService {
    private readonly logger = getMainLogger('VideoLearningServiceImpl');
    private readonly clipAnalysis: VideoLearningClipAnalysis;
    /** 最近一次访问片段分析缓存时的词表版本。 */
    private clipVocabularyRevision: number;
    private readonly clipTaskQueue: VideoLearningClipTaskQueue;
    private readonly triggerRegistry: AutoClipTriggerRegistry;
    private readonly statusTracker: VideoLearningClipStatusTracker;
    /** 已确认满足 8bit H.264 兼容编码的片段路径集合，避免重复 ffprobe。 */
    private readonly verifiedH264Clips = new Set<string>();
    /** 正在执行兼容转码的片段 Promise 映射，防止浏览器并发 Range 请求重复触发转码。 */
    private readonly transcodingH264Clips = new Map<string, Promise<string>>();

    /** 注入片段管理依赖，使用共享字幕分析结果和词表版本初始化裁切缓存。 */
    public constructor(
        @inject(TYPES.VideoLearningOssService)
        private readonly videoLearningOssService: ClipOssService,
        @inject(TYPES.CacheService)
        private readonly cacheService: CacheService,
        @inject(TYPES.StorageDirectoryProvider)
        private readonly storageDirectoryProvider: StorageDirectoryProvider,
        @inject(TYPES.FileSystemGateway)
        private readonly fileSystemGateway: FileSystemGateway,
        @inject(TYPES.FfmpegService)
        private readonly ffmpegService: FfmpegService,
        @inject(TYPES.RendererGateway)
        private readonly rendererGateway: RendererGateway,
        @inject(TYPES.WordMatchService)
        private readonly wordMatchService: WordMatchService,
        @inject(TYPES.SubtitleService)
        private readonly subtitleService: SubtitleService,
        @inject(TYPES.VideoLearningClipRepository)
        private readonly videoLearningClipRepository: VideoLearningClipRepository,
        @inject(TYPES.VideoLearningClipWordRepository)
        private readonly videoLearningClipWordRepository: VideoLearningClipWordRepository,
        @inject(TYPES.SubtitleVocabularyAnalysisService)
        subtitleVocabularyAnalysisService: SubtitleVocabularyAnalysisService,
        @inject(TYPES.SysConfRepository)
        sysConfRepository: SysConfRepository,
    ) {
        this.clipVocabularyRevision = wordMatchService.getVocabularyRevision();
        this.clipAnalysis = new VideoLearningClipAnalysis(subtitleVocabularyAnalysisService);
        this.clipTaskQueue = new VideoLearningClipTaskQueue({
            execute: (task, registerCancel) => this.addLearningClip(task, registerCancel),
            onTaskFinished: (result) => this.handleClipTaskFinished(result),
            onQueueError: (error) => {
                this.logger.error('视频学习片段队列消费异常', { error });
            },
        });
        this.triggerRegistry = new AutoClipTriggerRegistry(sysConfRepository);
        this.statusTracker = new VideoLearningClipStatusTracker(
            this.videoLearningClipRepository,
            this.clipTaskQueue,
            this.rendererGateway,
            this.logger,
        );
    }

    /**
     * 应用关闭前取消尚未执行的裁切任务并等待运行中的转码子进程结束。
     */
    public async shutdown(): Promise<void> {
        await this.clipTaskQueue.shutdown();
    }

    /**
     * 从缓存读取字幕。
     */
    private getSrtFromCache(srtKey: string): SrtCache | null {
        return (this.cacheService.get('cache:srt', srtKey) as SrtCache) ?? null;
    }

    /**
     * 将当前视频的候选片段批量加入自动裁切队列。
     *
     * @param videoPath 视频路径。
     * @param srtKey 字幕缓存键。
     * @param srtPath 可选字幕路径，用于补充加载缓存。
     */
    public async autoClip(videoPath: string, srtKey: string, srtPath?: string): Promise<void> {
        const srt = await this.ensureSrtCached(srtKey, srtPath);
        if (!srt) {
            throw new Error(ErrorConstants.CACHE_NOT_FOUND);
        }

        const candidates = await this.currentClipAnalysis().collectCandidates(srtKey, srt);
        await this.enqueueCandidates(videoPath, srtKey, srt, srtPath, candidates);
    }

    /**
     * 将已分析好的候选片段差量写入队列并启动消费。
     */
    private async enqueueCandidates(
        videoPath: string,
        srtKey: string,
        srt: SrtCache,
        srtPath: string | undefined,
        candidates: ClipCandidate[],
    ): Promise<void> {
        const resolvedSrtPath = srt.filePath || srtPath || undefined;

        if (candidates.length === 0) {
            await this.statusTracker.notifyClipStatus(videoPath, srtKey, 'completed', 0, 0, 0, 100);
            return;
        }

        const candidateKeys = candidates.map((candidate) => candidate.clipKey);
        const existingKeySet = await this.videoLearningClipRepository.findExistingKeys(candidateKeys);
        const queuedKeySet = new Set(
            this.clipTaskQueue.getTasksBySrt(srtKey).map((task) => task.clipKey),
        );

        let completedCount = 0;
        const tasks: LearningClipTask[] = [];

        for (const candidate of candidates) {
            if (existingKeySet.has(candidate.clipKey)) {
                completedCount++;
                continue;
            }
            if (queuedKeySet.has(candidate.clipKey)) {
                continue;
            }
            tasks.push({
                videoPath,
                srtKey,
                indexInSrt: candidate.indexInSrt,
                matchedWords: candidate.matchedWords,
                clipKey: candidate.clipKey,
                srtPath: resolvedSrtPath,
            });
        }

        this.clipTaskQueue.enqueue(tasks);
        const inProgressCount = this.clipTaskQueue.getTasksBySrt(srtKey).length;
        const status: 'in_progress' | 'completed' = inProgressCount > 0 ? 'in_progress' : 'completed';

        await this.statusTracker.notifyClipStatus(
            videoPath,
            srtKey,
            status,
            0,
            inProgressCount || undefined,
            completedCount || undefined,
            status === 'completed' ? 100 : undefined,
        );
        this.clipTaskQueue.start();
    }

    /**
     * 返回全局自动裁切队列的实时状态。
     */
    public async getGlobalClipQueueStatus(): Promise<GlobalVideoLearningClipQueueStatusVO> {
        const queuedCount = this.clipTaskQueue.getTaskCount();
        return {
            queuedCount,
            hasQueuedTasks: queuedCount > 0,
        };
    }

    /**
     * 清空尚未开始处理的自动裁切队列，并中止当前正在运行的裁切任务。
     */
    public async cancelAllAutoClipTasks(): Promise<number> {
        const cancelled = this.clipTaskQueue.cancelPendingTasks();
        for (const srtKey of cancelled.srtKeys) {
            this.statusTracker.delete(srtKey);
        }
        return cancelled.count;
    }

    /**
     * 读取字幕缓存，必要时通过字幕服务重新加载。
     */
    private async ensureSrtCached(srtKey: string, srtPath?: string): Promise<SrtCache | null> {
        let srt = this.getSrtFromCache(srtKey);
        if (srt) {
            return srt;
        }

        if (!srtPath) {
            return null;
        }

        try {
            await this.subtitleService.parseSrt(srtPath);
        } catch (error) {
            this.logger.error('重新解析字幕缓存失败', {
                srtKey,
                srtPath,
                error,
            });
            return null;
        }

        srt = this.getSrtFromCache(srtKey);
        return srt;
    }

    /**
     * 在单个任务结束后更新对应字幕的裁切状态。
     *
     * 用户主动取消或应用退出引起的取消仅记 info 日志，不弹错误提示；
     * 真实错误使用固定 toast id 合并，避免连续失败刷屏。
     */
    private async handleClipTaskFinished(result: LearningClipTaskResult): Promise<void> {
        const { task, error } = result;
        if (error !== undefined) {
            if (isUserCancellation(error)) {
                this.logger.info('clip task cancelled', {
                    job: `clip:${task.clipKey}`,
                    srtKey: task.srtKey,
                    videoPath: task.videoPath,
                });
            } else {
                this.logger.error('clip task failed', {
                    job: `clip:${task.clipKey}`,
                    clipKey: task.clipKey,
                    srtKey: task.srtKey,
                    videoPath: task.videoPath,
                    error,
                });
                this.notifyClipTaskFailed(error);
            }
        }

        const candidates = this.currentClipAnalysis().getCachedCandidates(task.srtKey);
        if (!candidates) {
            this.statusTracker.delete(task.srtKey);
            return;
        }
        await this.statusTracker.computeStatusFromCandidates(task.videoPath, task.srtKey, candidates);
    }

    /**
     * 通知渲染进程当前裁切任务失败，使用固定 id 避免批量失败时 toast 叠满屏幕。
     */
    private notifyClipTaskFailed(error: unknown): void {
        const reason = error instanceof Error ? error.message?.trim() : '';
        const message = reason
            ? `裁切任务失败，已跳过：${reason.length > 200 ? `${reason.slice(0, 200)}…` : reason}`
            : '裁切任务失败，已跳过';
        this.rendererGateway.fireAndForget('ui/show-toast', {
            id: 'video-learning-clip-failed',
            message,
            variant: 'error',
            duration: 5000,
        });
    }

    /**
     * 裁切媒体片段并写入存储与本地索引。
     *
     * 耗时转码阶段不占用 `video-learning-sync` 锁，仅在落盘归档与写库阶段加锁，
     * 保证重型转码不会阻塞导入、恢复或删除操作。
     *
     * @param task 待新增的片段任务。
     * @param registerCancel 取消句柄注册回调。
     */
    private async addLearningClip(
        task: LearningClipTask,
        registerCancel: (cancel: () => void) => void,
    ): Promise<void> {
        if (await this.clipInDb(task.clipKey)) {
            return;
        }

        const srt = await this.ensureSrtCached(task.srtKey, task.srtPath);
        if (!srt) {
            throw new Error(ErrorConstants.CACHE_NOT_FOUND);
        }

        const { metaData, trimStart, trimEnd } = buildClipMetaAndRange(task.videoPath, srt, task.indexInSrt);
        const key = task.clipKey;

        const isAudio = MediaUtil.isAudio(task.videoPath);
        const folder = await this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.TEMP);
        const tempName = path.join(folder, `${key}${isAudio ? '.mp3' : '.mp4'}`);
        /** 片段身份检索键，与 ffmpeg/存储日志共用同一个值。 */
        const job = `clip:${key}`;

        try {
            this.logger.info('clip trim started', { job, videoPath: task.videoPath, trimStart, trimEnd, isAudio });
            if (isAudio) {
                await this.ffmpegService.trimAudio(task.videoPath, trimStart, trimEnd, tempName, job, registerCancel);
            } else {
                await this.ffmpegService.trimVideo(task.videoPath, trimStart, trimEnd, tempName, job, registerCancel, 'compact');
            }

            await concurrency.withMutex('video-learning-sync', async () => {
                // 等待锁期间片段可能已被取消、删视频或由其他途径写入；写库前二次确认。
                if (await this.clipInDb(key)) {
                    return;
                }
                const meta = await this.videoLearningOssService.putClip(key, tempName, metaData);
                await this.addToDb(meta);
                this.logger.info('clip ready', { job, clipFile: meta.clip_file });
            });
        } finally {
            await this.fileSystemGateway.removeFileIfExists(tempName);
        }
    }

    /**
     * 删除单个片段的本地索引（含单词关联）和磁盘文件。
     */
    public async deleteLearningClip(key: string): Promise<void> {
        await concurrency.withMutex('video-learning-sync', async () => {
            await this.videoLearningClipRepository.deleteClipWithWords(key);
            await this.videoLearningOssService.delete(key);
            this.statusTracker.clear();
        });
    }

    /**
     * 更新片段的“不喜欢”标记；不喜欢片段在列表中沉底且不参与随机推荐。
     */
    public async setClipDisliked(key: string, disliked: boolean): Promise<boolean> {
        return await this.videoLearningClipRepository.setDisliked(key, Boolean(disliked));
    }

    /**
     * 列出所有来源视频及其生成片段、命中生词与实际磁盘占用摘要（按最近添加倒序）。
     */
    public async listSourceVideos(): Promise<SourceVideoSummaryVO[]> {
        const [rows, keysByVideo, wordVideoBasePath] = await Promise.all([
            this.videoLearningClipRepository.listSourceVideos(),
            this.videoLearningClipRepository.listClipKeysByVideoNames(),
            this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.WORD_VIDEO),
        ]);

        if (rows.length === 0) {
            return [];
        }

        return await mapWithConcurrency(rows, IO_CONCURRENCY_LIMIT, async (row) => {
            const clipKeys = keysByVideo.get(row.videoName) ?? [];
            const clipSizes = await mapWithConcurrency(clipKeys, IO_CONCURRENCY_LIMIT, async (key) => {
                try {
                    return await this.fileSystemGateway.getDirectorySizeIfExists(path.join(wordVideoBasePath, key));
                } catch {
                    return 0;
                }
            });
            const totalBytes = clipSizes.reduce((sum, size) => sum + size, 0);
            return {
                ...row,
                totalBytes,
            };
        });
    }

    /**
     * 批量删除指定来源视频的全部学习片段及磁盘文件，并标记该视频不再自动触发剪裁。
     */
    public async deleteClipsByVideoName(videoName: string): Promise<number> {
        const cancelled = this.clipTaskQueue.cancelTasksByVideoPath(videoName);
        for (const srtKey of cancelled.srtKeys) {
            this.statusTracker.delete(srtKey);
        }

        const deletedKeys = await concurrency.withMutex('video-learning-sync', async () => {
            const keys = await this.videoLearningClipRepository.deleteByVideoName(videoName);
            if (keys.length === 0) {
                return [];
            }

            await mapWithConcurrency(keys, IO_CONCURRENCY_LIMIT, async (key) => {
                try {
                    await this.videoLearningOssService.delete(key);
                } catch (error) {
                    this.logger.error('批量删除远端片段文件失败', { key, videoName, error });
                }
            });
            this.statusTracker.clear();
            return keys;
        });

        const pathToken = this.triggerRegistry.buildVideoPathToken(videoName);
        if (pathToken) {
            await this.triggerRegistry.recordTokens([pathToken]);
        }

        return deletedKeys.length;
    }

    /**
     * 统计多个片段目录当前占用的总磁盘字节数。
     */
    private async measureClipDirectoriesBytes(keys: string[]): Promise<number> {
        if (keys.length === 0) {
            return 0;
        }
        const wordVideoBasePath = await this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.WORD_VIDEO);
        const sizes = await mapWithConcurrency(keys, IO_CONCURRENCY_LIMIT, async (key) => {
            try {
                return await this.fileSystemGateway.getDirectorySizeIfExists(path.join(wordVideoBasePath, key));
            } catch {
                return 0;
            }
        });
        return sizes.reduce((sum, size) => sum + size, 0);
    }

    /**
     * 预览按每个单词保留上限清理多余片段的可回收统计，不实际删除任何数据。
     *
     * @param maxClipsPerWord 每个单词保留的最大片段数。
     * @returns 可清理片段数量、涉及词数及预计可释放字节数。
     */
    public async previewPruneClips(maxClipsPerWord: number): Promise<PruneClipsPreviewVO> {
        const limit = assertValidMaxClipsPerWord(maxClipsPerWord);
        const [clips, links] = await Promise.all([
            this.videoLearningClipRepository.listAllForPruning(),
            this.videoLearningClipWordRepository.listAllClipWordLinks(),
        ]);

        const { removableKeys, affectedWordCount } = selectPrunableClipKeys(clips, links, limit);
        const reclaimableBytes = await this.measureClipDirectoriesBytes(removableKeys);

        return {
            maxClipsPerWord: limit,
            totalClipCount: clips.length,
            removableClipCount: removableKeys.length,
            affectedWordCount,
            reclaimableBytes,
        };
    }

    /**
     * 在同步互斥锁内安全清理超出每个单词保留上限的多余学习片段及磁盘目录。
     *
     * @param maxClipsPerWord 每个单词保留的最大片段数。
     * @returns 实际删除片段数与释放字节数。
     */
    public async pruneClips(maxClipsPerWord: number): Promise<PruneClipsResultVO> {
        const limit = assertValidMaxClipsPerWord(maxClipsPerWord);

        return await concurrency.withMutex('video-learning-sync', async () => {
            const [clips, links] = await Promise.all([
                this.videoLearningClipRepository.listAllForPruning(),
                this.videoLearningClipWordRepository.listAllClipWordLinks(),
            ]);

            const { removableKeys } = selectPrunableClipKeys(clips, links, limit);
            if (removableKeys.length === 0) {
                return {
                    maxClipsPerWord: limit,
                    deletedClipCount: 0,
                    freedBytes: 0,
                };
            }

            const freedBytes = await this.measureClipDirectoriesBytes(removableKeys);
            const deletedClipCount = await this.videoLearningClipRepository.deleteByKeys(removableKeys);

            await mapWithConcurrency(removableKeys, IO_CONCURRENCY_LIMIT, async (key) => {
                try {
                    await this.videoLearningOssService.delete(key);
                } catch (error) {
                    this.logger.error('清理多余片段磁盘目录失败', { key, error });
                }
            });
            this.statusTracker.clear();

            this.logger.info('pruned redundant word clips', {
                maxClipsPerWord: limit,
                deletedClipCount,
                freedBytes,
            });

            return {
                maxClipsPerWord: limit,
                deletedClipCount,
                freedBytes,
            };
        });
    }

    /**
     * 当真实观看时长达到阈值时，保守地为视频触发一次自动生词剪裁。
     */
    public async tryAutoClipOnWatch(
        videoPath: string,
        srtKey: string,
        srtPath?: string,
    ): Promise<AutoClipOnWatchResult> {
        if (this.clipTaskQueue.getTasksBySrt(srtKey).length > 0) {
            return { triggered: false, reason: 'already_in_progress' };
        }

        const tokensToCheck = this.triggerRegistry.buildVideoTokens(videoPath, srtKey);
        let loadedSrt: SrtCache | null = null;
        let loadedCandidates: ClipCandidate[] = [];

        const claimOutcome = await this.triggerRegistry.tryClaim(tokensToCheck, async () => {
            if (this.clipTaskQueue.getTasksBySrt(srtKey).length > 0) {
                return false;
            }
            const srt = await this.ensureSrtCached(srtKey, srtPath);
            if (!srt) {
                return false;
            }
            const candidates = await this.currentClipAnalysis().collectCandidates(srtKey, srt);
            if (candidates.length === 0) {
                return false;
            }
            const existingKeySet = await this.videoLearningClipRepository.findExistingKeys(
                candidates.map((candidate) => candidate.clipKey),
            );
            const hasPending = candidates.some((candidate) => !existingKeySet.has(candidate.clipKey));
            if (!hasPending) {
                return false;
            }
            loadedSrt = srt;
            loadedCandidates = candidates;
            return true;
        });

        if (claimOutcome === 'already_triggered') {
            return { triggered: false, reason: 'already_triggered' };
        }
        if (claimOutcome === 'skipped' || !loadedSrt) {
            return {
                triggered: false,
                reason: this.clipTaskQueue.getTasksBySrt(srtKey).length > 0
                    ? 'already_in_progress'
                    : 'no_pending',
            };
        }

        await this.enqueueCandidates(videoPath, srtKey, loadedSrt, srtPath, loadedCandidates);
        return { triggered: true, reason: 'started' };
    }

    /**
     * 基于片段字幕与基础词列表，生成播放器高亮所需的词形映射。
     *
     * 使用 `includeMastered: true` 确保已掌握标签页中的例句同样能高亮变体词形。
     */
    private async buildVocabularyEntriesFromLines(
        lines: ClipSrtLine[] | undefined | null,
        baseWords: string[],
    ): Promise<ClipVocabularyEntry[]> {
        if (!lines || lines.length === 0) {
            return [];
        }

        const normalizedBaseWords = Array.from(
            new Set(
                baseWords
                    .map((word) => (typeof word === 'string' ? word.toLowerCase().trim() : ''))
                    .filter((word): word is string => Boolean(word)),
            ),
        );

        if (normalizedBaseWords.length === 0) {
            return [];
        }

        const baseSet = new Set(normalizedBaseWords);
        const englishLines = lines
            .map((line) => line.contentEn || '')
            .filter((line) => typeof line === 'string' && line.trim().length > 0);

        if (englishLines.length === 0) {
            return normalizedBaseWords.map((word) => ({
                word,
                matchedForms: [word],
            }));
        }

        const matchResults = await this.wordMatchService.matchWordsInTexts(englishLines, { includeMastered: true });
        const entryMap = new Map<string, Set<string>>();

        matchResults.forEach((matches) => {
            matches.forEach((match) => {
                const word = match.lemma;
                if (!word || !baseSet.has(word)) {
                    return;
                }
                const matchedForm = match.original.toLowerCase();
                if (!entryMap.has(word)) {
                    entryMap.set(word, new Set<string>());
                }
                if (matchedForm) {
                    entryMap.get(word)!.add(matchedForm);
                }
            });
        });

        baseSet.forEach((word) => {
            if (!entryMap.has(word)) {
                entryMap.set(word, new Set([word]));
            }
        });

        return Array.from(entryMap.entries()).map(([word, matchedForms]) => ({
            word,
            matchedForms: Array.from(matchedForms),
        }));
    }

    /**
     * 为单个片段生成词汇高亮映射。
     */
    public async resolveClipVocabulary(lines: ClipSrtLine[], words: string[]): Promise<ClipVocabularyEntry[]> {
        return await this.buildVocabularyEntriesFromLines(lines, words);
    }

    /**
     * 分页查询已完成和正在裁切的学习片段。
     *
     * 正在裁切的任务排在已完成片段之前，并与数据库结果共用分页区间。
     */
    public async search({ word, page, pageSize }: SimpleClipQuery): Promise<VideoLearningClipPage> {
        const normalizedPageSize = Math.min(Math.max(pageSize ?? 12, 1), 100);
        const normalizedPage = Math.max(page ?? 1, 1);
        const offset = (normalizedPage - 1) * normalizedPageSize;
        const searchWord = StrUtil.isNotBlank(word) ? word.trim().toLowerCase() : '';

        const dbTotal = await this.videoLearningClipRepository.count(
            searchWord ? { word: searchWord } : {},
        );

        const inProgressTasks = this.clipTaskQueue.getTasks().filter((task) => {
            if (!searchWord) {
                return true;
            }
            return task.matchedWords.some((matched) => matched.toLowerCase() === searchWord);
        });

        const start = offset;
        const end = offset + normalizedPageSize;
        const inProgressCount = inProgressTasks.length;

        const paginatedInProgress: VideoLearningClipVO[] = [];
        if (start < inProgressCount) {
            const inProgressEnd = Math.min(end, inProgressCount);
            const pageTasks = inProgressTasks.slice(start, inProgressEnd);

            for (const task of pageTasks) {
                try {
                    const srt = await this.ensureSrtCached(task.srtKey, task.srtPath);
                    if (!srt) {
                        continue;
                    }

                    const { metaData, trimStart } = buildClipMetaAndRange(task.videoPath, srt, task.indexInSrt);
                    const clipEntry = {
                        ...metaData,
                        key: task.clipKey,
                        sourceType: 'local' as const,
                        version: 1,
                        clip_file: task.videoPath,
                        thumbnail_file: '',
                        baseDir: '',
                        clipBeginAt: trimStart,
                    } as OssBaseMeta & ClipMeta & { sourceType: 'local'; clipBeginAt: number };

                    const vocabulary = buildVocabularyEntriesFromMatchedWords(task.matchedWords);
                    paginatedInProgress.push(convertToVideoLearningClipVO(clipEntry, vocabulary));
                } catch (error) {
                    this.logger.error('failed to process in-progress task', { error });
                }
            }
        }

        const dbOffset = Math.max(0, start - inProgressCount);
        const dbLimit = Math.max(0, end - Math.max(start, inProgressCount));

        let completedVOs: VideoLearningClipVO[] = [];
        if (dbLimit > 0) {
            const lines: VideoLearningClipRecord[] = await this.videoLearningClipRepository.listPage({
                word: searchWord || undefined,
                offset: dbOffset,
                limit: dbLimit,
            });

            if (lines.length > 0) {
                const dislikedByKey = new Map(lines.map((line) => [line.key, Boolean(line.disliked)]));
                const ossMetas = await mapWithConcurrency(
                    lines,
                    IO_CONCURRENCY_LIMIT,
                    async (line) => {
                        try {
                            return await this.videoLearningOssService.get(line.key);
                        } catch (error) {
                            this.logger.error('读取片段元数据失败，已跳过', { key: line.key, error });
                            return null;
                        }
                    },
                );
                const completedClips = ossMetas.filter((m): m is OssBaseMeta & ClipMeta => m !== null);
                const wordMap = await this.videoLearningClipWordRepository.getWordsMapByClipKeys(
                    completedClips.map((clip) => clip.key),
                );
                completedVOs = completedClips.map((clip) => {
                    const vocabulary = buildVocabularyEntriesFromMatchedWords(wordMap.get(clip.key) ?? []);
                    return convertToVideoLearningClipVO(
                        { ...clip, sourceType: 'oss' as const },
                        vocabulary,
                        dislikedByKey.get(clip.key) ?? false,
                    );
                });
            }
        }

        return {
            items: [...paginatedInProgress, ...completedVOs],
            total: inProgressCount + dbTotal,
            page: normalizedPage,
            pageSize: normalizedPageSize,
        };
    }

    /**
     * 将已归档片段元数据及其命中单词写入本地数据库（含已掌握词以保留统计关联）。
     */
    private async addToDb(metaData: ClipMeta & OssBaseMeta): Promise<void> {
        const srtLines = metaData.clip_content ?? [];
        const srtContext = srtLines.filter((e) => !e.isClip).map((e) => e.contentEn).join('\n');
        const srtClip = srtLines.filter((e) => e.isClip).map((e) => e.contentEn).join('\n');
        const createdAtUtc = resolveClipCreatedAtUtc(metaData.created_at);
        const nowUtc = TimeUtil.timeUtc();

        const clip: NewVideoLearningClip = {
            key: metaData.key,
            video_name: metaData.video_name,
            srt_clip: srtClip,
            srt_context: srtContext,
            created_at: createdAtUtc,
            updated_at: nowUtc,
        };

        const wordRelations: NewVideoLearningClipWord[] = [];
        if (StrUtil.isNotBlank(srtClip)) {
            const matches = await this.wordMatchService.matchWordsInText(srtClip, { includeMastered: true });
            const uniqueWords = Array.from(
                new Set(
                    matches
                        .map((m) => m.lemma)
                        .filter(Boolean),
                ),
            );

            for (const word of uniqueWords) {
                wordRelations.push({
                    clip_key: metaData.key,
                    word,
                    created_at: createdAtUtc,
                    updated_at: nowUtc,
                });
            }
        }
        await this.videoLearningClipRepository.saveClipWithWords(clip, wordRelations);
    }

    /**
     * 检查片段是否已写入本地数据库。
     */
    private async clipInDb(key: string): Promise<boolean> {
        return await this.videoLearningClipRepository.exists(key);
    }

    /**
     * 使用本地存储目录中的片段完整重建本地索引。
     *
     * 行为说明：
     * - 保留 metadata.json 中的原始 `created_at` 与数据库既有的 `disliked` 状态；
     * - 使用 `includeMastered: true` 匹配词表，避免已掌握单词在同步后丢失片段关联；
     * - 与写库/删除操作共用互斥锁，并发读取磁盘元数据并跳过损坏条目。
     */
    public async syncFromOss(): Promise<void> {
        await this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.WORD_VIDEO);
        await concurrency.withMutex('video-learning-sync', async () => {
            const dislikedKeys = await this.videoLearningClipRepository.findAllDislikedKeys();
            const keys = await this.videoLearningOssService.list();
            const fetchedClips = await mapWithConcurrency(
                keys,
                IO_CONCURRENCY_LIMIT,
                async (key) => {
                    try {
                        return await this.videoLearningOssService.get(key);
                    } catch (error) {
                        this.logger.error('同步片段时读取元数据失败，已跳过', { key, error });
                        return null;
                    }
                },
            );

            const clips: NewVideoLearningClip[] = [];
            const wordRelations: NewVideoLearningClipWord[] = [];
            const nowUtc = TimeUtil.timeUtc();

            for (const clip of fetchedClips) {
                if (!clip) {
                    continue;
                }
                const srtLines = clip.clip_content ?? [];
                const srtContext = srtLines.filter((e) => !e.isClip).map((e) => e.contentEn).join('\n');
                const srtClip = srtLines.filter((e) => e.isClip).map((e) => e.contentEn).join('\n');
                const createdAtUtc = resolveClipCreatedAtUtc(clip.created_at);

                clips.push({
                    key: clip.key,
                    video_name: clip.video_name,
                    srt_clip: srtClip,
                    srt_context: srtContext,
                    disliked: dislikedKeys.has(clip.key),
                    created_at: createdAtUtc,
                    updated_at: nowUtc,
                });

                if (StrUtil.isNotBlank(srtClip)) {
                    const matches = await this.wordMatchService.matchWordsInText(srtClip, { includeMastered: true });
                    const uniqueWords = Array.from(
                        new Set(
                            matches
                                .map((m) => m.lemma)
                                .filter(Boolean),
                        ),
                    );
                    for (const word of uniqueWords) {
                        wordRelations.push({
                            clip_key: clip.key,
                            word,
                            created_at: createdAtUtc,
                            updated_at: nowUtc,
                        });
                    }
                }
            }
            await this.videoLearningClipRepository.replaceAll(clips, wordRelations);
            this.statusTracker.clear();
        });
    }

    /**
     * 统计每个单词关联的学习片段数量与最近一次被添加视频的时间。
     */
    public async getWordClipStats(): Promise<Record<string, WordClipStats>> {
        return await this.videoLearningClipWordRepository.statsGroupedByWord();
    }

    /** {@inheritDoc VideoLearningService.getClipVideoPath} */
    public async getClipVideoPath(key: string): Promise<string> {
        const clip = await this.videoLearningOssService.get(key);
        if (!clip || StrUtil.isBlank(clip.clip_file) || StrUtil.isBlank(clip.baseDir)) {
            throw new Error(`学习片段不存在或文件缺失：${key}`);
        }
        const clipPath = path.join(clip.baseDir, clip.clip_file);
        return await this.ensureClipH264Compatible(key, clipPath);
    }

    /**
     * 确保 MP4 学习片段为 iOS Safari / 全平台兼容的 8bit H.264 编码；
     * 若检测到历史存量片段为 HEVC（libx265）等非 H.264 编码，自动转码为 8bit H.264 + AAC 并原地替换原文件。
     *
     * @param key 片段唯一键。
     * @param clipPath 片段文件绝对路径。
     * @returns 兼容编码就绪后的原文件路径。
     */
    private async ensureClipH264Compatible(key: string, clipPath: string): Promise<string> {
        if (path.extname(clipPath).toLowerCase() !== '.mp4' || this.verifiedH264Clips.has(clipPath)) {
            return clipPath;
        }
        const inFlight = this.transcodingH264Clips.get(clipPath);
        if (inFlight) {
            return await inFlight;
        }

        const task = (async (): Promise<string> => {
            const info = await this.ffmpegService.getVideoInfo(clipPath);
            const codec = info.videoCodec?.trim().toLowerCase() ?? '';
            const pixFmt = info.videoPixFmt?.trim().toLowerCase() ?? '';
            const is8BitH264 = codec === 'h264' && !pixFmt.includes('10');

            // 已是 8bit H.264、纯音频或无有效时长时直接放行并缓存，不再重复探测。
            if (!codec || is8BitH264 || !Number.isFinite(info.duration) || info.duration <= 0) {
                this.verifiedH264Clips.add(clipPath);
                return clipPath;
            }

            const tmpPath = path.join(
                path.dirname(clipPath),
                `.${path.basename(clipPath)}.h264.tmp.mp4`,
            );
            const job = `clip-h264:${key}`;
            this.logger.info('transcoding legacy clip to h264', { job, clipPath, codec, pixFmt });
            try {
                await this.ffmpegService.trimVideo(
                    clipPath,
                    0,
                    info.duration,
                    tmpPath,
                    job,
                    undefined,
                    'compact',
                );
                await this.fileSystemGateway.moveFile(tmpPath, clipPath);
                this.verifiedH264Clips.add(clipPath);
                this.logger.info('legacy clip replaced with h264', { job, clipPath });
                return clipPath;
            } catch (error) {
                await this.fileSystemGateway.removeFileIfExists(tmpPath).catch(() => {});
                this.logger.warn('failed to transcode legacy clip to h264', {
                    job,
                    clipPath,
                    error: error instanceof Error ? error.message : String(error),
                });
                throw error;
            }
        })();

        this.transcodingH264Clips.set(clipPath, task);
        try {
            return await task;
        } finally {
            this.transcodingH264Clips.delete(clipPath);
        }
    }

    /** 使用片段候选或状态前检查词表版本，保留与词表无关的队列和通知序号。 */
    private currentClipAnalysis(): VideoLearningClipAnalysis {
        const revision = this.wordMatchService.getVocabularyRevision();
        if (revision !== this.clipVocabularyRevision) {
            this.clipAnalysis.clear();
            this.statusTracker.clear();
            this.clipVocabularyRevision = revision;
        }
        return this.clipAnalysis;
    }

    /**
     * 检测并返回指定字幕的学习片段状态。
     */
    public async detectClipStatus(
        videoPath: string,
        srtKey: string,
        srtPath?: string,
    ): Promise<VideoLearningClipStatusVO> {
        const srt = await this.ensureSrtCached(srtKey, srtPath);
        if (!srt) {
            throw new Error(ErrorConstants.CACHE_NOT_FOUND);
        }

        const analysis = this.currentClipAnalysis();
        const cachedStatus = this.statusTracker.getCachedStableStatus(srtKey);
        if (cachedStatus) {
            return cachedStatus;
        }

        const cachedCandidates = analysis.getCachedCandidates(srtKey);
        if (cachedCandidates) {
            return await this.statusTracker.computeStatusFromCandidates(videoPath, srtKey, cachedCandidates);
        }

        const cachedProgress = analysis.getCachedProgress(srtKey);
        if (cachedProgress === 100) {
            const candidates = await analysis.collectCandidates(srtKey, srt);
            return await this.statusTracker.computeStatusFromCandidates(videoPath, srtKey, candidates);
        }

        if (!analysis.isRunning(srtKey)) {
            void analysis.collectCandidates(
                srtKey,
                srt,
                async (analysisProgress) => {
                    await this.statusTracker.notifyClipStatus(
                        videoPath,
                        srtKey,
                        'analyzing',
                        undefined,
                        undefined,
                        undefined,
                        analysisProgress,
                    );
                },
            )
                .then(async (candidates) => {
                    await this.statusTracker.computeStatusFromCandidates(videoPath, srtKey, candidates);
                })
                .catch((error) => {
                    this.logger.error('重新拉起字幕生词分析失败', { srtKey, error });
                });
        }

        const progress = analysis.getProgress(srtKey)
            ?? cachedProgress
            ?? 0;
        await this.statusTracker.notifyClipStatus(videoPath, srtKey, 'analyzing', undefined, undefined, undefined, progress);
        return this.statusTracker.ensureSeq(srtKey, { status: 'analyzing', analyzingProgress: progress });
    }
}
