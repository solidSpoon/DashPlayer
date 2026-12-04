import { inject, injectable } from 'inversify';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { spawn, ChildProcess } from 'node:child_process';
import net from 'node:net';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import axios, { isAxiosError, isCancel } from 'axios';
import { z } from 'zod';
import TYPES from '@/backend/ioc/types';
import type LocalAiService from '@/backend/services/LocalAiService';
import type { LocalGenerateTextOptions } from '@/backend/services/LocalAiService';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { getRuntimeResourcePath } from '@/backend/utils/runtimeEnv';
import { probeReachableDownloadUrl } from '@/backend/utils/probeDownloadUrl';
import { concurrency, ConcurrencyCancelledError, createSemaphore } from '@/backend/utils/concurrency';
import { getMainLogger } from '@/backend/infrastructure/logger';
import type { SettingsStore } from '@/backend/services/gateways/SettingsStore';
import {
    CUSTOM_MODEL_ID_PREFIX,
    isCustomModelId,
    LOCAL_AI_DEFAULT_MODEL_ID,
    LOCAL_AI_MODELS,
    type LocalAiModelDefinition,
    type LocalAiSpeedTestResult,
    type LocalAiStatus,
    requireLocalAiModel,
} from '@/common/contracts/local-ai';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';

/** 本地生成的 completion token 上限；与采样参数一同约束输出规模。 */
const MAX_COMPLETION_TOKENS = 2048;

/**
 * 默认采样温度：通用对话档，与词典讲解等链路的生成特性匹配。
 * 翻译等近确定性任务由调用方通过 LocalGenerateTextOptions.temperature 调低。
 */
const DEFAULT_TEMPERATURE = 0.6;

/**
 * GPU 后端可用的 llama-server 并行 slot 数，与并发内核 localAi 信号量容量保持一致。
 *
 * 字幕翻译按 5 句一组整批发送，多组请求可并发发出，多 slot 借助
 * llama.cpp 连续批处理在一次解码中交织多条序列。
 */
const LOCAL_GPU_PARALLEL_SLOTS = 4;
/** 纯 CPU 推理（如 Intel Mac）使用单槽，避免多余 KV 缓存占用与多线程争抢。 */
const LOCAL_CPU_PARALLEL_SLOTS = 1;
/** 每个 slot 分配的上下文长度，容纳约 500 prompt + 2048 输出上限。 */
const LOCAL_CTX_PER_SLOT = 4096;
/** llama-server prompt 缓存内存上限（MiB），防止长时间运行占用过多物理内存。 */
const LOCAL_CACHE_RAM_MIB = 256;
/** 启用本地引擎时的空闲卸载延迟（15 分钟）。 */
const IDLE_UNLOAD_ENABLED_MS = 15 * 60 * 1000;
/** 未启用本地引擎时的空闲卸载延迟（30 秒）。 */
const IDLE_UNLOAD_DISABLED_MS = 30 * 1000;

/**
 * 计算 llama-server 使用的 CPU 推理线程上限。
 *
 * 保留至少一半逻辑核心给视频解码与渲染管线，避免推理时打满全部 CPU 导致风扇长期满转。
 *
 * @returns 限制在 `1..4` 范围内的线程数。
 */
function resolveLlamaCpuThreads(): number {
    return Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 2)));
}

/**
 * 判断异常是否由外部取消或并发队列取消引起。
 *
 * @param error 捕获到的异常对象。
 * @param signal 调用方关联的中止信号。
 * @returns 属于主动取消时返回 `true`。
 */
function isAbortLikeError(error: unknown, signal?: AbortSignal): boolean {
    if (signal?.aborted || isCancel(error) || error instanceof ConcurrencyCancelledError) {
        return true;
    }
    return error instanceof Error && error.name === 'AbortError';
}

/**
 * 在不中断共享目标 Promise 的前提下，让当前等待者立即响应自身取消信号。
 *
 * @param promise 共享的异步任务。
 * @param signal 当前等待者的中止信号。
 * @returns 目标 Promise 的结果；若等待者先被中止则抛出取消异常。
 */
async function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
    signal.throwIfAborted();
    return new Promise<T>((resolve, reject) => {
        const onAbort = (): void => {
            const reason = signal.reason instanceof Error
                ? signal.reason
                : new DOMException('This operation was aborted', 'AbortError');
            reject(reason);
        };
        signal.addEventListener('abort', onAbort, { once: true });
        promise.then(
            (value) => {
                signal.removeEventListener('abort', onAbort);
                resolve(value);
            },
            (error) => {
                signal.removeEventListener('abort', onAbort);
                reject(error);
            },
        );
    });
}

const responseSchema = z.object({
    choices: z.array(z.object({
        finish_reason: z.string(),
        message: z.object({ content: z.string() }),
    })).length(1),
    usage: z.object({
        prompt_tokens: z.number(),
        completion_tokens: z.number(),
    }).optional(),
});

/** 速度测试响应中 token 用量的宽松解析；推理端未返回用量时为 undefined。 */
const speedUsageSchema = z.object({
    usage: z.object({
        prompt_tokens: z.number(),
        completion_tokens: z.number(),
    }).optional(),
});

/**
 * 管理目录内多个 GGUF 模型和应用私有的 llama-server 子进程。
 * GPU 模式下通过多 slot 连续批处理并发推理，纯 CPU 模式自动收紧为单槽；
 * 完整校验后原子安装；本地引擎启用时预加载并在空闲 15 分钟后自动释放，
 * 未启用时空闲 30 秒释放；同一时间只允许一个模型下载任务，删除前必须先释放推理进程。
 */
@injectable()
export class LocalAiRuntime implements LocalAiService {
    private readonly logger = getMainLogger('LocalAiRuntime');
    private child: ChildProcess | null = null;
    private childExit: Promise<void> | null = null;
    private endpoint: string | null = null;
    private loadedPath: string | null = null;
    /** 正在进行中的单飞冷启动任务，防止并发请求互相杀死对方刚拉起的子进程。 */
    private starting: { modelPath: string; promise: Promise<string> } | null = null;
    /** 纯 CPU 模式下的串行门控，避免多路并发在 CPU 上互相争抢。 */
    private readonly cpuGate = createSemaphore({ capacity: 1, name: 'localAiCpu' });
    private readonly apiKey = randomBytes(32).toString('hex');
    private activeDownload: { modelId: string; task: Promise<void>; abort: AbortController } | null = null;
    private readonly lifetime = new AbortController();
    private idleTimer: ReturnType<typeof setTimeout> | null = null;
    private busy = 0;
    private phase: LocalAiStatus['models'][number]['phase'] = 'idle';
    private downloaded = 0;
    /** 每个模型最近一次下载失败原因；成功后清除，切页后仍可查看。 */
    private readonly modelErrors = new Map<string, string>();
    private lastProgressAt = 0;

    /** 速度测试固定负载：5 句字幕批量翻译，与真实字幕批次同量级。 */
    private static readonly SPEED_TEST_PROMPT = [
        'Translate each subtitle line into Simplified Chinese.',
        'Respond with JSON only: {"items":[{"key":"<given key>","translation":"<simplified chinese>"}]}',
        '',
        '1: The weather turned colder as the sun went down.',
        '2: She packed the last box and looked around the empty apartment.',
        '3: The train arrives at platform nine in ten minutes.',
        '4: He promised to call as soon as the meeting ended.',
        '5: Nobody expected the storm to arrive so early in the season.',
    ].join('\n');

    /** 注入模型目录、设置存储和 renderer 通知边界。 */
    public constructor(
        @inject(TYPES.StorageDirectoryProvider) private readonly directories: StorageDirectoryProvider,
        @inject(TYPES.RendererGateway) private readonly rendererGateway: RendererGateway,
        @inject(TYPES.SettingsStore) private readonly settingsStore: SettingsStore,
    ) {}

    /** 解析模型在媒体库中的安装路径；目录模型在独立子目录，自定义模型直接位于模型根目录。 */
    private async modelPath(model: LocalAiModelDefinition): Promise<string> {
        const directory = await this.modelsDirectory();
        return model.source === 'custom'
            ? path.join(directory, model.file)
            : path.join(directory, model.id, model.file);
    }

    /** 返回模型根目录的绝对路径，供设置页展示手动安装教程。 */
    private async modelsDirectory(): Promise<string> {
        return this.directories.provideDirectory(StorageDirectoryTarget.MODELS);
    }

    /** 估算模型运行内存占用；约为文件体积的 1.5 倍，覆盖权重 + KV cache + 推理缓冲。 */
    private memoryEstimateGb(bytes: number): string {
        return (bytes * 1.5 / 1024 / 1024 / 1024).toFixed(1);
    }

    /**
     * 将用户手动放入模型根目录的 GGUF 文件解析为自定义模型定义。
     *
     * 自定义 id 形如 `custom:<文件名>`；文件必须真实存在且非空，
     * 字节数以磁盘实际大小为准（无法做 SHA256 校验，由用户自行保证来源可靠）。
     */
    private async resolveCustomModel(modelId: string): Promise<LocalAiModelDefinition> {
        const file = modelId.slice(CUSTOM_MODEL_ID_PREFIX.length);
        if (!file || file.includes('/') || file.includes('\\') || file.includes('..')) {
            throw new Error(`非法的自定义模型标识：${modelId}`);
        }
        const directory = await this.modelsDirectory();
        const filePath = path.join(directory, file);
        const bytes = await this.fileSize(filePath);
        if (bytes <= 0) {
            throw new Error(`自定义模型文件不存在：${filePath}`);
        }
        return {
            id: modelId,
            name: file,
            file,
            bytes,
            sizeLabel: `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`,
            urls: [],
            sha256: '',
            source: 'custom',
        };
    }

    /**
     * 解析任意模型 id 为完整定义；先查目录，再查自定义文件，都不存在时显式报错。
     */
    private async resolveModelDefinition(modelId: string): Promise<LocalAiModelDefinition> {
        if (isCustomModelId(modelId)) {
            return this.resolveCustomModel(modelId);
        }
        return requireLocalAiModel(modelId);
    }

    /** 扫描模型根目录下用户手动放入的 GGUF 文件（跳过隐藏文件与目录模型子目录）。 */
    private async scanCustomModels(): Promise<LocalAiModelDefinition[]> {
        const directory = await this.modelsDirectory();
        let entries: string[];
        try {
            entries = await fs.promises.readdir(directory);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
            throw error;
        }
        const models = await Promise.all(entries
            .filter((entry) => entry.toLowerCase().endsWith('.gguf') && !entry.startsWith('.'))
            .map((file) => this.resolveCustomModel(`${CUSTOM_MODEL_ID_PREFIX}${file}`).catch(() => null)));
        return models.filter((model): model is LocalAiModelDefinition => model !== null);
    }

    /** 只使用明确支持的平台包；缺失的运行时由设置页显式展示。Windows 可执行文件带 .exe 后缀。 */
    private runtimePath(): string {
        const exeName = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
        return getRuntimeResourcePath('lib', 'llama', 'b10819', `${process.platform}-${process.arch}`, exeName);
    }

    /**
     * 是否启用 GPU 推理：Apple Silicon 走 Metal；其余平台看安装的运行包是否
     * 附带 Vulkan 后端库（download.mjs 在 linux/win32-x64 装 Vulkan 包，
     * win32-arm64 装 CPU 包）。GPU 层数与运行包形态由安装侧决定，运行时
     * 按包内容自适应，同一套代码无需平台分支。
     */
    private async gpuEnabled(): Promise<boolean> {
        if (process.platform === 'darwin') return process.arch === 'arm64';
        const dir = path.dirname(this.runtimePath());
        const vulkanBackends = ['libggml-vulkan.so', 'ggml-vulkan.dll'];
        for (const name of vulkanBackends) {
            try {
                await fs.promises.access(path.join(dir, name));
                return true;
            } catch {
                // 尝试下一个候选文件名。
            }
        }
        return false;
    }

    /** 字幕翻译或词典任一引擎配置为本地模型即视为引擎启用；读设置即时生效，无需事件通知。 */
    private isLocalEngineEnabled(): boolean {
        return this.settingsStore.get('providers.subtitleTranslation') === 'local'
            || this.settingsStore.get('providers.dictionary') === 'local';
    }

    /**
     * 运行时是否就绪：以安装脚本写入的 .complete 标记为准。
     *
     * 依赖库清单由 scripts/download.mjs 在安装时校验并写入标记，运行时侧不重复
     * 复刻清单，避免两份列表漂移后各自判定不一致。
     */
    private async runtimeMarkerReady(): Promise<boolean> {
        try {
            const entries = await fs.promises.readdir(path.dirname(this.runtimePath()));
            return entries.includes('.complete');
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
            throw error;
        }
    }

    /** 返回完整的运行时就绪判断：可执行文件存在且安装标记完整。 */
    private async runtimeReady(): Promise<boolean> {
        return await this.fileSize(this.runtimePath()) > 0 && await this.runtimeMarkerReady();
    }

    /** 推送节流后的下载快照；阶段变化和终态始终立即发出。 */
    private emitProgress(modelId: string, force = false): void {
        const now = Date.now();
        if (!force && now - this.lastProgressAt < 100) return;
        this.lastProgressAt = now;
        const model = requireLocalAiModel(modelId);
        this.rendererGateway.fireAndForget('settings/local-ai-model-download-progress', {
            modelId,
            percent: this.downloaded > 0 ? Math.min(100, this.downloaded / model.bytes * 100) : 0,
            downloaded: this.downloaded,
            total: model.bytes,
            phase: this.phase,
        });
    }

    /** 查询普通文件大小；只有不存在属于正常未安装状态。 */
    private async fileSize(file: string): Promise<number> {
        try {
            const stat = await fs.promises.stat(file);
            if (!stat.isFile()) throw new Error(`模型路径不是文件：${file}`);
            return stat.size;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
            throw error;
        }
    }

    /** 返回完整的安装和下载快照，页面重新进入时可以恢复进度。 */
    public async getStatus(): Promise<LocalAiStatus> {
        const models = await Promise.all(LOCAL_AI_MODELS.map(async (model) => {
            const modelPath = await this.modelPath(model);
            const downloading = this.activeDownload?.modelId === model.id;
            return {
                modelId: model.id,
                name: model.name,
                file: model.file,
                bytes: model.bytes,
                sizeLabel: model.sizeLabel,
                memoryEstimateGb: this.memoryEstimateGb(model.bytes),
                ready: await this.fileSize(modelPath) === model.bytes,
                phase: downloading ? this.phase : 'idle',
                downloaded: downloading ? this.downloaded : await this.fileSize(`${modelPath}.part`),
                total: model.bytes,
                modelPath,
                downloadUrls: [...model.urls],
                error: this.modelErrors.get(model.id) ?? null,
                custom: false,
            };
        }));
        const customModels = await Promise.all((await this.scanCustomModels()).map(async (model) => ({
            modelId: model.id,
            name: model.name,
            file: model.file,
            bytes: model.bytes,
            sizeLabel: model.sizeLabel,
            memoryEstimateGb: this.memoryEstimateGb(model.bytes),
            ready: true,
            phase: 'idle' as const,
            downloaded: model.bytes,
            total: model.bytes,
            modelPath: await this.modelPath(model),
            downloadUrls: [],
            error: null,
            custom: true,
        })));
        return {
            runtimeReady: await this.runtimeReady(),
            running: this.child !== null,
            activeModelId: await this.getActiveModelId(),
            modelsDirectory: await this.modelsDirectory(),
            models: [...models, ...customModels],
        };
    }

    public async getActiveModelId(): Promise<string> {
        const modelId = this.settingsStore.get('models.local.active');
        if (isCustomModelId(modelId)) {
            // 自定义模型文件被手动删除时显式报错，让用户重新选择，不做静默回退。
            await this.resolveCustomModel(modelId);
            return modelId;
        }
        if (LOCAL_AI_MODELS.some((model) => model.id === modelId)) {
            return modelId;
        }
        // 模型目录随版本演进可能移除旧条目；存储的使用中 id 失效时显式迁移到新默认值。
        // 这是一次性目录迁移，不是运行时兑底：只针对“id 已不在当前目录”这一种状态。
        this.logger.warn('stored local model id is no longer in catalog, reset to default', {
            stored: modelId,
            default: LOCAL_AI_DEFAULT_MODEL_ID,
        });
        if (!this.settingsStore.set('models.local.active', LOCAL_AI_DEFAULT_MODEL_ID)) {
            throw new Error(`本地模型目录已更新，重置使用中模型失败：${modelId}`);
        }
        return LOCAL_AI_DEFAULT_MODEL_ID;
    }

    public async setActiveModelId(modelId: string): Promise<void> {
        const model = await this.resolveModelDefinition(modelId);
        const modelPath = await this.modelPath(model);
        if (await this.fileSize(modelPath) !== model.bytes) {
            throw new Error(`模型未下载完成，无法设为使用中：${model.name}`);
        }
        if (!this.settingsStore.set('models.local.active', model.id)) {
            throw new Error(`保存本地模型选择失败：${model.name}`);
        }
        // 常驻模式下后台切换到新模型；引擎未启用时不做任何加载。
        if (this.isLocalEngineEnabled()) void this.preloadActiveModel();
    }

    /** 启动指定模型的下载并保留唯一任务；错误保存在状态中，切页后仍可查看。 */
    public async download(modelId: string): Promise<void> {
        this.lifetime.signal.throwIfAborted();
        if (isCustomModelId(modelId)) {
            throw new Error('自定义模型由用户手动放置，不支持在线下载');
        }
        const model = requireLocalAiModel(modelId);
        if (this.activeDownload) throw new Error(`「${this.activeDownload.modelId}」正在下载，请等待完成后再下载其他模型`);
        if (this.busy > 0) throw new Error('本地模型正在使用，请稍后下载');
        this.phase = 'downloading';
        this.downloaded = 0;
        this.modelErrors.delete(modelId);
        const abort = new AbortController();
        this.emitProgress(modelId, true);
        const signal = AbortSignal.any([abort.signal, this.lifetime.signal]);
        const task = this.install(model, signal);
        this.activeDownload = { modelId, task, abort };
        try {
            await task;
        } catch (error) {
            if (!signal.aborted) {
                this.modelErrors.set(modelId, error instanceof Error ? error.message : String(error));
                this.logger.error('local model download failed', { model: modelId, error });
            }
            throw error;
        } finally {
            this.phase = 'idle';
            this.activeDownload = null;
            this.emitProgress(modelId, true);
        }
    }

    /**
     * 选定本地模型下载地址：多候选时先并行探测可达性，按声明顺序取第一个可达的
     * （国内镜像在前）；全部不可达时仍按首个地址发起请求，失败原因由真实下载给出
     * 并展示在模型卡上。单候选时直接使用，不探测。
     */
    private async resolveDownloadUrl(model: LocalAiModelDefinition, signal: AbortSignal): Promise<string> {
        if (model.urls.length === 1) return model.urls[0];
        const reachable = await probeReachableDownloadUrl([...model.urls], signal);
        this.logger.info('local model download url selected', { model: model.id, reachable: reachable ?? model.urls[0] });
        return reachable ?? model.urls[0];
    }

    /** 下载固定版本，验证长度和 SHA256 后再原子重命名；损坏数据显式报错。 */
    protected async install(model: LocalAiModelDefinition, signal: AbortSignal): Promise<void> {
        const modelPath = await this.modelPath(model);
        if (await this.fileSize(modelPath) === model.bytes) return;
        const partial = `${modelPath}.part`;
        await fs.promises.mkdir(path.dirname(modelPath), { recursive: true });
        const existing = await this.fileSize(partial);
        if (existing > model.bytes) throw new Error('未完成模型文件大小异常，请删除模型后重新下载');
        this.downloaded = existing;
        this.logger.info('local model download started', { model: model.id, downloaded: existing });
        if (existing < model.bytes) {
            // 多候选地址时先探测可达性择优（官方优先）；既有 .part 跨源续传安全：
            // 镜像与官方是同一文件的逐字节镜像，续传范围校验 + 下载后 SHA256 兜底。
            const downloadUrl = await this.resolveDownloadUrl(model, signal);
            const response = await axios.get(downloadUrl, {
                responseType: 'stream', signal, timeout: 60_000,
                headers: existing > 0 ? { Range: `bytes=${existing}-` } : {},
            });
            const resumed = response.status === 206;
            if (resumed && response.headers['content-range'] !== `bytes ${existing}-${model.bytes - 1}/${model.bytes}`) {
                response.data.destroy();
                throw new Error('模型下载服务器返回了错误的续传范围');
            }
            if (!resumed) this.downloaded = 0;
            response.data.on('data', (chunk: Buffer) => {
                this.downloaded += chunk.length;
                this.emitProgress(model.id);
            });
            await pipeline(response.data, fs.createWriteStream(partial, { flags: resumed ? 'a' : 'w' }), { signal });
        }
        if (await this.fileSize(partial) !== model.bytes) throw new Error('模型下载不完整，请继续下载');
        this.phase = 'verifying';
        this.emitProgress(model.id, true);
        const hash = createHash('sha256');
        const stream = fs.createReadStream(partial, { signal });
        for await (const chunk of stream) hash.update(chunk);
        if (hash.digest('hex') !== model.sha256) throw new Error('模型 SHA256 校验失败，请删除模型后重新下载');
        signal.throwIfAborted();
        await fs.promises.rename(partial, modelPath);
        this.logger.info('local model installed', { model: model.id });
    }

    /** 等待取消完成后再允许重试，避免多个写入器同时操作续传文件。 */
    public async cancelDownload(): Promise<void> {
        const task = this.activeDownload?.task;
        if (!task) return;
        this.activeDownload?.abort.abort();
        await task.catch((error) => {
            if (!isCancel(error) && error?.name !== 'AbortError') throw error;
        });
    }

    /** 删除指定模型的安装文件及续传数据；先释放已加载的模型。 */
    public async deleteModel(modelId: string): Promise<void> {
        const model = await this.resolveModelDefinition(modelId);
        if (this.activeDownload?.modelId === modelId) throw new Error('模型正在下载，请先取消下载');
        // busy 计数必须在任何 await 之前递增，否则推理请求可能落在检查与递增之间。
        if (this.busy > 0) throw new Error('本地模型正在使用，请稍后删除');
        this.busy++;
        try {
            if (modelId === await this.getActiveModelId()) {
                throw new Error(`「${model.name}」是使用中的本地模型，请先在服务凭据页切换到其他模型`);
            }
            if (this.starting) {
                await this.starting.promise.catch(() => undefined);
            }
            await this.stop();
            const modelPath = await this.modelPath(model);
            await fs.promises.rm(modelPath, { force: true });
            await fs.promises.rm(`${modelPath}.part`, { force: true });
            this.modelErrors.delete(modelId);
            this.downloaded = 0;
        } finally { this.busy--; }
    }

    /** 申请回环动态端口；进程绑定失败会显式报告，不连接其他本地服务。 */
    private async reservePort(): Promise<number> {
        return new Promise((resolve, reject) => {
            const server = net.createServer();
            server.once('error', reject);
            server.listen(0, '127.0.0.1', () => {
                const address = server.address();
                if (!address || typeof address === 'string') { server.close(); reject(new Error('无法申请本地推理端口')); return; }
                server.close((error) => error ? reject(error) : resolve(address.port));
            });
        });
    }

    /** 判断加载轮询中捕获的错误是否属于“进程仍在启动”的可重试状态。 */
    private static isRuntimeWarmingUp(error: unknown): boolean {
        if (!isAxiosError(error)) return false;
        if (error.code === 'ECONNREFUSED' || error.code === 'ECONNABORTED') return true;
        return error.response?.status === 503;
    }

    /**
     * 按需加载模型并做单飞并发协调：同一模型的并发请求共享同一次进程启动，
     * 单个调用方取消只退出自身等待，不破坏其他等待者的加载流程。
     *
     * @param model 目标模型定义。
     * @param signal 调用方的中止信号。
     * @returns 可用的本地服务 HTTP 地址。
     */
    private async start(model: LocalAiModelDefinition, signal: AbortSignal): Promise<string> {
        const modelPath = await this.modelPath(model);
        for (;;) {
            signal.throwIfAborted();
            if (this.endpoint && this.loadedPath === modelPath && this.child) {
                return this.endpoint;
            }
            if (this.starting) {
                if (this.starting.modelPath === modelPath) {
                    return await raceWithAbort(this.starting.promise, signal);
                }
                await raceWithAbort(this.starting.promise.catch(() => undefined), signal);
                continue;
            }
            const promise = this.spawnAndWaitReady(model, modelPath);
            this.starting = { modelPath, promise };
            void promise.finally(() => {
                if (this.starting?.promise === promise) {
                    this.starting = null;
                }
            });
            return await raceWithAbort(promise, signal);
        }
    }

    /**
     * 拉起 llama-server 子进程并轮询健康检查直到就绪；加载失败时清理子进程。
     *
     * @param model 目标模型定义。
     * @param modelPath 模型 GGUF 文件绝对路径。
     * @returns 就绪的本地服务 HTTP 地址。
     */
    private async spawnAndWaitReady(model: LocalAiModelDefinition, modelPath: string): Promise<string> {
        await this.stop();
        if (await this.fileSize(modelPath) !== model.bytes) {
            throw new Error(`本地模型「${model.name}」未安装，请前往设置-服务凭据下载`);
        }
        if (!(await this.runtimeReady())) {
            throw new Error('llama.cpp 运行时缺失，请重新执行 yarn run download 或重新安装应用');
        }
        const port = await this.reservePort();
        this.lifetime.signal.throwIfAborted();
        const endpoint = `http://127.0.0.1:${port}`;
        const gpuRequested = await this.gpuEnabled();
        const parallelSlots = gpuRequested ? LOCAL_GPU_PARALLEL_SLOTS : LOCAL_CPU_PARALLEL_SLOTS;
        const totalCtx = parallelSlots * LOCAL_CTX_PER_SLOT;
        const cpuThreads = resolveLlamaCpuThreads();
        const child = spawn(this.runtimePath(), [
            '--model', modelPath, '--host', '127.0.0.1', '--port', String(port),
            '--ctx-size', String(totalCtx), '--parallel', String(parallelSlots),
            '--threads', String(cpuThreads), '--threads-batch', String(cpuThreads),
            '--threads-http', '2', '--poll', '0',
            '--cache-ram', String(LOCAL_CACHE_RAM_MIB),
            '--jinja', '--no-webui',
            '--chat-template-kwargs', '{"enable_thinking":false}', '--reasoning-budget', '0',
            // 带后端库时把全部层放进 GPU；纯 CPU 包传 0 保持纯 CPU 推理。
            '--n-gpu-layers', gpuRequested ? '99' : '0',
        ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, LLAMA_API_KEY: this.apiKey } });
        this.child = child;
        let failure: Error | null = null;
        const stderrTail: string[] = [];
        child.stderr?.on('data', (chunk: Buffer) => {
            stderrTail.push(...chunk.toString().split('\n').map((line) => line.slice(-1000)));
            if (stderrTail.length > 20) stderrTail.splice(0, stderrTail.length - 20);
        });
        child.once('error', (error) => { failure = error; });
        this.childExit = new Promise((resolve) => child.once('close', (code, exitSignal) => {
            if (this.child === child) {
                this.child = null; this.endpoint = null; this.loadedPath = null;
                this.logger.error('local runtime exited unexpectedly', { code, exitSignal, stderrTail });
            }
            failure = failure ?? new Error(`本地推理进程退出：${code ?? exitSignal}`);
            resolve();
        }));
        this.logger.info('local runtime started', {
            pid: child.pid,
            model: model.id,
            gpuRequested,
            parallelSlots,
            cpuThreads,
        });
        const loadingSignal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(120_000)]);
        try {
            for (;;) {
                loadingSignal.throwIfAborted();
                if (failure) throw failure;
                try {
                    const response = await axios.get(`${endpoint}/health`, {
                        proxy: false, signal: loadingSignal, timeout: 1000,
                        headers: { Authorization: `Bearer ${this.apiKey}` },
                    });
                    if (response.data?.status !== 'ok') throw new Error('本地推理健康检查响应无效');
                    this.endpoint = endpoint; this.loadedPath = modelPath;
                    return endpoint;
                } catch (error) {
                    if (!LocalAiRuntime.isRuntimeWarmingUp(error)) throw error;
                }
                await delay(250, undefined, { signal: loadingSignal });
            }
        } catch (error) {
            this.logger.error('local runtime load failed', { error, stderrTail });
            await this.stop();
            throw error instanceof Error ? error : new Error(String(error));
        }
    }

    /**
     * 串行生成，限制上下文和输出长度；仅接受完整结束且可解析的 JSON。
     */
    public async generate(prompt: string, schema: Record<string, unknown>, modelId: string, signal?: AbortSignal): Promise<unknown> {
        const parsed = await this.completeText(prompt, schema, modelId, signal);
        let result: unknown;
        try {
            result = JSON.parse(parsed.content);
        } catch (error) {
            throw new Error(`本地模型返回的 JSON 无法解析：${error instanceof Error ? error.message : String(error)}`);
        }
        return result;
    }

    /** 纯文本生成：与 generate 共用生命周期，仅不约束 JSON 输出；传入 options.grammar 时在解码层约束输出形状，options.temperature 覆盖采样温度。 */
    public async generateText(
        prompt: string,
        modelId: string,
        signal?: AbortSignal,
        options?: LocalGenerateTextOptions,
    ): Promise<string> {
        return (await this.completeText(prompt, null, modelId, signal, options)).content;
    }

    /**
     * 执行一轮完整回复；schema 与 grammar 二选一，都为 null 时不约束输出格式。
     * finish_reason 非 stop（截断/异常终止）时显式报错；
     * 取消与单句输出校验异常不再误杀健康的推理子进程。
     */
    private async completeText(
        prompt: string,
        schema: Record<string, unknown> | null,
        modelId: string,
        signal?: AbortSignal,
        options?: LocalGenerateTextOptions,
    ): Promise<{ content: string, usage: { prompt: number, completion: number } | null }> {
        const model = await this.resolveModelDefinition(modelId);
        if (this.activeDownload?.modelId === modelId) throw new Error(`本地模型「${model.name}」正在安装`);
        const combined = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(300_000), ...(signal ? [signal] : [])]);
        const waitSignal = options?.queueSignal
            ? AbortSignal.any([combined, options.queueSignal])
            : combined;
        return this.runInference(async () => {
            const endpoint = await this.start(model, waitSignal);
            const startedAt = Date.now();
            let responseReceived = false;
            try {
                // 请求已发出后仅受强取消 signal 与超时控制，不因翻页/离窗软取消打断在途推理。
                const rawResponse = await this.postChat(endpoint, this.buildChatBody(model.id, prompt, schema, options), combined);
                responseReceived = true;
                const result = responseSchema.parse(rawResponse);
                const finishReason = result.choices[0].finish_reason;
                if (finishReason !== 'stop') {
                    // length：输出顶到 max_tokens 上限被截断，输出必然不完整；
                    // 其余原因原样透出，避免 zod 天书直接冒给用户。
                    throw new Error(finishReason === 'length'
                        ? `本地模型输出超过单次 ${MAX_COMPLETION_TOKENS} token 上限被截断（多为模型输出循环），请重试`
                        : `本地模型输出未正常结束（finish_reason=${finishReason}）`);
                }
                const durationMs = Date.now() - startedAt;
                this.logger.info('local generation completed', {
                    model: model.id,
                    durationMs,
                    // 键名避开 "token" 子串：日志脱敏规则会把含 token 的键整体打码。
                    usage: result.usage ? {
                        prompt: result.usage.prompt_tokens,
                        completion: result.usage.completion_tokens,
                        perSecond: Number((result.usage.completion_tokens / (durationMs / 1000)).toFixed(1)),
                    } : null,
                });
                return {
                    content: result.choices[0].message.content,
                    usage: result.usage
                        ? { prompt: result.usage.prompt_tokens, completion: result.usage.completion_tokens }
                        : null,
                };
            } catch (error) {
                const durationMs = Date.now() - startedAt;
                if (isAbortLikeError(error, waitSignal)) {
                    this.logger.debug('local generation cancelled', { model: model.id, durationMs });
                    throw error;
                }
                if (responseReceived) {
                    // HTTP 响应已正常返回，只是输出格式或长度校验未通过，子进程本身健康，不重启。
                    this.logger.warn('local generation output rejected', { error, model: model.id, durationMs });
                    throw error;
                }
                this.logger.error('local generation failed', { error, model: model.id, durationMs });
                const isTimeout = isAxiosError(error) && error.code === 'ECONNABORTED';
                if (!this.child || !isTimeout || this.busy <= 1) {
                    await this.stop();
                }
                throw error;
            }
        }, waitSignal);
    }

    /**
     * 对指定模型执行稳态速度测试：两轮固定批量生成，取热身轮吞吐。
     *
     * 不主动释放已加载模型——常驻模式下直接复用当前进程，模型未加载时由
     * start() 按需加载。负载为 5 句字幕翻译，与真实字幕批次同量级；
     * 采样参数与 generate 完全一致，测得的速度即真实翻译速度。
     *
     * @param modelId 待测速的本地模型标识。
     * @returns 热身轮耗时与 token 用量、生成速度。
     */
    public async speedTest(modelId: string): Promise<LocalAiSpeedTestResult> {
        if (this.activeDownload) throw new Error('本地模型正在下载，请等待完成后再测速');
        // 占用计数在任何 await 之前递增，避免与推理/删除请求落在检查与递增之间。
        if (this.busy > 0) throw new Error('本地模型正在使用，请稍后重试');
        this.busy++;
        try {
            const model = await this.resolveModelDefinition(modelId);
            const combined = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(300_000)]);
            this.clearIdleTimer();
            return await concurrency.withSemaphore('localAi', async () => {
                const endpoint = await this.start(model, combined);
                const schema = z.object({ items: z.array(z.object({ key: z.string(), translation: z.string() })) });
                const body = this.buildChatBody(model.id, LocalAiRuntime.SPEED_TEST_PROMPT, z.toJSONSchema(schema));
                try {
                    // 首轮仅作热身（可能含推理初始化开销），不写入结果。
                    const firstStartedAt = Date.now();
                    const first = await this.postChat(endpoint, body, combined);
                    const firstMs = Date.now() - firstStartedAt;
                    const warmStartedAt = Date.now();
                    const warm = await this.postChat(endpoint, body, combined);
                    const warmMs = Date.now() - warmStartedAt;
                    const firstUsage = speedUsageSchema.parse(first).usage;
                    const warmUsage = speedUsageSchema.parse(warm).usage;
                    const result: LocalAiSpeedTestResult = {
                        warmMs,
                        promptTokens: warmUsage?.prompt_tokens ?? null,
                        completionTokens: warmUsage?.completion_tokens ?? null,
                        tokensPerSecond: warmUsage ? Number((warmUsage.completion_tokens / (warmMs / 1000)).toFixed(1)) : null,
                    };
                    // 键名避开 "token" 子串：日志脱敏规则会把含 token 的键整体打码。
                    const usageForLog = (usage: { prompt_tokens: number; completion_tokens: number } | undefined, durationMs: number) => usage
                        ? { prompt: usage.prompt_tokens, completion: usage.completion_tokens, perSecond: Number((usage.completion_tokens / (durationMs / 1000)).toFixed(1)) }
                        : null;
                    this.logger.info('local speed test completed', {
                        model: model.id,
                        warmMs,
                        usage: {
                            first: usageForLog(firstUsage, firstMs),
                            warm: usageForLog(warmUsage, warmMs),
                        },
                    });
                    return result;
                } catch (error) {
                    this.logger.error('local speed test failed', { error, model: model.id });
                    await this.stop();
                    throw error;
                }
            }, { signal: combined });
        } finally {
            this.busy--;
            this.settleBusy();
            // 测的可能不是使用中模型；常驻模式下把使用中模型拉回前台。
            if (this.isLocalEngineEnabled()) void this.preloadActiveModel();
        }
    }

    /** 归零占用计数后的卸载决策：按引擎启用状态武装空闲释放定时器。 */
    private settleBusy(): void {
        if (this.busy > 0 || this.lifetime.signal.aborted) return;
        this.armIdleUnload();
    }

    /** 武装空闲卸载计时器（幂等，不重置已有计时器）；没有在跑的进程时无事可做。 */
    private armIdleUnload(): void {
        if (this.idleTimer || this.busy > 0 || !this.child || this.lifetime.signal.aborted) return;
        const idleMs = this.isLocalEngineEnabled() ? IDLE_UNLOAD_ENABLED_MS : IDLE_UNLOAD_DISABLED_MS;
        this.idleTimer = setTimeout(() => {
            this.idleTimer = null;
            if (this.busy > 0) return;
            void this.stop().catch((error) => this.logger.error('local runtime stop failed', { error }));
        }, idleMs);
        this.idleTimer.unref();
    }

    /** 清除空闲卸载计时器。 */
    private clearIdleTimer(): void {
        if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    }

    /** 按当前设置同步常驻策略；预加载在后台进行，失败只记日志不阻塞调用方。 */
    public syncEngineResidency(): void {
        this.clearIdleTimer();
        if (!this.isLocalEngineEnabled()) {
            this.armIdleUnload();
            return;
        }
        void this.preloadActiveModel();
    }

    /**
     * 后台预加载使用中的模型；已加载目标模型时直接返回并重新武装空闲释放定时器。
     *
     * 借助 runInference 共享并发与冷启动协调边界，避免与在途请求互相冲突；
     * 模型未安装、运行时缺失等预加载失败只记日志，由首次推理显式报错。
     */
    private async preloadActiveModel(): Promise<void> {
        try {
            this.lifetime.signal.throwIfAborted();
            const model = await this.resolveModelDefinition(await this.getActiveModelId());
            if (this.child && this.loadedPath === await this.modelPath(model)) {
                this.settleBusy();
                return;
            }
            await this.runInference(async (sig) => {
                await this.start(model, sig);
            }, this.lifetime.signal);
            this.logger.info('local model preloaded', { model: model.id });
        } catch (error) {
            this.logger.warn('local model preload failed', { error });
        }
    }

    /**
     * 在本地推理并发边界内执行：GPU 模式允许最多 4 路连续批处理，
     * 纯 CPU 模式自动串行化；占用期间暂停空闲卸载，结束后重新计时。
     */
    private async runInference<T>(fn: (signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
        this.busy++;
        this.clearIdleTimer();
        try {
            const gpuRequested = await this.gpuEnabled();
            const execute = () => concurrency.withSemaphore('localAi', () => fn(signal), { signal });
            if (!gpuRequested) {
                return await this.cpuGate.runExclusive(execute, { signal });
            }
            return await execute();
        } finally {
            this.busy--;
            this.settleBusy();
        }
    }

    /** 组装与推理参数固定一致的 chat 请求体；本地链路所有生成共用同一采样参数，温度可被 options.temperature 覆盖。schema 与 grammar 互斥使用：schema 走 json_object，grammar 走 llama.cpp 顶层 GBNF 约束。 */
    private buildChatBody(modelId: string, prompt: string, schema: Record<string, unknown> | null, options?: LocalGenerateTextOptions): Record<string, unknown> {
        return {
            model: modelId,
            messages: [{ role: 'user', content: prompt }],
            stream: false, temperature: options?.temperature ?? DEFAULT_TEMPERATURE, top_p: 0.95, top_k: 20,
            max_tokens: MAX_COMPLETION_TOKENS,
            ...(schema ? { response_format: { type: 'json_object', schema } } : {}),
            ...(options?.grammar ? { grammar: options.grammar } : {}),
            chat_template_kwargs: { enable_thinking: false },
        };
    }

    /** 发送一次 chat 请求并返回原始响应体；鉴权、代理禁用与超时在此统一处理。 */
    private async postChat(endpoint: string, body: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
        return (await axios.post(`${endpoint}/v1/chat/completions`, body, {
            proxy: false, signal, timeout: 180_000,
            headers: { Authorization: `Bearer ${this.apiKey}` },
        })).data;
    }

    /** 结束私有子进程并等待文件句柄释放；超时强制终止。 */
    private async stop(): Promise<void> {
        this.clearIdleTimer();
        const child = this.child;
        const exited = this.childExit;
        this.child = null; this.endpoint = null; this.loadedPath = null;
        if (!child) return;
        child.kill();
        const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
        try { await exited; } finally { clearTimeout(timer); }
        this.logger.info('local runtime stopped', { pid: child.pid });
    }

    /** 释放当前已加载的推理进程（不影响正在进行的模型下载）。 */
    public async unload(): Promise<void> {
        this.clearIdleTimer();
        if (this.starting) {
            await this.starting.promise.catch(() => undefined);
        }
        if (this.busy > 0) {
            return;
        }
        await this.stop();
    }

    /** 应用退出时取消全部工作并等待模型文件、子进程释放。 */
    public async shutdown(): Promise<void> {
        this.lifetime.abort();
        await this.cancelDownload();
        if (this.starting) {
            await this.starting.promise.catch(() => undefined);
        }
        await this.stop();
    }
}
