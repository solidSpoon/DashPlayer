import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { injectable } from 'inversify';
import { getMainLogger } from '@/backend/infrastructure/logger';
import type LocalMtService from '@/backend/services/LocalMtService';
import { concurrency } from '@/backend/utils/concurrency';
import { getRuntimeResourcePath } from '@/backend/utils/runtimeEnv';

/** 一个常驻翻译进程。每批只读一行，进程关闭后禁止复用其响应流。 */
class TranslationProcess {
    private readonly child = spawn(getRuntimeResourcePath('lib', 'tinytranslate',
        process.platform === 'win32' ? 'dash-tinytranslate.exe' : 'dash-tinytranslate'), { windowsHide: true });
    private readonly lines = createInterface({ input: this.child.stdout })[Symbol.asyncIterator]();
    private failure?: Error;
    private readonly closed: Promise<void>;
    private ready = false;

    /** 监听启动和管道错误，退出时通知持有者清除进程引用。 */
    constructor(onClose: () => void) {
        /** 记录第一个错误，关闭管道唤醒等待中的读操作。 */
        const fail = (error: Error) => {
            this.failure ??= error;
            this.child.kill();
        };
        this.child.on('error', fail);
        this.child.stdin.on('error', fail);
        this.child.stdout.on('error', fail);
        this.child.stderr.resume();
        this.closed = new Promise(resolve => {
            this.child.once('close', (code, signal) => {
                this.failure ??= new Error(`内置翻译进程退出（${signal ?? code}）`);
                onClose();
                resolve();
            });
        });
    }

    /** 读取下一条完整响应，进程提前退出时保留原始错误。 */
    private async read(): Promise<string> {
        const result = await this.lines.next();
        if (result.done) {
            await this.closed;
            throw this.failure;
        }
        return result.value;
    }

    /**
     * 按输入顺序返回每句推理结果，保留空字符串供业务层判断。
     * 启动期间允许队列取消，发出批次后仅响应强取消，避免错读上一批结果。
     */
    async translate(texts: string[], signal: AbortSignal, queueSignal?: AbortSignal): Promise<string[]> {
        /** 中断进程，下一批重新建立管道。 */
        const abort = () => { this.child.kill(); };
        signal.throwIfAborted();
        queueSignal?.throwIfAborted();
        signal.addEventListener('abort', abort);
        try {
            if (!this.ready) {
                queueSignal?.addEventListener('abort', abort);
                const header = await this.read();
                queueSignal?.removeEventListener('abort', abort);
                queueSignal?.throwIfAborted();
                if (header !== 'ready') throw new Error('内置翻译程序启动响应异常');
                this.ready = true;
            }
            signal.throwIfAborted();
            this.child.stdin.write(JSON.stringify(texts) + '\n');
            const result: unknown = JSON.parse(await this.read());
            signal.throwIfAborted();
            if (!Array.isArray(result) || !result.every(item => typeof item === 'string')) {
                throw new Error('内置翻译未返回字符串数组');
            }
            if (result.length !== texts.length) {
                throw new Error(`内置翻译返回的条数不一致：应为 ${texts.length} 条，实际 ${result.length} 条`);
            }
            return result.map(item => item.trim());
        } catch (error) {
            signal.throwIfAborted();
            if (!this.ready) queueSignal?.throwIfAborted();
            throw error;
        } finally {
            signal.removeEventListener('abort', abort);
            queueSignal?.removeEventListener('abort', abort);
        }
    }

    /** 终止并等到管道完全关闭，避免残留子进程。 */
    async stop(): Promise<void> {
        this.child.kill();
        await this.closed;
    }
}

/** 按需启动内置英译中程序，串行复用模型，空闲十五分钟后释放。 */
@injectable()
export class LocalMtRuntime implements LocalMtService {
    private readonly logger = getMainLogger('LocalMtRuntime');
    private worker?: TranslationProcess;
    private idle?: ReturnType<typeof setTimeout>;
    private readonly shutdownSignal = new AbortController();

    /** 按原顺序翻译整批字幕，排队和执行共用两分钟超时。 */
    public async translateLines(texts: string[], signal?: AbortSignal, queueSignal?: AbortSignal): Promise<string[]> {
        if (!texts.length) return [];
        const signals = [AbortSignal.timeout(120_000), this.shutdownSignal.signal];
        if (signal) signals.push(signal);
        const active = AbortSignal.any(signals);
        const waiting = queueSignal ? AbortSignal.any([...signals, queueSignal]) : active;
        return concurrency.withSemaphore('localMt', async () => {
            waiting.throwIfAborted();
            clearTimeout(this.idle);
            const worker = this.worker ??= new TranslationProcess(() => {
                if (this.worker === worker) this.worker = undefined;
            });
            const started = Date.now();
            try {
                const result = await worker.translate(texts, active, queueSignal);
                this.logger.info('local mt batch translated', { count: texts.length, durationMs: Date.now() - started });
                this.idle = setTimeout(() => { void this.unload(); }, 15 * 60_000);
                return result;
            } catch (error) {
                await worker.stop();
                throw error;
            }
        }, { signal: waiting });
    }

    /** 等当前批次完成后释放模型，后续请求可重新启动。 */
    public async unload(): Promise<void> {
        await concurrency.withSemaphore('localMt', async () => {
            clearTimeout(this.idle);
            await this.worker?.stop();
        });
    }

    /** 退出时中断在途翻译并取消排队请求。 */
    public async shutdown(): Promise<void> {
        this.shutdownSignal.abort();
        await this.unload();
    }
}
