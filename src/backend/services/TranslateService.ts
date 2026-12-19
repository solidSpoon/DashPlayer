import { randomUUID } from 'node:crypto';
import { inject, injectable } from 'inversify';
import { z } from 'zod';
import { JSONParseError, NoObjectGeneratedError, Output, streamText } from 'ai';
import { getMainLogger } from '@/backend/infrastructure/logger';
import TYPES from '@/backend/ioc/types';
import type WordTranslatesRepository from '@/backend/services/repositories/WordTranslatesRepository';
import type { DictionaryRequest, DictionaryCard, DictionaryProgress, OpenAIDictionaryResult } from '@/common/types/DictionaryResult';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import type AiProviderService from '@/backend/services/AiProviderService';
import type SettingService from '@/backend/services/SettingService';
import type BuiltinDictionaryStore from '@/backend/services/gateways/translate/BuiltinDictionaryStore';
import type LocalAiService from '@/backend/services/LocalAiService';
import { concurrency } from '@/backend/utils/concurrency';
import { cachedContextSchema, contextKey, definitionPreview, definitionPrompt, definitionSchema, extractQuote } from './dictionary/definition';

/** 提供独立查词以及按字幕位置区分的两段式词卡。 */
export default interface TranslateService {
    /** 非字幕入口只需要通用词条。 */
    transWord(word: string, forceRefresh?: boolean): Promise<OpenAIDictionaryResult | null>;
    /** 预览只访问本地；语境请求一次取得两段内容。 */
    lookup(request: DictionaryRequest): Promise<DictionaryCard>;
    /** 清除当前词典引擎产生的通用及语境缓存。 */
    clearDictionaryCache(): Promise<number>;
}

const cachedEntry = z.object({
    word: z.string(),
    phonetic: z.string(),
    definitions: z.array(z.object({
        partOfSpeech: z.string(),
        meaning: z.string().min(1),
        examples: z.array(z.object({ sentence: z.string(), translation: z.string() })),
    })).min(1),
});

/** 同一次查词只保留最近一帧预览，重新悬停时可立即接上。 */
interface DictionaryStream {
    listeners: Set<string>;
    latest?: Omit<DictionaryProgress, 'requestId'>;
}

/** 统一管理预制词条与模型补充内容，只有完整通过校验的结果才持久化。 */
@injectable()
export class TranslateServiceImpl implements TranslateService {
    private readonly logger = getMainLogger('TranslateService');
    private readonly active = new Map<string, {
        task: Promise<DictionaryCard>;
        stream: DictionaryStream;
    }>();

    /** 注入流式通知、模型、设置和词典存储，查词不共享故障状态。 */
    constructor(
        @inject(TYPES.RendererGateway) private readonly renderer: RendererGateway,
        @inject(TYPES.AiProviderService) private readonly ai: AiProviderService,
        @inject(TYPES.SettingService) private readonly settings: SettingService,
        @inject(TYPES.WordTranslatesRepository) private readonly cache: WordTranslatesRepository,
        @inject(TYPES.BuiltinDictionaryStore) private readonly builtin: BuiltinDictionaryStore,
        @inject(TYPES.LocalAiService) private readonly local: Pick<LocalAiService, 'getActiveModelId' | 'generate'>,
    ) {}

    /** 独立查词保留原词优先和变形查询，同一引擎下的相同请求共享结果。 */
    async transWord(input: string, forceRefresh = false): Promise<OpenAIDictionaryResult | null> {
        const word = input.trim().toLowerCase();
        if (!word) return null;
        if (!forceRefresh) {
            const hit = this.builtin.lookup(word);
            if (hit) return hit;
        }
        const card = await this.lookup({
            requestId: randomUUID(), word, mode: forceRefresh ? 'refresh' : 'generate',
        });
        return card.entry;
    }

    /** 同一引擎下同一位置共享请求，不同语境可独立生成。 */
    async lookup(request: DictionaryRequest): Promise<DictionaryCard> {
        const word = request.word.trim().toLowerCase();
        if (!word || !request.requestId) throw new Error('词典请求参数无效');
        const key = request.context && contextKey(request.context);
        const provider = await this.settings.getCurrentDictionaryProvider();
        const normalized = { ...request, word };
        const stream: DictionaryStream = { listeners: new Set([request.requestId]) };
        if (!provider || request.mode === 'preview') return this.resolve(normalized, provider, key, stream);

        const id = provider + ':' + (key ?? word);
        const pending = this.active.get(id);
        if (pending) {
            pending.stream.listeners.add(request.requestId);
            if (pending.stream.latest) {
                this.renderer.fireAndForget('dictionary/progress', { requestId: request.requestId, ...pending.stream.latest });
            }
            return pending.task;
        }
        const task = this.resolve(normalized, provider, key, stream);
        this.active.set(id, { task, stream });
        try {
            return await task;
        } finally {
            this.active.delete(id);
        }
    }

    /** 按已确认的原形精确查词，不再对原形做第二次还原。 */
    private async readEntry(word: string, provider: DictionaryCard['provider'], corrected: boolean) {
        const preset = corrected ? null : this.builtin.lookup(word, true);
        if (preset || !provider) return preset;
        const row = await this.cache.findOne(word, provider);
        if (!row) return null;
        if (!row.translate) throw new Error('通用词条缓存为空');
        return cachedEntry.parse(JSON.parse(row.translate));
    }

    /** 先读本句原形和通用词条，流式预览不入库。本次失败只返回已读到的内容，后续查词仍按需请求。 */
    private async resolve(
        request: DictionaryRequest, provider: DictionaryCard['provider'], key: string | undefined, stream: DictionaryStream,
    ): Promise<DictionaryCard> {
        const { mode, context } = request;
        const card: DictionaryCard = { provider, entry: null, context: null };
        let word = request.word;
        if (mode !== 'refresh' && provider && key) {
            const row = await this.cache.findOne(key, provider);
            if (row && !row.translate) throw new Error('语境释义缓存为空');
            if (row?.translate) {
                const cached = cachedContextSchema.parse(JSON.parse(row.translate));
                word = cached.lemma;
                if (cached.explanation !== null) card.context = { ...cached, explanation: cached.explanation };
            }
        }
        if (mode !== 'refresh' || context) card.entry = await this.readEntry(word, provider, word !== request.word);
        const target = card.context ? undefined : context;
        if (mode === 'preview' || !provider || (card.entry && !target)) return card;
        const schema = definitionSchema(!!target);
        const prompt = definitionPrompt(target ?? word);
        let lastPreview = '';
        /** 本地与云端共用预览校验，只向仍在等待的词卡推送有变化的内容。 */
        const publishPreview = (partial: unknown) => {
            const preview = definitionPreview(partial, word, target, !!card.entry);
            if (!preview) return;
            const serialized = JSON.stringify(preview);
            if (serialized === lastPreview) return;
            lastPreview = serialized;
            stream.latest = preview;
            for (const requestId of stream.listeners) {
                this.renderer.fireAndForget('dictionary/progress', { requestId, ...preview });
            }
        };
        let generated: z.infer<typeof schema>;
        try {
            if (provider === 'local') {
                const modelId = await this.local.getActiveModelId();
                generated = schema.parse(await this.local.generate(prompt, z.toJSONSchema(schema), modelId, {
                    priority: 'interactive', onProgress: publishPreview,
                }));
            } else {
                const model = this.ai.getModel('dictionary');
                if (!model) throw new Error('词典模型未配置');
                await concurrency.waitTurn('gpt');
                const result = streamText({
                    model, prompt, maxRetries: 0,
                    output: Output.object({ schema }),
                });
                for await (const partial of result.partialOutputStream) publishPreview(partial);
                generated = await result.output;
            }
            if (target && generated.context) {
                const sentence = extractQuote(target, generated.context.sentence);
                if (!sentence) return { ...card, failed: true };
                generated.context.sentence = sentence;
            }
        } catch (error) {
            if (NoObjectGeneratedError.isInstance(error) || error instanceof z.ZodError) {
                // 只有回复无法解析时才记录模型原文，字段校验失败仍只记录路径和错误类型。
                const cause = error.cause instanceof Error ? error.cause : undefined;
                const validation = error instanceof z.ZodError ? error : cause?.cause;
                this.logger.warn('词典结果格式错误', {
                    provider, reason: cause?.name ?? error.name,
                    ...(NoObjectGeneratedError.isInstance(error) && JSONParseError.isInstance(cause) && {
                        rawText: error.text,
                        rawTextLength: error.text?.length,
                        finishReason: error.finishReason,
                        modelId: error.response?.modelId,
                    }),
                    issues: validation instanceof z.ZodError
                        ? validation.issues.map(issue => ({ path: issue.path.join('.'), code: issue.code }))
                        : undefined,
                });
                return { ...card, failed: true };
            }
            this.logger.warn('词典生成失败', { provider, reason: error instanceof Error ? error.name : '未知错误' });
            return { ...card, failed: true };
        }

        const lemma = generated.context?.lemma ?? word;
        // 预测正确时保留已有通用义项，纠正时只给新原形写入模型词条。
        if (!card.entry || lemma !== word) {
            card.entry = {
                word: lemma, phonetic: generated.entry.phonetic,
                definitions: generated.entry.definitions.map(d => ({ ...d, examples: [] })),
            };
            await this.cache.upsert(lemma, provider, JSON.stringify(card.entry));
        }
        if (key && generated.context) {
            card.context = generated.context;
            await this.cache.upsert(key, provider, JSON.stringify(card.context));
        }
        return card;
    }

    /** 清理同一引擎的两类缓存，保留预制词条和用户生词。 */
    async clearDictionaryCache(): Promise<number> {
        const provider = await this.settings.getCurrentDictionaryProvider();
        if (!provider) throw new Error('未启用词典服务');
        return this.cache.deleteByProvider(provider);
    }
}
