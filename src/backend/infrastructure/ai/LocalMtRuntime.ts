import { inject, injectable } from 'inversify';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import axios, { isCancel } from 'axios';
import type { pipeline, TranslationOutput } from '@huggingface/transformers';
import TYPES from '@/backend/ioc/types';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { concurrency } from '@/backend/utils/concurrency';
import { getMainLogger } from '@/backend/infrastructure/logger';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import type LocalMtService from '@/backend/services/LocalMtService';
import { probeReachableDownloadUrl } from '@/backend/utils/probeDownloadUrl';
import {
    LOCAL_MT_MODEL_FILES,
    LOCAL_MT_MODEL_ID,
    LOCAL_MT_REPO_SOURCES,
    LOCAL_MT_TOTAL_BYTES,
    type LocalMtModelFile,
    type LocalMtStatus,
} from '@/common/contracts/local-mt';

/** transformers.js 翻译 pipeline 的实例类型。 */
type MtPipeline = Awaited<ReturnType<typeof pipeline<'translation'>>>;

/** 轻量翻译模型空闲自动释放延迟（15 分钟）。 */
const IDLE_UNLOAD_MS = 15 * 60 * 1000;

/**
 * 计算本地轻量翻译 ONNX 推理的算子内线程上限。
 *
 * 保留至少一半逻辑核心给视频解码与渲染管线，避免切句触发翻译时打满全部 CPU。
 *
 * @returns 限制在 `1..3` 范围内的线程数。
 */
function resolveOnnxIntraOpThreads(): number {
    return Math.max(1, Math.min(3, Math.floor(os.availableParallelism() / 2)));
}

/**
 * 管理轻量翻译模型（OPUS-MT en→zh，ONNX）的安装与推理。
 *
 * 推理经 transformers.js 直接跑在本进程内（onnxruntime-node），禁用线程池忙等自旋；
 * 会话按需懒加载并在连续空闲 15 分钟后自动释放，支持窗口关闭与退出时显式回收。
 * 同一时间只允许一个下载任务；推理经 localMt 信号量串行，支持排队期取消，并与安装/删除互斥。
 */
@injectable()
export class LocalMtRuntime implements LocalMtService {
    private readonly logger = getMainLogger('LocalMtRuntime');
    /** 懒加载的翻译 pipeline；加载失败或释放后置空，下次调用重新加载。 */
    private pipelinePromise: Promise<MtPipeline> | null = null;
    private activeDownload: { task: Promise<void>; abort: AbortController } | null = null;
    private idleTimer: ReturnType<typeof setTimeout> | null = null;
    private busy = 0;
    private phase: LocalMtStatus['phase'] = 'idle';
    private downloaded = 0;
    private lastProgressAt = 0;
    /** 最近一次下载失败原因；成功后清除，切页后仍可查看。 */
    private downloadError: string | null = null;

    /** 注入模型目录与 renderer 通知边界。 */
    public constructor(
        @inject(TYPES.StorageDirectoryProvider) private readonly directories: StorageDirectoryProvider,
        @inject(TYPES.RendererGateway) private readonly rendererGateway: RendererGateway,
    ) {}

    /** 模型安装目录：媒体库 models 目录下的 <模型 id>，与其它模型同级。 */
    private async modelPath(): Promise<string> {
        const modelsRoot = await this.directories.provideDirectory(StorageDirectoryTarget.MODELS);
        return path.join(modelsRoot, LOCAL_MT_MODEL_ID);
    }

    /** 推送节流后的下载快照；阶段变化和终态始终立即发出。 */
    private emitProgress(force = false): void {
        const now = Date.now();
        if (!force && now - this.lastProgressAt < 100) return;
        this.lastProgressAt = now;
        this.rendererGateway.fireAndForget('settings/local-mt-download-progress', {
            phase: this.phase,
            downloaded: this.downloaded,
            total: LOCAL_MT_TOTAL_BYTES,
        });
    }

    /** 返回单个文件的完整安装路径。 */
    private filePathFor(modelPath: string, relativePath: string): string {
        return path.join(modelPath, relativePath);
    }

    /** 按仓库基址拼出单个文件的下载地址（resolve 基址已含分支名）。 */
    private fileUrl(resolveBase: string, file: LocalMtModelFile): string {
        return `${resolveBase}/${file.path}`;
    }

    /**
     * 选定本次下载使用的仓库基址：多候选时先并行探测可达性，按声明顺序取第一个可达的
     * （国内镜像在前）；全部不可达时仍按首个基址发起，失败原因由真实下载给出并展示在模型卡上。
     *
     * 逐个文件的 SHA256 校验是跨源下载的安全兜底：镜像与官方是同一仓库的
     * 逐字节镜像，内容不一致会被校验拒绝；已有 .part 续传同理。
     */
    private async resolveBaseUrl(signal: AbortSignal): Promise<string> {
        const probeFile = LOCAL_MT_MODEL_FILES[0];
        const candidates = LOCAL_MT_REPO_SOURCES.map((source) => this.fileUrl(source.resolveBase, probeFile));
        const reachable = await probeReachableDownloadUrl(candidates, signal);
        if (!reachable) return LOCAL_MT_REPO_SOURCES[0].resolveBase;
        return LOCAL_MT_REPO_SOURCES[candidates.indexOf(reachable)].resolveBase;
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
    private async isReady(modelPath: string): Promise<boolean> {
        try {
            await fs.promises.access(path.join(modelPath, '.complete'));
        } catch {
            return false;
        }
        for (const file of LOCAL_MT_MODEL_FILES) {
            if (await this.fileSize(this.filePathFor(modelPath, file.path)) !== file.bytes) {
                return false;
            }
        }
        return true;
    }

    /** 下载已就绪字节数：完整文件计全量，续传文件计已有部分。 */
    private async settledBytes(modelPath: string): Promise<number> {
        let total = 0;
        for (const file of LOCAL_MT_MODEL_FILES) {
            const finalPath = this.filePathFor(modelPath, file.path);
            const partialPath = `${finalPath}.part`;
            const finalSize = await this.fileSize(finalPath);
            total += finalSize === file.bytes ? finalSize : await this.fileSize(partialPath);
        }
        return total;
    }

    public async getStatus(): Promise<LocalMtStatus> {
        const modelPath = await this.modelPath();
        const downloading = this.activeDownload !== null;
        return {
            ready: await this.isReady(modelPath),
            phase: downloading ? this.phase : 'idle',
            downloaded: downloading ? this.downloaded : await this.settledBytes(modelPath),
            total: LOCAL_MT_TOTAL_BYTES,
            modelPath,
            downloadUrls: LOCAL_MT_REPO_SOURCES.map((source) => source.pageUrl),
            error: this.downloadError,
        };
    }

    /** 启动唯一模型的下载；进行中的下载或推理会拒绝新任务。 */
    public async download(): Promise<void> {
        if (this.activeDownload) throw new Error('轻量翻译模型正在下载，请等待完成');
        if (this.busy > 0) throw new Error('轻量翻译模型正在使用，请稍后下载');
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
                this.logger.error('local mt model download failed', { error });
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
     * 已完整的文件跳过；未完成的续传（Range 请求），与 LocalAiRuntime 的
     * 安装策略一致：损坏数据显式报错，不做静默重下。
     * TODO: 与 LocalAiRuntime 的安装段是同一「可续传文件安装」不变量的两份
     * 实现，应提取共享的 resumable installer 基建，两处只声明文件清单。
     */
    private async install(signal: AbortSignal): Promise<void> {
        const modelPath = await this.modelPath();
        await fs.promises.mkdir(modelPath, { recursive: true });
        this.downloaded = await this.settledBytes(modelPath);
        this.logger.info('local mt model download started', { downloaded: this.downloaded });

        // 手动放好全部文件后只需校验：惰性探测，避免为纯校验白等一轮网络探测。
        let baseUrl: string | null = null;
        for (const file of LOCAL_MT_MODEL_FILES) {
            const finalPath = this.filePathFor(modelPath, file.path);
            if (await this.fileSize(finalPath) === file.bytes) continue;
            if (baseUrl === null) {
                baseUrl = await this.resolveBaseUrl(signal);
                this.logger.info('local mt download base url selected', { baseUrl });
            }
            const partialPath = `${finalPath}.part`;
            await fs.promises.mkdir(path.dirname(finalPath), { recursive: true });
            const existing = await this.fileSize(partialPath);
            if (existing > file.bytes) {
                throw new Error(`未完成文件大小异常，请删除模型后重新下载：${file.path}`);
            }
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
            this.phase = 'verifying';
            this.emitProgress(true);
            const hash = createHash('sha256');
            const stream = fs.createReadStream(partialPath, { signal });
            for await (const chunk of stream) hash.update(chunk);
            if (hash.digest('hex') !== file.sha256) {
                // 损坏的 .part 续传永远过不了校验，顺手删除让「重新下载」一步到位。
                await fs.promises.rm(partialPath, { force: true });
                throw new Error(`模型文件 SHA256 校验失败，请删除模型后重新下载：${file.path}`);
            }
            this.phase = 'downloading';
            signal.throwIfAborted();
            await fs.promises.rename(partialPath, finalPath);
        }
        await fs.promises.writeFile(path.join(modelPath, '.complete'), `${LOCAL_MT_MODEL_ID}\n`);
        this.logger.info('local mt model installed', { model: LOCAL_MT_MODEL_ID });
    }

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
        if (this.busy > 0) throw new Error('轻量翻译模型正在使用，请稍后删除');
        this.busy++;
        this.clearIdleTimer();
        try {
            await this.cancelDownload();
            // 等待在途推理结束后释放原生 ONNX 会话，再删模型目录。
            await concurrency.withSemaphore('localMt', async () => {
                await this.disposePipeline();
                const modelPath = await this.modelPath();
                await fs.promises.rm(modelPath, { force: true, recursive: true });
                this.downloadError = null;
            });
        } finally { this.busy--; }
    }

    /** 释放当前推理会话及原生线程池；加载失败时仅记警告不抛错。 */
    private async disposePipeline(): Promise<void> {
        const pending = this.pipelinePromise;
        this.pipelinePromise = null;
        if (!pending) return;
        try {
            const loaded = await pending;
            await loaded.dispose();
            this.logger.info('local mt pipeline unloaded');
        } catch (error) {
            this.logger.warn('local mt pipeline dispose failed', { error });
        }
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
        if (this.idleTimer || this.busy > 0 || !this.pipelinePromise) return;
        this.idleTimer = setTimeout(() => {
            this.idleTimer = null;
            void this.unload().catch((error) => this.logger.warn('local mt idle unload failed', { error }));
        }, IDLE_UNLOAD_MS);
        this.idleTimer.unref();
    }

    /** 释放当前空闲的轻量翻译推理会话，保留模型下载任务。 */
    public async unload(): Promise<void> {
        this.clearIdleTimer();
        if (!this.pipelinePromise || this.busy > 0) return;
        await concurrency.withSemaphore('localMt', async () => {
            if (this.busy === 0) {
                await this.disposePipeline();
            }
        });
    }

    /** 应用退出时取消下载并释放轻量翻译推理会话。 */
    public async shutdown(): Promise<void> {
        this.clearIdleTimer();
        await this.cancelDownload();
        await concurrency.withSemaphore('localMt', async () => {
            await this.disposePipeline();
        });
    }

    /**
     * 懒加载翻译 pipeline：transformers.js 经动态 import 引入（它在模块顶层就
     * require('onnxruntime-node')，静态引入会让未启用本引擎的启动路径也加载
     * onnx 原生库，原生库异常会连累整个应用启动失败）。
     * 加载本身不可取消（onnx 会话构建无中断点）；调用方在加载前后自行检查取消。
     */
    private async ensurePipeline(): Promise<MtPipeline> {
        if (this.pipelinePromise) return this.pipelinePromise;
        const loadTask = (async () => {
            const modelPath = await this.modelPath();
            if (!(await this.isReady(modelPath))) {
                throw new Error('轻量翻译模型未安装，请前往设置-服务凭据下载');
            }
            const startedAt = Date.now();
            const { pipeline, env } = await import('@huggingface/transformers');
            // 进程级全局突变：目前仓库唯一的 transformers.js 使用点；若出现第二个
            // 使用者，这两行会静默影响它，届时应改为每次调用前设置或封装。
            env.allowLocalModels = true;
            env.allowRemoteModels = false;
            const loaded = await pipeline('translation', modelPath, {
                dtype: { encoder_model: 'q8', decoder_model_merged: 'fp32' },
                session_options: {
                    intraOpNumThreads: resolveOnnxIntraOpThreads(),
                    interOpNumThreads: 1,
                    // 禁用 ONNX Runtime 线程池忙等自旋，避免推理结束后空闲期仍持续占用 CPU 核心导致发热。
                    extra: {
                        session: {
                            intra_op: { allow_spinning: '0' },
                            inter_op: { allow_spinning: '0' },
                        },
                    },
                },
            });
            this.logger.info('local mt pipeline loaded', { durationMs: Date.now() - startedAt });
            return loaded;
        })();
        this.pipelinePromise = loadTask;
        try {
            return await loadTask;
        } catch (error) {
            this.pipelinePromise = null;
            throw error;
        }
    }

    /**
     * 批量翻译：整批占 localMt 信号量串行，批内逐句顺序推理并限制单次会话线程，
     * 避免并发提交与全核心打满抢占前台视频解码资源。
     *
     * 取消语义采用排队/强取消分离：排队及加载阶段响应 `queueSignal` 与 `signal` 立即出队；
     * 一旦进入逐句翻译循环，仅响应强取消 `signal`，保证已在翻译的整批跑完落库不浪费算力。
     */
    public async translateLines(texts: string[], signal?: AbortSignal, queueSignal?: AbortSignal): Promise<string[]> {
        // 批次级超时兜底：单批 5 句正常远低于该上限，超时说明会话异常。
        const combined = AbortSignal.any([AbortSignal.timeout(120_000), ...(signal ? [signal] : [])]);
        const waitSignal = queueSignal ? AbortSignal.any([combined, queueSignal]) : combined;
        return this.runExclusive(async () => {
            waitSignal.throwIfAborted();
            const translator = await this.ensurePipeline();
            waitSignal.throwIfAborted();
            const startedAt = Date.now();
            const results: string[] = [];
            for (const text of texts) {
                combined.throwIfAborted();
                const output = await translator(text) as TranslationOutput;
                results.push(output[0].translation_text.trim());
            }
            this.logger.info('local mt batch translated', {
                count: texts.length,
                durationMs: Date.now() - startedAt,
            });
            combined.throwIfAborted();
            return results;
        }, waitSignal);
    }

    /** 在 localMt 信号量内执行（支持排队期取消）；占用期间暂停空闲卸载，结束后重新计时。 */
    private async runExclusive<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
        this.busy++;
        this.clearIdleTimer();
        try {
            return await concurrency.withSemaphore('localMt', fn, signal ? { signal } : undefined);
        } finally {
            this.busy--;
            this.armIdleUnloadIfNeeded();
        }
    }
}
