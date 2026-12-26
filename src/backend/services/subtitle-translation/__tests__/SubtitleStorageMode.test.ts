import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSubtitleStorageMode } from '@/backend/services/subtitle-translation/SubtitleTranslationStorageMode';
import { createMemoryDb, type MemoryDb } from '@/test/database';
import { sentenceTranslates } from '@/backend/infrastructure/db/tables/sentenceTranslates';
import SentenceTranslatesRepositoryImpl from '@/backend/infrastructure/db/repositories/SentenceTranslatesRepositoryImpl';
import { CacheServiceImpl } from '@/backend/services/CacheService';
import { ResourceFallbackServiceImpl } from '@/backend/services/ResourceFallbackService';
import type { ModelSubtitleBatchTranslationInput, SubtitleBatchTranslationInput } from '@/backend/services/gateways/translate/SubtitleBatchTranslationInput';
import type { TranslationMode, RendererTranslationItem } from '@/common/types/TranslationResult';
import { SubtitleTranslationServiceImpl } from '../SubtitleTranslationService';

/**
 * 字幕翻译缓存键是"引擎#模型#模式#风格签名"的稳定契约：
 * 切换引擎、模型、模式或风格中的任何一项都必须落到不同的缓存分区，
 * 否则切换后会把旧配置的译文当作缓存命中复用。
 */
describe('字幕翻译缓存键按配置隔离', () => {
    it('本地引擎的缓存键包含使用中的模型 ID，不同模型互不复用缓存', () => {
        const catalog = buildSubtitleStorageMode('local', 'qwen3.5-2b-q4_k_m', 'zh', 'sig');
        const custom = buildSubtitleStorageMode('local', 'custom:my-qwen.gguf', 'zh', 'sig');
        expect(catalog).toBe('local#v2#qwen3.5-2b-q4_k_m#zh#sig');
        expect(custom).toBe('local#v2#custom:my-qwen.gguf#zh#sig');
        expect(catalog).not.toBe(custom);
    });

    it('本地引擎编入策略版本，策略进位后旧策略的缓存键不再命中', () => {
        const current = buildSubtitleStorageMode('local', 'qwen3.5-2b-q4_k_m', 'zh', 'sig');
        // 升级前的缓存键没有版本段；策略变化后旧分区必须失效，
        // 否则用户升级后继续读到按旧策略（本版要修的坏译文）缓存的字幕。
        const legacy = 'local#qwen3.5-2b-q4_k_m#zh#sig';
        expect(current).not.toBe(legacy);
    });

    it('云端引擎的缓存键包含路由到的模型 ID，与本地引擎互不复用缓存', () => {
        const cloud = buildSubtitleStorageMode('openai', 'gpt-5.4-nano', 'zh', 'sig');
        const local = buildSubtitleStorageMode('local', 'gpt-5.4-nano', 'zh', 'sig');
        expect(cloud).toBe('openai#gpt-5.4-nano#zh#sig');
        expect(cloud).not.toBe(local);
    });

    it('模型 ID 自带的下划线不会破坏 # 分段，各段都能正确辨认', () => {
        const mode = buildSubtitleStorageMode('local', 'qwen3.5-2b-q4_k_m', 'simple_en', 'abc123');
        expect(mode.split('#')).toEqual(['local', 'v2', 'qwen3.5-2b-q4_k_m', 'simple_en', 'abc123']);
    });

    it('不同的翻译模式或风格签名产生不同的缓存键', () => {
        const zh = buildSubtitleStorageMode('openai', 'gpt-5.4-nano', 'zh', 'sig');
        const simpleEn = buildSubtitleStorageMode('openai', 'gpt-5.4-nano', 'simple_en', 'sig');
        const otherStyle = buildSubtitleStorageMode('openai', 'gpt-5.4-nano', 'zh', 'other');
        expect(new Set([zh, simpleEn, otherStyle]).size).toBe(3);
    });

    it('轻量翻译引擎的缓存键不含风格签名也能与其他引擎隔离', () => {
        // 专用 MT 引擎固定输出中文、无风格概念，业务层固定传空签名。
        const mt = buildSubtitleStorageMode('local-mt', 'opus-mt-en-zh', 'zh', '');
        expect(mt).toBe('local-mt#opus-mt-en-zh#zh#');
        expect(mt).not.toBe(buildSubtitleStorageMode('local', 'opus-mt-en-zh', 'zh', ''));
    });
});

describe('字幕回退和主动使用轻量翻译共享独立的单句缓存', () => {
    let memory: MemoryDb;
    let service: SubtitleTranslationServiceImpl;
    const lightweight = 'local-mt#opus-mt-en-zh#zh#';

    afterEach(() => {
        service.releaseAllSessions();
        memory.close();
    });

    /** 使用真实调度器和内存库，让模型首次失败，第二次恢复，记录实际推送的字幕。 */
    const setup = (provider: 'openai' | 'local' | 'local-mt', mode: TranslationMode = 'zh', lines = ['Good idea.']) => {
        memory = createMemoryDb();
        const cache = new CacheServiceImpl();
        cache.set('cache:srt', 'video', {
            fileHash: 'video', filePath: 'video.srt',
            sentences: lines.map((text, index) => ({
                fileHash: 'video', index, start: index, end: index + 1, adjustedStart: null, adjustedEnd: null,
                text, textZH: '', key: String(index), transGroup: 1, translationKey: 'video:' + index, struct: [],
            })),
        });
        const pushed: RendererTranslationItem[] = [];
        const model = {
            translate: vi.fn(async ({ targets, modelId }: ModelSubtitleBatchTranslationInput) =>
                targets.map(({ key }) => ({ key, translation: modelId + '译文' })))
                .mockRejectedValueOnce(new Error('模型连接超时')),
        };
        const mt = {
            translate: vi.fn(async ({ targets }: SubtitleBatchTranslationInput) =>
                targets.map(({ key }) => ({ key, translation: '轻量译文' }))),
        };
        const selection = { provider };
        service = new SubtitleTranslationServiceImpl(
            {
                getCurrentTranslationProvider: async () => selection.provider,
                getOpenAiSubtitleTranslationMode: async () => mode,
                getOpenAiSubtitleCustomStyle: async () => '请翻译成法语',
            },
            { getActiveModelId: async () => 'local-model' },
            cache,
            { resolveOpenAiModel: () => ({ providerId: 'openai', modelId: 'cloud', fullModelId: 'openai/cloud' }) },
            new SentenceTranslatesRepositoryImpl(memory.db),
            {
                /** 收集送到播放器的译文，忽略其他界面通知。 */
                fireAndForget(path, params) {
                    if (path === 'translation/batch-result' && params && typeof params === 'object' && 'translations' in params) {
                        pushed.push(...params.translations);
                    }
                },
            },
            model, model, mt,
            new ResourceFallbackServiceImpl(),
        );
        return { pushed, model, mt, selection };
    };

    it.each(['openai', 'local'] as const)('%s 回退译文与恢复后的原模型译文分别存储', async provider => {
        setup(provider);
        const expected = provider === 'local' ? 'local-model译文' : 'cloud译文';
        expect([...(await service.translateTexts(['Good idea.'])).values()]).toEqual(['轻量译文']);
        expect(memory.db.select().from(sentenceTranslates).all()).toMatchObject([
            { translate: '轻量译文', mode: lightweight },
        ]);
        expect([...(await service.translateTexts(['Good idea.'])).values()]).toEqual([expected]);
        expect(memory.db.select().from(sentenceTranslates).all()).toMatchObject([
            { translate: '轻量译文', mode: lightweight },
            { translate: expected, mode: expect.stringMatching(new RegExp('^' + provider + '#')) },
        ]);
    });

    it('播放回退使用单句缓存，主动切到轻量翻译可直接复用，切回云端仍能获取原模型译文', async () => {
        const { pushed, selection, mt } = setup('openai');
        const demand = { fileHash: 'video', currentIndex: 0, rendererSessionId: 'player', demandId: 1 };
        await service.updateDemand(demand);
        await vi.waitFor(() => expect(pushed).toMatchObject([{ key: 'video:0', provider: 'openai', translation: '轻量译文' }]));
        expect(memory.db.select().from(sentenceTranslates).all()).toMatchObject([{ mode: lightweight }]);
        service.releaseSession('video', 'player');
        selection.provider = 'local-mt';
        mt.translate.mockRejectedValue(new Error('轻量模型离线'));
        expect([...(await service.translateTexts(['Good idea.'])).values()]).toEqual(['轻量译文']);
        selection.provider = 'openai';
        await service.updateDemand({ ...demand, demandId: 2 });
        await vi.waitFor(() => expect(pushed.at(-1)?.translation).toBe('cloud译文'));
        expect(memory.db.select().from(sentenceTranslates).all()).toMatchObject([
            { translate: '轻量译文', mode: lightweight },
            { translate: 'cloud译文', mode: expect.stringMatching(/^openai#/) },
        ]);
    });

    it.each(['simple_en', 'custom'] as const)('%s 回退只翻译轻量缓存未命中的句子，不改原风格的缓存', async mode => {
        const { selection, mt } = setup('local-mt', mode);
        await service.translateTexts(['Good idea.']);
        selection.provider = 'openai';
        mt.translate.mockImplementation(async input => input.targets.map(({ key }) => ({
            key, translation: input.mode + '新译文',
        })));
        const result = await service.translateTexts(['Good idea.', 'Well done.']);
        expect([...result.values()]).toEqual(['轻量译文', 'zh新译文']);
        expect(memory.db.select().from(sentenceTranslates).all()).toMatchObject([
            { mode: lightweight, translate: '轻量译文' }, { mode: lightweight, translate: 'zh新译文' },
        ]);
        expect(await service.clearTranslationCache()).toBe(0);
        selection.provider = 'local-mt';
        expect(await service.clearTranslationCache()).toBe(2);
    });

    it('轻量翻译只缩窄返回译文的中文间距，新旧缓存都保留原有空格', async () => {
        const { mt } = setup('local-mt');
        const old = '他们有奥巴马的 肖像展览 在2021年夏天。';
        await memory.db.insert(sentenceTranslates).values({ sentence: 'old', translate: old, mode: lightweight });
        const fresh = '这是 一个 Java Virtual Machine 的例子， 共有 12 组。\nNew York 1 000';
        mt.translate.mockImplementation(async ({ targets }) => targets.map(({ key }) => ({ key, translation: fresh })));
        const result = await service.translateTexts(['Old', 'New']);
        expect(result.get('old')).toBe('他们有奥巴马的\u200A肖像展览\u200A在2021年夏天。');
        expect(result.get('new')).toBe('这是\u200A一个 Java Virtual Machine 的例子，\u200A共有\u200A12\u200A组。\nNew York 1 000');
        expect(memory.db.select().from(sentenceTranslates).all()).toMatchObject([
            { sentence: 'old', translate: old },
            { sentence: 'new', translate: fresh },
        ]);
    });

    it('云端译文和缓存保留模型原有的中文空格', async () => {
        const { model } = setup('openai');
        model.translate.mockReset().mockResolvedValue([{ key: 'new', translation: '保留 空格' }]);
        expect((await service.translateTexts(['New'])).get('new')).toBe('保留 空格');
        expect(memory.db.select().from(sentenceTranslates).all()).toMatchObject([{ translate: '保留 空格' }]);
    });

    it('主动使用轻量翻译时只补缺失句，重复原文共用缓存并回填到各自位置', async () => {
        const { pushed, mt } = setup('local-mt', 'zh', ['Good idea.', 'Hi.', 'Hi.']);
        await service.translateTexts(['Good idea.']);
        mt.translate.mockImplementation(async ({ targets }) =>
            targets.map(({ key }, i) => ({ key, translation: '新增' + i })));
        await service.updateDemand({ fileHash: 'video', currentIndex: 0, rendererSessionId: 'player', demandId: 1 });
        await vi.waitFor(() => expect(pushed).toMatchObject([
            { key: 'video:0', translation: '轻量译文' },
            { key: 'video:1', translation: '新增0' },
            { key: 'video:2', translation: '新增0' },
        ]));
        expect(memory.db.select().from(sentenceTranslates).all()).toHaveLength(2);
    });

    it('音乐符号原样展示，重新播放时不会让同批已缓存的字幕重译', async () => {
        const { pushed, model } = setup('openai', 'zh', ['Good idea.', '♪']);
        model.translate.mockReset().mockResolvedValueOnce([{ key: 'video:0', translation: '好主意' }])
            .mockRejectedValue(new Error('不应重复请求'));
        const demand = { fileHash: 'video', currentIndex: 0, rendererSessionId: 'player', demandId: 1 };
        await service.updateDemand(demand);
        await vi.waitFor(() => expect(pushed).toHaveLength(2));
        service.releaseSession('video', 'player');
        await service.updateDemand({ ...demand, demandId: 2 });
        await vi.waitFor(() => expect(pushed.slice(2)).toMatchObject([
            { key: 'video:1', translation: '♪' },
            { key: 'video:0', translation: '好主意' },
        ]));
        expect(memory.db.select().from(sentenceTranslates).all()).toHaveLength(1);
    });

    it('用户主动取消时不再调用轻量翻译，也不写入缓存', async () => {
        const { model } = setup('openai');
        model.translate.mockReset().mockRejectedValue(new DOMException('已取消', 'AbortError'));
        await expect(service.translateTexts(['Good idea.'])).rejects.toThrow('已取消');
        expect(memory.db.select().from(sentenceTranslates).all()).toEqual([]);
    });

    it('两种引擎都失败时保留原始错误，不写入缓存', async () => {
        const { mt } = setup('openai');
        mt.translate.mockRejectedValue(new Error('轻量模型未安装'));
        await expect(service.translateTexts(['Good idea.'])).rejects.toThrow('模型连接超时');
        expect(memory.db.select().from(sentenceTranslates).all()).toEqual([]);
    });
});
