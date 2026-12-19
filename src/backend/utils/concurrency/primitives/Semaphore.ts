import {
    type AcquireOptions,
    ConcurrencyCancelledError,
    ConcurrencyTimeoutError,
    CONCURRENCY_HOLD_LOG_THRESHOLD_MS,
    CONCURRENCY_WAIT_LOG_THRESHOLD_MS,
    type Permit,
    safeLog,
    type SemaphoreOptions,
    type SemaphoreSnapshot,
} from '@/backend/utils/concurrency/types';
import { detachTimer } from '@/common/utils/detach-timer';

/** 等待中的许可申请，优先级只影响入队位置。 */
type QueueWaiter = {
    interactive: boolean;
    resolve: (permit: Permit) => void;
    reject: (error: Error) => void;
    cleanup: () => void;
    settled: boolean;
    queuedAt: number;
};

/**
 * 信号量接口。
 */
export interface Semaphore {
    /**
     * 获取一个许可；若资源不足则按优先级入队，同级先进先出。
     * @param options 等待控制选项。
     * @returns 可释放的许可句柄。
     */
    acquire(options?: AcquireOptions): Promise<Permit>;
    /**
     * 立即尝试获取许可，不阻塞等待。
     * @returns 成功时返回许可，失败返回 null。
     */
    tryAcquire(): Permit | null;
    /**
     * 在许可保护下执行异步任务，并在结束后自动释放。
     * @param task 需要执行的异步任务。
     * @param options 等待控制选项。
     * @returns 任务返回值。
     */
    runExclusive<T>(task: () => Promise<T>, options?: AcquireOptions): Promise<T>;
    /**
     * 返回当前状态快照。
     * @returns 快照信息。
     */
    snapshot(): SemaphoreSnapshot;
}

/**
 * 创建一个具备同级先进先出、可取消与可超时能力的信号量。
 * @param options 初始化选项。
 * @returns 信号量实例。
 */
export function createSemaphore(options: SemaphoreOptions): Semaphore {
    if (!Number.isInteger(options.capacity) || options.capacity <= 0) {
        throw new Error('Semaphore capacity 必须是大于 0 的整数');
    }

    const name = options.name ?? 'semaphore';
    const kind = options.kind ?? 'semaphore';
    const loggerRef = options.logger;
    const capacity = options.capacity;
    let inUse = 0;
    const waiters: QueueWaiter[] = [];

    /**
     * 构造幂等许可对象。
     *
     * 持有期间超过阈值即记一条 warn：任务卡死把锁占死这类故障永远走不到 release，
     * 只有持有期间的定时器能在卡住的当场留下"占用时长 + 当时排队人数"的证据。
     * @returns 许可。
     */
    function createPermit(): Permit {
        let released = false;
        const acquiredAt = Date.now();
        const holdTimer = setTimeout(() => {
            safeLog(loggerRef, 'warn', 'long hold detected', {
                name,
                kind,
                heldMs: Date.now() - acquiredAt,
                queueLen: waiters.length,
                inUse,
                capacity,
            });
        }, CONCURRENCY_HOLD_LOG_THRESHOLD_MS);
        detachTimer(holdTimer);
        return {
            release: () => {
                if (released) {
                    return;
                }
                released = true;
                clearTimeout(holdTimer);
                if (inUse > 0) {
                    inUse -= 1;
                }
                drainQueue();
            },
        };
    }

    /**
     * 按队列顺序从等待队列中唤醒可执行请求。
     */
    function drainQueue(): void {
        while (inUse < capacity && waiters.length > 0) {
            const waiter = waiters.shift();
            if (!waiter || waiter.settled) {
                continue;
            }
            waiter.settled = true;
            waiter.cleanup();
            inUse += 1;
            waiter.resolve(createPermit());
            const waitMs = Date.now() - waiter.queuedAt;
            if (waitMs > CONCURRENCY_WAIT_LOG_THRESHOLD_MS) {
                safeLog(loggerRef, 'debug', 'semaphore wait passed', { name, kind, waitMs, queueLen: waiters.length });
            }
        }
    }

    /**
     * 将等待项从队列中移除。
     * @param target 目标等待项。
     */
    function removeWaiter(target: QueueWaiter): void {
        const index = waiters.indexOf(target);
        if (index >= 0) {
            waiters.splice(index, 1);
        }
    }

    /**
     * 统一处理取消与超时逻辑。
     * @param waiter 当前等待项。
     * @param error 需要抛出的错误。
     */
    function settleWaiterError(waiter: QueueWaiter, error: Error): void {
        if (waiter.settled) {
            return;
        }
        waiter.settled = true;
        waiter.cleanup();
        removeWaiter(waiter);
        waiter.reject(error);
    }

    return {
        /** 空闲时直接发放许可，否则按优先级排队并监听取消。 */
        async acquire(acquireOptions?: AcquireOptions): Promise<Permit> {
            if (inUse < capacity && waiters.length === 0) {
                inUse += 1;
                return createPermit();
            }

            return await new Promise<Permit>((resolve, reject) => {
                let timeoutId: ReturnType<typeof setTimeout> | undefined;
                let abortListener: (() => void) | undefined;

                const waiter: QueueWaiter = {
                    resolve,
                    reject,
                    interactive: acquireOptions?.priority === 'interactive',
                    settled: false,
                    queuedAt: Date.now(),
                    cleanup: () => {
                        if (timeoutId) {
                            clearTimeout(timeoutId);
                            timeoutId = undefined;
                        }
                        if (abortListener && acquireOptions?.signal) {
                            acquireOptions.signal.removeEventListener('abort', abortListener);
                            abortListener = undefined;
                        }
                    },
                };

                if (acquireOptions?.signal?.aborted) {
                    settleWaiterError(waiter, new ConcurrencyCancelledError(`[${name}] 获取许可已取消`));
                    safeLog(loggerRef, 'debug', 'semaphore acquire cancelled', { name, kind, queueLen: waiters.length });
                    return;
                }

                if (typeof acquireOptions?.timeoutMs === 'number') {
                    timeoutId = setTimeout(() => {
                        settleWaiterError(waiter, new ConcurrencyTimeoutError(`[${name}] 获取许可超时`));
                        safeLog(loggerRef, 'warn', 'semaphore acquire timeout', {
                            name,
                            kind,
                            waitMs: Date.now() - waiter.queuedAt,
                            queueLen: waiters.length,
                        });
                    }, acquireOptions.timeoutMs);
                }

                if (acquireOptions?.signal) {
                    abortListener = () => {
                        settleWaiterError(waiter, new ConcurrencyCancelledError(`[${name}] 获取许可已取消`));
                        safeLog(loggerRef, 'debug', 'semaphore acquire cancelled', { name, kind, queueLen: waiters.length });
                    };
                    acquireOptions.signal.addEventListener('abort', abortListener, { once: true });
                }

                const index = waiter.interactive ? waiters.findIndex(item => !item.interactive) : -1;
                if (index < 0) waiters.push(waiter);
                else waiters.splice(index, 0, waiter);
                drainQueue();
            });
        },

        tryAcquire(): Permit | null {
            if (inUse >= capacity || waiters.length > 0) {
                return null;
            }
            inUse += 1;
            return createPermit();
        },

        async runExclusive<T>(task: () => Promise<T>, acquireOptions?: AcquireOptions): Promise<T> {
            const permit = await this.acquire(acquireOptions);
            try {
                return await task();
            } finally {
                permit.release();
            }
        },

        snapshot(): SemaphoreSnapshot {
            return {
                name,
                capacity,
                inUse,
                waiting: waiters.length,
            };
        },
    };
}
