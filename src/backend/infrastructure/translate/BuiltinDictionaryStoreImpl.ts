import fs from 'node:fs';
import path from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '@/backend/infrastructure/db/createDb';
import { systemConfigs } from '@/backend/infrastructure/db/tables/sysConf';
import { type InsertWordTranslate, wordTranslates } from '@/backend/infrastructure/db/tables/wordTranslates';
import { inject, injectable } from 'inversify';
import { z } from 'zod';
import type BuiltinDictionaryStore from '@/backend/services/gateways/translate/BuiltinDictionaryStore';
import type { EnglishTextAnalyzer } from '@/backend/services/gateways/language/EnglishTextAnalyzer';
import TYPES from '@/backend/ioc/types';
import type { OpenAIDictionaryDefinition, OpenAIDictionaryResult } from '@/common/types/DictionaryResult';

const sampleSchema = z.object({
    word: z.string().trim().min(1),
    phonetic: z.string(),
    definitions: z.array(z.object({ partOfSpeech: z.string(), meaning: z.string() })),
    collins: z.number().optional(),
    oxford: z.number().optional(),
    bnc: z.number().optional(),
    frq: z.number().optional(),
    tags: z.string().optional(),
});

/** 转换样例词条的结构化义项，空释义不作为命中结果。 */
export function parseBuiltinTranslation(items: z.infer<typeof sampleSchema>['definitions']): OpenAIDictionaryDefinition[] {
    return items.flatMap(({ partOfSpeech, meaning }) =>
        meaning.trim() ? [{ partOfSpeech, meaning: meaning.trim(), examples: [] }] : []);
}

const versionKey = 'syssetup.dictionarySeedVersion';

/** 按块解码并逐行读取，保留跨块的字符和未结束的行，兼容末行无换行符的文件。 */
function* readDictionaryLines(file: string): Generator<string> {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const buffer = Buffer.alloc(64 * 1024);
    const fd = fs.openSync(file, 'r');
    try {
        let pending = '';
        for (;;) {
            const size = fs.readSync(fd, buffer);
            if (!size) break;
            const lines = (pending + decoder.decode(buffer.subarray(0, size), { stream: true })).split(/\r?\n/u);
            pending = lines.pop()!;
            yield* lines;
        }
        pending += decoder.decode();
        if (pending) yield pending;
    } finally {
        fs.closeSync(fd);
    }
}

/** 仅从资源目录中的唯一词典文件名读取版本，同版不打开文件，换版时原子替换预制词条。 */
export function syncBuiltinDictionary(db: Db, directory: string): void {
    const files = fs.readdirSync(directory, { withFileTypes: true })
        .filter(file => file.isFile() && /^dictionary\.v.*\.jsonl$/u.test(file.name));
    if (!files.length) throw new Error('预制词典文件缺失');
    if (files.length > 1) throw new Error('存在多个预制词典文件，请仅保留一个版本');
    const file = files[0].name;
    const version = /^dictionary\.v([1-9]\d*)\.jsonl$/u.exec(file)?.[1];
    if (!version) throw new Error(`预制词典版本号无效：${file}`);
    const current = db.select({ value: systemConfigs.value }).from(systemConfigs)
        .where(eq(systemConfigs.key, versionKey)).get();
    if (current?.value === version) return;

    db.transaction(tx => {
        tx.delete(wordTranslates).where(eq(wordTranslates.provider, 'builtin')).run();
        const seen = new Set<string>();
        const batch: InsertWordTranslate[] = [];
        let lineNumber = 0;
        for (const line of readDictionaryLines(path.join(directory, file))) {
            lineNumber++;
            try {
                const { definitions: items, tags, ...entry } = sampleSchema.parse(JSON.parse(line));
                const word = entry.word.toLowerCase();
                const definitions = parseBuiltinTranslation(items);
                if (!definitions.length) continue;
                if (seen.has(word)) throw new Error(`预制词典重复词条：${word}`);
                seen.add(word);
                const translate = JSON.stringify({ ...entry, definitions, ...(tags ? { tags: tags.split(/\s+/u) } : {}) });
                batch.push({ word, provider: 'builtin', translate });
            } catch (error) {
                throw new Error(`${file} 第 ${lineNumber} 行：${error instanceof Error ? error.message : String(error)}`);
            }
            if (batch.length === 200) {
                tx.insert(wordTranslates).values(batch).run();
                batch.length = 0;
            }
        }
        if (batch.length) tx.insert(wordTranslates).values(batch).run();
        tx.insert(systemConfigs).values({ key: versionKey, value: version }).onConflictDoUpdate({
            target: systemConfigs.key,
            set: { value: version, updated_at: sql`CURRENT_TIMESTAMP` },
        }).run();
    });
}

const storedEntry = sampleSchema.extend({
    definitions: z.array(z.object({ partOfSpeech: z.string(), meaning: z.string().min(1), examples: z.tuple([]) })).min(1),
    tags: z.array(z.string()).optional(),
});

/** 运行时只查询本机数据库中的预制词条。 */
@injectable()
export class BuiltinDictionaryStoreImpl implements BuiltinDictionaryStore {
    /** 注入用户数据库与独立查词使用的英文分析器。 */
    constructor(
        @inject(TYPES.Database) private readonly db: Db,
        @inject(TYPES.EnglishTextAnalyzer) private readonly analyzer: EnglishTextAnalyzer,
    ) {}

    /** 只读取预制来源的记录，避免混用不同模型的缓存。 */
    private find(word: string): OpenAIDictionaryResult | null {
        const row = this.db.select({ translate: wordTranslates.translate }).from(wordTranslates)
            .where(and(eq(wordTranslates.word, word), eq(wordTranslates.provider, 'builtin'))).get();
        if (!row) return null;
        if (!row.translate) throw new Error('预制词条为空');
        return storedEntry.parse(JSON.parse(row.translate));
    }

    /** 字幕已给出原形时只精确匹配，独立查询未命中时才尝试词形还原。 */
    lookup(word: string, exact = false): OpenAIDictionaryResult | null {
        const key = word.trim().toLowerCase();
        if (!key) return null;
        const hit = this.find(key);
        if (hit || exact) return hit;
        const lemma = this.analyzer.analyze(key).flatMap(t => t.kind === 'word' ? [t.lemma] : []).join(' ');
        return lemma && lemma !== key ? this.find(lemma) : null;
    }
}
