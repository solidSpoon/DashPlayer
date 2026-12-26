import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import axios, { isCancel } from 'axios';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { concurrency } from '@/backend/utils/concurrency';
import { getMainLogger } from '@/backend/infrastructure/logger';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import { probeReachableDownloadUrl } from '@/backend/utils/probeDownloadUrl';
import type { FileModelStatus, ModelFile, ModelSource } from '@/common/contracts/file-model';

/** 多文件模型的安装清单及独立的任务队列、进度通知。 */
interface ModelConfig {
    id: string;
    files: readonly ModelFile[];
    sources: readonly ModelSource[];
    semaphore: 'localMt' | 'tts';
    progress: 'settings/local-mt-download-progress' | 'settings/tts-model-download-progress';
}

const IDLE_UNLOAD_MS = 15 * 60 * 1000;

/** 管理多文件模型的校验、续传及推理会话生命周期，安装与推理互斥。 */
export abstract class FileModelRuntime {
    protected readonly logger;
    private readonly total: number;
    private activeDownload: { task: Promise<void>; abort: AbortController } | null = null;
    private idleTimer: ReturnType<typeof setTimeout> | null = null;
    private busy = 0;
    private phase: FileModelStatus['phase'] = 'idle';
    private downloaded = 0;
    private lastProgressAt = 0;
    /** 最近一次下载失败原因；成功后清除，切页后仍可查看。 */
    private downloadError: string | null = null;

    /** 由具体引擎提供清单和通知通道。 */
    protected constructor(
        private readonly directories: StorageDirectoryProvider,
        private readonly rendererGateway: RendererGateway,
        private readonly config: ModelConfig,
    ) {
        this.logger = getMainLogger(config.id);
        this.total = config.files.reduce((sum, file) => sum + file.bytes, 0);
    }

    /** 是否已创建或正在加载推理会话。 */
    protected abstract get loaded(): boolean;

    /** 释放具体引擎的会话。 */
    protected abstract disposePipeline(): Promise<void>;

    /** 模型安装目录：媒体库 models 目录下的 <模型 id>，与其它模型同级。 */
    protected async modelPath(): Promise<string> {
        const modelsRoot = await this.directories.provideDirectory(StorageDirectoryTarget.MODELS);
        return path.join(modelsRoot, this.config.id);
    }

    /** 推送节流后的下载快照；阶段变化和终态始终立即发出。 */
    private emitProgress(force = false): void {
        const now = Date.now();
        if (!force && now - this.lastProgressAt < 100) return;
        this.lastProgressAt = now;
        this.rendererGateway.fireAndForget(this.config.progress, {
            phase: this.phase,
            downloaded: this.downloaded,
            total: this.total,
        });
    }

    /** 返回单个文件的完整安装路径。 */
    private filePathFor(modelPath: string, relativePath: string): string {
        return path.join(modelPath, relativePath);
    }

    /** 按仓库基址拼出单个文件的下载地址（resolve 基址已含分支名）。 */
    private fileUrl(resolveBase: string, file: ModelFile): string {
        return `${resolveBase}/${file.path}`;
    }

    /**
     * 选定本次下载使用的仓库基址：多候选时先并行探测可达性，按声明顺序取第一个可达的
     * （国内镜像在前），全部不可达时提示手动下载。
     *
     * 逐个文件的 SHA256 校验是跨源下载的安全兜底：镜像与官方是同一仓库的
     * 逐字节镜像，内容不一致会被校验拒绝；已有 .part 续传同理。
     */
    private async resolveBaseUrl(signal: AbortSignal): Promise<string> {
        const probeFile = this.config.files[0];
        const candidates = this.config.sources.map((source) => this.fileUrl(source.resolveBase, probeFile));
        const reachable = await probeReachableDownloadUrl(candidates, signal);
        signal.throwIfAborted();
        if (!reachable) throw new Error('无法连接模型仓库，请检查网络或手动下载');
        return this.config.sources[candidates.indexOf(reachable)].resolveBase;
    }

    /** 查询文件大小；不存在返回 0，其余错误显式抛出。 */
    private async fileSize(file: string): Promise<number> {
        try {
            const stat = await fs.promises.stat(file);
            return stat.isFile() ? stat.size : 0;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
            throw error;
        }
    }

    /**
     * 校验安装完整性：全部文件字节数匹配且存在 .complete 标记。
     *
     * .complete 由安装流程在逐文件 SHA256 校验通过后写入；缺失或大小不符
     * 都视为未安装，由用户重新下载。
     */
    protected async isReady(modelPath: string): Promise<boolean> {
        try {
            await fs.promises.access(path.join(modelPath, '.complete'));
        } catch {
            return false;
        }
        for (const file of this.config.files) {
            if (await this.fileSize(this.filePathFor(modelPath, file.path)) !== file.bytes) {
                return false;
            }
        }
        return true;
    }

    /** 下载已就绪字节数：完整文件计全量，续传文件计已有部分。 */
    private async settledBytes(modelPath: string): Promise<number> {
        let total = 0;
        for (const file of this.config.files) {
            const finalPath = this.filePathFor(modelPath, file.path);
            const partialPath = `${finalPath}.part`;
            const finalSize = await this.fileSize(finalPath);
            total += finalSize === file.bytes ? finalSize : await this.fileSize(partialPath);
        }
        return total;
    }

    /** 返回安装目录、下载来源及进度。 */
    public async getStatus(): Promise<FileModelStatus> {
        const modelPath = await this.modelPath();
        const downloading = this.activeDownload !== null;
        return {
            ready: await this.isReady(modelPath),
            phase: downloading ? this.phase : 'idle',
            downloaded: downloading ? this.downloaded : await this.settledBytes(modelPath),
            total: this.total,
            modelPath,
            downloadUrls: this.config.sources.map((source) => source.pageUrl),
            error: this.downloadError,
        };
    }

    /** 启动唯一模型的下载；进行中的下载或推理会拒绝新任务。 */
    public async download(): Promise<void> {
        if (this.activeDownload) throw new Error('模型正在下载，请等待完成');
        if (this.busy > 0) throw new Error('模型正在使用，请稍后下载');
        this.phase = 'downloading';
        this.downloadError = null;
        this.downloaded = 0;
        const abort = new AbortController();
        this.emitProgress(true);
        const signal = abort.signal;
        const task = this.install(signal);
        this.activeDownload = { task, abort };
        try {
            await task;
        } catch (error) {
            if (!signal.aborted) {
                this.downloadError = error instanceof Error ? error.message : String(error);
                this.logger.error('model download failed', { error });
            }
            throw error;
        } finally {
            this.phase = 'idle';
            this.activeDownload = null;
            this.emitProgress(true);
        }
    }

    /**
     * 逐文件下载、SHA256 校验并原子重命名；全部文件就绪后写入 .complete。
     *
     * 已有文件也要校验；未完成的续传，损坏数据显式报错。
     */
    private async install(signal: AbortSignal): Promise<void> {
        this.clearIdleTimer();
        await concurrency.withSemaphore(this.config.semaphore, () => this.disposePipeline());
        signal.throwIfAborted();
        const modelPath = await this.modelPath();
        await fs.promises.mkdir(modelPath, { recursive: true });
        await fs.promises.rm(path.join(modelPath, '.complete'), { force: true });
        this.downloaded = await this.settledBytes(modelPath);
        this.logger.info('model download started', { downloaded: this.downloaded });

        // 手动放好全部文件后只需校验：惰性探测，避免为纯校验白等一轮网络探测。
        let baseUrl: string | null = null;
        for (const file of this.config.files) {
            const finalPath = this.filePathFor(modelPath, file.path);
            const complete = await this.fileSize(finalPath) === file.bytes;
            const source = complete ? finalPath : finalPath + '.part';
            const existing = await this.fileSize(source);
            if (existing > file.bytes) throw new Error('续传文件过大，请删除模型后重新下载');
            if (existing < file.bytes) {
                baseUrl ??= await this.resolveBaseUrl(signal);
                await fs.promises.mkdir(path.dirname(finalPath), { recursive: true });
                await this.fetchFile(baseUrl, file, source, existing, signal);
            }
            this.phase = 'verifying';
            this.emitProgress(true);
            const hash = createHash('sha256');
            const stream = fs.createReadStream(source, { signal });
            for await (const chunk of stream) hash.update(chunk);
            if (hash.digest('hex') !== file.sha256) {
                // 损坏的 .part 续传永远过不了校验，顺手删除让「重新下载」一步到位。
                if (!complete) await fs.promises.rm(source, { force: true });
                throw new Error(`模型文件 SHA256 校验失败，请删除模型后重新下载：${file.path}`);
            }
            this.phase = 'downloading';
            signal.throwIfAborted();
            if (!complete) await fs.promises.rename(source, finalPath);
        }
        await fs.promises.writeFile(path.join(modelPath, '.complete'), `${this.config.id}\n`);
        this.logger.info('model installed', { model: this.config.id });
    }

    /** 续传单个文件，校验服务器返回的范围和最终大小。 */
    private async fetchFile(baseUrl: string, file: ModelFile, partialPath: string, existing: number, signal: AbortSignal): Promise<void> {
        const response = await axios.get(this.fileUrl(baseUrl, file), {
            // Node adapter 下 timeout 是 socket 空闲超时而非总时长，慢速连接不会误断。
            responseType: 'stream', signal, timeout: 60_000,
            headers: existing > 0 ? { Range: `bytes=${existing}-` } : {},
        });
        const resumed = response.status === 206;
        if (resumed && response.headers['content-range'] !== `bytes ${existing}-${file.bytes - 1}/${file.bytes}`) {
            response.data.destroy();
            throw new Error(`模型下载服务器返回了错误的续传范围：${file.path}`);
        }
        if (!resumed) this.downloaded -= existing;
        response.data.on('data', (chunk: Buffer) => {
            this.downloaded += chunk.length;
            this.emitProgress();
        });
        const { pipeline: streamPipeline } = await import('node:stream/promises');
        await streamPipeline(response.data, fs.createWriteStream(partialPath, { flags: resumed ? 'a' : 'w' }), { signal });

        if (await this.fileSize(partialPath) !== file.bytes) {
            throw new Error(`模型文件下载不完整，请继续下载：${file.path}`);
        }
    }

    /** 中止下载并等待流关闭。 */
    public async cancelDownload(): Promise<void> {
        const task = this.activeDownload?.task;
        if (!task) return;
        this.activeDownload?.abort.abort();
        await task.catch((error) => {
            if (!isCancel(error) && error?.name !== 'AbortError') throw error;
        });
    }

    /** 删除模型目录；先取消下载，释放原生推理会话后删除文件；推理进行中时拒绝。 */
    public async deleteModel(): Promise<void> {
        if (this.activeDownload) throw new Error('模型正在下载，请先取消下载');
        if (this.busy > 0) throw new Error('模型正在使用，请稍后删除');
        this.busy++;
        this.clearIdleTimer();
        try {
            await this.cancelDownload();
            // 等待在途推理结束后释放原生 ONNX 会话，再删模型目录。
            await concurrency.withSemaphore(this.config.semaphore, async () => {
                await this.disposePipeline();
                const modelPath = await this.modelPath();
                await fs.promises.rm(modelPath, { force: true, recursive: true });
                this.downloadError = null;
            });
        } finally { this.busy--; }
    }

    /** 清除空闲卸载计时器。 */
    private clearIdleTimer(): void {
        if (this.idleTimer) {
            clearTimeout(this.idleTimer);
            this.idleTimer = null;
        }
    }

    /** 无在途任务且已加载会话时，武装空闲卸载计时器。 */
    private armIdleUnloadIfNeeded(): void {
        if (this.idleTimer || this.busy > 0 || !this.loaded) return;
        this.idleTimer = setTimeout(() => {
            this.idleTimer = null;
            void this.unload().catch((error) => this.logger.warn('idle unload failed', { error }));
        }, IDLE_UNLOAD_MS);
        this.idleTimer.unref();
    }

    /** 释放当前空闲的推理会话，保留模型下载任务。 */
    public async unload(): Promise<void> {
        this.clearIdleTimer();
        if (!this.loaded || this.busy > 0) return;
        await concurrency.withSemaphore(this.config.semaphore, async () => {
            if (this.busy === 0) {
                await this.disposePipeline();
            }
        });
    }

    /** 应用退出时取消下载并释放推理会话。 */
    public async shutdown(): Promise<void> {
        this.clearIdleTimer();
        await this.cancelDownload();
        await concurrency.withSemaphore(this.config.semaphore, async () => {
            await this.disposePipeline();
        });
    }

    /** 在专用信号量内执行（支持排队期取消）；占用期间暂停空闲卸载，结束后重新计时。 */
    protected async runExclusive<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
        if (this.activeDownload) throw new Error('模型正在下载');
        this.busy++;
        this.clearIdleTimer();
        try {
            return await concurrency.withSemaphore(this.config.semaphore, fn, signal ? { signal } : undefined);
        } finally {
            this.busy--;
            this.armIdleUnloadIfNeeded();
        }
    }
}
