import { WinkEnglishTextAnalyzer } from '@/backend/infrastructure/language/WinkEnglishTextAnalyzer';
import { createMemoryDb, type MemoryDb } from '@/test/database';
import WordTranslatesRepositoryImpl from '@/backend/infrastructure/db/repositories/WordTranslatesRepositoryImpl';
import fs from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import {
    BuiltinDictionaryStoreImpl,
    parseBuiltinTranslation,
    syncBuiltinDictionary,
} from '@/backend/infrastructure/translate/BuiltinDictionaryStoreImpl';
import { createBuiltinDictionaryFixture } from '@/test/builtinDictionaryFixture';

describe('预置词典查询', () => {
    let memory: MemoryDb | undefined;
    let closeFixture: (() => void) | null = null;

    afterEach(() => {
        memory?.close();
        closeFixture?.();
        closeFixture = null;
    });

    /** 将测试资源导入内存数据库，删除原文件后再查询。 */
    const buildStore = (words: Parameters<typeof createBuiltinDictionaryFixture>[0], version?: number) => {
        const fixture = createBuiltinDictionaryFixture(words, version);
        closeFixture = fixture.close;
        memory = createMemoryDb();
        syncBuiltinDictionary(memory.db, fixture.directory);
        fixture.close();
        return new BuiltinDictionaryStoreImpl(memory.db, new WinkEnglishTextAnalyzer());
    };

    it('命中词条时返回带词库元信息的简化单词卡', () => {
        const store = buildStore([
            {
                word: 'cancel',
                phonetic: "'kænsәl",
                definitions: [{ partOfSpeech: 'n.', meaning: '取消, 撤消' }, { partOfSpeech: 'vt.', meaning: '取消, 删去' }, { partOfSpeech: '', meaning: '[计] 作废' }],
                collins: 3,
                oxford: 1,
                bnc: 3183,
                frq: 3915,
                tags: 'zk gk cet4 cet6',
            },
        ]);

        const result = store.lookup('cancel');

        expect(result).not.toBeNull();
        expect(result?.word).toBe('cancel');
        expect(result?.phonetic).toBe("'kænsәl");
        expect(result?.definitions).toEqual([
            { partOfSpeech: 'n.', meaning: '取消, 撤消', examples: [] },
            { partOfSpeech: 'vt.', meaning: '取消, 删去', examples: [] },
            { partOfSpeech: '', meaning: '[计] 作废', examples: [] },
        ]);
        expect(result?.collins).toBe(3);
        expect(result?.oxford).toBe(1);
        expect(result?.bnc).toBe(3183);
        expect(result?.frq).toBe(3915);
        expect(result?.tags).toEqual(['zk', 'gk', 'cet4', 'cet6']);
    });

    it('大小写和首尾空白不影响查询', () => {
        const store = buildStore([
            { word: 'China', phonetic: '', definitions: [{ partOfSpeech: 'n.', meaning: '中国' }], bnc: 500 },
        ]);

        expect(store.lookup('  china ')?.word).toBe('China');
        expect(store.lookup('CHINA')?.word).toBe('China');
    });

    it('变体单词未命中时按原形回退查询', () => {
        const store = buildStore([
            { word: 'book', phonetic: '', definitions: [{ partOfSpeech: 'n.', meaning: '书' }], collins: 4 },
            { word: 'go', phonetic: '', definitions: [{ partOfSpeech: 'vi.', meaning: '去' }], bnc: 800 },
        ]);

        expect(store.lookup('books')?.word).toBe('book');
        expect(store.lookup('went')?.word).toBe('go');
    });

    it('变体自身有词条时优先返回变体自己的释义', () => {
        const store = buildStore([
            { word: 'book', phonetic: '', definitions: [{ partOfSpeech: 'n.', meaning: '书' }] },
            { word: 'books', phonetic: '', definitions: [{ partOfSpeech: 'n.', meaning: '账目' }] },
        ]);

        expect(store.lookup('books')?.definitions).toEqual([
            { partOfSpeech: 'n.', meaning: '账目', examples: [] },
        ]);
    });

    it('没有中文释义的词条视为未命中', () => {
        const store = buildStore([
            { word: 'emptyword', phonetic: '', definitions: [] },
        ]);

        expect(store.lookup('emptyword')).toBeNull();
    });

    it('完全未命中的单词返回 null', () => {
        const store = buildStore([
            { word: 'cancel', phonetic: '', definitions: [{ partOfSpeech: 'n.', meaning: '取消' }] },
        ]);

        expect(store.lookup('unknownword')).toBeNull();
        expect(store.lookup('')).toBeNull();
    });

    it('同版本跳过，版本变化时同步增删改并保留同名的模型缓存', async () => {
        const database = createMemoryDb();
        memory = database;
        const store = new BuiltinDictionaryStoreImpl(database.db, new WinkEnglishTextAnalyzer());
        const cache = new WordTranslatesRepositoryImpl(database.db);
        await cache.upsert('pick', 'openai', '模型缓存');
        /** 模拟多次启动时随应用分发的不同词表。 */
        const sync = (version: number, words: string[][]) => {
            const fixture = createBuiltinDictionaryFixture(words.map(([word, meaning]) => ({
                word, definitions: [{ partOfSpeech: 'v.', meaning }],
            })), version);
            try {
                syncBuiltinDictionary(database.db, fixture.directory);
            } finally {
                fixture.close();
            }
        };
        sync(1, [['pick', '挑选'], ['run', '跑']]);
        sync(1, [['pick', '采摘']]);
        expect(store.lookup('pick')?.definitions[0].meaning).toBe('挑选');
        expect(() => sync(2, [['pick', '采摘'], ['Pick', '选择']])).toThrow(/重复词条/);
        expect(store.lookup('run')?.definitions[0].meaning).toBe('跑');
        sync(2, [['pick', '采摘'], ['leave', '离开']]);
        expect(store.lookup('pick')?.definitions[0].meaning).toBe('采摘');
        expect(store.lookup('run')).toBeNull();
        expect(store.lookup('leave')?.definitions[0].meaning).toBe('离开');
        expect((await cache.findOne('pick', 'openai'))?.translate).toBe('模型缓存');
        sync(1, [['pick', '挑选']]);
        expect(store.lookup('pick')?.definitions[0].meaning).toBe('挑选');
        expect(store.lookup('leave')).toBeNull();
    });

    it('版本号不是正整数时显式抛错', () => {
        expect(() => buildStore([], 0)).toThrow(/版本号无效/);
    });

    it('找不到预制词典或同时存在多个版本时报告错误', () => {
        const database = createMemoryDb();
        memory = database;
        const fixture = createBuiltinDictionaryFixture([]);
        closeFixture = fixture.close;
        fs.copyFileSync(fixture.filePath, fixture.filePath.replace('v1.', 'v2.'));
        expect(() => syncBuiltinDictionary(database.db, fixture.directory)).toThrow(/多个预制词典/);
        fs.unlinkSync(fixture.filePath);
        fs.unlinkSync(fixture.filePath.replace('v1.', 'v2.'));
        expect(() => syncBuiltinDictionary(database.db, fixture.directory)).toThrow(/缺失/);
        expect(fs.existsSync(fixture.filePath)).toBe(false);
    });

    it('同版不解析正文，换版遇到坏行时指出行号并保留旧词典', () => {
        const database = createMemoryDb();
        memory = database;
        const fixture = createBuiltinDictionaryFixture([
            { word: 'pick', definitions: [{ partOfSpeech: 'v.', meaning: '挑选' }] },
        ]);
        closeFixture = fixture.close;
        syncBuiltinDictionary(database.db, fixture.directory);
        fs.appendFileSync(fixture.filePath, '\r\n{');
        syncBuiltinDictionary(database.db, fixture.directory);
        fs.renameSync(fixture.filePath, fixture.filePath.replace('v1.', 'v2.'));
        expect(() => syncBuiltinDictionary(database.db, fixture.directory)).toThrow(/dictionary.v2.jsonl 第 2 行/);
        const store = new BuiltinDictionaryStoreImpl(database.db, new WinkEnglishTextAnalyzer());
        expect(store.lookup('pick')?.definitions[0].meaning).toBe('挑选');
    });
});

describe('预置词典释义解析', () => {
    it('空释义解析为空列表', () => {
        expect(parseBuiltinTranslation([])).toEqual([]);
        expect(parseBuiltinTranslation([{ partOfSpeech: 'n.', meaning: '  \n  ' }])).toEqual([]);
    });

    it('未标注词性时仍保留完整的中文释义', () => {
        expect(parseBuiltinTranslation([{ partOfSpeech: '', meaning: '（事件）意外地发生' }])).toEqual([
            { partOfSpeech: '', meaning: '（事件）意外地发生', examples: [] },
        ]);
    });
});
