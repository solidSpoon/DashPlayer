import { inject, injectable } from 'inversify';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import TYPES from '@/backend/ioc/types';
import * as path from 'path';
import type FfmpegService from '@/backend/services/FfmpegService';
import { getMainLogger } from '@/backend/infrastructure/logger';
import objectHash from 'object-hash';
import { serializeSrt, type SrtLine } from '@/common/utils/subtitle';
import type SpeechRecognitionGateway from '@/backend/services/gateways/media/SpeechRecognitionGateway';
import type { SpeechRecognitionToken } from '@/backend/services/gateways/media/SpeechRecognitionGateway';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';
import EnglishSubtitleSegmenter from '@/backend/utils/subtitle/EnglishSubtitleSegmenter';
import { concurrency } from '@/backend/utils/concurrency';
import {
    TRANSCRIPTION_CHUNK_SECONDS,
    type TranscriptTask,
    type TranscriptTaskResult,
    TranscriptTaskState,
    type TranscriptChunkResult,
} from '@/common/contracts/transcript/transcript-task';
import type TranscriptionTaskRepository from '@/backend/services/repositories/TranscriptionTaskRepository';
import type SubtitleService from '@/backend/services/SubtitleService';
import type SettingService from '@/backend/services/SettingService';
import type { Sentence } from '@/common/types/SentenceC';
import { CancelByUserError } from '@/backend/utils/errors/errors';
import { offsetTokens, planTranscriptionGaps } from '@/backend/utils/subtitle/transcriptionGaps';
import { type PcmEnergyProfile, type PlannedAudioChunk, planSilenceAlignedChunks } from '@/backend/infrastructure/media/ffmpeg/pcmWav';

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
    /** 本次增量字幕会话标识，兼作前端翻译缓存隔离键。 */
    sessionId: string;
    /** 取消信号控制器。 */
    abortController: AbortController;
    /** 任务创建时间戳（毫秒），用于向前端展示累计耗时。 */
    startedAt: number;
    /** 播放器上报的最新播放位置（秒）。 */
    currentPosition: number;
    /** 已完成分段的增量字幕行，按分片序号索引。 */
    chunks: Map<number, TranscriptChunkResult>;
    /** 按全局稳定序号缓存的已构建句子，避免增量重建时重复解析。 */
    builtSentences: Map<number, Sentence>;
    /** 快照是否对前端可见；完成写入 SRT 后须先置为 false 再上报 DONE。 */
    snapshotVisible: boolean;
}

/** 单批最多合并传入识别进程的静音短片数。 */
const BATCH_MAX_CHUNKS = 5;

/** 单批目标归属时长上限（秒），与前端播放需求粒度对齐。 */
const BATCH_TARGET_SECONDS = TRANSCRIPTION_CHUNK_SECONDS;

/** 当前播放位置向后优先保障的即时窗口（秒），单批约 120s 可一次覆盖。 */
const PLAYBACK_IMMEDIATE_AHEAD_SECONDS = 60;

/** 当前播放位置向前优先预读的回看缓冲窗口（秒），约 2～3 个静音短片。 */
const PLAYBACK_LOOKBEHIND_SECONDS = 60;

/** 播放位置附近分片的增量推送最小间隔（毫秒）；首个有字短片或命中播放点时不受限制。 */
const NEAR_PLAYBACK_PUSH_MIN_INTERVAL_MS = 1500;

/** 远离播放位置的后台补齐分片的增量推送最小间隔（毫秒），降低长视频重渲与 IPC 频率。 */
const FAR_PLAYBACK_PUSH_MIN_INTERVAL_MS = 5000;

/** 单批识别最多尝试次数（首轮 + 重试 2 次）。 */
const MAX_CHUNK_ATTEMPTS = 3;

/** 识别失败后重试前的退避基数（毫秒）。 */
const CHUNK_RETRY_BACKOFF_MS = 500;

/**
 * 单个识别批内的一条短片任务条目。
 */
interface BatchChunkEntry {
    /** 在全片 `PlannedAudioChunk[]` 中的下标。 */
    chunkIndex: number;
    /** 静音对齐的分段边界计划。 */
    chunk: PlannedAudioChunk;
    /** 本批次内该槽位对应的临时 WAV 文件路径。 */
    wavPath: string;
}

/** 识别批次共享的取消、进度和结果回调，时间戳统一使用原音轨秒数。 */
interface RecognitionBatch {
    entries: BatchChunkEntry[];
    modelsRoot: string;
    signal: AbortSignal;
    job: string;
    gateway: SpeechRecognitionGateway;
    onHeartbeat: () => void;
    onEntryResult: (entry: BatchChunkEntry, timeline: SpeechRecognitionToken[]) => void;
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
 * 按三档优先级从待识别队列中挑选下一批连续短片下标并移除。
 *
 * 1. 即时窗口：包含当前播放位置及紧随其后 `PLAYBACK_IMMEDIATE_AHEAD_SECONDS` 秒内的分片，优先秒出；
 * 2. 回看缓冲：紧接当前位置前 `PLAYBACK_LOOKBEHIND_SECONDS` 秒内的分片（仅打包 `cutEnd <= currentPosition`）；
 * 3. 其余补齐：继续向后直到结尾，最后从片头按序补齐更早的远端分片。
 *
 * @param pending 升序排列的剩余待识别短片下标（会就地移除选中项）。
 * @param chunks 全片静音短片计划。
 * @param currentPosition 当前播放位置（秒）。
 * @returns 本轮选中并按时间升序排列的短片下标列表。
 */
function pickNextBatchIndices(
    pending: number[],
    chunks: PlannedAudioChunk[],
    currentPosition: number,
): number[] {
    if (pending.length === 0) {
        return [];
    }

    let anchorPos = pending.findIndex((chunkIndex) => {
        const chunk = chunks[chunkIndex];
        return chunk.cutEnd > currentPosition && chunk.cutStart < currentPosition + PLAYBACK_IMMEDIATE_AHEAD_SECONDS;
    });
    let restrictBeforeCurrent = false;

    if (anchorPos < 0) {
        const lookbehindStart = Math.max(0, currentPosition - PLAYBACK_LOOKBEHIND_SECONDS);
        anchorPos = pending.findIndex((chunkIndex) => {
            const chunk = chunks[chunkIndex];
            return chunk.cutEnd > lookbehindStart && chunk.cutEnd <= currentPosition;
        });
        if (anchorPos >= 0) {
            restrictBeforeCurrent = true;
        }
    }

    if (anchorPos < 0) {
        const aheadPos = pending.findIndex((chunkIndex) => chunks[chunkIndex].cutStart >= currentPosition);
        anchorPos = aheadPos >= 0 ? aheadPos : 0;
    }

    const selected: number[] = [pending[anchorPos]];
    let accumulatedSeconds = chunks[pending[anchorPos]].cutEnd - chunks[pending[anchorPos]].cutStart;

    for (let offset = 1; anchorPos + offset < pending.length && selected.length < BATCH_MAX_CHUNKS; offset++) {
        const candidateIndex = pending[anchorPos + offset];
        if (candidateIndex !== selected[selected.length - 1] + 1) {
            break;
        }
        const candidate = chunks[candidateIndex];
        if (restrictBeforeCurrent && candidate.cutEnd > currentPosition) {
            break;
        }
        const chunkDuration = candidate.cutEnd - candidate.cutStart;
        if (accumulatedSeconds + chunkDuration > BATCH_TARGET_SECONDS + 15) {
            break;
        }
        selected.push(candidateIndex);
        accumulatedSeconds += chunkDuration;
    }

    pending.splice(anchorPos, selected.length);
    return selected;
}

/**
 * 判断分片归属时间区间是否覆盖当前播放点。
 *
 * @param chunk 分片边界计划。
 * @param currentPosition 当前播放位置（秒）。
 */
function isChunkCoveringPlayback(chunk: PlannedAudioChunk, currentPosition: number): boolean {
    return chunk.cutStart <= currentPosition && currentPosition < chunk.cutEnd;
}

/**
 * 判断分片是否落在当前播放位置附近的活跃窗口内（前方回看 + 后方单批范围）。
 *
 * @param chunk 分片边界计划。
 * @param currentPosition 当前播放位置（秒）。
 */
function isChunkNearPlayback(chunk: PlannedAudioChunk, currentPosition: number): boolean {
    const windowStart = Math.max(0, currentPosition - PLAYBACK_LOOKBEHIND_SECONDS);
    return chunk.cutEnd >= windowStart && chunk.cutStart <= currentPosition + TRANSCRIPTION_CHUNK_SECONDS;
}

/**
 * 可被取消信号立即打断的异步等待。
 *
 * @param ms 等待毫秒数。
 * @param signal 取消信号。
 */
function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) {
        return Promise.reject(new CancelByUserError('Transcription cancelled by user'));
    }
    return new Promise((resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer);
            reject(new CancelByUserError('Transcription cancelled by user'));
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal.addEventListener('abort', onAbort, { once: true });
    });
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

    constructor(
        @inject(TYPES.FfmpegService) private ffmpegService: FfmpegService,
        @inject(TYPES.RendererGateway) private rendererGateway: RendererGateway,
        @inject(TYPES.WhisperCppGateway) private speechRecognitionGateway: SpeechRecognitionGateway,
        @inject(TYPES.StorageDirectoryProvider) private storageDirectoryProvider: StorageDirectoryProvider,
        @inject(TYPES.FileSystemGateway) private fileSystemGateway: FileSystemGateway,
        @inject(TYPES.TranscriptionTaskRepository) private transcriptionTaskRepository: TranscriptionTaskRepository,
        @inject(TYPES.SubtitleService) private subtitleService: SubtitleService,
        @inject(TYPES.SettingService) private settingService: SettingService,
    ) {}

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
        this.tasks.set(normalizedFilePath, {
            sessionId: objectHash(`${normalizedFilePath}:${Date.now()}`),
            abortController: controller,
            startedAt: Date.now(),
            currentPosition: Number.isFinite(currentPosition) ? Math.max(0, currentPosition) : 0,
            chunks: new Map(),
            builtSentences: new Map(),
            snapshotVisible: true,
        });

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
                await this.doTranscribe(normalizedFilePath, controller.signal);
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
        if (!task || !task.snapshotVisible) {
            return null;
        }
        const allLines = Array.from(task.chunks.values())
            .sort((a, b) => a.chunkIndex - b.chunkIndex)
            .flatMap((chunk) => chunk.sentences);
        const { sentences } = this.subtitleService.buildSentencesFromLines(allLines, task.sessionId, {
            reuseSentences: task.builtSentences,
        });
        return { sessionId: task.sessionId, sentences };
    }

    /**
     * 执行单个文件的完整转录流程并负责临时目录清理。
     *
     * @param filePath 待转录媒体的绝对路径。
     * @param signal 取消信号；触发后任务应在最近的检查点退出。
     */
    private async doTranscribe(filePath: string, signal: AbortSignal): Promise<void> {
        let tempFolder: string | null = null;

        try {
            await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(filePath);
            if (signal.aborted) {
                throw new CancelByUserError('Transcription cancelled by user');
            }

            // 目录名包含时间戳，避免同一文件前后任务的临时产物相互覆盖。
            const folderName = objectHash(`${filePath}::${Date.now()}`);
            const tempRoot = await this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.TEMP);
            tempFolder = path.join(tempRoot, 'parakeet', folderName);
            await this.fileSystemGateway.ensureDirectory(tempFolder);

            await this.transcribeLocally({ filePath, tempFolder, signal });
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
     * 写入指定分片的增量字幕行（不立即推送，由节流刷新统一同步前端）。
     *
     * @param task 当前活跃任务上下文。
     * @param filePath 媒体绝对路径。
     * @param chunkIndex 分片序号。
     * @param chunk 分片边界计划。
     * @param lines 本分片切出的字幕行。
     */
    private recordIncrementalChunk(
        task: ActiveTranscriptionTask,
        filePath: string,
        chunkIndex: number,
        chunk: PlannedAudioChunk,
        lines: SrtLine[],
    ): void {
        // 增量阶段使用全局稳定序号，避免各块的局部字幕序号互相覆盖。
        const chunkResult: TranscriptChunkResult = {
            filePath,
            chunkIndex,
            start: chunk.cutStart,
            end: chunk.cutEnd,
            sentences: lines.map((line) => ({ ...line, index: chunkIndex * 100000 + line.index })),
        };
        task.chunks.set(chunkIndex, chunkResult);
    }

    /**
     * 将当前任务已完成的增量字幕组装并推送到渲染进程。
     *
     * @param task 当前活跃任务上下文。
     * @param filePath 媒体绝对路径。
     */
    private flushIncrementalChunks(task: ActiveTranscriptionTask, filePath: string): void {
        const allLines = Array.from(task.chunks.values())
            .sort((a, b) => a.chunkIndex - b.chunkIndex)
            .flatMap((c) => c.sentences);
        const { sentences } = this.subtitleService.buildSentencesFromLines(allLines, task.sessionId, {
            reuseSentences: task.builtSentences,
        });
        for (const sentence of sentences) {
            task.builtSentences.set(sentence.index, sentence);
        }
        this.rendererGateway.fireAndForget('transcript/chunk-result', {
            filePath,
            sessionId: task.sessionId,
            sentences,
        });
    }

    /**
     * 执行本地语音识别并生成适合播放器展示的 SRT。
     *
     * 先整轨解码为单份 PCM 并按静音能量切出 15～28 秒短片，再按批送入单进程流式识别，
     * 兼顾首屏低延迟、无长音频跳句与多平台资源占用可控。
     *
     * @param opts 转录所需的输入路径、临时目录与取消信号。
     */
    private async transcribeLocally(opts: { filePath: string; tempFolder: string; signal: AbortSignal }): Promise<void> {
        const { filePath, tempFolder, signal } = opts;
        const job = transcriptionJob(filePath);
        const startedAt = Date.now();
        const modelsRoot = await this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.MODELS);
        const speechRecognitionGateway = this.speechRecognitionGateway;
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
        const { durationSeconds: audioDuration, energies } = profile;
        if (!Number.isFinite(audioDuration) || audioDuration <= 0) {
            throw new Error('媒体文件没有可用音频内容');
        }

        const chunks = planSilenceAlignedChunks(energies, audioDuration);
        this.logger.info('transcription started', { job, durationSecond: audioDuration, chunkCount: chunks.length });

        const chunkTimelines: SpeechRecognitionToken[][] = Array.from({ length: chunks.length }, () => []);
        const pending = chunks.map((_, index) => index);
        const totalChunks = pending.length;
        const settledChunks = new Set<number>();
        let previousEndIndex: number | null = null;
        let previousPosition: number | null = null;
        let hasPushedAnyIncremental = false;
        let hasPendingIncrementalPush = false;
        let hasPendingNearPush = false;
        let lastIncrementalPushAt = 0;

        while (pending.length > 0) {
            if (signal.aborted) {
                throw new CancelByUserError('Transcription cancelled by user');
            }

            const task = this.tasks.get(filePath);
            const position = task?.currentPosition ?? 0;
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

            const batchEntries: BatchChunkEntry[] = [];
            for (let slot = 0; slot < batchIndices.length; slot++) {
                const chunkIndex = batchIndices[slot];
                const chunk = chunks[chunkIndex];
                const wavPath = path.join(tempFolder, `batch-${slot}.wav`);
                const hasAudio = await this.ffmpegService.slicePcmToWav({
                    pcmPath,
                    outputWavPath: wavPath,
                    startSecond: chunk.audioStart,
                    endSecond: chunk.audioEnd,
                });
                if (!hasAudio) {
                    settledChunks.add(chunkIndex);
                    continue;
                }
                batchEntries.push({ chunkIndex, chunk, wavPath });
            }

            if (batchEntries.length === 0) {
                continue;
            }

            const batchStartProgress = Math.min(99, Math.floor((settledChunks.size / Math.max(totalChunks, 1)) * 100));
            await this.sendProgress(filePath, TranscriptTaskState.IN_PROGRESS, batchStartProgress, {
                phase: 'generating',
                currentChunk: settledChunks.size,
                totalChunks,
            });

            let progressChain: Promise<void> = Promise.resolve();
            let progressError: unknown = null;

            await this.transcribeWithGapRecovery(pcmPath, profile, {
                entries: batchEntries,
                modelsRoot,
                signal,
                job,
                gateway: speechRecognitionGateway,
                onHeartbeat: () => {
                    const currentSettled = settledChunks.size;
                    const currentProgress = Math.min(99, Math.floor((currentSettled / Math.max(totalChunks, 1)) * 100));
                    void this.sendProgress(filePath, TranscriptTaskState.IN_PROGRESS, currentProgress, {
                        phase: 'generating',
                        currentChunk: currentSettled,
                        totalChunks,
                    });
                },
                onEntryResult: (entry, timeline) => {
                    settledChunks.add(entry.chunkIndex);
                    const currentSettled = settledChunks.size;
                    const progress = Math.min(99, Math.floor((currentSettled / Math.max(totalChunks, 1)) * 100));

                    if (timeline.length === 0) {
                        this.logger.debug('silent or non-speech chunk skipped', { job, chunkIndex: entry.chunkIndex });
                    } else {
                        chunkTimelines[entry.chunkIndex] = timeline;

                        // 按真实切分点 [cutStart, cutEnd) 排除左右重叠区，避免边界词重复或截断。
                        const nextCut = entry.chunkIndex === chunks.length - 1
                            ? Number.POSITIVE_INFINITY
                            : entry.chunk.cutEnd;
                        const lines = this.subtitleSegmenter.segment([timeline], [entry.chunk.cutStart, nextCut], segmentationMode);
                        if (lines.length > 0 && task) {
                            this.recordIncrementalChunk(task, filePath, entry.chunkIndex, entry.chunk, lines);
                            const now = Date.now();
                            const latestPosition = task.currentPosition;
                            const coveringPlayback = isChunkCoveringPlayback(entry.chunk, latestPosition);
                            const nearPlayback = isChunkNearPlayback(entry.chunk, latestPosition);
                            const minIntervalMs = nearPlayback
                                ? NEAR_PLAYBACK_PUSH_MIN_INTERVAL_MS
                                : FAR_PLAYBACK_PUSH_MIN_INTERVAL_MS;
                            if (!hasPushedAnyIncremental || coveringPlayback || now - lastIncrementalPushAt >= minIntervalMs) {
                                hasPushedAnyIncremental = true;
                                hasPendingIncrementalPush = false;
                                hasPendingNearPush = false;
                                lastIncrementalPushAt = now;
                                this.flushIncrementalChunks(task, filePath);
                            } else {
                                hasPendingIncrementalPush = true;
                                if (nearPlayback) {
                                    hasPendingNearPush = true;
                                }
                            }
                        }
                    }

                    progressChain = progressChain.then(async () => {
                        if (!signal.aborted) {
                            await this.sendProgress(filePath, TranscriptTaskState.IN_PROGRESS, progress, {
                                phase: 'generating',
                                currentChunk: currentSettled,
                                totalChunks,
                            });
                        }
                    }).catch((err) => {
                        progressError ??= err;
                    });
                },
            });

            await progressChain;
            if (progressError) {
                throw progressError;
            }
            if (
                hasPendingIncrementalPush
                && task
                && (hasPendingNearPush || (pending.length > 0 && Date.now() - lastIncrementalPushAt >= FAR_PLAYBACK_PUSH_MIN_INTERVAL_MS))
            ) {
                hasPendingIncrementalPush = false;
                hasPendingNearPush = false;
                lastIncrementalPushAt = Date.now();
                this.flushIncrementalChunks(task, filePath);
            }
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
        const currentTask = this.tasks.get(filePath);
        if (currentTask) {
            currentTask.snapshotVisible = false;
        }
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
     * 正常分片立即推送；存在有声空档时等本批首轮结束，再集中补识别一次。
     * 先释放首轮识别许可，再使用同一并发与重试策略，避免嵌套持锁。
     */
    private async transcribeWithGapRecovery(pcmPath: string, profile: PcmEnergyProfile, batch: RecognitionBatch): Promise<void> {
        const pending = new Map<number, SpeechRecognitionToken[]>();
        const repairs: BatchChunkEntry[] = [];
        await this.transcribeBatchWithRetry({
            ...batch,
            onEntryResult: (entry, timeline) => {
                const gaps = planTranscriptionGaps(entry.chunk, timeline, profile);
                if (!gaps.length) {
                    batch.onEntryResult(entry, timeline);
                    return;
                }
                pending.set(entry.chunkIndex, timeline);
                for (const chunk of gaps) {
                    const wavPath = path.join(path.dirname(entry.wavPath), `gap-${repairs.length}.wav`);
                    repairs.push({ chunkIndex: entry.chunkIndex, chunk, wavPath });
                }
            },
        });
        if (!repairs.length) return;

        let addedWords = 0;
        for (let i = 0; i < repairs.length; i += BATCH_MAX_CHUNKS) {
            const entries = repairs.slice(i, i + BATCH_MAX_CHUNKS);
            for (const { chunk, wavPath } of entries) {
                if (batch.signal.aborted) throw new CancelByUserError('Transcription cancelled by user');
                const written = await this.ffmpegService.slicePcmToWav({
                    pcmPath, outputWavPath: wavPath, startSecond: chunk.audioStart, endSecond: chunk.audioEnd,
                });
                if (!written) throw new Error('补识别区间未能读取到音频');
            }
            await this.transcribeBatchWithRetry({
                ...batch, entries,
                onEntryResult: (entry, recovered) => {
                    const original = pending.get(entry.chunkIndex)!;
                    const merged = this.subtitleSegmenter.insertGapWords(original, recovered, entry.chunk.cutStart, entry.chunk.cutEnd);
                    addedWords += merged.length - original.length;
                    pending.set(entry.chunkIndex, merged);
                },
            });
        }
        this.logger.info('transcription gaps checked', { job: batch.job, gapCount: repairs.length, addedWords });
        for (const entry of batch.entries) {
            const timeline = pending.get(entry.chunkIndex);
            if (timeline) batch.onEntryResult(entry, timeline);
        }
    }

    /**
     * 批量识别一组音频短片；失败时仅重试尚未完成的剩余分片，避免浪费已吐出的结果。
     *
     * @param opts 批次条目、模型目录、取消信号与流式回调。
     */
    private async transcribeBatchWithRetry(opts: RecognitionBatch): Promise<void> {
        const { entries, modelsRoot, signal, job, gateway, onHeartbeat, onEntryResult } = opts;
        // 同一原分片可能有多个补识别区间，按条目分别记录成功状态。
        const completedInBatch = new Set<BatchChunkEntry>();

        for (let attempt = 1; attempt <= MAX_CHUNK_ATTEMPTS; attempt++) {
            const remaining = entries.filter((entry) => !completedInBatch.has(entry));
            if (remaining.length === 0) {
                return;
            }
            if (signal.aborted) {
                throw new CancelByUserError('Transcription cancelled by user');
            }
            let batchSettled = false;
            try {
                // whisper 信号量统一限制识别任务并发；未配置时跳过锁顺序校验。
                await concurrency.withSemaphore('whisper', async () => {
                    await gateway.transcribeBatch({
                        audioPaths: remaining.map((entry) => entry.wavPath),
                        modelsRoot,
                        job,
                        isCancelled: () => signal.aborted,
                        onHeartbeat: () => {
                            if (batchSettled || signal.aborted) {
                                return;
                            }
                            onHeartbeat();
                        },
                        onItemResult: (index, result) => {
                            const entry = remaining[index];
                            if (!entry || completedInBatch.has(entry)) {
                                return;
                            }
                            onEntryResult(entry, offsetTokens(result.tokens, entry.chunk.audioStart));
                            completedInBatch.add(entry);
                        },
                    });
                }, { skipOrderCheck: true });
                return;
            } catch (error) {
                if (signal.aborted || error instanceof CancelByUserError) {
                    throw new CancelByUserError('Transcription cancelled by user');
                }
                const message = error instanceof Error ? error.message : String(error);
                const failedTarget = remaining.find((entry) => !completedInBatch.has(entry)) ?? remaining[0];
                if (attempt >= MAX_CHUNK_ATTEMPTS) {
                    this.logger.error('Chunk transcription failed after retries', {
                        job,
                        wavPath: failedTarget.wavPath,
                        chunkIndex: failedTarget.chunkIndex,
                        attempt,
                        message,
                    });
                    throw error;
                }
                this.logger.warn('Chunk transcription failed, retrying', {
                    job,
                    wavPath: failedTarget.wavPath,
                    chunkIndex: failedTarget.chunkIndex,
                    attempt,
                    message,
                });
                await sleepWithAbort(CHUNK_RETRY_BACKOFF_MS * attempt, signal);
            } finally {
                batchSettled = true;
            }
        }
        throw new Error('Chunk transcription failed');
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
