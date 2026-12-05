import { and, eq, inArray, sql } from 'drizzle-orm';
import { injectable } from 'inversify';

import db from '@/backend/infrastructure/db';
import { videoLearningClip } from '@/backend/infrastructure/db/tables/videoLearningClip';
import { videoLearningClipWord } from '@/backend/infrastructure/db/tables/videoLearningClipWord';

import type VideoLearningClipWordRepository from '@/backend/services/repositories/VideoLearningClipWordRepository';
import {
    type ClipWordLinkRow,
    type WordClipStats,
} from '@/backend/services/repositories/VideoLearningClipWordRepository';

@injectable()
export default class VideoLearningClipWordRepositoryImpl implements VideoLearningClipWordRepository {

    public async findClipKeysByWord(word: string): Promise<string[]> {
        if (!word) {
            return [];
        }

        const rows = await db
            .select({ clip_key: videoLearningClipWord.clip_key })
            .from(videoLearningClipWord)
            .where(eq(videoLearningClipWord.word, word));

        return rows.map((row) => row.clip_key);
    }

    public async getWordsMapByClipKeys(keys: string[]): Promise<Map<string, string[]>> {
        const result = new Map<string, string[]>();
        if (!keys || keys.length === 0) {
            return result;
        }

        const CHUNK_SIZE = 500;
        const tempMap = new Map<string, Set<string>>();
        for (let i = 0; i < keys.length; i += CHUNK_SIZE) {
            const chunk = keys.slice(i, i + CHUNK_SIZE);
            const rows = await db
                .select({
                    clipKey: videoLearningClipWord.clip_key,
                    word: videoLearningClipWord.word,
                })
                .from(videoLearningClipWord)
                .where(inArray(videoLearningClipWord.clip_key, chunk));

            for (const row of rows) {
                const cleanedWord = typeof row.word === 'string' ? row.word.toLowerCase().trim() : '';
                if (!cleanedWord) {
                    continue;
                }
                if (!tempMap.has(row.clipKey)) {
                    tempMap.set(row.clipKey, new Set());
                }
                tempMap.get(row.clipKey)?.add(cleanedWord);
            }
        }

        tempMap.forEach((set, key) => {
            result.set(key, Array.from(set));
        });

        return result;
    }

    /**
     * 列出全部片段与单词的关联关系，用于全局精简多余片段。
     */
    public async listAllClipWordLinks(): Promise<ClipWordLinkRow[]> {
        const rows = await db
            .select({
                clipKey: videoLearningClipWord.clip_key,
                word: videoLearningClipWord.word,
            })
            .from(videoLearningClipWord);

        return rows
            .map((row) => ({
                clipKey: row.clipKey,
                word: typeof row.word === 'string' ? row.word.toLowerCase().trim() : '',
            }))
            .filter((row) => Boolean(row.clipKey) && Boolean(row.word));
    }

    /**
     * 按单词聚合片段统计：总数量、未标不喜欢的有效数量与最近一次被添加视频的时间。
     *
     * @returns 单词到片段数量、有效数量及最近添加视频时间的映射。
     */
    public async statsGroupedByWord(): Promise<Record<string, WordClipStats>> {
        const rows = await db
            .select({
                word: videoLearningClipWord.word,
                count: sql<number>`count(*)`,
                activeCount: sql<number>`sum(case when ${videoLearningClip.disliked} = 0 then 1 else 0 end)`,
                lastAddedAt: sql<string>`max(${videoLearningClipWord.created_at})`,
            })
            .from(videoLearningClipWord)
            .innerJoin(videoLearningClip, eq(videoLearningClipWord.clip_key, videoLearningClip.key))
            .groupBy(videoLearningClipWord.word);

        const result: Record<string, WordClipStats> = {};
        for (const row of rows) {
            result[row.word] = {
                count: Number(row.count) || 0,
                activeCount: Number(row.activeCount) || 0,
                lastAddedAt: row.lastAddedAt ?? '',
            };
        }
        return result;
    }

    /**
     * 将某单词的全部片段关联迁移到新单词。
     *
     * 行为说明：
     * - 在同一事务内先删除新单词与旧片段重合的关联，再整体改名，
     *   避免触碰 (word, clip_key) 唯一索引。
     *
     * @param oldWord 原单词。
     * @param newWord 新单词。
     */
    public async renameWord(oldWord: string, newWord: string): Promise<void> {
        if (!oldWord || !newWord || oldWord === newWord) {
            return;
        }

        db.transaction((tx) => {
            const oldRows = tx
                .select({ clip_key: videoLearningClipWord.clip_key })
                .from(videoLearningClipWord)
                .where(eq(videoLearningClipWord.word, oldWord))
                .all();
            const clipKeys = oldRows.map((row) => row.clip_key);
            if (clipKeys.length === 0) {
                return;
            }

            tx.delete(videoLearningClipWord)
                .where(and(
                    eq(videoLearningClipWord.word, newWord),
                    inArray(videoLearningClipWord.clip_key, clipKeys),
                ))
                .run();

            tx.update(videoLearningClipWord)
                .set({
                    word: newWord,
                    updated_at: new Date().toISOString(),
                })
                .where(eq(videoLearningClipWord.word, oldWord))
                .run();
        });
    }

    /**
     * 删除某单词的全部片段关联。
     *
     * @param word 单词。
     */
    public async deleteByWord(word: string): Promise<void> {
        if (!word) {
            return;
        }

        db.delete(videoLearningClipWord)
            .where(eq(videoLearningClipWord.word, word))
            .run();
    }
}
