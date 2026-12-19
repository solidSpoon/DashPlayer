import { inject, injectable } from 'inversify';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import TYPES from '@/backend/ioc/types';
import * as path from 'path';
import type FfmpegService from '@/backend/services/FfmpegService';
import { getMainLogger } from '@/backend/infrastructure/logger';
import objectHash from 'object-hash';
import { serializeSrt } from '@/common/utils/subtitle';
import type SpeechRecognitionGateway from '@/backend/services/gateways/media/SpeechRecognitionGateway';
import type { SpeechRecognitionToken } from '@/backend/services/gateways/media/SpeechRecognitionGateway';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';
import EnglishSubtitleSegmenter from './EnglishSubtitleSegmenter';
import { concurrency } from '@/backend/utils/concurrency';
import {
    type TranscriptTask,
    type TranscriptTaskResult,
    TranscriptTaskState,
} from '@/common/contracts/transcript/transcript-task';
import type TranscriptionTaskRepository from '@/backend/services/repositories/TranscriptionTaskRepository';
import type SubtitleService from '@/backend/services/SubtitleService';
import type SettingService from '@/backend/services/SettingService';
import type { Sentence } from '@/common/types/SentenceC';
import { CancelByUserError } from '@/backend/utils/errors/errors';
import { pickNextBatchIndices, planSilenceAlignedChunks } from './AudioChunkPlanner';
import { TranscriptionBatchRunner } from './TranscriptionBatchRunner';
import { IncrementalSubtitles } from './IncrementalSubtitles';

/**
 * 本地转录任务的持久化、排队、执行与取消契约。
 */
export interface TranscriptionService {
    /**
     * 查询持久化的转录任务列表。
     *
     * @returns 按入队顺序排列的转录任务。
     */
    listTasks(): Promise<TranscriptTask[]>;

    /**
     * 将文件加入转录列表；同一路径只保留一条任务。
     *
     * @param filePath 待转录媒体的绝对路径。
     * @returns 新建或已存在的任务。
     */
    enqueue(filePath: string): Promise<TranscriptTask>;

    /**
     * 从转录列表删除未执行中的任务。
     *
     * @param filePath 待删除媒体的绝对路径。
     */
    remove(filePath: string): Promise<void>;

    /**
     * 清空所有未在执行中的转录任务，保留正在排队或处理的任务。
     */
    clearInactive(): Promise<void>;

    /**
     * 将应用重启前未完成的任务标记为中断。
     */
    recoverInterruptedTasks(): Promise<void>;

    /**
     * 写入任务状态并通知 renderer。
     *
     * @param filePath 任务文件路径。
     * @param status 目标状态。
     * @param result 状态说明。
     */
    updateTask(filePath: string, status: TranscriptTaskState, result: TranscriptTaskResult): Promise<void>;

    /**
     * 启动文件转录并串行执行，直到完成、取消或失败。
     *
     * @param filePath 音视频文件绝对路径。
     * @param currentPosition 可选的当前播放位置（秒），用于优先识别附近分片。
     */
    transcribe(filePath: string, currentPosition?: number): Promise<void>;

    /**
     * 更新播放位置需求，用于调整尚未开始的识别分片优先级。
     *
     * @param filePath 媒体绝对路径。
     * @param currentPosition 当前播放位置（秒）。
     */
    updateDemand(filePath: string, currentPosition: number): void;

    /**
     * 返回进行中转录会话的增量字幕快照，供播放器重新挂载时恢复。
     *
     * @param filePath 媒体绝对路径。
     * @returns 当前增量字幕快照；无活跃会话时返回 null。
     */
    getSessionSnapshot(filePath: string): { sessionId: string; sentences: Sentence[] } | null;

    /**
     * 取消排队中或正在执行中的转录任务。
     *
     * @param filePath 目标文件路径。
     * @returns 找到并触发取消时返回 true。
     */
    cancel(filePath: string): boolean;
}

/** 排队或执行中的单条转录任务上下文，仅存活于当前主进程生命周期。 */
interface ActiveTranscriptionTask {
    /** 正式字幕写入后撤回增量快照。 */
    incremental: IncrementalSubtitles | null;
    /** 取消信号控制器。 */
    abortController: AbortController;
    /** 任务创建时间戳（毫秒），用于向前端展示累计耗时。 */
    startedAt: number;
    /** 播放器上报的最新播放位置（秒）。 */
    currentPosition: number;
}

/**
 * 生成转录任务的日志检索键。
 *
 * @param filePath 归一化后的媒体绝对路径。
 * @returns `transcription:<filePath>` 形式的 job 值。
 */
function transcriptionJob(filePath: string): string {
    return `transcription:${filePath}`;
}

/**
 * 使用后端数据库维护转录列表，并通过并发内核串行执行本地识别任务。
 */
@injectable()
export class LocalTranscriptionServiceImpl implements TranscriptionService {
    /** 排队中或运行中的转录任务索引，按归一化路径键入。 */
    private readonly tasks = new Map<string, ActiveTranscriptionTask>();

    /** 当前正在持有识别互斥锁执行的文件路径。 */
    private activeFilePath: string | null = null;

    private readonly logger = getMainLogger('LocalTranscriptionService');

    private readonly subtitleSegmenter = new EnglishSubtitleSegmenter();

    private readonly batchRunner: TranscriptionBatchRunner;

    /** 通过网关接入媒体、存储和推送能力，批次执行器只依赖识别所需的子集。 */
    constructor(
        @inject(TYPES.FfmpegService) private ffmpegService: FfmpegService,
        @inject(TYPES.RendererGateway) private rendererGateway: RendererGateway,
        @inject(TYPES.SpeechRecognitionGateway) private speechRecognitionGateway: SpeechRecognitionGateway,
        @inject(TYPES.StorageDirectoryProvider) private storageDirectoryProvider: StorageDirectoryProvider,
        @inject(TYPES.FileSystemGateway) private fileSystemGateway: FileSystemGateway,
        @inject(TYPES.TranscriptionTaskRepository) private transcriptionTaskRepository: TranscriptionTaskRepository,
        @inject(TYPES.SubtitleService) private subtitleService: SubtitleService,
        @inject(TYPES.SettingService) private settingService: SettingService,
    ) {
        this.batchRunner = new TranscriptionBatchRunner(ffmpegService, speechRecognitionGateway, this.subtitleSegmenter);
    }

    /**
     * 校验并归一化媒体绝对路径，确保数据库唯一索引和内存队列使用同一键。
     *
     * @param filePath 调用方传入的媒体路径。
     * @returns 归一化后的绝对路径。
     */
    private normalizeFilePath(filePath: string): string {
        if (!path.isAbsolute(filePath)) {
            throw new Error(`转录文件路径必须是绝对路径: ${filePath}`);
        }
        return path.normalize(filePath);
    }

    /**
     * 持久化任务状态并向渲染进程广播，处理中附带累计耗时秒数。
     *
     * @param filePath 被转录的媒体路径。
     * @param status 任务状态。
     * @param progress 整体进度百分比。
     * @param result 可选的阶段、错误或字幕路径。
     */
    private async sendProgress(
        filePath: string,
        status: TranscriptTaskState,
        progress: number,
        result?: TranscriptTaskResult,
    ): Promise<void> {
        const finalResult: TranscriptTaskResult = { ...result };
        if (status === TranscriptTaskState.INIT) {
            finalResult.phase ??= 'preparing';
            finalResult.message ??= '预处理中';
        } else if (status === TranscriptTaskState.IN_PROGRESS) {
            const startedAt = this.tasks.get(filePath)?.startedAt;
            const elapsedSeconds = startedAt === undefined ? 0 : Math.floor((Date.now() - startedAt) / 1000);
            if (finalResult.phase === 'preparing') {
                finalResult.message = `预处理中（${elapsedSeconds}秒）`;
            } else if (finalResult.phase === 'finishing') {
                finalResult.message = `整理字幕中（${elapsedSeconds}秒）`;
            } else {
                finalResult.phase = 'generating';
                finalResult.message = `${progress}%（${elapsedSeconds}秒）`;
            }
        }

        await this.transcriptionTaskRepository.updateByFilePath(filePath, {
            status,
            result: finalResult,
        });
        this.rendererGateway.fireAndForget('transcript/batch-result', {
            updates: [{
                filePath,
                taskId: 0,
                status,
                result: finalResult,
            }],
        });
    }

    /**
     * 查询后端持久化的转录任务列表。
     *
     * @returns 当前全部转录任务。
     */
    public listTasks(): Promise<TranscriptTask[]> {
        return this.transcriptionTaskRepository.list();
    }

    /**
     * 将视频加入后端转录列表，并由数据库唯一索引执行去重。
     *
     * @param filePath 待转录媒体的绝对路径。
     * @returns 新建或已存在的转录任务。
     */
    public async enqueue(filePath: string): Promise<TranscriptTask> {
        const normalizedFilePath = this.normalizeFilePath(filePath);
        return this.transcriptionTaskRepository.createIfAbsent({ filePath: normalizedFilePath });
    }

    /**
     * 删除未进入执行阶段的转录任务。
     *
     * @param filePath 待删除媒体的绝对路径。
     * @throws 任务正在排队或执行时抛出，要求调用方先取消任务。
     */
    public async remove(filePath: string): Promise<void> {
        const normalizedFilePath = this.normalizeFilePath(filePath);
        if (this.tasks.has(normalizedFilePath)) {
            throw new Error(`转录任务正在执行，不能删除: ${normalizedFilePath}`);
        }
        await this.transcriptionTaskRepository.deleteByFilePath(normalizedFilePath);
    }

    /**
     * 批量删除所有未在内存队列中执行的转录任务，保留活动任务。
     */
    public async clearInactive(): Promise<void> {
        const activePaths = Array.from(this.tasks.keys());
        await this.transcriptionTaskRepository.deleteNotInFilePaths(activePaths);
    }

    /**
     * 清理应用重启前遗留的未完成任务状态。
     */
    public recoverInterruptedTasks(): Promise<void> {
        return this.transcriptionTaskRepository.markActiveAsInterrupted();
    }

    /**
     * 写入转录任务状态并向 renderer 推送最新状态。
     *
     * @param filePath 任务文件路径。
     * @param status 目标状态。
     * @param result 状态说明。
     */
    public updateTask(
        filePath: string,
        status: TranscriptTaskState,
        result: TranscriptTaskResult,
    ): Promise<void> {
        return this.sendProgress(this.normalizeFilePath(filePath), status, 0, result);
    }

    /**
     * 将文件加入本地转录队列，同一时间只处理一个文件。
     *
     * @param filePath 待转录媒体的绝对路径。
     * @param currentPosition 当前播放位置（秒）。
     */
    public async transcribe(filePath: string, currentPosition = 0): Promise<void> {
        const normalizedFilePath = this.normalizeFilePath(filePath);
        if (this.tasks.has(normalizedFilePath)) {
            throw new Error('File already in queue or processing');
        }

        const controller = new AbortController();
        const task: ActiveTranscriptionTask = {
            incremental: new IncrementalSubtitles(
                normalizedFilePath, objectHash(`${normalizedFilePath}:${Date.now()}`), this.subtitleService, this.rendererGateway,
            ),
            abortController: controller,
            startedAt: Date.now(),
            currentPosition: Number.isFinite(currentPosition) ? Math.max(0, currentPosition) : 0,
        };
        this.tasks.set(normalizedFilePath, task);

        try {
            // 先落库再等待互斥锁，确保排队任务立即呈现在所有前端入口。
            await this.sendProgress(normalizedFilePath, TranscriptTaskState.INIT, 0);
        } catch (error) {
            this.tasks.delete(normalizedFilePath);
            throw error;
        }

        let executionStartedAt: number | null = null;
        try {
            await concurrency.withMutex('transcription', async () => {
                if (controller.signal.aborted) {
                    throw new CancelByUserError('Transcription cancelled by user');
                }
                this.activeFilePath = normalizedFilePath;
                executionStartedAt = Date.now();
                await this.doTranscribe(normalizedFilePath, task);
            }, { signal: controller.signal });
        } catch (error) {
            const job = transcriptionJob(normalizedFilePath);
            const elapsedMs = executionStartedAt !== null ? Date.now() - executionStartedAt : 0;
            // 排队等待或执行期间被用户取消，统一持久化为 cancelled。
            if (controller.signal.aborted) {
                this.logger.info('transcription cancelled', { job, elapsedMs });
                await this.sendProgress(normalizedFilePath, TranscriptTaskState.CANCELLED, 0, {
                    message: '转录任务已取消',
                });
                throw new CancelByUserError('Transcription cancelled by user');
            }

            const message = error instanceof Error ? error.message : String(error);
            this.logger.error('transcription failed', { job, elapsedMs, error: message });
            await this.sendProgress(normalizedFilePath, TranscriptTaskState.FAILED, 0, { error: message });
            throw error;
        } finally {
            this.tasks.delete(normalizedFilePath);
        }
    }

    /**
     * 更新播放位置需求，用于调整尚未开始的识别块的优先级。
     *
     * @param filePath 媒体绝对路径，与启动任务时使用的路径一致。
     * @param currentPosition 当前播放位置（秒）；非有限数时忽略。
     */
    public updateDemand(filePath: string, currentPosition: number): void {
        const task = this.tasks.get(this.normalizeFilePath(filePath));
        if (task && Number.isFinite(currentPosition)) {
            task.currentPosition = Math.max(0, currentPosition);
        }
    }

    /**
     * 返回当前会话已完成的全部字幕句子，供页面重新进入时恢复。
     *
     * @param filePath 媒体绝对路径。
     * @returns 会话快照；会话不存在或已完成撤回时返回 null。
     */
    public getSessionSnapshot(filePath: string): { sessionId: string; sentences: Sentence[] } | null {
        const task = this.tasks.get(this.normalizeFilePath(filePath));
        return task?.incremental?.snapshot() ?? null;
    }

    /**
     * 执行单个文件的完整转录流程并负责临时目录清理。
     *
     * @param filePath 待转录媒体的绝对路径。
     * @param task 当前会话，含取消信号和实时播放位置。
     */
    private async doTranscribe(filePath: string, task: ActiveTranscriptionTask): Promise<void> {
        const { signal } = task.abortController;
        let tempFolder: string | null = null;

        try {
            await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(filePath);
            if (signal.aborted) {
                throw new CancelByUserError('Transcription cancelled by user');
            }

            // 目录名包含时间戳，避免同一文件前后任务的临时产物相互覆盖。
            const folderName = objectHash(`${filePath}::${Date.now()}`);
            const tempRoot = await this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.TEMP);
            tempFolder = path.join(tempRoot, 'transcription', folderName);
            await this.fileSystemGateway.ensureDirectory(tempFolder);

            await this.transcribeLocally(filePath, tempFolder, task);
        } finally {
            try {
                if (tempFolder) {
                    await this.fileSystemGateway.removeDirectoryIfExists(tempFolder);
                }
            } catch (cleanupError) {
                this.logger.warn('Failed to cleanup temporary files', { cleanupError });
            }
            this.activeFilePath = null;
        }
    }

    /**
     * 一次性抽取整轨 PCM 并在取消信号到达时立即终止 FFmpeg 子进程。
     *
     * @param filePath 输入媒体路径。
     * @param pcmPath 输出原始 PCM 文件路径。
     * @param job 日志检索键。
     * @param signal 取消信号。
     */
    private async extractPcmWithAbort(
        filePath: string,
        pcmPath: string,
        job: string,
        signal: AbortSignal,
    ): Promise<void> {
        let cancelFfmpeg: (() => void) | null = null;
        const onAbort = () => {
            cancelFfmpeg?.();
        };
        signal.addEventListener('abort', onAbort, { once: true });
        try {
            await this.ffmpegService.extractRecognitionPcm({
                inputFile: filePath,
                outputFile: pcmPath,
                job,
                registerCancel: (cancel) => {
                    cancelFfmpeg = cancel;
                    if (signal.aborted) {
                        cancel();
                    }
                },
            });
        } finally {
            signal.removeEventListener('abort', onAbort);
        }
    }

    /**
     * 执行本地语音识别并生成适合播放器展示的 SRT。
     *
     * 先整轨解码，再按播放需求逐批生成增量字幕，最终对齐全部时间轴并写入文件。
     * @param filePath 原视频绝对路径。
     * @param tempFolder 本次任务独占的临时目录。
     * @param task 当前任务，包含实时播放位置和增量字幕。
     */
    private async transcribeLocally(filePath: string, tempFolder: string, task: ActiveTranscriptionTask): Promise<void> {
        const { signal } = task.abortController;
        const job = transcriptionJob(filePath);
        const startedAt = Date.now();
        const modelsRoot = await this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.MODELS);
        const segmentationMode = await this.settingService.getTranscriptionSegmentationMode();

        await this.sendProgress(filePath, TranscriptTaskState.IN_PROGRESS, 0, { phase: 'preparing' });
        if (signal.aborted) {
            throw new CancelByUserError('Transcription cancelled by user');
        }

        const pcmPath = path.join(tempFolder, 'full.pcm');
        await this.extractPcmWithAbort(filePath, pcmPath, job, signal);
        if (signal.aborted) {
            throw new CancelByUserError('Transcription cancelled by user');
        }

        // 流式扫描真实 PCM 字节与分窗能量，避免容器头时长虚高并在自然停顿处切分短片。
        const profile = await this.ffmpegService.scanPcmEnergies(pcmPath);
        const { durationSeconds: audioDuration } = profile;
        if (!Number.isFinite(audioDuration) || audioDuration <= 0) {
            throw new Error('媒体文件没有可用音频内容');
        }

        const chunks = planSilenceAlignedChunks(profile);
        this.logger.info('transcription started', { job, durationSecond: audioDuration, chunkCount: chunks.length });

        const chunkTimelines: SpeechRecognitionToken[][] = Array.from({ length: chunks.length }, () => []);
        const pending = chunks.map((_, index) => index);
        const totalChunks = pending.length;
        let previousEndIndex: number | null = null;
        let previousPosition: number | null = null;

        /** 进度只统计原分片，补识别和重试不增加总数。 */
        const reportProgress = (currentChunk: number) => this.sendProgress(
            filePath, TranscriptTaskState.IN_PROGRESS, Math.min(99, Math.floor((currentChunk / totalChunks) * 100)),
            { phase: 'generating', currentChunk, totalChunks },
        );

        while (pending.length > 0) {
            if (signal.aborted) {
                throw new CancelByUserError('Transcription cancelled by user');
            }

            const position = task.currentPosition;
            const batchIndices = pickNextBatchIndices(pending, chunks, position);
            if (batchIndices.length === 0) {
                break;
            }
            if (previousEndIndex !== null && position !== previousPosition && batchIndices[0] !== previousEndIndex + 1) {
                this.logger.info('chunk selection diverted by playback demand', {
                    job,
                    previousChunkIndex: previousEndIndex,
                    chunkIndex: batchIndices[0],
                    currentPosition: position,
                });
            }
            previousEndIndex = batchIndices[batchIndices.length - 1];
            previousPosition = position;

            const entries = await this.batchRunner.prepare(pcmPath, chunks, batchIndices, signal);
            if (!entries.length) continue;
            // 选中的分片已从待处理队列移除，无可读采样的分片直接计为完成。
            let settledCount = totalChunks - pending.length - entries.length;
            await reportProgress(settledCount);

            let progressChain = Promise.resolve();
            let progressError: unknown = null;
            /** 串行写入每次进度，保留回调触发时的计数，批末统一检查持久化错误。 */
            const queueProgress = () => {
                const current = settledCount;
                progressChain = progressChain.then(async () => {
                    if (!signal.aborted) await reportProgress(current);
                }).catch(error => { progressError ??= error; });
            };
            try {
                await this.batchRunner.run(pcmPath, profile, {
                    entries, modelsRoot, signal, job,
                    onHeartbeat: queueProgress,
                    onEntryResult: ({ chunkIndex, chunk }, timeline) => {
                        settledCount++;
                        chunkTimelines[chunkIndex] = timeline;
                        if (timeline.length === 0) {
                            this.logger.debug('silent or non-speech chunk skipped', { job, chunkIndex });
                        } else {
                            const nextCut = chunkIndex === chunks.length - 1 ? Number.POSITIVE_INFINITY : chunk.cutEnd;
                            const lines = this.subtitleSegmenter.segment([timeline], [chunk.cutStart, nextCut], segmentationMode);
                            task.incremental?.record(chunkIndex, chunk, lines, task.currentPosition);
                        }
                        queueProgress();
                    },
                });
            } finally {
                // 失败或取消也要先等在途进度写完，避免覆盖最终任务状态。
                await progressChain;
            }
            if (progressError) throw progressError;
            task.incremental?.finishBatch(pending.length > 0);
        }

        if (signal.aborted) {
            throw new CancelByUserError('Transcription cancelled by user');
        }
        await this.sendProgress(filePath, TranscriptTaskState.IN_PROGRESS, 100, { phase: 'finishing' });

        const lines = this.subtitleSegmenter.segment(
            chunkTimelines,
            chunks.map((chunk) => chunk.cutStart),
            segmentationMode,
        );
        if (lines.length === 0) {
            throw new Error('未识别出可用字幕（视频可能没有语音内容）');
        }

        const finalSrt = serializeSrt(lines, { reindex: true });
        const srtFileName = filePath.replace(/\.[^/.]+$/, '') + '.srt';
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(srtFileName);
        await this.fileSystemGateway.writeTextFile(srtFileName, finalSrt);

        // 先撤回会话快照再宣布完成：前端收到 DONE 后会按真实 SRT 重建上下文，
        // 若此时快照仍可见，rebuild 会再次走增量路径而非解析落盘字幕。
        task.incremental = null;
        await this.sendProgress(filePath, TranscriptTaskState.DONE, 100, { srtPath: srtFileName });
        this.logger.info('transcription done', {
            job,
            elapsedMs: Date.now() - startedAt,
            chunkCount: chunks.length,
            segmentationMode,
            srtPath: srtFileName,
        });
    }

    /**
     * 取消排队中或正在识别的文件；任务在最近的检查点退出。
     *
     * @param filePath 目标媒体路径。
     * @returns 找到并取消任务时返回 true。
     */
    public cancel(filePath: string): boolean {
        const normalizedFilePath = this.normalizeFilePath(filePath);
        const task = this.tasks.get(normalizedFilePath);
        if (!task) {
            return false;
        }
        task.abortController.abort();
        if (this.activeFilePath === normalizedFilePath) {
            this.speechRecognitionGateway.cancelActive();
        }
        return true;
    }
}
