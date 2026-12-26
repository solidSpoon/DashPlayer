import { WinkEnglishTextAnalyzer } from '@/backend/infrastructure/language/WinkEnglishTextAnalyzer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as logger from '@/backend/infrastructure/logger';
import { sanitizeLogData } from '@/common/log/sanitize';
import { MockLanguageModelV4 } from 'ai/test';
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider';
import type { DictionaryProgress } from '@/common/types/DictionaryResult';
import type AiProviderService from '@/backend/services/AiProviderService';
import { contextKey } from '@/backend/services/dictionary/definition';
import { TranslateServiceImpl } from '@/backend/services/TranslateService';
import type SettingService from '@/backend/services/SettingService';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import WordTranslatesRepositoryImpl from '@/backend/infrastructure/db/repositories/WordTranslatesRepositoryImpl';
import { BuiltinDictionaryStoreImpl, syncBuiltinDictionary } from '@/backend/infrastructure/translate/BuiltinDictionaryStoreImpl';
import { createBuiltinDictionaryFixture } from '@/test/builtinDictionaryFixture';
import { createMemoryDb, type MemoryDb } from '@/test/database';

describe('单词查询的预置词典优先链路', () => {
    let closeFixture: (() => void) | null = null;
    let memoryDb: MemoryDb | null = null;

    afterEach(() => {
        closeFixture?.();
        closeFixture = null;
        memoryDb?.close();
        memoryDb = null;
    });

    /**
     * 用真实的预置词典夹具与内存 SQLite 仓储装配 TranslateServiceImpl，其余边界以轻量替身注入。
     *
     * @param options 服务商、预置词表与可控制输出进度的模型。
     */
    const buildService = (options: {
        dictionaryProvider: Promise<'openai' | null>;
        model?: MockLanguageModelV4;
        words: Parameters<typeof createBuiltinDictionaryFixture>[0];
    }) => {
        memoryDb = createMemoryDb();
        const fixture = createBuiltinDictionaryFixture(options.words);
        closeFixture = fixture.close;
        syncBuiltinDictionary(memoryDb.db, fixture.directory);

        const settingService = {
            getCurrentDictionaryProvider: vi.fn().mockResolvedValue(options.dictionaryProvider),
        } as unknown as SettingService;
        const previews: DictionaryProgress[] = [];
        const rendererGateway = {
            call: vi.fn().mockResolvedValue(undefined),
            /** 收集词卡预览，供测试核对用户在生成中途看到的内容。 */
            fireAndForget: (path: string, preview: DictionaryProgress) => {
                if (path === 'dictionary/progress') previews.push(preview);
            },
        } as unknown as RendererGateway;
        const replies: Array<unknown> = [];
        const prompts: string[] = [];
        const cloud = new MockLanguageModelV4({
            /** 按队列返回云端响应，保留真实的流式解析、错误处理和入库校验。 */
            async doStream({ prompt }) {
                prompts.push(JSON.stringify(prompt));
                const reply = replies.shift();
                if (reply instanceof Error) throw reply;
                if (!reply) throw new Error('未提供词典响应');
                return {
                    stream: new ReadableStream<LanguageModelV4StreamPart>({
                        /** 可分段发送词卡内容，模拟用户在生成中途再次悬停。 */
                        async start(controller) {
                            controller.enqueue({ type: 'text-start', id: '1' });
                            const parts = Array.isArray(reply) ? reply : [JSON.stringify(reply)];
                            for (const part of parts) {
                                controller.enqueue({ type: 'text-delta', id: '1', delta: await part });
                            }
                            controller.enqueue({ type: 'text-end', id: '1' });
                            controller.enqueue({
                                type: 'finish', finishReason: { unified: 'stop', raw: 'stop' },
                                usage: {
                                    inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
                                    outputTokens: { total: 20, text: 20, reasoning: 0 },
                                },
                            });
                            controller.close();
                        },
                    }),
                };
            },
        });
        const aiProviderService = {
            getModel: vi.fn().mockReturnValue(options.model ?? cloud),
        } as unknown as AiProviderService;
        const wordTranslatesRepository = new WordTranslatesRepositoryImpl(memoryDb.db);
        const builtinDictionaryStore = new BuiltinDictionaryStoreImpl(memoryDb.db, new WinkEnglishTextAnalyzer());

        const service = new TranslateServiceImpl(
            rendererGateway,
            aiProviderService,
            settingService,
            wordTranslatesRepository,
            builtinDictionaryStore,
        );
        return { service, aiProviderService, wordTranslatesRepository, replies, prompts, previews };
    };

    it('未配置任何词典服务时，命中预置词典仍能返回释义', async () => {
        const { service } = buildService({
            dictionaryProvider: Promise.resolve(null),
            words: [{ word: 'cancel', phonetic: "'kænsәl", definitions: [{ partOfSpeech: 'n.', meaning: '取消' }], collins: 3 }],
        });

        const result = await service.transWord('cancel');
        if (!result || !('definitions' in result)) {
            throw new Error('预置词典命中时应返回简化单词卡');
        }
        expect(result).toMatchObject({ word: 'cancel', collins: 3 });
        expect(result.definitions).toEqual([{ partOfSpeech: 'n.', meaning: '取消', examples: [] }]);
    });

    it('未配置词典服务且预置词典未命中时返回 null', async () => {
        const { service } = buildService({
            dictionaryProvider: Promise.resolve(null),
            words: [],
        });

        expect(await service.transWord('unknownword')).toBeNull();
    });

    it('强制刷新绕过预置词典：未配置词典服务时返回 null', async () => {
        const { service } = buildService({
            dictionaryProvider: Promise.resolve(null),
            words: [{ word: 'cancel', phonetic: '', definitions: [{ partOfSpeech: 'n.', meaning: '取消' }] }],
        });

        expect(await service.transWord('cancel', true)).toBeNull();
    });

    it('已配置词典引擎时预置词典仍然优先，且不触发在线查询或写入查询缓存', async () => {
        const { service, aiProviderService, wordTranslatesRepository } = buildService({
            dictionaryProvider: Promise.resolve('openai'),
            words: [{ word: 'cancel', phonetic: '', definitions: [{ partOfSpeech: 'n.', meaning: '取消' }], bnc: 3183 }],
        });

        const result = await service.transWord('cancel');

        expect(result).toMatchObject({ word: 'cancel', bnc: 3183 });
        expect(aiProviderService.getModel).not.toHaveBeenCalled();
        expect(await wordTranslatesRepository.findOne('cancel', 'openai')).toBeNull();
    });

    it('云端词典预览去重并共享给再次悬停的词卡，完整回复通过校验后才保存', async () => {
        const { service, replies, previews, wordTranslatesRepository } = buildService({
            dictionaryProvider: Promise.resolve('openai'), words: [],
        });
        const request = {
            word: 'idea', mode: 'generate' as const,
            context: { sentence: 'Good idea.', surface: 'idea', start: 5 },
        };
        const context = {
            lemma: 'idea', meaning: '主意', sentence: 'Good 【idea】.', translation: '好主意。',
            expression: null, explanation: '这里是在赞同建议。',
        };
        const entry = { phonetic: 'aɪˈdiːə', definitions: [{ partOfSpeech: 'n.', meaning: '想法' }] };
        const full = Promise.withResolvers<string>();
        const prefix = '{"context":{"lemma":"idea","meaning":"主意"';
        replies.push([prefix, ' ', full.promise]);
        const first = service.lookup({ ...request, requestId: 'first' });
        await vi.waitFor(() => expect(previews[0]?.context?.meaning).toBe('主意'));
        const second = service.lookup({ ...request, requestId: 'second' });
        await vi.waitFor(() => expect(previews.map(p => p.requestId)).toEqual(['first', 'second']));
        const key = contextKey(request.context);
        expect(await wordTranslatesRepository.findOne(key, 'openai')).toBeNull();
        full.resolve(JSON.stringify({ context, entry }).slice(prefix.length));
        expect((await first).context).toEqual(context);
        expect(await second).toEqual(await first);
        expect(JSON.parse((await wordTranslatesRepository.findOne(key, 'openai'))!.translate!)).toEqual(context);
    });

    it('词典模型请求失败后，再次悬停同一个词可以立即获取语境释义', async () => {
        const entry = { phonetic: 'aɪˈdiːə', definitions: [{ partOfSpeech: 'n.', meaning: '想法' }] };
        const { service, replies } = buildService({
            dictionaryProvider: Promise.resolve('openai'), words: [{ word: 'idea', ...entry }],
        });
        const request = {
            word: 'idea', mode: 'generate' as const,
            context: { sentence: 'Good idea.', surface: 'idea', start: 5 },
        };
        const context = {
            lemma: 'idea', sentence: 'Good 【idea】.', translation: '好主意。',
            meaning: '主意', expression: null, explanation: '这里是在赞同建议。',
        };
        replies.push(new Error('连接超时'), { entry, context });
        expect(await service.lookup({ ...request, requestId: 'first' })).toMatchObject({
            failed: true, entry: { word: 'idea', ...entry }, context: null,
        });
        expect((await service.lookup({ ...request, requestId: 'second' })).context).toEqual(context);
        expect((await service.lookup({ ...request, requestId: 'preview', mode: 'preview' })).context).toEqual(context);
    });

    it.each([
        { problem: '回复中途截断', malformed: true },
        { problem: '回复缺少语境', malformed: false },
    ])('$problem 时保留本地释义，只有无法解析时记录原文，下一次仍能正常查词', async ({ malformed }) => {
        const warnings: unknown[] = [];
        const sink = logger.getMainLogger('TranslateService');
        const capture = vi.spyOn(logger, 'getMainLogger').mockReturnValue({
            ...sink,
            /** 采集经过正式脱敏规则处理的词典格式诊断。 */
            warn(message, data) {
                if (message === '词典结果格式错误') warnings.push(sanitizeLogData(data));
            },
        });
        const entry = { phonetic: 'aɪˈdiːə', definitions: [{ partOfSpeech: 'n.', meaning: '想法' }] };
        const context = {
            lemma: 'idea', sentence: 'Good 【idea】.', translation: '好主意。',
            meaning: '主意', expression: null, explanation: '这里是在赞同建议。',
        };
        const firstReply = malformed ? '{"entry":\n  {"phonetic":"test"' : JSON.stringify({ entry });
        const { service, wordTranslatesRepository, replies } = buildService({
            dictionaryProvider: Promise.resolve('openai'), words: [{ word: 'idea', ...entry }],
        });
        replies.push([firstReply], { entry, context });
        capture.mockRestore();
        const target = { sentence: 'Good idea.', surface: 'idea', start: 5 };
        const request = { word: 'idea', context: target, mode: 'generate' as const };
        expect(await service.lookup({ ...request, requestId: 'first' })).toMatchObject({
            failed: true, entry: { word: 'idea', ...entry }, context: null,
        });
        expect(warnings).toHaveLength(1);
        if (malformed) {
            expect(warnings[0]).toMatchObject({
                provider: 'openai', reason: 'AI_JSONParseError', rawText: firstReply,
                rawTextLength: firstReply.length, finishReason: 'stop',
            });
        } else {
            expect(warnings[0]).not.toHaveProperty('rawText');
        }
        expect(await wordTranslatesRepository.findOne(contextKey(target), 'openai')).toBeNull();
        expect((await service.lookup({ ...request, requestId: 'second' })).context).toEqual(context);
    });

    it('讲解和翻译边生成边显示，再次悬停接上已有内容，完成前不保存片段', async () => {
        let output!: ReadableStreamDefaultController<LanguageModelV4StreamPart>;
        const stream = new ReadableStream<LanguageModelV4StreamPart>({
            /** 持有输出端，让测试可以在任意片段之间暂停并检查数据库。 */
            start(controller) { output = controller; },
        });
        const { service, previews } = buildService({
            dictionaryProvider: Promise.resolve('openai'), words: [],
            model: new MockLanguageModelV4({ doStream: { stream } }),
        });
        const request = {
            word: 'run', context: { sentence: 'She runs it.', surface: 'runs', start: 4 }, mode: 'generate' as const,
        };
        const first = service.lookup({ ...request, requestId: 'first' });
        output.enqueue({ type: 'text-start', id: '1' });
        /** 按实际到达的文字截断对象，让界面在整条结果结束前收到多次更新。 */
        const send = (delta: string) => output.enqueue({ type: 'text-delta', id: '1', delta });
        send('{"context":{"lemma":"run","expression":null,"meaning":"经营","explanation":"这里指');
        await vi.waitFor(() => expect(previews.at(-1)?.context?.explanation).toBe('这里指'));
        const second = service.lookup({ ...request, requestId: 'second' });
        await vi.waitFor(() => expect(previews.at(-1)).toMatchObject({
            requestId: 'second', context: { meaning: '经营', explanation: '这里指' },
        }));
        send('管理。","sentence":"She 【runs】 it.","translation":"她经营');
        await vi.waitFor(() => expect(previews.at(-1)?.context).toMatchObject({
            sentence: 'She 【runs】 it.', translation: '她经营', explanation: '这里指管理。',
        }));
        send('它。"},"entry":{"phonetic":"rʌn","definitions":[{"partOfSpeech":"v.","meaning":"跑');
        await vi.waitFor(() => expect(previews.at(-1)?.entry?.definitions[0].meaning).toBe('跑'));
        const preview = { ...request, requestId: 'preview', mode: 'preview' as const };
        expect(await service.lookup(preview)).toMatchObject({ entry: null, context: null });
        send('；经营"}]}}');
        output.enqueue({ type: 'text-end', id: '1' });
        output.enqueue({
            type: 'finish', finishReason: { unified: 'stop', raw: 'stop' },
            usage: {
                inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
                outputTokens: { total: 20, text: 20, reasoning: 0 },
            },
        });
        output.close();
        const result = await first;
        expect(result).toMatchObject({
            entry: { definitions: [{ meaning: '跑；经营' }] }, context: { translation: '她经营它。' },
        });
        expect(await second).toEqual(result);
        expect(await service.lookup(preview)).toEqual(result);
    });

    it('首次生成两段释义后，同句不同位置只共用通用释义', async () => {
        const { service, replies, wordTranslatesRepository } = buildService({ dictionaryProvider: Promise.resolve('openai'), words: [] });
        const target = { surface: 'fine', sentence: 'A fine is fine.', start: 2 };
        const request = { requestId: 'first', word: 'fine', context: target };
        const entry = { phonetic: 'faɪn', definitions: [{ partOfSpeech: 'n.', meaning: '罚款' }] };
        const context = { lemma: 'fine', sentence: 'A 【fine】 is fine.', expression: 'a fine', meaning: '罚款', explanation: '冠词后是名词。', translation: '罚款也行。' };
        replies.push({ entry, context });
        expect(await service.lookup({ ...request, mode: 'preview' })).toMatchObject({ entry: null, context: null });
        expect(await service.lookup({ ...request, mode: 'generate' })).toMatchObject({ entry, context });
        const second = { ...request, context: { ...target, start: 10 } };
        expect(await service.lookup({ ...second, mode: 'preview' })).toMatchObject({ entry, context: null });
        const adjective = { ...context, sentence: 'A fine is 【fine】.', expression: null, meaning: '可以接受', explanation: '第二个 fine 说明说话人可以接受罚款。' };
        await wordTranslatesRepository.upsert(contextKey(second.context), 'openai', JSON.stringify({ ...adjective, explanation: null }));
        expect(await service.lookup({ ...second, mode: 'preview' })).toMatchObject({ entry, context: null });
        replies.push({
            entry: { phonetic: 'faɪn', definitions: [{ partOfSpeech: 'adj.', meaning: '好的' }] },
            context: adjective,
        });
        expect(await service.lookup({ ...second, mode: 'generate' })).toMatchObject({ entry, context: adjective });
        expect(await service.lookup({ ...request, mode: 'preview' })).toMatchObject({ entry, context });
        expect(await service.lookup({ ...second, mode: 'preview' })).toMatchObject({ entry, context: adjective });
        expect(await service.clearDictionaryCache()).toBe(3);
        expect(await service.lookup({ ...second, mode: 'preview' })).toMatchObject({ entry: null, context: null });
    });

    it('重复查同一个词只生成一次，关闭后再打开能读到纠正后的原形和释义', async () => {
        const { service, replies, prompts, wordTranslatesRepository } = buildService({ dictionaryProvider: Promise.resolve('openai'), words: [] });
        const request = { word: 'leave', context: { sentence: 'Turn left.', surface: 'left', start: 5 } };
        const entry = { phonetic: 'left', definitions: [{ partOfSpeech: 'adv.', meaning: '向左' }] };
        const context = { lemma: 'left', sentence: 'Turn 【left】.', expression: 'turn left', meaning: '向左转', explanation: '表示方向。', translation: '左转。' };
        replies.push({ entry, context });
        const [first, second] = await Promise.all(['closed', 'reopened'].map(requestId =>
            service.lookup({ ...request, requestId, mode: 'generate' })));
        expect(first).toMatchObject({ entry: { ...entry, word: 'left' }, context });
        expect(second).toEqual(first);
        expect(prompts).toHaveLength(1);
        const [prompt] = prompts;
        expect(prompt).toContain('Turn 【left】.');
        expect(prompt).not.toContain('leave');
        expect(prompt).not.toContain('候选原形');
        expect(await wordTranslatesRepository.findOne('leave', 'openai')).toBeNull();
        expect(await service.lookup({ ...request, requestId: 'again', mode: 'preview' })).toEqual(first);
        expect(await service.transWord('left')).toEqual(first.entry);
    });

    it('带点的称谓按小写保留句点，空白原形不能覆盖已保存的词卡', async () => {
        const { service, replies } = buildService({ dictionaryProvider: Promise.resolve('openai'), words: [] });
        const request = {
            requestId: 'title', word: 'mr.',
            context: { sentence: 'Hello, Mr.', next: 'Smith.', surface: 'Mr.', start: 7 },
        };
        const entry = { phonetic: 'ˈmɪstər', definitions: [{ partOfSpeech: 'n.', meaning: '先生' }] };
        const context = {
            lemma: ' Mr. ', sentence: 'Hello, 【Mr.】 Smith.', translation: '你好，史密斯先生。',
            expression: null, meaning: '先生', explanation: '放在姓氏前表示尊称。',
        };
        replies.push({ entry, context });
        const card = await service.lookup({ ...request, mode: 'generate' });
        expect(card).toMatchObject({ entry: { word: 'mr.' }, context: { ...context, lemma: 'mr.' } });

        replies.push({ entry, context: { ...context, lemma: '   ' } });
        expect((await service.lookup({ ...request, mode: 'refresh' })).failed).toBe(true);
        expect(await service.lookup({ ...request, mode: 'preview' })).toEqual(card);
    });

    it('一句话分散在多条字幕里时，保存包含所选单词的完整原句和译文', async () => {
        const { service, replies, wordTranslatesRepository } = buildService({ dictionaryProvider: Promise.resolve('openai'), words: [] });
        const request = {
            requestId: 'split', word: 'pick',
            context: { previous: "Fine. I'll", sentence: 'pick you', next: 'up at eight. Thanks!', surface: 'pick', start: 0 },
        };
        const context = {
            lemma: 'pick', sentence: "I'll 【pick】 you up at eight.", translation: '我八点来接你。',
            expression: 'pick sb. up', meaning: '接某人', explanation: '代词放在中间。',
        };
        replies.push({
            entry: { phonetic: 'pɪk', definitions: [{ partOfSpeech: 'v.', meaning: '挑选' }] },
            context: { ...context, sentence: "I'll【pick】 you up at eight." },
        });
        const card = await service.lookup({ ...request, mode: 'generate' });
        expect(card.context).toEqual(context);
        const general = await wordTranslatesRepository.findOne('pick', 'openai');
        const specific = await wordTranslatesRepository.findOne(contextKey(request.context), 'openai');
        expect(JSON.parse(general!.translate!)).toEqual({
            word: 'pick', phonetic: 'pɪk', definitions: [{ partOfSpeech: 'v.', meaning: '挑选', examples: [] }],
        });
        expect(JSON.parse(specific!.translate!)).toEqual(context);
        expect((await service.lookup({ ...request, mode: 'preview' })).context).toEqual(context);
        replies.push({
            entry: { phonetic: 'pɪk', definitions: [{ partOfSpeech: 'v.', meaning: '挑选' }] },
            context: { ...context, sentence: "I'll 【pick】 you up tomorrow." },
        });
        expect((await service.lookup({ ...request, mode: 'refresh' })).failed).toBe(true);
        expect((await service.lookup({ ...request, mode: 'preview' })).context).toEqual(context);
    });

    it('预测的原形命中预制词时，纠正只替换本句的词条', async () => {
        const { service, replies } = buildService({
            dictionaryProvider: Promise.resolve('openai'),
            words: [
                { word: 'leave', phonetic: 'liːv', definitions: [{ partOfSpeech: 'v.', meaning: '离开' }] },
                { word: 'left', phonetic: 'left', definitions: [{ partOfSpeech: 'n.', meaning: '左边' }] },
            ],
        });
        const request = { requestId: 'test', word: 'leave', context: { sentence: 'Turn left.', surface: 'left', start: 5 } };
        expect((await service.lookup({ ...request, mode: 'preview' })).entry?.word).toBe('leave');
        replies.push({
            entry: { phonetic: 'left', definitions: [{ partOfSpeech: 'adv.', meaning: '向左' }] },
            context: { lemma: 'left', sentence: 'Turn 【left】.', expression: 'turn left', meaning: '向左转', explanation: '表示方向。', translation: '左转。' },
        });
        expect((await service.lookup({ ...request, mode: 'generate' })).entry?.word).toBe('left');
        expect((await service.lookup({ ...request, mode: 'preview' })).entry?.word).toBe('left');
        const cached = await service.lookup({ ...request, mode: 'preview' });
        expect(cached.entry?.definitions[0].meaning).toBe('向左');
        expect((await service.transWord('leave'))?.definitions[0].meaning).toBe('离开');
        expect((await service.transWord('left'))?.definitions[0].meaning).toBe('左边');
    });
});
