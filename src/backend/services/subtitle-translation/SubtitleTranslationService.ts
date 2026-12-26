import { inject, injectable } from 'inversify';
import TYPES from '@/backend/ioc/types';
import { getMainLogger } from '@/backend/infrastructure/logger';
import type CacheService from '@/backend/services/CacheService';
import type ModelRoutingService from '@/backend/services/ModelRoutingService';
import type SettingService from '@/backend/services/SettingService';
import type ResourceFallbackService from '@/backend/services/ResourceFallbackService';
import type LocalAiService from '@/backend/services/LocalAiService';
import type LocalSubtitleBatchTranslator from '@/backend/services/gateways/translate/LocalSubtitleBatchTranslator';
import type LocalMtSubtitleBatchTranslator from '@/backend/services/gateways/translate/LocalMtSubtitleBatchTranslator';
import type OpenAiSubtitleBatchTranslator from '@/backend/services/gateways/translate/OpenAiSubtitleBatchTranslator';
import type {
    SubtitleBatchTranslationInput,
    SubtitleTranslationResultItem,
    SubtitleTranslationTarget,
} from '@/backend/services/gateways/translate/SubtitleBatchTranslationInput';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import type SentenceTranslatesRepository from '@/backend/services/repositories/SentenceTranslatesRepository';
import SubtitleTranslationScheduler, {
    type SubtitleTranslationBatchRequest,
    type SubtitleTranslationBatchResult,
} from '@/backend/services/subtitle-translation/SubtitleTranslationScheduler';
import {
    buildContextStorageKeyForSentence,
    buildSentenceStorageKey,
    resolvePromptNeighbor,
    shouldTranslateSubtitleText,
} from '@/backend/services/subtitle-translation/SubtitleTranslationCacheKey';
import {
    buildSubtitleStorageMode,
    type SubtitleTranslationStorageMode,
} from '@/backend/services/subtitle-translation/SubtitleTranslationStorageMode';
import { LOCAL_MT_MODEL_ID } from '@/common/contracts/local-mt';
import { ConcurrencyCancelledError } from '@/backend/utils/concurrency';
import {
    resolveSubtitleStyleWithSignature,
} from '@/common/constants/openaiSubtitlePrompts';
import type { Sentence } from '@/common/types/SentenceC';
import type {
    RendererTranslationItem,
    TranslationMode,
    TranslationProvider,
} from '@/common/types/TranslationResult';
import TimeUtil from '@/common/utils/TimeUtil';

/** 轻量引擎不使用上下文和翻译风格，主动选择和故障回退共用此分区。 */
const LIGHTWEIGHT_MODE = buildSubtitleStorageMode('local-mt', LOCAL_MT_MODEL_ID, 'zh', '');

/**
 * 将轻量模型中文译文中的普通空格缩成细间隔，保留原有分隔位置。
 * 仅格式化返回文本，英文词距、数字分组、换行和缓存原文保持不变。
 */
function formatLightweightSpacing(text: string): string {
    return text
        .replace(/(?<=\p{Script=Han}) +(?=[\p{Script=Han}\p{Nd}，。！？、；：,.!?;:“”‘’（）《》「」"])/gu, '\u200A')
        .replace(/(?<=[\p{Nd}，。！？、；：,.!?;:“”‘’（）《》「」"]) +(?=\p{Script=Han})/gu, '\u200A');
}

/** 已校验的批次结果。根据实际引擎隔离缓存，渲染时仍使用请求的播放会话。 */
interface TranslatedBatch {
    source: TranslationProvider;
    translations: Map<string, string>;
}

/**
 * 单个字幕翻译会话使用的稳定配置。
 */
interface SubtitleTranslationExecutionContext {
    /** 当前翻译 provider。 */
    provider: TranslationProvider;
    /** 当前持久化缓存模式。 */
    storageMode: SubtitleTranslationStorageMode;
    /** 前端用于过滤过期结果的翻译模式。 */
    mode: TranslationMode;
    /** 创建批次时选定的模型，网关调用与缓存分区共用。 */
    modelId: string;
    /**
     * 当前字幕文件按稳定坐标（sentence.index）索引的句子映射。
     * 增量转录会话的坐标为「分片序号 × 100000 + 片内序号」，与数组下标不同，
     * 因此取句、前后文邻居查询都必须走该映射而非数组下标。
     */
    sentencesByIndex: Map<number, Sentence>;
    /** 当前字幕文件哈希。 */
    fileHash: string;
    /** 大模型批量翻译使用的风格约束。 */
    style?: string;
}

/**
 * 批次内单个待翻译句子的描述符。
 *
 * 一次批次里每个句子都先生成该描述符，后续查缓存、发起在线请求、落库全程复用，
 * 避免同一句的存储键在链路上被重复计算而出现不一致。
 */
interface SubtitleBatchTarget {
    /** 句子的稳定坐标（sentence.index），用于回写批次完成与失败集合。 */
    index: number;
    /**
     * 回推 renderer 用于定位句子的键，等于 Sentence.translationKey。
     * 前端译文 Map 与 OpenAI 批量的回显键都使用它，不参与数据库寻址。
     */
    publishKey: string;
    /**
     * 数据库 sentence 列的存储键，由本次请求的实际输入形态派生：
     * 大模型翻译使用三句键，轻量翻译与独立直翻使用单句键。
     */
    storageKey: string;
    /** 字幕原文，保留大小写，用于送翻译与跳过判定。 */
    text: string;
}

/**
 * 不依赖播放窗口的独立字幕翻译目标。
 */
interface DirectTranslationTarget {
    /** 用于缓存和结果映射的归一化原文键。 */
    key: string;
    /** 保留原始大小写的待翻译文本。 */
    text: string;
}

/**
 * 后端接收的当前字幕翻译需求。
 */
export interface SubtitleTranslationDemandInput {
    /** 字幕文件哈希。 */
    fileHash: string;
    /** 当前正在播放的字幕稳定坐标（sentence.index；增量转录为大坐标）。 */
    currentIndex: number;
    /** 前端按播放位置递增的需求标记。 */
    demandId: number;
    /** 发起需求的 renderer 进程会话标识。 */
    rendererSessionId: string;
}

/**
 * 管理当前字幕翻译需求与内存会话。
 */
export default interface SubtitleTranslationService {
    /**
     * 使用当前字幕翻译配置直接翻译一组文本。
     *
     * @param texts 待翻译文本；重复项会按忽略大小写的文本键合并。
     * @returns 归一化原文到翻译结果的映射。
     */
    translateTexts(texts: string[]): Promise<Map<string, string>>;

    /**
     * 删除当前字幕翻译配置（引擎、模型与风格完全一致）产生的全部缓存。
     *
     * 供“对译文质量不满意、想重新翻译”的场景使用：只精确删除当前配置对应的
     * 缓存模式键，不影响其他引擎、模型或风格的历史缓存。
     *
     * @returns 实际删除的记录数。
     */
    clearTranslationCache(): Promise<number>;

    /**
     * 更新当前播放位置；方法只负责提交需求，不等待远端翻译完成。
     *
     * @param input 当前字幕文件与播放索引。
     */
    updateDemand(input: SubtitleTranslationDemandInput): Promise<void>;

    /**
     * 释放指定字幕文件的内存会话并立即中止其在途与排队批次。
     *
     * @param fileHash 字幕文件哈希。
     * @param rendererSessionId 当前 renderer 进程的会话标识。
     */
    releaseSession(fileHash: string, rendererSessionId: string): void;

    /**
     * 释放并中止全部字幕文件的内存会话。
     */
    releaseAllSessions(): void;
}

/**
 * 将未知异常转换为适合提示用户的短消息。
 *
 * @param error 原始异常。
 * @returns 可展示的错误消息；无法提取时返回 undefined。
 */
const errorToBriefMessage = (error: unknown): string | undefined => {
    if (error instanceof Error && error.message.trim().length > 0) {
        return error.message.trim();
    }
    if (typeof error === 'string' && error.trim().length > 0) {
        return error.trim();
    }
    return undefined;
};

/**
 * 截断过长的错误文本，避免弹窗被第三方响应占满。
 *
 * @param value 原始文本。
 * @param maxLength 最大字符数。
 * @returns 截断后的文本。
 */
const truncate = (value: string, maxLength: number): string =>
    value.length <= maxLength
        ? value
        : `${value.slice(0, Math.max(0, maxLength - 1))}…`;

/**
 * 创建结构化字幕结果校验失败时使用的稳定异常。
 *
 * @param message 校验失败原因。
 * @returns 可被业务重试分类识别的异常。
 */
const createSubtitleValidationError = (message: string): Error => {
    const error = new Error(message);
    error.name = 'SubtitleTranslationValidationError';
    return error;
};

/**
 * 创建标准主动取消异常。
 *
 * @returns 名称稳定的主动取消异常。
 */
const createAbortError = (): Error => {
    const error = new Error('This operation was aborted');
    error.name = 'AbortError';
    return error;
};

/**
 * 判断异常是否属于主动取消（AbortSignal、Axios 取消或并发内核排队取消）。
 *
 * @param error 捕获到的异常。
 * @param signal 当前批次关联的取消信号。
 * @returns 属于主动取消时返回 `true`。
 */
const isCancellationError = (error: unknown, signal?: AbortSignal): boolean => {
    if (signal?.aborted || error instanceof ConcurrencyCancelledError) {
        return true;
    }
    return error instanceof Error
        && (error.name === 'AbortError' || error.name === 'CanceledError');
};

/** 批次失败提示里的引擎展示名；新引擎接入时在此补一行。 */
const PROVIDER_LABELS: Record<TranslationProvider, string> = {
    'local-mt': '轻量翻译',
    local: '本地模型',
    openai: 'OpenAI',
};

/**
 * 负责字幕缓存查询、在线翻译、结果持久化与窗口调度。
 */
@injectable()
export class SubtitleTranslationServiceImpl implements SubtitleTranslationService {
    private readonly logger = getMainLogger('SubtitleTranslationServiceImpl');

    /** 注入配置、字幕缓存、翻译引擎和通知通道，播放与独立翻译共用同一套依赖。 */
    constructor(
        @inject(TYPES.SettingService) private readonly settingService: Pick<SettingService,
            'getCurrentTranslationProvider' | 'getOpenAiSubtitleTranslationMode' | 'getOpenAiSubtitleCustomStyle'>,
        @inject(TYPES.LocalAiService) private readonly localAiService: Pick<LocalAiService, 'getActiveModelId'>,
        @inject(TYPES.CacheService) private readonly cacheService: CacheService,
        @inject(TYPES.ModelRoutingService) private readonly modelRoutingService: ModelRoutingService,
        @inject(TYPES.SentenceTranslatesRepository) private readonly sentenceTranslatesRepository: SentenceTranslatesRepository,
        @inject(TYPES.RendererGateway) private readonly rendererGateway: Pick<RendererGateway, 'fireAndForget'>,
        @inject(TYPES.OpenAiSubtitleBatchTranslator) private readonly openAiSubtitleTranslator: OpenAiSubtitleBatchTranslator,
        @inject(TYPES.LocalSubtitleBatchTranslator) private readonly localSubtitleTranslator: LocalSubtitleBatchTranslator,
        @inject(TYPES.LocalMtSubtitleBatchTranslator) private readonly localMtSubtitleTranslator: LocalMtSubtitleBatchTranslator,
        @inject(TYPES.ResourceFallbackService) private readonly resourceFallback: ResourceFallbackService,
    ) {}

    /** 按字幕文件维护事件驱动的优先级翻译窗口。 */
    private readonly scheduler =
        new SubtitleTranslationScheduler<SubtitleTranslationExecutionContext>({
            executeBatch: (request) => this.executeBatch(request),
            onBatchError: (error, request) => {
                this.logger.error('字幕翻译调度执行器异常', {
                    fileHash: request.fileHash,
                    batchId: request.batchId,
                    demandId: request.demandId,
                    priority: request.priority,
                    requeueCount: request.requeueCount,
                    indexStart: request.indices[0],
                    indexEnd: request.indices[request.indices.length - 1],
                    batchSize: request.indices.length,
                    error,
                });
            },
            onBatchRequeued: (request) => {
                this.logger.warn('字幕翻译批次重新入队', {
                    fileHash: request.fileHash,
                    batchId: request.batchId,
                    demandId: request.demandId,
                    provider: request.context.provider,
                    mode: request.context.mode,
                    priority: request.priority,
                    requeueCount: request.requeueCount,
                    indexStart: request.indices[0],
                    indexEnd: request.indices[request.indices.length - 1],
                    batchSize: request.indices.length,
                });
            },
            onBatchDeadLetter: (request) => {
                this.logger.error('字幕翻译批次进入死信状态', {
                    fileHash: request.fileHash,
                    batchId: request.batchId,
                    demandId: request.demandId,
                    provider: request.context.provider,
                    mode: request.context.mode,
                    priority: request.priority,
                    requeueCount: request.requeueCount,
                    indexStart: request.indices[0],
                    indexEnd: request.indices[request.indices.length - 1],
                    batchSize: request.indices.length,
                });
            },
            onBatchDropped: (request) => {
                this.logger.info('字幕翻译失败批次已离开播放窗口', {
                    fileHash: request.fileHash,
                    batchId: request.batchId,
                    demandId: request.demandId,
                    provider: request.context.provider,
                    mode: request.context.mode,
                    priority: request.priority,
                    requeueCount: request.requeueCount,
                    indexStart: request.indices[0],
                    indexEnd: request.indices[request.indices.length - 1],
                    batchSize: request.indices.length,
                });
            },
        });

    /**
     * 使用当前 provider 对独立文本批次执行一次结构化翻译。
     *
     * 该入口供收藏片段等非播放窗口场景使用，与播放调度共用缓存、Provider
     * 网关、批量 Prompt 和结果校验，但不会创建播放位置会话。回退时与主动选择轻量翻译共用单句缓存。
     *
     * @param texts 待翻译文本；空白项会被忽略，重复项按归一化文本键合并。
     * @returns 归一化原文到翻译结果的映射。
     */
    public async translateTexts(texts: string[]): Promise<Map<string, string>> {
        const targetsByKey = new Map<string, DirectTranslationTarget>();
        texts.forEach((text) => {
            const trimmed = text.trim();
            const key = buildSentenceStorageKey(trimmed);
            if (key && !targetsByKey.has(key)) {
                targetsByKey.set(key, { key, text: trimmed });
            }
        });
        if (targetsByKey.size === 0) {
            return new Map();
        }

        const provider = await this.settingService.getCurrentTranslationProvider();
        if (!provider) {
            throw new Error('未启用字幕翻译服务');
        }

        const { mode, storageMode, style, modelId } = await this.resolveCurrentStorageContext(provider);

        const targets = Array.from(targetsByKey.values());
        // 轻量翻译在统一入口按单句查询和写入，避免直翻、播放和回退分别实现。
        const cached = provider === 'local-mt' ? new Map<string, string>()
            : await this.getTranslations(targets.map(target => target.key), storageMode);
        const result = new Map(cached);
        const pending = targets.filter((target) => !cached.has(target.key));
        const skipped = pending.filter((target) => !shouldTranslateSubtitleText(target.text));
        skipped.forEach((target) => {
            result.set(target.key, target.text);
        });

        const onlineTargets = pending.filter(
            (target) => shouldTranslateSubtitleText(target.text)
        );
        if (onlineTargets.length > 0) {
            const batchId = `direct-${Date.now()}`;
            const startedAt = Date.now();
            const batch = await this.translateDirectWithGateway(onlineTargets, mode, style, modelId, provider);
            if (batch.source !== 'local-mt') await this.saveTranslations(batch.translations, storageMode);
            batch.translations.forEach((translation, key) => result.set(key, translation));
            this.logger.info('独立字幕批次翻译完成', {
                batchId,
                provider,
                source: batch.source,
                mode,
                cacheHitCount: cached.size,
                targetCount: onlineTargets.length,
                elapsedMs: Date.now() - startedAt,
            });
        }

        return result;
    }

    public async clearTranslationCache(): Promise<number> {
        const provider = await this.settingService.getCurrentTranslationProvider();
        if (!provider) {
            throw new Error('未启用字幕翻译服务');
        }
        const { storageMode } = await this.resolveCurrentStorageContext(provider);
        const deleted = await this.sentenceTranslatesRepository.deleteByMode(storageMode);
        this.logger.info('已清除当前配置的字幕翻译缓存', { provider, storageMode, deleted });
        return deleted;
    }

    /**
     * 解析当前设置对应的风格、持久化缓存模式与调度 profileKey。
     *
     * 这是设置到缓存键/网关引擎路径的唯一解析入口：播放调度与独立直翻都从这里取值，
     * 避免同一配置在多处重复拼装后产生不一致。
     *
     * @param provider 当前字幕翻译 provider。
     * @returns 翻译模式、缓存模式、风格、调度 profileKey 与模型标识；
     *          OpenAI 引擎未配置模型时抛出显式错误。
     */
    private async resolveCurrentStorageContext(
        provider: TranslationProvider
    ): Promise<{
        mode: TranslationMode,
        storageMode: SubtitleTranslationStorageMode,
        style?: string,
        profileKey: string,
        modelId: string,
    }> {
        if (provider === 'local-mt') {
            // 专用翻译模型只支持中文模式，固定 mode 与存储模式；无风格概念。
            return { mode: 'zh', storageMode: LIGHTWEIGHT_MODE, profileKey: LIGHTWEIGHT_MODE, modelId: LOCAL_MT_MODEL_ID };
        }
        const mode = await this.settingService.getOpenAiSubtitleTranslationMode();
        const customStyle = mode === 'custom'
            ? await this.settingService.getOpenAiSubtitleCustomStyle()
            : undefined;
        const resolved = resolveSubtitleStyleWithSignature(mode, customStyle);
        if (provider === 'local') {
            const modelId = await this.localAiService.getActiveModelId();
            // 本地引擎缺少模型标识时显式失败，不滑入云端路由掩盖配置问题。
            if (!modelId) throw new Error('本地字幕翻译模型未配置');
            const storageMode = buildSubtitleStorageMode('local', modelId, mode, resolved.signature);
            return { mode, storageMode, style: resolved.style, profileKey: `${storageMode}:${modelId}`, modelId };
        }
        const routed = this.modelRoutingService.resolveOpenAiModel('subtitleTranslation');
        if (!routed) throw new Error('OpenAI 字幕翻译模型未配置');
        const storageMode = buildSubtitleStorageMode('openai', routed.modelId, mode, resolved.signature);
        return { mode, storageMode, style: resolved.style, profileKey: `${storageMode}:${routed.fullModelId}`, modelId: routed.modelId };
    }

    /**
     * 解析当前设置并提交字幕翻译需求。
     *
     * @param input 当前字幕文件与播放索引。
     */
    public async updateDemand(input: SubtitleTranslationDemandInput): Promise<void> {
        const fileHash = input.fileHash.trim();
        if (!fileHash) {
            throw new Error('字幕文件哈希不能为空');
        }
        if (!Number.isInteger(input.currentIndex) || input.currentIndex < 0) {
            throw new Error(`字幕索引无效: ${input.currentIndex}`);
        }
        if (!Number.isInteger(input.demandId) || input.demandId < 1) {
            throw new Error(`字幕需求标记无效: ${input.demandId}`);
        }
        if (!input.rendererSessionId.trim()) {
            throw new Error('renderer 会话标识不能为空');
        }

        const srtData = this.cacheService.get('cache:srt', fileHash);
        if (!srtData) {
            this.scheduler.release(fileHash, input.rendererSessionId);
            throw new Error('未找到字幕缓存，请重新加载字幕或重新打开视频');
        }
        // 坐标升序排列；普通 SRT 的坐标即 0..N-1，与数组下标一致。
        const sentenceIndices = srtData.sentences
            .map((sentence) => sentence.index)
            .sort((left, right) => left - right);

        const provider = await this.settingService.getCurrentTranslationProvider();
        if (!provider) {
            this.scheduler.release(fileHash, input.rendererSessionId);
            throw new Error('未启用字幕翻译服务');
        }

        let resolvedContext;
        try {
            resolvedContext = await this.resolveCurrentStorageContext(provider);
        } catch (error) {
            this.scheduler.release(fileHash, input.rendererSessionId);
            throw error;
        }
        const { mode, storageMode, style, profileKey, modelId } = resolvedContext;
        this.scheduler.updateDemand({
            fileHash,
            currentIndex: input.currentIndex,
            demandId: input.demandId,
            rendererSessionId: input.rendererSessionId,
            sentenceIndices,
            profileKey,
            context: {
                provider,
                storageMode,
                mode,
                modelId,
                sentencesByIndex: this.buildSentencesByIndex(srtData.sentences),
                fileHash,
                style,
            },
        });
    }

    /**
     * 构建按稳定坐标索引的句子映射，供批次取句与前后文邻居查询使用。
     *
     * @param sentences 当前字幕文件的完整句子列表。
     * @returns 坐标到句子的映射。
     */
    private buildSentencesByIndex(sentences: Sentence[]): Map<number, Sentence> {
        return new Map(sentences.map((sentence) => [sentence.index, sentence]));
    }

    /**
     * 释放指定字幕文件的翻译会话。
     *
     * @param fileHash 字幕文件哈希。
     * @param rendererSessionId 当前 renderer 进程的会话标识。
     */
    public releaseSession(fileHash: string, rendererSessionId: string): void {
        const normalized = fileHash.trim();
        if (!normalized) {
            return;
        }
        this.scheduler.release(normalized, rendererSessionId);
    }

    /**
     * 释放并中止全部字幕文件的翻译会话。
     */
    public releaseAllSessions(): void {
        this.scheduler.releaseAll();
    }

    /**
     * 执行调度器选出的固定大小批次，回退译文由轻量翻译单独缓存，仍推送到当前播放会话。
     *
     * @param request 当前批次参数。
     * @returns 已完成、最终失败与取消的字幕索引。
     */
    private async executeBatch(
        request: SubtitleTranslationBatchRequest<SubtitleTranslationExecutionContext>
    ): Promise<SubtitleTranslationBatchResult> {
        const completedIndices = new Set<number>();
        const failedIndices = new Set<number>();
        const batchStartedAt = Date.now();
        const targets = this.buildBatchTargets(request);

        this.logger.info('字幕翻译批次开始', {
            fileHash: request.fileHash,
            batchId: request.batchId,
            demandId: request.demandId,
            provider: request.context.provider,
            modelId: request.context.modelId,
            mode: request.context.mode,
            priority: request.priority,
            requeueCount: request.requeueCount,
            indexStart: request.indices[0],
            indexEnd: request.indices[request.indices.length - 1],
            batchSize: request.indices.length,
        });

        request.indices.forEach((index) => {
            if (!request.context.sentencesByIndex.has(index)) {
                failedIndices.add(index);
            }
        });

        try {
            if (request.signal.aborted || request.queueSignal.aborted) {
                return {
                    completedIndices: Array.from(completedIndices),
                    failedIndices: [],
                    cancelled: true,
                };
            }
            const onlineTargets = await this.resolveBatchTargets(
                request,
                targets,
                completedIndices
            );
            const skippedCount = targets.length - onlineTargets.length;
            if (onlineTargets.length === 0) {
                this.logger.info('字幕翻译批次无需在线翻译', {
                    fileHash: request.fileHash,
                    batchId: request.batchId,
                    demandId: request.demandId,
                    provider: request.context.provider,
                    modelId: request.context.modelId,
                    mode: request.context.mode,
                    priority: request.priority,
                    requeueCount: request.requeueCount,
                    indexStart: request.indices[0],
                    indexEnd: request.indices[request.indices.length - 1],
                    batchSize: request.indices.length,
                    skippedCount,
                    completedCount: completedIndices.size,
                    failedCount: failedIndices.size,
                    elapsedMs: Date.now() - batchStartedAt,
                });
                return {
                    completedIndices: Array.from(completedIndices),
                    failedIndices: Array.from(failedIndices),
                    cancelled: false,
                };
            }

            const { source, translations: onlineResults } = await this.translateWithGateway(request, onlineTargets);
            this.throwIfAborted(request.signal);
            if (source !== 'local-mt') {
                await this.saveTranslations(
                    this.toStorageKeyedTranslations(onlineResults, onlineTargets),
                    request.context.storageMode
                );
            }
            this.pushTranslations(onlineResults, request.context);

            const translatedKeys = new Set(onlineResults.keys());
            onlineTargets.forEach((target) => {
                if (translatedKeys.has(target.publishKey)) {
                    completedIndices.add(target.index);
                } else {
                    failedIndices.add(target.index);
                }
            });

            this.logger.info('字幕翻译批次完成', {
                fileHash: request.fileHash,
                batchId: request.batchId,
                demandId: request.demandId,
                provider: request.context.provider,
                source,
                modelId: request.context.modelId,
                mode: request.context.mode,
                priority: request.priority,
                requeueCount: request.requeueCount,
                indexStart: request.indices[0],
                indexEnd: request.indices[request.indices.length - 1],
                batchSize: request.indices.length,
                skippedCount,
                completedCount: completedIndices.size,
                failedCount: failedIndices.size,
                onlineTargetCount: onlineTargets.length,
                elapsedMs: Date.now() - batchStartedAt,
            });

            if (failedIndices.size > 0 && request.requeueCount > 0) {
                const engineLabel = PROVIDER_LABELS[request.context.provider];
                this.showFailureToast(
                    `${engineLabel}字幕翻译未返回完整结果，失败 ${failedIndices.size} 条`,
                    `subtitle-translation:${request.context.provider}-incomplete:${request.context.mode}`,
                );
            }

            return {
                completedIndices: Array.from(completedIndices),
                failedIndices: Array.from(failedIndices),
                cancelled: false,
            };
        } catch (error) {
            if (
                isCancellationError(error, request.signal)
                || (request.queueSignal.aborted && isCancellationError(error, request.queueSignal))
            ) {
                return {
                    completedIndices: Array.from(completedIndices),
                    failedIndices: [],
                    cancelled: true,
                };
            }

            targets.forEach((target) => {
                if (!completedIndices.has(target.index)) {
                    failedIndices.add(target.index);
                }
            });
            this.logger.warn('字幕翻译批次执行失败', {
                fileHash: request.fileHash,
                batchId: request.batchId,
                demandId: request.demandId,
                priority: request.priority,
                requeueCount: request.requeueCount,
                provider: request.context.provider,
                modelId: request.context.modelId,
                mode: request.context.mode,
                indexStart: request.indices[0],
                indexEnd: request.indices[request.indices.length - 1],
                batchSize: request.indices.length,
                elapsedMs: Date.now() - batchStartedAt,
                error,
            });
            if (request.requeueCount > 0) {
                const engineLabel = PROVIDER_LABELS[request.context.provider];
                this.showFailureToast(
                    `${engineLabel}字幕翻译请求失败`,
                    `subtitle-translation:${request.context.provider}-batch-failed:${request.context.mode}`,
                    error,
                );
            }
            return {
                completedIndices: Array.from(completedIndices),
                failedIndices: Array.from(failedIndices),
                cancelled: false,
            };
        }
    }

    /**
     * 把批次坐标解析为翻译目标描述符，并在此一次算出数据库存储键。
     *
     * 存储键的前后文邻居取句子自身坐标的上下句而非批首尾，保证键只绑句子的语义邻域、
     * 与批次如何划分无关；播放窗口移动导致批次重组时，同一句的键保持稳定。
     * 大模型使用三句键，轻量翻译只使用单句原文。
     *
     * @param request 当前批次参数。
     * @returns 批次内可取到句子的描述符列表。
     */
    private buildBatchTargets(
        request: SubtitleTranslationBatchRequest<SubtitleTranslationExecutionContext>
    ): SubtitleBatchTarget[] {
        const { provider, sentencesByIndex } = request.context;
        return request.indices
            .map((index) => sentencesByIndex.get(index))
            .filter((sentence): sentence is Sentence => Boolean(sentence))
            .map((sentence) => ({
                index: sentence.index,
                publishKey: sentence.translationKey,
                // 依赖上下文的引擎（OpenAI/本地 LLM）用三句键，独立句翻译引擎（轻量翻译）用单句键。
                storageKey: provider === 'openai' || provider === 'local'
                    ? buildContextStorageKeyForSentence(sentence, sentencesByIndex)
                    : buildSentenceStorageKey(sentence.text),
                text: sentence.text,
            }));
    }

    /**
     * 把以 renderer 定位键索引的结果投影为以数据库存储键索引的结果。
     *
     * 这是批次链路上唯一一次定位键到存储键的转换，只在进出数据库时发生。
     * 同一批内出现重复原文时，相同存储键会被覆盖为同值，落库为幂等 upsert。
     *
     * @param translations 定位键到翻译文本的映射。
     * @param targets 产生该批结果所用的描述符，提供定位键与存储键的对应关系。
     * @returns 存储键到翻译文本的映射。
     */
    private toStorageKeyedTranslations(
        translations: Map<string, string>,
        targets: SubtitleBatchTarget[]
    ): Map<string, string> {
        const result = new Map<string, string>();
        targets.forEach((target) => {
            const translation = translations.get(target.publishKey);
            if (translation) {
                result.set(target.storageKey, translation);
            }
        });
        return result;
    }

    /**
     * 先回传无需翻译的行，避免符号行阻止其余字幕命中缓存。
     * 轻量引擎独立处理逐句缓存。大模型保留上下文连续性，只有可翻译行全部命中才跳过整批。
     * @param request 当前播放批次。
     * @param targets 按原序排列的字幕。
     * @param completedIndices 记录已经回传的字幕坐标。
     * @returns 仍需交给翻译管线的行。
     */
    private async resolveBatchTargets(
        request: SubtitleTranslationBatchRequest<SubtitleTranslationExecutionContext>,
        targets: SubtitleBatchTarget[],
        completedIndices: Set<number>
    ): Promise<SubtitleBatchTarget[]> {
        const pending: SubtitleBatchTarget[] = [];
        const unchanged = new Map<string, string>();
        for (const target of targets) {
            if (shouldTranslateSubtitleText(target.text)) {
                pending.push(target);
            } else {
                unchanged.set(target.publishKey, target.text);
                completedIndices.add(target.index);
            }
        }
        this.pushTranslations(unchanged, request.context);
        if (!pending.length || request.context.provider === 'local-mt') return pending;

        const keys = [...new Set(pending.map(target => target.storageKey))];
        const cached = await this.getTranslations(keys, request.context.storageMode);
        this.throwIfAborted(request.signal);
        if (cached.size !== keys.length) return pending;

        const results = new Map<string, string>();
        for (const target of pending) {
            const translation = cached.get(target.storageKey);
            if (!translation) throw new Error('字幕缓存与查询键不一致');
            results.set(target.publishKey, translation);
            completedIndices.add(target.index);
        }
        this.pushTranslations(results, request.context);
        return [];
    }

    /**
     * 通过字幕翻译网关（云端或本地引擎）对当前目标执行一次结构化翻译。
     *
     * 失败后的重新执行由窗口调度器统一控制，当前方法本身只发起一次请求。
     * 提示词中的回显键使用 renderer 定位键而非数据库存储键：存储键是长哈希，
     * 要求模型逐字回抄会放大整批失败面，且同批重复原文会塌成相同键被判定重复返回。
     *
     * @param request 当前批次参数。
     * @param targets 当前未命中缓存的字幕描述符。
     * @returns 实际引擎及按播放定位键索引的译文。
     */
    private async translateWithGateway(
        request: SubtitleTranslationBatchRequest<SubtitleTranslationExecutionContext>,
        targets: SubtitleBatchTarget[]
    ): Promise<TranslatedBatch> {
        const style = request.context.style;
        if (!style && request.context.provider !== 'local-mt') {
            throw new Error('字幕翻译风格配置缺失');
        }

        const targetItems: SubtitleTranslationTarget[] = targets.map((target) => ({
            key: target.publishKey,
            text: target.text,
        }));
        const firstIndex = targets[0].index;
        const lastIndex = targets[targets.length - 1].index;
        // 提示词的前后文邻居取批首尾坐标的相邻句：跨分片间隔处查不到邻居则上下文留空。
        const contextBefore = this.buildContextItem(
            request.context.sentencesByIndex.get(firstIndex - 1)
        );
        const contextAfter = this.buildContextItem(
            request.context.sentencesByIndex.get(lastIndex + 1)
        );
        const input: SubtitleBatchTranslationInput = {
            targets: targetItems,
            contextBefore: contextBefore ? [contextBefore] : [],
            contextAfter: contextAfter ? [contextAfter] : [],
            mode: request.context.mode,
            style: style ?? '',
            signal: request.signal,
            queueSignal: request.queueSignal,
        };
        this.throwIfAborted(request.signal);
        // 引擎路由由已解析的设置决定；提示词拼装与输出细节各自归基础设施。
        return this.translateWithFallback(
            input,
            request.context.provider,
            request.context.modelId
        );
    }

    /**
     * 调用对应引擎翻译一批目标，失败时对这一批回退到基础资源（轻量翻译）。
     *
     * 任意风格失败时均尝试轻量英译中，结果仅写入轻量翻译缓存。
     * 回退只作用于失败的那一批：不设冷却窗口，每一批都会重新尝试当前引擎，
     * 原引擎恢复后立即生效。回退状态仅用于设置页展示，不短路后续批次。
     *
     * @param input 本批次的翻译输入。
     * @param provider 当前配置的引擎。
     * @param modelId 本批请求绑定的模型。
     * @returns 实际使用的引擎与校验后的译文。
     */
    private async translateWithFallback(
        input: SubtitleBatchTranslationInput,
        provider: TranslationProvider,
        modelId: string
    ): Promise<TranslatedBatch> {
        if (provider === 'local-mt') {
            return { source: provider, translations: await this.translateLightweight(input) };
        }
        const from = provider === 'local' ? modelId : provider;
        try {
            const translator = provider === 'local' ? this.localSubtitleTranslator : this.openAiSubtitleTranslator;
            const items = await translator.translate({ ...input, modelId });
            const translations = this.validateGatewayItems(input.targets, items);
            this.resourceFallback.clear('subtitleTranslation');
            return { source: provider, translations };
        } catch (error) {
            if (isCancellationError(error, input.signal)) throw error;
            if (input.queueSignal) this.throwIfAborted(input.queueSignal);
            const reason = error instanceof Error ? error.message : String(error);
            this.logger.warn('字幕翻译引擎失败，回退到轻量翻译', { provider, from, reason });
            try {
                const result = await this.translateLightweight(input);
                // 仅登记展示状态（设置页可见），不依据它短路后续批次。
                this.resourceFallback.markFallback('subtitleTranslation', from, 'local-mt', reason);
                return { source: 'local-mt', translations: result };
            } catch (fallbackError) {
                if (isCancellationError(fallbackError, input.signal)) throw fallbackError;
                this.logger.error('回退到轻量翻译同样失败', {
                    reason: fallbackError instanceof Error ? fallbackError.message : String(fallbackError),
                });
                throw error;
            }
        }
    }

    /**
     * 轻量翻译的统一入口，按单句键读写独立缓存，只翻译缺失的原文。
     * 按原样缓存模型译文，仅在回填播放定位键时缩窄中文间距。
     */
    private async translateLightweight(input: SubtitleBatchTranslationInput): Promise<Map<string, string>> {
        const unique = new Map<string, string>();
        for (const { text } of input.targets) {
            const key = buildSentenceStorageKey(text);
            if (!unique.has(key)) unique.set(key, text);
        }
        const cached = await this.getTranslations([...unique.keys()], LIGHTWEIGHT_MODE);
        const missing = Array.from(unique, ([key, text]) => ({ key, text })).filter(({ key }) => !cached.has(key));
        this.throwIfAborted(input.signal);
        if (input.queueSignal) this.throwIfAborted(input.queueSignal);
        if (missing.length) {
            const items = await this.localMtSubtitleTranslator.translate({
                ...input, targets: missing, mode: 'zh', style: '', contextBefore: [], contextAfter: [],
            });
            this.throwIfAborted(input.signal);
            const fresh = this.validateGatewayItems(missing, items);
            await this.saveTranslations(fresh, LIGHTWEIGHT_MODE);
            for (const [key, translation] of fresh) cached.set(key, translation);
        }
        const result = new Map<string, string>();
        for (const { key, text } of input.targets) {
            const translation = cached.get(buildSentenceStorageKey(text));
            if (!translation) throw new Error('轻量翻译缺少对应的单句译文');
            result.set(key, formatLightweightSpacing(translation));
        }
        return result;
    }

    /**
     * 使用当前批量 Prompt 翻译不属于播放窗口的独立文本批次。
     *
     * @param targets 使用归一化原文作为 key 的目标条目。
     * @param mode 当前字幕翻译模式。
     * @param style 已解析的风格约束。
     * @param modelId 与缓存分区一致的模型标识。
     * @returns 实际引擎及按归一化原文索引的译文。
     */
    private async translateDirectWithGateway(
        targets: DirectTranslationTarget[],
        mode: TranslationMode,
        style: string | undefined,
        modelId: string,
        provider: TranslationProvider
    ): Promise<TranslatedBatch> {
        if (!style && provider !== 'local-mt') {
            throw new Error('字幕翻译风格配置缺失');
        }
        // 独立直翻场景没有播放窗口，不携带上下文。
        const input: SubtitleBatchTranslationInput = {
            targets: [...targets],
            contextBefore: [],
            contextAfter: [],
            mode,
            style: style ?? '',
            signal: new AbortController().signal,
        };
        return this.translateWithFallback(input, provider, modelId);
    }

    /**
     * 严格校验模型返回的 key 集合与非空翻译。
     *
     * @param targets 当前请求目标。
     * @param items 模型返回条目。
     * @returns 以稳定字幕键索引的翻译结果。
     */
    private validateGatewayItems(
        targets: SubtitleTranslationTarget[],
        items: SubtitleTranslationResultItem[]
    ): Map<string, string> {
        if (items.length !== targets.length) {
            throw createSubtitleValidationError(
                `返回条目数量不匹配: expected=${targets.length}, actual=${items.length}`
            );
        }

        const targetKeys = new Set(targets.map((target) => target.key));
        const result = new Map<string, string>();
        items.forEach((item) => {
            if (!targetKeys.has(item.key)) {
                throw createSubtitleValidationError(`返回了未知字幕键: ${item.key}`);
            }
            if (result.has(item.key)) {
                throw createSubtitleValidationError(`重复返回字幕键: ${item.key}`);
            }
            const translation = item.translation.trim();
            if (!translation) {
                throw createSubtitleValidationError(`字幕翻译为空: ${item.key}`);
            }
            result.set(item.key, translation);
        });

        targets.forEach((target) => {
            if (!result.has(target.key)) {
                throw createSubtitleValidationError(`缺少字幕键: ${target.key}`);
            }
        });
        return result;
    }

    /**
     * 将相邻字幕转换为只读上下文条目。
     *
     * 邻居取值复用 resolvePromptNeighbor，与存储键计算共用同一判据，
     * 避免出现"键认为邻居存在、提示词认为不存在"的分歧。
     *
     * @param sentence 相邻字幕；不存在时为空。
     * @returns 可写入提示词的上下文条目；无可用文本时为空。
     */
    private buildContextItem(
        sentence: Sentence | undefined
    ): SubtitleTranslationTarget | null {
        if (!sentence) {
            return null;
        }
        const text = resolvePromptNeighbor(sentence);
        if (text === null) {
            return null;
        }
        return {
            key: sentence.translationKey,
            text,
        };
    }

    /**
     * 批量查询当前模式下的句级翻译缓存。
     *
     * @param keys 数据库存储键（内容派生键，非 renderer 定位键）。
     * @param mode 持久化缓存模式。
     * @returns 有效的非空翻译映射，键为存储键。
     */
    private async getTranslations(
        keys: string[],
        mode: SubtitleTranslationStorageMode
    ): Promise<Map<string, string>> {
        if (keys.length === 0) {
            return new Map();
        }
        const values = await this.sentenceTranslatesRepository
            .findBySentencesAndMode(keys, mode);
        const result = new Map<string, string>();
        values.forEach((value) => {
            const translation = value.translate?.trim();
            if (value.sentence && translation) {
                result.set(value.sentence, translation);
            }
        });
        return result;
    }

    /**
     * 批量持久化句级翻译结果。
     *
     * @param translations 数据库存储键到翻译文本的映射。
     * @param mode 持久化缓存模式。
     */
    private async saveTranslations(
        translations: Map<string, string>,
        mode: SubtitleTranslationStorageMode
    ): Promise<void> {
        if (translations.size === 0) {
            return;
        }
        await this.sentenceTranslatesRepository.upsertMany(
            Array.from(translations.entries()).map(([sentence, translate]) => ({
                sentence,
                translate,
                mode,
                updated_at: TimeUtil.timeUtc(),
            }))
        );
    }

    /**
     * 向渲染层批量推送当前配置下的最终翻译结果。
     *
     * @param translations renderer 定位键到翻译文本的映射。
     * @param context 当前字幕翻译配置。
     */
    private pushTranslations(
        translations: Map<string, string>,
        context: SubtitleTranslationExecutionContext
    ): void {
        if (translations.size === 0) {
            return;
        }
        const items: RendererTranslationItem[] = Array
            .from(translations.entries())
            .map(([key, translation]) => ({
                key,
                fileHash: context.fileHash,
                translation,
                provider: context.provider,
                mode: context.mode,
            }));
        this.rendererGateway.fireAndForget('translation/batch-result', {
            translations: items,
        });
    }

    /**
     * 检查当前批次是否已经取消。
     *
     * @param signal 当前批次取消信号。
     */
    private throwIfAborted(signal: AbortSignal): void {
        if (signal.aborted) {
            throw createAbortError();
        }
    }

    /**
     * 记录失败原因并向前端发送去重错误提示。
     *
     * @param message 面向用户的主消息。
     * @param dedupeKey 弹窗去重键。
     * @param error 可选原始异常。
     */
    private showFailureToast(
        message: string,
        dedupeKey: string,
        error?: unknown
    ): void {
        const errorMessage = errorToBriefMessage(error);
        const combinedMessage = errorMessage
            ? truncate(`${message}（${errorMessage}）`, 220)
            : message;
        this.rendererGateway.fireAndForget('ui/show-toast', {
            title: '字幕翻译失败',
            message: combinedMessage,
            variant: 'error',
            bubble: true,
            dedupeKey,
            duration: 6500,
        });
    }
}
