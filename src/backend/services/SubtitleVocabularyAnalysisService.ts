import type { SentenceStruct } from '@/common/types/SentenceStruct';
import { inject, injectable } from 'inversify';
import TYPES from '@/backend/ioc/types';
import { concurrency } from '@/backend/utils/concurrency';
import type { MatchedWord, WordMatchService } from '@/backend/services/WordMatchService';

/**
 * 一行字幕的生词匹配结果。
 */
export type SubtitleVocabularyLineMatches = MatchedWord[];

/**
 * 整份字幕的共享生词分析结果。
 */
export type SubtitleVocabularyAnalysisResult = {
    /** 字幕内容哈希。 */
    fileHash: string;
    /** 生成这份结果时使用的词表版本。 */
    vocabularyRevision: number;
    /** 按原字幕行顺序保存的匹配结果。 */
    lineMatches: SubtitleVocabularyLineMatches[];
};

/**
 * 字幕生词分析的状态快照。
 */
export type SubtitleVocabularyAnalysisStatus = {
    /** 当前状态。 */
    status: 'idle' | 'analyzing' | 'completed';
    /** 已完成的分块进度，范围为 0 到 100。 */
    progress: number;
};

type AnalysisState = {
    /** 当前状态对应的词表版本。 */
    vocabularyRevision: number;
    /** 分块匹配结果，用于缓存和中断后续跑。 */
    chunks: Map<number, MatchedWord[][]>;
    /** 当前字幕总分块数。 */
    totalChunks: number;
    /** 完整分析结果。 */
    result?: SubtitleVocabularyAnalysisResult;
    /** 当前进度。 */
    progress: number;
};

type ActiveAnalysis = {
    /** 当前运行的字幕哈希。 */
    fileHash: string;
    /** 当前运行序号。 */
    runId: number;
    /** 当前运行 Promise。 */
    promise: Promise<SubtitleVocabularyAnalysisResult>;
};

/**
 * 共享字幕生词分析服务。
 *
 * 播放器和视频学习功能都通过这个单例完成逐行匹配，避免同一份字幕被重复扫描。
 * 结果按字幕哈希和词表版本复用，播放会话只负责让旧任务失效，不参与缓存寻址。
 */
export interface SubtitleVocabularyAnalysisService {
    /**
     * 获取或启动一份字幕的共享分析。
     *
     * @param fileHash 字幕内容哈希。
     * @param sentences 按原字幕顺序排列的结构化英文句子。
     * @param onProgress 分析进度通知。
     * @param isCurrent 可选的任务有效性检查；返回 false 时本轮会终止。
     * @returns 逐行生词匹配结果。
     */
    analyze(
        fileHash: string,
        sentences: SentenceStruct[],
        onProgress?: (progress: number) => Promise<void> | void,
        isCurrent?: () => boolean,
    ): Promise<SubtitleVocabularyAnalysisResult>;

    /**
     * 获取指定字幕的分析状态。
     *
     * @param fileHash 字幕内容哈希。
     * @returns 当前分析状态。
     */
    getStatus(fileHash: string): SubtitleVocabularyAnalysisStatus;

    /**
     * 终止当前正在执行的分析，但保留已经完成的分块缓存。
     */
    cancelActive(): void;
}

/**
 * 共享字幕生词分析服务实现。
 */
@injectable()
export class SubtitleVocabularyAnalysisServiceImpl implements SubtitleVocabularyAnalysisService {
    private readonly states = new Map<string, AnalysisState>();
    /** 所有分块只属于同一个词表版本。 */
    private cachedRevision: number;
    private readonly chunkSize = 50;
    private readonly scheduler = concurrency.scheduler('default');
    /** 当前全局唯一的字幕分析任务。 */
    private activeAnalysis?: ActiveAnalysis;
    /** 单调递增的运行序号。 */
    private nextRunId = 0;

    /** 共享词表索引及版本，词表变更后旧任务与结果一并失效。 */
    constructor(@inject(TYPES.WordMatchService) private readonly wordMatchService: WordMatchService) {
        this.cachedRevision = wordMatchService.getVocabularyRevision();
    }

    /** 在读取缓存前统一丢弃旧版本的所有字幕分块，运行中的任务由版本检查终止。 */
    private currentState(fileHash: string): AnalysisState | undefined {
        const revision = this.wordMatchService.getVocabularyRevision();
        if (this.cachedRevision !== revision) {
            this.states.clear();
            this.cachedRevision = revision;
        }
        return this.states.get(fileHash);
    }

    /**
     * 获取或启动一份字幕的共享分析。
     *
     * 已完成结果直接复用；同一字幕已有运行任务时复用同一个 Promise。
     * 请求另一份字幕会让当前运行失效，但已完成分块仍然保留。
     *
     * @param fileHash 字幕内容哈希。
     * @param sentences 按原字幕顺序排列的结构化英文句子。
     * @param onProgress 分析进度通知。
     * @param isCurrent 可选的任务有效性检查。
     * @returns 逐行生词匹配结果。
     */
    public async analyze(
        fileHash: string,
        sentences: SentenceStruct[],
        onProgress?: (progress: number) => Promise<void> | void,
        isCurrent?: () => boolean,
    ): Promise<SubtitleVocabularyAnalysisResult> {
        const existingState = this.currentState(fileHash);
        const vocabularyRevision = this.cachedRevision;
        if (existingState?.result) return existingState.result;
        if (existingState && this.activeAnalysis?.fileHash === fileHash) {
            return this.activeAnalysis.promise;
        }
        if (isCurrent && !isCurrent()) {
            throw new Error('SUBTITLE_VOCABULARY_ANALYSIS_CANCELLED');
        }

        const totalChunks = Math.ceil(sentences.length / this.chunkSize);
        const state: AnalysisState = existingState?.totalChunks === totalChunks
            ? existingState
            : {
                vocabularyRevision,
                chunks: new Map<number, MatchedWord[][]>(),
                totalChunks,
                progress: 0,
            };
        state.result = undefined;
        state.progress = 0;
        this.states.set(fileHash, state);

        const previousAnalysis = this.activeAnalysis;
        if (previousAnalysis) {
            const previousState = this.states.get(previousAnalysis.fileHash);
            if (previousState) {
                previousState.progress = Math.min(previousState.progress, 99);
            }
        }

        const run: ActiveAnalysis = {
            fileHash,
            runId: ++this.nextRunId,
            promise: Promise.resolve({
                fileHash,
                vocabularyRevision,
                lineMatches: [],
            }),
        };
        this.activeAnalysis = run;
        run.promise = this.runAnalysis(fileHash, sentences, state, run, onProgress, isCurrent);
        return run.promise;
    }

    /**
     * 获取指定字幕的当前分析状态。
     *
     * @param fileHash 字幕内容哈希。
     * @returns 当前分析状态。
     */
    public getStatus(fileHash: string): SubtitleVocabularyAnalysisStatus {
        const state = this.currentState(fileHash);
        if (!state) {
            return { status: 'idle', progress: 0 };
        }
        if (state.result) {
            return { status: 'completed', progress: 100 };
        }
        if (this.activeAnalysis?.fileHash === fileHash) {
            return { status: 'analyzing', progress: state.progress };
        }
        return {
            status: state.chunks.size > 0 ? 'analyzing' : 'idle',
            progress: state.totalChunks === 0
                ? 0
                : Math.min(99, Math.round((state.chunks.size / state.totalChunks) * 100)),
        };
    }

    /**
     * 终止当前正在执行的分析。
     *
     * 已经完成的分块仍然保留，后续相同字幕再次分析时从未完成的分块继续。
     */
    public cancelActive(): void {
        this.activeAnalysis = undefined;
    }

    /**
     * 执行逐块字幕生词匹配。
     *
     * @param fileHash 字幕内容哈希。
     * @param sentences 按原字幕顺序排列的结构化英文句子。
     * @param state 当前字幕缓存状态。
     * @param run 当前运行标识。
     * @param onProgress 分析进度通知。
     * @param isCurrent 可选的任务有效性检查。
     * @returns 逐行生词匹配结果。
     */
    private async runAnalysis(
        fileHash: string,
        sentences: SentenceStruct[],
        state: AnalysisState,
        run: ActiveAnalysis,
        onProgress?: (progress: number) => Promise<void> | void,
        isCurrent?: () => boolean,
    ): Promise<SubtitleVocabularyAnalysisResult> {
        try {
            this.scheduler.beginFrame();
            const lineMatches: MatchedWord[][] = new Array(sentences.length);
            let completedChunks = 0;

            for (let chunkIndex = 0; chunkIndex < state.totalChunks; chunkIndex++) {
                const cachedChunk = state.chunks.get(chunkIndex);
                if (!cachedChunk) {
                    continue;
                }
                const start = chunkIndex * this.chunkSize;
                cachedChunk.forEach((matches, offset) => {
                    lineMatches[start + offset] = matches;
                });
                completedChunks++;
            }

            await this.notifyProgress(state, completedChunks, run, onProgress, isCurrent);

            for (let chunkIndex = 0; chunkIndex < state.totalChunks; chunkIndex++) {
                this.assertCurrent(run, state, isCurrent);
                if (state.chunks.has(chunkIndex)) {
                    continue;
                }

                const start = chunkIndex * this.chunkSize;
                const matches = await this.wordMatchService.matchWordsInTexts(
                    sentences.slice(start, start + this.chunkSize),
                );
                this.assertCurrent(run, state, isCurrent);
                state.chunks.set(chunkIndex, matches);
                matches.forEach((matchesForLine, offset) => {
                    lineMatches[start + offset] = matchesForLine;
                });

                completedChunks++;
                await this.notifyProgress(state, completedChunks, run, onProgress, isCurrent);
                await this.scheduler.yieldIfNeeded();
            }

            this.assertCurrent(run, state, isCurrent);
            const result: SubtitleVocabularyAnalysisResult = {
                fileHash,
                vocabularyRevision: state.vocabularyRevision,
                lineMatches,
            };
            state.result = result;
            state.progress = 100;
            if (onProgress) {
                await onProgress(100);
                this.assertCurrent(run, state, isCurrent);
            }
            return result;
        } finally {
            if (this.activeAnalysis?.runId === run.runId) {
                this.activeAnalysis = undefined;
            }
        }
    }

    /**
     * 更新进度并检查当前任务身份。
     *
     * @param state 当前字幕缓存状态。
     * @param completedChunks 已完成的分块数量。
     * @param run 当前运行标识。
     * @param onProgress 分析进度通知。
     * @param isCurrent 可选的任务有效性检查。
     */
    private async notifyProgress(
        state: AnalysisState,
        completedChunks: number,
        run: ActiveAnalysis,
        onProgress?: (progress: number) => Promise<void> | void,
        isCurrent?: () => boolean,
    ): Promise<void> {
        this.assertCurrent(run, state, isCurrent);
        const progress = state.totalChunks === 0
            ? 100
            : Math.min(99, Math.round((completedChunks / state.totalChunks) * 100));
        state.progress = progress;
        if (onProgress) {
            await onProgress(progress);
        }
    }

    /**
     * 确认共享分析任务仍然有效。
     *
     * @param run 当前运行标识。
     * @param state 当前字幕缓存状态。
     * @param isCurrent 可选的外部身份检查。
     */
    private assertCurrent(
        run: ActiveAnalysis,
        state: AnalysisState,
        isCurrent?: () => boolean,
    ): void {
        if (this.activeAnalysis?.runId !== run.runId) {
            throw new Error('SUBTITLE_VOCABULARY_ANALYSIS_REPLACED');
        }
        if (this.states.get(run.fileHash) !== state || state.vocabularyRevision !== this.wordMatchService.getVocabularyRevision()) {
            throw new Error('SUBTITLE_VOCABULARY_ANALYSIS_INVALIDATED');
        }
        if (isCurrent && !isCurrent()) {
            throw new Error('SUBTITLE_VOCABULARY_ANALYSIS_CANCELLED');
        }
    }
}
