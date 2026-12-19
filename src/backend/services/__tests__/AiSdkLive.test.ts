import { ResourceFallbackServiceImpl } from '@/backend/services/ResourceFallbackService';
import { WinkEnglishTextAnalyzer } from '@/backend/infrastructure/language/WinkEnglishTextAnalyzer';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { Output, streamText, type LanguageModel } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';

// 隔离应用 store：真实连接测试从 config.dev.json 读入测试凭据后写入内存 store，绝不改写本地配置文件。
import { SettingKeyObj, type SettingKey } from '@/common/types/store_schema';
const storeState = vi.hoisted(() => ({ values: new Map<string, string>() }));
vi.mock('@/backend/infrastructure/settings/store', () => ({
    storeGet: (key: string) => storeState.values.get(key) ?? SettingKeyObj[key as SettingKey] ?? '',
    storeSet: (key: string, value: string) => {
        storeState.values.set(key, value);
        return true;
    },
    subscribeSettingChange: () => () => undefined,
}));

import { loadAiSdkTestConfig } from '@/test/aiSdkTestConfig';
import { createBuiltinDictionaryFixture } from '@/test/builtinDictionaryFixture';
import { createMemoryDb, type MemoryDb } from '@/test/database';
import { BuiltinDictionaryStoreImpl, syncBuiltinDictionary } from '@/backend/infrastructure/translate/BuiltinDictionaryStoreImpl';
import WordTranslatesRepositoryImpl from '@/backend/infrastructure/db/repositories/WordTranslatesRepositoryImpl';
import { AiProviderServiceImpl } from '@/backend/services/AiProviderService';
import { ChatServiceImpl } from '@/backend/services/ChatService';
import { ModelRoutingServiceImpl } from '@/backend/services/ModelRoutingService';
import { TranslateServiceImpl } from '@/backend/services/TranslateService';
import type DpTaskService from '@/backend/services/DpTaskService';
import type SettingService from '@/backend/services/SettingService';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';

/**
 * 真实连接测试（默认跳过，避免自动跑测试时发起计费请求）。
 *
 * 开启方式：
 * ```bash
 * DP_RUN_LIVE_AI_TESTS=true yarn test:run src/backend/services/__tests__/AiSdkLive.test.ts
 * ```
 * 需先在开发环境 `config.dev.json` 中配置好 OpenAI 兼容端点与 Key。
 */
const testConfig = loadAiSdkTestConfig();
const liveTestsEnabled = process.env.DP_RUN_LIVE_AI_TESTS === 'true';
const describeLive = liveTestsEnabled && testConfig ? describe : describe.skip;

/**
 * 构造与生产 getModel 一致的直连测试模型。
 *
 * @param modelId 要使用的模型 ID。
 * @returns 可直接传给 streamText 的 LanguageModel。
 */
const buildLiveModel = (modelId: string): LanguageModel => {
    const provider = createOpenAICompatible({
        name: 'openai',
        baseURL: testConfig!.endpoint,
        apiKey: testConfig!.key,
    });
    return provider.chatModel(modelId);
};

describeLive('AI SDK 真实连接测试（门控）', () => {
    it('streamText 文本流能流式产出文本并正常结束', async () => {
        const result = streamText({
            model: buildLiveModel(testConfig!.model),
            messages: [{ role: 'user', content: 'Reply with exactly: hello' }],
        });

        let collected = '';
        for await (const chunk of result.textStream) {
            collected += chunk;
        }
        expect(collected.trim().length).toBeGreaterThan(0);
        expect(collected.toLowerCase()).toContain('hello');
    }, 60_000);

    it('Output.object 结构化输出流能产出完整且符合 schema 的对象', async () => {
        const schema = z.object({ translation: z.string() });
        const result = streamText({
            model: buildLiveModel(testConfig!.model),
            output: Output.object({ schema }),
            prompt: 'Translate "hello world" to Simplified Chinese, respond with JSON matching the schema.',
        });

        const partials: Array<Partial<{ translation: string }>> = [];
        for await (const partial of result.partialOutputStream) {
            partials.push(partial ?? {});
        }
        const finalObject = await result.output;
        expect(partials.length).toBeGreaterThan(0);
        expect(schema.safeParse(finalObject).success).toBe(true);
    }, 60_000);

    it('AiProviderServiceImpl 经 store 取模型后能完成一次文本流', async () => {
        const { storeSet } = await import('@/backend/infrastructure/settings/store');
        storeSet('apiKeys.openAi.key', testConfig!.key);
        storeSet('apiKeys.openAi.endpoint', testConfig!.endpoint);
        storeSet('features.openai.enableSentenceLearning', 'true');
        if (testConfig!.availableModels.length > 0) {
            storeSet('models.openai.available', testConfig!.availableModels.join('\n'));
        }
        if (testConfig!.sentenceLearningModel) {
            storeSet('models.openai.sentenceLearning', testConfig!.sentenceLearningModel);
        }

        const providerService = new AiProviderServiceImpl(new ModelRoutingServiceImpl());
        const model = providerService.getModel('sentenceLearning');
        expect(model).not.toBeNull();

        const result = streamText({
            model: model!,
            prompt: 'Reply with exactly: provider-ok',
        });
        let collected = '';
        for await (const chunk of result.textStream) {
            collected += chunk;
        }
        expect(collected.trim().length).toBeGreaterThan(0);
    }, 60_000);

    it('ChatServiceImpl.run 能流式产出符合 schema 的对象并写入 finish 结果', async () => {
        const calls: Array<{ type: string; info: Record<string, unknown> }> = [];
        const dpTask: DpTaskService = {
            create: vi.fn().mockResolvedValue(1),
            detail: vi.fn(),
            details: vi.fn(),
            update: vi.fn(),
            process: vi.fn((_id, info) => calls.push({ type: 'process', info: info as Record<string, unknown> })),
            finish: vi.fn((_id, info) => calls.push({ type: 'finish', info: info as Record<string, unknown> })),
            fail: vi.fn((_id, info) => calls.push({ type: 'fail', info: info as Record<string, unknown> })),
            cancel: vi.fn(),
            checkCancel: vi.fn(),
            registerTask: vi.fn(),
        };
        const provider = {
            getModel: () => buildLiveModel(testConfig!.model),
            createModelById: () => buildLiveModel(testConfig!.model),
        };
        const chatService = new ChatServiceImpl(dpTask, provider);
        const schema = z.object({ answer: z.string() });

        await chatService.run(2, schema, 'Reply with JSON matching the schema, e.g. {"answer": "yes"}');

        expect(calls.some((c) => c.type === 'process')).toBe(true);
        const finish = calls.find((c) => c.type === 'finish');
        expect(finish).toBeDefined();
        const parsed = JSON.parse(String(finish!.info.result)) as { answer?: string };
        expect(schema.safeParse(parsed).success).toBe(true);
    }, 60_000);

    describe('TranslateServiceImpl 词典路径', () => {
        let memoryDb: MemoryDb | null = null;
        let closeBuiltin: (() => void) | null = null;

        afterAll(() => {
            closeBuiltin?.();
            memoryDb?.close();
        });

        it('transWord 强制在线查询能通过结构化输出返回词典结果并写入内存库缓存', async () => {
            memoryDb = createMemoryDb();
            const builtinFixture = createBuiltinDictionaryFixture([
                { word: 'serendipity', phonetic: '', definitions: [{ partOfSpeech: 'n.', meaning: '意外发现珍奇事物的运气' }] },
            ]);
            closeBuiltin = builtinFixture.close;
            syncBuiltinDictionary(memoryDb.db, builtinFixture.directory);

            const aiProvider = {
                getModel: () => buildLiveModel(testConfig!.model),
                createModelById: () => buildLiveModel(testConfig!.model),
            };
            const settingService = {
                getCurrentDictionaryProvider: vi.fn().mockResolvedValue('openai'),
            } as unknown as SettingService;
            const gateway: RendererGateway = {
                call: vi.fn(async () => undefined),
                fireAndForget: vi.fn(),
            };
            const wordRepo = new WordTranslatesRepositoryImpl(memoryDb.db);
            const service = new TranslateServiceImpl(
                gateway,
                aiProvider,
                settingService,
                wordRepo,
                new BuiltinDictionaryStoreImpl(memoryDb.db, new WinkEnglishTextAnalyzer()),
                { getActiveModelId: vi.fn(), generate: vi.fn() },
                new ResourceFallbackServiceImpl(),
            );

            const result = await service.transWord('serendipity', true);
            expect(result).not.toBeNull();
            if (result && 'definitions' in result) {
                expect(result.word.toLowerCase()).toBe('serendipity');
                expect(result.definitions.length).toBeGreaterThan(0);
            }
            const cached = await wordRepo.findOne('serendipity', 'openai');
            expect(cached).not.toBeNull();
        }, 60_000);
    });
});
