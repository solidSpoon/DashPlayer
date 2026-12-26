import { inject, injectable } from 'inversify';
import os from 'node:os';
import type { pipeline, TranslationOutput } from '@huggingface/transformers';
import TYPES from '@/backend/ioc/types';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import type LocalMtService from '@/backend/services/LocalMtService';
import { LOCAL_MT_MODEL_FILES, LOCAL_MT_MODEL_ID, LOCAL_MT_REPO_SOURCES } from '@/common/contracts/local-mt';
import { FileModelRuntime } from './FileModelRuntime';

/** transformers.js 翻译 pipeline 的实例类型。 */
type MtPipeline = Awaited<ReturnType<typeof pipeline<'translation'>>>;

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
export class LocalMtRuntime extends FileModelRuntime implements LocalMtService {
    /** 懒加载的翻译 pipeline；加载失败或释放后置空，下次调用重新加载。 */
    private pipelinePromise: Promise<MtPipeline> | null = null;
    /** 注入模型目录与 renderer 通知边界。 */
    public constructor(
        @inject(TYPES.StorageDirectoryProvider) directories: StorageDirectoryProvider,
        @inject(TYPES.RendererGateway) rendererGateway: RendererGateway,
    ) {
        super(directories, rendererGateway, {
            id: LOCAL_MT_MODEL_ID, files: LOCAL_MT_MODEL_FILES, sources: LOCAL_MT_REPO_SOURCES,
            semaphore: 'localMt', progress: 'settings/local-mt-download-progress',
        });
    }

    /** 加载中的会话也需要在退出时释放。 */
    protected get loaded(): boolean {
        return this.pipelinePromise !== null;
    }

    /** 释放当前推理会话及原生线程池；加载失败时仅记警告不抛错。 */
    protected async disposePipeline(): Promise<void> {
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
}
