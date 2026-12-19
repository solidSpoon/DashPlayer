import path from 'node:path';
import type FfmpegService from '@/backend/services/FfmpegService';
import type { PcmEnergyProfile } from '@/backend/services/gateways/media/FfmpegGateway';
import type SpeechRecognitionGateway from '@/backend/services/gateways/media/SpeechRecognitionGateway';
import type { SpeechRecognitionToken } from '@/backend/services/gateways/media/SpeechRecognitionGateway';
import { concurrency } from '@/backend/utils/concurrency';
import { CancelByUserError } from '@/backend/utils/errors/errors';
import { getMainLogger } from '@/backend/infrastructure/logger';
import { BATCH_MAX_CHUNKS, type PlannedAudioChunk } from './AudioChunkPlanner';
import { offsetTokens, planTranscriptionGaps } from './TranscriptionGapDetector';
import type EnglishSubtitleSegmenter from './EnglishSubtitleSegmenter';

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
    onHeartbeat: () => void;
    onEntryResult: (entry: BatchChunkEntry, timeline: SpeechRecognitionToken[]) => void;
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
 * 执行一批本地识别，封装切片、补识别与重试。每个原分片只向上层交付一次绝对时间轴。
 */
export class TranscriptionBatchRunner {
    private readonly logger = getMainLogger('LocalTranscriptionService');

    /** 复用当前任务的媒体服务、识别网关和分词规则。 */
    constructor(
        private readonly ffmpeg: FfmpegService,
        private readonly gateway: SpeechRecognitionGateway,
        private readonly subtitleSegmenter: EnglishSubtitleSegmenter,
    ) {}

    /** 按批内槽位复用临时文件，音轨末尾没有可读采样的分片不送入识别引擎。 */
    public async prepare(
        pcmPath: string, chunks: PlannedAudioChunk[], indices: number[], signal: AbortSignal,
    ): Promise<BatchChunkEntry[]> {
        const entries: BatchChunkEntry[] = [];
        for (const [slot, chunkIndex] of indices.entries()) {
            if (signal.aborted) throw new CancelByUserError('Transcription cancelled by user');
            const chunk = chunks[chunkIndex];
            const wavPath = path.join(path.dirname(pcmPath), `batch-${slot}.wav`);
            const written = await this.ffmpeg.slicePcmToWav({
                pcmPath, outputWavPath: wavPath, startSecond: chunk.audioStart, endSecond: chunk.audioEnd,
            });
            if (written) entries.push({ chunkIndex, chunk, wavPath });
        }
        return entries;
    }

    /**
     * 正常分片立即推送；存在有声空档时等本批首轮结束，再集中补识别一次。
     * 先释放首轮识别许可，再使用同一并发与重试策略，避免嵌套持锁。
     */
    public async run(pcmPath: string, profile: PcmEnergyProfile, batch: RecognitionBatch): Promise<void> {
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
                const written = await this.ffmpeg.slicePcmToWav({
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
        const { entries, modelsRoot, signal, job, onHeartbeat, onEntryResult } = opts;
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
                // 首轮、补识别和重试共用语音识别并发上限。
                await concurrency.withSemaphore('whisper', async () => {
                    await this.gateway.transcribeBatch({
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
                            if (batchSettled || signal.aborted || !entry || completedInBatch.has(entry)) {
                                return;
                            }
                            onEntryResult(entry, offsetTokens(result.tokens, entry.chunk.audioStart));
                            completedInBatch.add(entry);
                        },
                    });
                }, { signal, skipOrderCheck: true });
                return;
            } catch (error) {
                batchSettled = true;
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
}
