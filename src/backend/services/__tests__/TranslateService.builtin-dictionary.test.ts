import { WinkEnglishTextAnalyzer } from '@/backend/infrastructure/language/WinkEnglishTextAnalyzer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type AiProviderService from '@/backend/services/AiProviderService';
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
     * @param options getCurrentDictionaryProvider 的返回值与预置词表。
     */
    const buildService = (options: {
        dictionaryProvider: Promise<'openai' | null>;
        words: Parameters<typeof createBuiltinDictionaryFixture>[0];
    }) => {
        memoryDb = createMemoryDb();
        const fixture = createBuiltinDictionaryFixture(options.words);
        closeFixture = fixture.close;
        syncBuiltinDictionary(memoryDb.db, fixture.directory);

        const settingService = {
            getCurrentDictionaryProvider: vi.fn().mockResolvedValue(options.dictionaryProvider),
        } as unknown as SettingService;
        const rendererGateway = {
            call: vi.fn().mockResolvedValue(undefined),
            fireAndForget: vi.fn(),
        } as unknown as RendererGateway;
        const aiProviderService = {
            getModel: vi.fn().mockReturnValue(null),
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
        return { service, aiProviderService, wordTranslatesRepository };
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
});
