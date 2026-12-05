import { runWithoutTrace } from '@/backend/infrastructure/logger';

/**
 * 视频学习片段队列中的裁切任务。
 */
export type LearningClipTask = {
    /** 源视频绝对路径。 */
    videoPath: string;
    /** 字幕缓存键。 */
    srtKey: string;
    /** 目标字幕行序号。 */
    indexInSrt: number;
    /** 当前片段命中的单词列表。 */
    matchedWords: string[];
    /** 用于去重的稳定片段键。 */
    clipKey: string;
    /** 字幕文件绝对路径，用于缓存缺失时重新加载。 */
    srtPath?: string;
};

/**
 * 单个裁切任务结束后的队列状态。
 */
export type LearningClipTaskResult = {
    /** 刚刚结束的任务。 */
    task: LearningClipTask;
    /** 执行失败时的原始异常。 */
    error?: unknown;
};

/**
 * 队列执行所需的业务回调。
 */
type VideoLearningClipTaskQueueOptions = {
    /** 执行单个裁切任务；支持注册当前子进程的取消句柄。 */
    execute: (task: LearningClipTask, registerCancel: (cancel: () => void) => void) => Promise<void>;
    /** 单个任务结束后同步业务状态。 */
    onTaskFinished: (result: LearningClipTaskResult) => Promise<void>;
    /** 队列消费循环出现非任务异常时显式报告。 */
    onQueueError: (error: unknown) => void;
};

/**
 * 被取消的任务摘要。
 */
export type CancelledLearningClipTasks = {
    /** 实际移除的等待任务数量。 */
    count: number;
    /** 受影响的字幕缓存键。 */
    srtKeys: Set<string>;
};

/**
 * 管理视频学习片段的等待队列和串行消费。
 *
 * 行为说明：
 * - 队列只负责任务状态、取消句柄管理与消费顺序，不感知字幕、ffmpeg、OSS、数据库或界面通知；
 * - 后台消费循环通过 `runWithoutTrace` 启动，避免沿用发起 IPC 的 `traceId`；
 * - 取消全部或指定视频任务时，除清理尚未开始的等待任务外，还会中止匹配的正在运行任务。
 */
export default class VideoLearningClipTaskQueue {
    /** 尚未开始执行的任务，按加入顺序消费。 */
    private readonly pendingTasks = new Map<string, LearningClipTask>();
    /** 当前正在执行的任务。 */
    private activeTask?: LearningClipTask;
    /** 当前正在执行任务的取消句柄。 */
    private activeCancel?: () => void;
    /** 当前正在执行任务在启动前是否已被请求取消。 */
    private activeCancelRequested = false;
    /** 当前运行中的消费循环 Promise，供应用退出时等待收尾。 */
    private drainPromise: Promise<void> | null = null;

    /**
     * 创建视频学习片段任务队列。
     *
     * @param options 单任务执行和状态通知回调。
     */
    public constructor(private readonly options: VideoLearningClipTaskQueueOptions) {}

    /**
     * 将未重复的裁切任务加入等待队列。
     *
     * 当前正在执行或已经等待的同键任务会被忽略，调用方需要显式调用 start 开始消费。
     *
     * @param tasks 待加入的裁切任务。
     * @returns 实际加入队列的任务数。
     */
    public enqueue(tasks: LearningClipTask[]): number {
        let addedCount = 0;
        for (const task of tasks) {
            if (this.activeTask?.clipKey === task.clipKey || this.pendingTasks.has(task.clipKey)) {
                continue;
            }
            this.pendingTasks.set(task.clipKey, task);
            addedCount++;
        }
        return addedCount;
    }

    /**
     * 启动队列消费。
     *
     * 已有消费循环时直接返回；消费过程中加入的新任务会被同一循环继续处理。
     */
    public start(): void {
        if (this.drainPromise || this.pendingTasks.size === 0) {
            return;
        }

        // 脱离发起方的 IPC traceId，后续每个任务仅凭自己的 job 检索。
        this.drainPromise = runWithoutTrace(() => this.drain());
    }

    /**
     * 返回当前正在执行和等待中的全部任务。
     *
     * @returns 以当前执行任务开头的只读快照。
     */
    public getTasks(): LearningClipTask[] {
        return [
            ...(this.activeTask ? [this.activeTask] : []),
            ...this.pendingTasks.values(),
        ];
    }

    /**
     * 返回指定字幕正在执行和等待中的任务。
     *
     * @param srtKey 字幕缓存键。
     * @returns 对应字幕的任务快照。
     */
    public getTasksBySrt(srtKey: string): LearningClipTask[] {
        return this.getTasks().filter((task) => task.srtKey === srtKey);
    }

    /**
     * 统计当前正在执行和等待中的任务总数。
     *
     * @returns 队列任务总数。
     */
    public getTaskCount(): number {
        return this.pendingTasks.size + (this.activeTask ? 1 : 0);
    }

    /**
     * 清空尚未开始执行的任务，并中止当前正在运行的任务（如有）。
     *
     * @returns 被移除的等待任务数量和受影响字幕（含当前中止任务）。
     */
    public cancelPendingTasks(): CancelledLearningClipTasks {
        const srtKeys = new Set<string>();
        for (const task of this.pendingTasks.values()) {
            srtKeys.add(task.srtKey);
        }

        const count = this.pendingTasks.size;
        this.pendingTasks.clear();

        if (this.activeTask) {
            srtKeys.add(this.activeTask.srtKey);
            this.requestCancelActiveTask();
        }

        return { count, srtKeys };
    }

    /**
     * 取消指定来源视频对应的全部等待任务及匹配中的当前运行任务。
     *
     * @param videoPath 源视频路径或名称。
     * @returns 被移除的等待任务数量和受影响字幕。
     */
    public cancelTasksByVideoPath(videoPath: string): CancelledLearningClipTasks {
        const srtKeys = new Set<string>();
        let count = 0;
        for (const [clipKey, task] of this.pendingTasks.entries()) {
            if (task.videoPath === videoPath) {
                srtKeys.add(task.srtKey);
                this.pendingTasks.delete(clipKey);
                count++;
            }
        }

        if (this.activeTask && this.activeTask.videoPath === videoPath) {
            srtKeys.add(this.activeTask.srtKey);
            this.requestCancelActiveTask();
        }

        return { count, srtKeys };
    }

    /**
     * 停止队列并等待当前运行任务自然退出，用于应用关闭收尾。
     */
    public async shutdown(): Promise<void> {
        this.cancelPendingTasks();
        if (this.drainPromise) {
            await this.drainPromise;
        }
    }

    /**
     * 标记并触发当前运行任务的取消句柄。
     */
    private requestCancelActiveTask(): void {
        this.activeCancelRequested = true;
        this.activeCancel?.();
    }

    /**
     * 顺序消费全部等待任务。
     *
     * 消费循环异常会交给调用方报告；只要仍有等待任务，循环会重新启动。
     */
    private async drain(): Promise<void> {
        try {
            while (await this.processNextTask()) {
                // 返回值已经表达是否取得任务，无需轮询或额外等待。
            }
        } catch (error) {
            this.options.onQueueError(error);
        } finally {
            this.drainPromise = null;
            if (this.pendingTasks.size > 0) {
                this.start();
            }
        }
    }

    /**
     * 取得并执行队首任务。
     *
     * 同步互斥锁已下沉到存储与入库阶段，FFmpeg 转码期间不再阻塞同步或删除流程。
     *
     * @returns 实际取得任务时返回 true。
     */
    private async processNextTask(): Promise<boolean> {
        const task = this.pendingTasks.values().next().value as LearningClipTask | undefined;
        if (!task) {
            return false;
        }

        this.pendingTasks.delete(task.clipKey);
        this.activeTask = task;
        this.activeCancel = undefined;
        this.activeCancelRequested = false;

        let error: unknown;
        try {
            await this.options.execute(task, (cancel) => {
                if (this.activeTask !== task) {
                    return;
                }
                this.activeCancel = cancel;
                if (this.activeCancelRequested) {
                    cancel();
                }
            });
        } catch (cause) {
            error = cause;
        } finally {
            this.activeTask = undefined;
            this.activeCancel = undefined;
            this.activeCancelRequested = false;
        }

        await this.options.onTaskFinished({
            task,
            error,
        });
        return true;
    }
}
