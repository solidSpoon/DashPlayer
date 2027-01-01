import { describe, expect, it, vi } from 'vitest';
import SubtitleTranslationScheduler, {
    type SubtitleTranslationBatchRequest,
    type SubtitleTranslationBatchResult,
    type SubtitleTranslationDemand,
} from '../SubtitleTranslationScheduler';

/** 测试用翻译配置上下文；调度器对上下文形状无要求。 */
interface TestContext {
    tag: string;
}

/** 可手工控制完成时机的批次执行器返回值。 */
interface DeferredBatch {
    promise: Promise<SubtitleTranslationBatchResult>;
    resolve: (result: SubtitleTranslationBatchResult) => void;
    reject: (error: unknown) => void;
}

/** 组装一个标准需求：10 句字幕按 5 句一批，共两个批次。 */
const buildDemand = (overrides: Partial<SubtitleTranslationDemand<TestContext>> = {}): SubtitleTranslationDemand<TestContext> => ({
    fileHash: 'file-a',
    currentIndex: 0,
    demandId: 1,
    rendererSessionId: 'renderer-1',
    sentenceIndices: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    profileKey: 'local-mt#tinytranslate-en-zh#zh#',
    context: { tag: 'local-mt' },
    ...overrides,
});

const createDeferred = (): DeferredBatch => {
    let resolve!: (result: SubtitleTranslationBatchResult) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<SubtitleTranslationBatchResult>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
};

/** 排空调度器内部的 Promise 链，让批次完成路径执行完毕。 */
const flushAsync = async (): Promise<void> => {
    for (let i = 0; i < 5; i += 1) {
        await Promise.resolve();
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
};

describe('字幕翻译调度器', () => {
    it('释放单文件会话时仅软取消排队信号、放行已在途推理，且不重试或进入死信', async () => {
        const inFlight: Array<{ request: SubtitleTranslationBatchRequest<TestContext>; deferred: DeferredBatch }> = [];
        const onBatchRequeued = vi.fn();
        const onBatchDeadLetter = vi.fn();
        const onBatchDropped = vi.fn();
        const scheduler = new SubtitleTranslationScheduler<TestContext>({
            executeBatch: (request) => {
                const deferred = createDeferred();
                inFlight.push({ request, deferred });
                return deferred.promise;
            },
            onBatchRequeued,
            onBatchDeadLetter,
            onBatchDropped,
        });

        scheduler.updateDemand(buildDemand());
        expect(inFlight).toHaveLength(2);

        scheduler.release('file-a', 'renderer-1');
        // 仅触发排队取消信号，已在途推理保持强取消信号未中止以便收尾写入缓存。
        expect(inFlight[0].request.queueSignal.aborted).toBe(true);
        expect(inFlight[1].request.queueSignal.aborted).toBe(true);
        expect(inFlight[0].request.signal.aborted).toBe(false);
        expect(inFlight[1].request.signal.aborted).toBe(false);

        inFlight[0].deferred.resolve({ completedIndices: [0, 1, 2, 3, 4], failedIndices: [], cancelled: false });
        inFlight[1].deferred.resolve({ completedIndices: [], failedIndices: [5, 6, 7, 8, 9], cancelled: false });
        await flushAsync();

        expect(inFlight).toHaveLength(2);
        expect(onBatchRequeued).not.toHaveBeenCalled();
        expect(onBatchDeadLetter).not.toHaveBeenCalled();
        expect(onBatchDropped).not.toHaveBeenCalled();
    });

    it('全局释放会话时同时触发强取消与排队取消信号以中止所有在途推理', async () => {
        const inFlight: Array<{ request: SubtitleTranslationBatchRequest<TestContext>; deferred: DeferredBatch }> = [];
        const onBatchError = vi.fn();
        const onBatchDeadLetter = vi.fn();
        const scheduler = new SubtitleTranslationScheduler<TestContext>({
            executeBatch: (request) => {
                const deferred = createDeferred();
                inFlight.push({ request, deferred });
                return deferred.promise;
            },
            onBatchError,
            onBatchDeadLetter,
        });

        scheduler.updateDemand(buildDemand());
        scheduler.releaseAll();

        expect(inFlight[0].request.queueSignal.aborted).toBe(true);
        expect(inFlight[0].request.signal.aborted).toBe(true);
        expect(inFlight[1].request.queueSignal.aborted).toBe(true);
        expect(inFlight[1].request.signal.aborted).toBe(true);

        inFlight[0].deferred.reject(new Error('强制中止'));
        inFlight[1].deferred.resolve({ completedIndices: [], failedIndices: [], cancelled: true });
        await flushAsync();

        expect(onBatchError).not.toHaveBeenCalled();
        expect(onBatchDeadLetter).not.toHaveBeenCalled();
    });

    it('释放会话后已被软取消的批次即使意外抛出异常，也不再上报或进入死信', async () => {
        const inFlight: Array<{ request: SubtitleTranslationBatchRequest<TestContext>; deferred: DeferredBatch }> = [];
        const onBatchError = vi.fn();
        const onBatchDeadLetter = vi.fn();
        const scheduler = new SubtitleTranslationScheduler<TestContext>({
            executeBatch: (request) => {
                const deferred = createDeferred();
                inFlight.push({ request, deferred });
                return deferred.promise;
            },
            onBatchError,
            onBatchDeadLetter,
        });

        scheduler.updateDemand(buildDemand());
        scheduler.release('file-a', 'renderer-1');
        expect(inFlight[0].request.queueSignal.aborted).toBe(true);
        expect(inFlight[0].request.signal.aborted).toBe(false);

        inFlight[0].deferred.reject(new Error('推理进程退出'));
        inFlight[1].deferred.resolve({ completedIndices: [5, 6, 7, 8, 9], failedIndices: [], cancelled: true });
        await flushAsync();

        expect(onBatchError).not.toHaveBeenCalled();
        expect(onBatchDeadLetter).not.toHaveBeenCalled();
        expect(inFlight).toHaveLength(2);
    });

    it('切换 renderer 会话后：旧会话批次触发排队取消、放行已在途工作，新会话批次立即调度', async () => {
        const inFlight: Array<{ request: SubtitleTranslationBatchRequest<TestContext>; deferred: DeferredBatch }> = [];
        const onBatchDeadLetter = vi.fn();
        const scheduler = new SubtitleTranslationScheduler<TestContext>({
            executeBatch: (request) => {
                const deferred = createDeferred();
                inFlight.push({ request, deferred });
                return deferred.promise;
            },
            onBatchDeadLetter,
        });

        scheduler.updateDemand(buildDemand({ demandId: 1, rendererSessionId: 'renderer-1' }));
        expect(inFlight).toHaveLength(2);

        scheduler.updateDemand(buildDemand({ demandId: 2, rendererSessionId: 'renderer-2' }));
        expect(inFlight).toHaveLength(4);
        expect(inFlight.slice(0, 2).map((batch) => batch.request.demandId)).toEqual([1, 1]);
        expect(inFlight.slice(2).map((batch) => batch.request.demandId)).toEqual([2, 2]);
        expect(inFlight[0].request.queueSignal.aborted).toBe(true);
        expect(inFlight[1].request.queueSignal.aborted).toBe(true);
        expect(inFlight[0].request.signal.aborted).toBe(false);
        expect(inFlight[2].request.queueSignal.aborted).toBe(false);

        for (const batch of inFlight) {
            batch.deferred.resolve({
                completedIndices: batch.request.indices,
                failedIndices: [],
                cancelled: false,
            });
        }
        await flushAsync();
        expect(onBatchDeadLetter).not.toHaveBeenCalled();
    });

    it('播放位置大幅跳转离窗时仅软取消排队信号；排队中止的批次跳回后重翻，已完成的批次跳回后直接复用', async () => {
        const sentenceIndices = Array.from({ length: 30 }, (_, index) => index);
        const inFlight: Array<{ request: SubtitleTranslationBatchRequest<TestContext>; deferred: DeferredBatch }> = [];
        const scheduler = new SubtitleTranslationScheduler<TestContext>({
            executeBatch: (request) => {
                const deferred = createDeferred();
                inFlight.push({ request, deferred });
                return deferred.promise;
            },
        });

        // 位置 0：窗口覆盖 [0..4]、[5..9]、[10..14]。
        scheduler.updateDemand(buildDemand({ currentIndex: 0, demandId: 1, sentenceIndices }));
        expect(inFlight.map((item) => item.request.indices[0])).toEqual([0, 5, 10]);

        // 大幅跳到位置 25：旧窗口三个任务离开新窗口 [20..29]，触发排队取消并立即让出调度槽位。
        scheduler.updateDemand(buildDemand({ currentIndex: 25, demandId: 2, sentenceIndices }));
        expect(inFlight[0].request.queueSignal.aborted).toBe(true);
        expect(inFlight[1].request.queueSignal.aborted).toBe(true);
        expect(inFlight[2].request.queueSignal.aborted).toBe(true);
        expect(inFlight[0].request.signal.aborted).toBe(false);
        expect(inFlight.slice(3).map((item) => item.request.indices[0])).toEqual([25, 20]);

        // 模拟：批次 0（已在推理中）正常完成；批次 5、10（还在排队）被取消出队。
        inFlight[0].deferred.resolve({ completedIndices: [0, 1, 2, 3, 4], failedIndices: [], cancelled: false });
        inFlight[1].deferred.resolve({ completedIndices: [], failedIndices: [], cancelled: true });
        inFlight[2].deferred.resolve({ completedIndices: [], failedIndices: [], cancelled: true });
        await flushAsync();

        // 跳回位置 0：已完成的首批 [0..4] 不重复调度，被取消的 [5..9] 和 [10..14] 重新入队执行。
        scheduler.updateDemand(buildDemand({ currentIndex: 0, demandId: 3, sentenceIndices }));
        expect(inFlight.slice(5).map((item) => item.request.indices[0])).toEqual([5, 10]);
    });

    it('附着会话的批次失败后按现有规则重新入队并再次执行', async () => {
        const inFlight: Array<{ request: SubtitleTranslationBatchRequest<TestContext>; deferred: DeferredBatch }> = [];
        const scheduler = new SubtitleTranslationScheduler<TestContext>({
            executeBatch: (request) => {
                const deferred = createDeferred();
                inFlight.push({ request, deferred });
                return deferred.promise;
            },
        });

        scheduler.updateDemand(buildDemand());
        inFlight[0].deferred.resolve({ completedIndices: [0, 1, 2, 3, 4], failedIndices: [], cancelled: false });
        await flushAsync();
        inFlight[1].deferred.resolve({ completedIndices: [], failedIndices: [5, 6, 7, 8, 9], cancelled: false });
        await flushAsync();

        // 失败批次重新入队并立即重新执行，携带递增的重试计数。
        expect(inFlight).toHaveLength(3);
        expect(inFlight[2].request.requeueCount).toBe(1);
        expect(inFlight[2].request.indices).toEqual([5, 6, 7, 8, 9]);
        expect(inFlight[2].request.signal.aborted).toBe(false);

        inFlight[2].deferred.resolve({ completedIndices: [5, 6, 7, 8, 9], failedIndices: [], cancelled: false });
        await flushAsync();
        expect(inFlight).toHaveLength(3);
    });
});
