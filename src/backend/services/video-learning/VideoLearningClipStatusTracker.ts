import type { MainLogger } from '@/backend/infrastructure/logger';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import type VideoLearningClipRepository from '@/backend/services/repositories/VideoLearningClipRepository';
import type { ClipCandidate } from '@/backend/services/VideoLearningClipAnalysis';
import type VideoLearningClipTaskQueue from '@/backend/services/VideoLearningClipTaskQueue';
import type { VideoLearningClipStatusVO } from '@/common/types/vo/VideoLearningClipStatusVO';

/**
 * 维护各字幕的学习片段状态缓存、递增序号以及向渲染进程推送的状态变更。
 */
export default class VideoLearningClipStatusTracker {
    /** 各字幕最近一次片段状态。 */
    private readonly statusCache = new Map<string, VideoLearningClipStatusVO>();
    /** 各字幕状态通知的递增序号。 */
    private readonly statusSeq = new Map<string, number>();

    public constructor(
        private readonly videoLearningClipRepository: VideoLearningClipRepository,
        private readonly clipTaskQueue: VideoLearningClipTaskQueue,
        private readonly rendererGateway: RendererGateway,
        private readonly logger: MainLogger,
    ) {}

    /**
     * 读取非分析中的已完成/排队状态缓存。
     */
    public getCachedStableStatus(srtKey: string): VideoLearningClipStatusVO | undefined {
        const cached = this.statusCache.get(srtKey);
        if (!cached || cached.status === 'analyzing') {
            return undefined;
        }
        return this.ensureSeq(srtKey, cached);
    }

    /**
     * 删除单个字幕的状态缓存。
     */
    public delete(srtKey: string): void {
        this.statusCache.delete(srtKey);
    }

    /**
     * 清空全部字幕的状态缓存。
     */
    public clear(): void {
        this.statusCache.clear();
    }

    /**
     * 为没有序列号的状态补充当前序号。
     *
     * @param srtKey 字幕缓存键。
     * @param status 当前状态。
     * @returns 带有序列号的状态。
     */
    public ensureSeq(srtKey: string, status: VideoLearningClipStatusVO): VideoLearningClipStatusVO {
        if (status.seq !== undefined) {
            return status;
        }
        const nextSeq = this.statusSeq.get(srtKey) ?? 1;
        this.statusSeq.set(srtKey, nextSeq);
        return { ...status, seq: nextSeq };
    }

    /**
     * 根据候选片段、当前任务队列和数据库记录计算指定字幕的裁切状态并通知渲染进程。
     *
     * @param videoPath 源视频绝对路径。
     * @param srtKey 字幕缓存键。
     * @param candidates 已完成分析的候选片段。
     * @returns 最新裁切状态；任务失败但仍未入库的片段会重新显示为待处理。
     */
    public async computeStatusFromCandidates(
        videoPath: string,
        srtKey: string,
        candidates: ClipCandidate[],
    ): Promise<VideoLearningClipStatusVO> {
        if (candidates.length === 0) {
            await this.notifyClipStatus(videoPath, srtKey, 'completed', 0, 0, 0, 100);
            return this.ensureSeq(srtKey, { status: 'completed' });
        }

        const candidateKeys = candidates.map((candidate) => candidate.clipKey);
        const existingKeySet = await this.videoLearningClipRepository.findExistingKeys(candidateKeys);
        const queueSnapshot = this.clipTaskQueue.getTasksBySrt(srtKey);
        const inQueueKeySet = new Set(queueSnapshot.map((task) => task.clipKey));

        let pendingCount = 0;
        let inProgressCount = 0;
        let completedCount = 0;

        for (const candidate of candidates) {
            if (inQueueKeySet.has(candidate.clipKey)) {
                inProgressCount++;
            } else if (existingKeySet.has(candidate.clipKey)) {
                completedCount++;
            } else {
                pendingCount++;
            }
        }

        let status: 'pending' | 'in_progress' | 'completed' = 'completed';
        if (inProgressCount > 0) {
            status = 'in_progress';
        } else if (pendingCount > 0) {
            status = 'pending';
        }

        this.logger.debug('clip status computed', {
            srtKey,
            status,
            pendingCount,
            inProgressCount,
            completedCount,
            candidates: candidates.length,
        });

        await this.notifyClipStatus(
            videoPath,
            srtKey,
            status,
            pendingCount || undefined,
            inProgressCount || undefined,
            completedCount || undefined,
            status === 'completed' ? 100 : undefined,
        );

        return {
            status,
            pendingCount: pendingCount || undefined,
            inProgressCount: inProgressCount || undefined,
            completedCount: completedCount || undefined,
            seq: this.statusSeq.get(srtKey),
        };
    }

    /**
     * 缓存并通知字幕的最新裁切状态。
     *
     * 状态内容没有变化时只保留缓存，不重复通知渲染进程。
     *
     * @param videoPath 视频路径。
     * @param srtKey 字幕缓存键。
     * @param status 当前状态。
     * @param pendingCount 待裁切数量。
     * @param inProgressCount 正在裁切数量。
     * @param completedCount 已完成数量。
     * @param analyzingProgress 分析进度百分比。
     */
    public async notifyClipStatus(
        videoPath: string,
        srtKey: string,
        status: 'pending' | 'in_progress' | 'completed' | 'analyzing',
        pendingCount?: number,
        inProgressCount?: number,
        completedCount?: number,
        analyzingProgress?: number,
    ): Promise<void> {
        try {
            this.logger.debug('clip status notify', {
                videoPath,
                srtKey,
                status,
                pendingCount: pendingCount ?? null,
                inProgressCount: inProgressCount ?? null,
                completedCount: completedCount ?? null,
                analyzingProgress: analyzingProgress ?? null,
            });

            let message = '';
            if (status === 'pending') {
                message = `发现 ${pendingCount ?? 0} 个需要裁切的学习片段`;
            } else if (status === 'in_progress') {
                message = `正在裁切 ${inProgressCount ?? 0} 个学习片段`;
            } else if (status === 'analyzing') {
                message = `正在分析视频内容 (${analyzingProgress ?? 0}%)`;
            } else {
                message = '所有学习片段已裁切完成';
            }

            const cachePayload: VideoLearningClipStatusVO = { status };
            if (typeof pendingCount === 'number') {
                cachePayload.pendingCount = pendingCount;
            }
            if (typeof inProgressCount === 'number') {
                cachePayload.inProgressCount = inProgressCount;
            }
            if (typeof completedCount === 'number') {
                cachePayload.completedCount = completedCount;
            }
            if (typeof analyzingProgress === 'number') {
                cachePayload.analyzingProgress = analyzingProgress;
            }

            const prev = this.statusCache.get(srtKey);
            const sameStatus =
                prev?.status === cachePayload.status &&
                prev?.pendingCount === cachePayload.pendingCount &&
                prev?.inProgressCount === cachePayload.inProgressCount &&
                prev?.completedCount === cachePayload.completedCount &&
                prev?.analyzingProgress === cachePayload.analyzingProgress;

            const nextSeq = sameStatus
                ? (prev?.seq ?? 0)
                : (this.statusSeq.get(srtKey) ?? prev?.seq ?? 0) + 1;
            this.statusSeq.set(srtKey, nextSeq);
            cachePayload.seq = nextSeq;
            this.statusCache.set(srtKey, cachePayload);

            if (!sameStatus) {
                await this.rendererGateway.call('video-learning/clip-status-update', {
                    videoPath,
                    srtKey,
                    status,
                    pendingCount,
                    inProgressCount,
                    completedCount,
                    message,
                    analyzingProgress,
                    seq: nextSeq,
                });
            }
        } catch (error) {
            this.logger.error('failed to notify clip status', { error });
        }
    }
}
