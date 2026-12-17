import path from 'node:path';
import type AiFuncService from '@/backend/services/AiFuncService';
import type WatchHistoryService from '@/backend/services/WatchHistoryService';
import type {
    MobileStartTranscriptionResult,
    MobileSubtitleLine,
    MobileTranscriptionState,
    MobileVideoTranscriptionStatus,
} from '@/common/contracts/mobile-web';
import { TranscriptTaskState } from '@/common/contracts/transcript/transcript-task';

/**
 * 手机端字幕生成适配器。
 *
 * 所有对外接口均以观看记录标识为索引，在服务端内部解析原始媒体路径并复用到
 * 桌面端的本地转录服务，避免手机端直接传入或感知本机路径。
 */
export default class MobileTranscriptionAdapter {
    private readonly watchHistoryService: WatchHistoryService;
    private readonly aiFuncService: AiFuncService;

    /**
     * 创建手机端字幕生成适配器。
     *
     * @param watchHistoryService 观看历史服务，用于通过标识定位原始媒体路径。
     * @param aiFuncService 字幕转录编排服务。
     */
    public constructor(
        watchHistoryService: WatchHistoryService,
        aiFuncService: AiFuncService,
    ) {
        this.watchHistoryService = watchHistoryService;
        this.aiFuncService = aiFuncService;
    }

    /**
     * 查询指定观看记录的字幕生成状态、进度与运行中增量字幕。
     *
     * 若调用方附带当前播放位置且任务正在运行，会同步上报给本地转录调度器，
     * 优先识别用户当前观看位置附近的分片（与桌面端动态加载体验一致）。
     *
     * @param watchId 观看记录标识。
     * @param currentPosition 可选的当前播放位置（秒）。
     * @returns 手机端字幕生成状态快照。
     */
    public async getStatus(watchId: string, currentPosition?: number): Promise<MobileVideoTranscriptionStatus> {
        const sourcePath = await this.resolveSourcePath(watchId);
        const normalizedTarget = path.resolve(sourcePath);

        if (typeof currentPosition === 'number' && Number.isFinite(currentPosition) && currentPosition >= 0) {
            await this.aiFuncService.updateTranscriptionDemand({
                filePath: sourcePath,
                currentPosition,
            });
        }

        const tasks = await this.aiFuncService.listTranscriptionTasks();
        const matched = tasks.find((task) => path.resolve(task.file) === normalizedTarget);
        const snapshot = await this.aiFuncService.getTranscriptionSnapshot({ filePath: sourcePath });
        const incrementalSubtitles: MobileSubtitleLine[] = snapshot
            ? snapshot.sentences.map((sentence) => ({
                start: sentence.adjustedStart ?? sentence.start,
                end: sentence.adjustedEnd ?? sentence.end,
                en: sentence.text,
                zh: sentence.textZH,
            }))
            : [];

        if (matched === undefined) {
            return {
                status: snapshot !== null ? 'in_progress' : 'idle',
                progress: null,
                incrementalSubtitles,
            };
        }

        const status = this.mapStatus(matched.status);
        // 重新生成时新会话先于任务表更新，不能把上次的终态和进度返回给新会话。
        if (snapshot && status !== 'init' && status !== 'in_progress') {
            return { status: 'in_progress', progress: null, incrementalSubtitles };
        }
        const currentChunk = matched.result?.currentChunk;
        const totalChunks = matched.result?.totalChunks;
        const progress = this.computeProgress(status, matched.result?.phase, currentChunk, totalChunks);

        return {
            status,
            phase: matched.result?.phase,
            currentChunk,
            totalChunks,
            progress,
            message: matched.result?.message,
            error: matched.result?.error,
            incrementalSubtitles,
        };
    }

    /**
     * 为指定观看记录触发电脑端本地字幕生成。
     *
     * @param watchId 观看记录标识。
     * @param currentPosition 可选的当前播放位置（秒），用于优先识别附近片段。
     * @returns 启动结果；若电脑端未下载模型则显式返回提示。
     */
    public async start(watchId: string, currentPosition?: number): Promise<MobileStartTranscriptionResult> {
        const sourcePath = await this.resolveSourcePath(watchId);
        // 用户重新进入播放页时接续正在生成的字幕，不重复提交同一个文件。
        if (await this.aiFuncService.getTranscriptionSnapshot({ filePath: sourcePath })) {
            return { started: true, modelMissing: false };
        }
        const outcome = await this.aiFuncService.transcript({
            filePath: sourcePath,
            currentPosition: typeof currentPosition === 'number' && Number.isFinite(currentPosition)
                ? Math.max(0, currentPosition)
                : undefined,
        });
        if (outcome === 'model_missing') {
            return {
                started: false,
                modelMissing: true,
                message: '电脑端字幕模型尚未下载，请先到电脑端“设置中心 > 服务与资源”下载字幕模型',
            };
        }
        return {
            started: true,
            modelMissing: false,
        };
    }

    /**
     * 取消指定观看记录正在排队或运行中的字幕生成任务。
     *
     * @param watchId 观看记录标识。
     * @returns 是否成功触发取消。
     */
    public async cancel(watchId: string): Promise<{ cancelled: boolean }> {
        const sourcePath = await this.resolveSourcePath(watchId);
        const cancelled = await this.aiFuncService.cancelTranscription({ filePath: sourcePath });
        return { cancelled };
    }

    /**
     * 根据观看记录标识解析原始媒体文件绝对路径。
     *
     * 转录产物需生成在原视频同级目录，因此这里使用原始路径而非修复缓存路径。
     *
     * @param watchId 观看记录标识。
     * @returns 原始媒体文件绝对路径。
     */
    private async resolveSourcePath(watchId: string): Promise<string> {
        const detail = await this.watchHistoryService.basicDetail(watchId);
        if (detail === null) {
            throw new Error(`观看记录不存在：${watchId}`);
        }
        return path.join(detail.basePath, detail.fileName);
    }

    /**
     * 将数据库任务状态映射为手机端状态枚举。
     *
     * @param status 任务状态。
     * @returns 手机端字幕生成状态。
     */
    private mapStatus(status?: TranscriptTaskState): MobileTranscriptionState {
        switch (status) {
            case TranscriptTaskState.INIT:
                return 'init';
            case TranscriptTaskState.IN_PROGRESS:
                return 'in_progress';
            case TranscriptTaskState.DONE:
                return 'done';
            case TranscriptTaskState.CANCELLED:
                return 'cancelled';
            case TranscriptTaskState.FAILED:
                return 'failed';
            default:
                // 仅加入桌面端转录列表但尚未启动的任务（status 为 undefined）视为未开始
                return 'idle';
        }
    }

    /**
     * 根据阶段与分块完成度估算百分比进度。
     *
     * @param status 当前状态。
     * @param phase 当前阶段。
     * @param currentChunk 已完成分块数。
     * @param totalChunks 总分块数。
     * @returns 0-100 的整数百分比；无法估算时返回 null。
     */
    private computeProgress(
        status: MobileTranscriptionState,
        phase?: string,
        currentChunk?: number,
        totalChunks?: number,
    ): number | null {
        if (status === 'done') {
            return 100;
        }
        if (status !== 'in_progress') {
            return null;
        }
        if (phase === 'finishing') {
            return 99;
        }
        if (typeof currentChunk === 'number' && typeof totalChunks === 'number' && totalChunks > 0) {
            return Math.min(99, Math.max(0, Math.round((currentChunk / totalChunks) * 100)));
        }
        return null;
    }
}
