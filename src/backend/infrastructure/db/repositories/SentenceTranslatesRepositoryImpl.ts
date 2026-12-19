import { and, eq, inArray } from 'drizzle-orm';
import { inject, injectable } from 'inversify';

import TYPES from '@/backend/ioc/types';
import type { Db } from '@/backend/infrastructure/db/createDb';
import { sentenceTranslates } from '@/backend/infrastructure/db/tables/sentenceTranslates';
import TimeUtil from '@/common/utils/TimeUtil';

import type SentenceTranslatesRepository from '@/backend/services/repositories/SentenceTranslatesRepository';
import { type SentenceTranslatesUpsertParams } from '@/backend/services/repositories/SentenceTranslatesRepository';

/** 在注入的数据库中按翻译配置隔离字幕缓存。 */
@injectable()
export default class SentenceTranslatesRepositoryImpl implements SentenceTranslatesRepository {

    /** 生产环境使用应用数据库，测试使用内存数据库。 */
    constructor(@inject(TYPES.Database) private readonly db: Db) {}

    /** 仅查询指定配置下的字幕，空列表不访问数据库。 */
    public async findBySentencesAndMode(sentences: string[], mode: string) {
        if (sentences.length === 0) {
            return [];
        }
        return this.db
            .select()
            .from(sentenceTranslates)
            .where(and(inArray(sentenceTranslates.sentence, sentences), eq(sentenceTranslates.mode, mode)));
    }

    /** 按原文键和模式写入或更新单条译文。 */
    public async upsert(params: SentenceTranslatesUpsertParams): Promise<void> {
        await this.db
            .insert(sentenceTranslates)
            .values({
                sentence: params.sentence,
                translate: params.translate,
                mode: params.mode,
            })
            .onConflictDoUpdate({
                target: [sentenceTranslates.sentence, sentenceTranslates.mode],
                set: {
                    translate: params.translate,
                    mode: params.mode,
                    updated_at: params.updated_at ?? TimeUtil.timeUtc(),
                },
            });
    }

    public async upsertMany(params: SentenceTranslatesUpsertParams[]): Promise<void> {
        await Promise.all(params.map((item) => this.upsert(item)));
    }

    /** 只清理指定配置的缓存，返回删除行数。 */
    public async deleteByMode(mode: string): Promise<number> {
        const result = await this.db
            .delete(sentenceTranslates)
            .where(eq(sentenceTranslates.mode, mode));
        return result.changes ?? 0;
    }
}

