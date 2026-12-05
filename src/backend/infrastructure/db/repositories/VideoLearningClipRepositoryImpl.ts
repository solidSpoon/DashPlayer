import { asc, desc, eq, inArray, isNotNull, ne, and, sql } from 'drizzle-orm';
import { injectable } from 'inversify';

import db from '@/backend/infrastructure/db';
import { type InsertVideoLearningClip, videoLearningClip } from '@/backend/infrastructure/db/tables/videoLearningClip';
import { type InsertVideoLearningClipWord, videoLearningClipWord } from '@/backend/infrastructure/db/tables/videoLearningClipWord';
import TimeUtil from '@/common/utils/TimeUtil';
import type VideoLearningClipRepository from '@/backend/services/repositories/VideoLearningClipRepository';
import {
    type NewVideoLearningClip,
    type NewVideoLearningClipWord,
    type SourceVideoStatsRow,
    type VideoLearningClipCountQuery,
    type VideoLearningClipPageQuery,
    type VideoLearningClipPruneRow,
    type VideoLearningClipRecord,
} from '@/backend/services/repositories/VideoLearningClipRepository';

/** SQLite 单条语句 IN/VALUES 变量分块大小上限，避免触及 999/32766 参数限制。 */
const SQLITE_IN_CHUNK_SIZE = 500;

@injectable()
export default class VideoLearningClipRepositoryImpl implements VideoLearningClipRepository {

    public async findExistingKeys(keys: string[]): Promise<Set<string>> {
        if (keys.length === 0) {
            return new Set();
        }

        const existing = new Set<string>();
        for (let i = 0; i < keys.length; i += SQLITE_IN_CHUNK_SIZE) {
            const chunk = keys.slice(i, i + SQLITE_IN_CHUNK_SIZE);
            const rows = await db
                .select({ key: videoLearningClip.key })
                .from(videoLearningClip)
                .where(inArray(videoLearningClip.key, chunk));
            for (const row of rows) {
                existing.add(row.key);
            }
        }
        return existing;
    }

    /**
     * 查询所有已标记为不喜欢的片段键。
     *
     * @returns 不喜欢片段键集合。
     */
    public async findAllDislikedKeys(): Promise<Set<string>> {
        const rows = await db
            .select({ key: videoLearningClip.key })
            .from(videoLearningClip)
            .where(eq(videoLearningClip.disliked, true));

        return new Set(rows.map((r) => r.key));
    }

    /**
     * 读取全部片段的精简排序摘要。
     */
    public async listAllForPruning(): Promise<VideoLearningClipPruneRow[]> {
        const rows = await db
            .select({
                key: videoLearningClip.key,
                disliked: videoLearningClip.disliked,
                created_at: videoLearningClip.created_at,
            })
            .from(videoLearningClip);

        return rows.map((row) => ({
            key: row.key,
            disliked: Boolean(row.disliked),
            created_at: row.created_at,
        }));
    }

    public async count(query: VideoLearningClipCountQuery = {}): Promise<number> {
        if (query.word) {
            const rows = await db
                .select({ count: sql<number>`count(distinct ${videoLearningClip.key})` })
                .from(videoLearningClip)
                .innerJoin(videoLearningClipWord, eq(videoLearningClip.key, videoLearningClipWord.clip_key))
                .where(eq(videoLearningClipWord.word, query.word));
            return Number(rows?.[0]?.count ?? 0);
        }

        if (Array.isArray(query.keys) && query.keys.length === 0) {
            return 0;
        }

        if (!query.keys) {
            const rows = await db
                .select({ count: sql<number>`count(*)` })
                .from(videoLearningClip);
            return Number(rows?.[0]?.count ?? 0);
        }

        let total = 0;
        for (let i = 0; i < query.keys.length; i += SQLITE_IN_CHUNK_SIZE) {
            const chunk = query.keys.slice(i, i + SQLITE_IN_CHUNK_SIZE);
            const rows = await db
                .select({ count: sql<number>`count(*)` })
                .from(videoLearningClip)
                .where(inArray(videoLearningClip.key, chunk));
            total += Number(rows?.[0]?.count ?? 0);
        }
        return total;
    }

    public async listPage(query: VideoLearningClipPageQuery): Promise<VideoLearningClipRecord[]> {
        if (query.word) {
            return db
                .select({
                    key: videoLearningClip.key,
                    video_name: videoLearningClip.video_name,
                    srt_clip: videoLearningClip.srt_clip,
                    srt_context: videoLearningClip.srt_context,
                    disliked: videoLearningClip.disliked,
                    created_at: videoLearningClip.created_at,
                    updated_at: videoLearningClip.updated_at,
                })
                .from(videoLearningClip)
                .innerJoin(videoLearningClipWord, eq(videoLearningClip.key, videoLearningClipWord.clip_key))
                .where(eq(videoLearningClipWord.word, query.word))
                .orderBy(asc(videoLearningClip.disliked), desc(videoLearningClip.created_at))
                .offset(query.offset)
                .limit(query.limit);
        }

        if (Array.isArray(query.keys) && query.keys.length === 0) {
            return [];
        }

        return db
            .select()
            .from(videoLearningClip)
            .where(query.keys ? inArray(videoLearningClip.key, query.keys) : undefined)
            .orderBy(asc(videoLearningClip.disliked), desc(videoLearningClip.created_at))
            .offset(query.offset)
            .limit(query.limit);
    }

    public async exists(key: string): Promise<boolean> {
        const row = db
            .select({ key: videoLearningClip.key })
            .from(videoLearningClip)
            .where(eq(videoLearningClip.key, key))
            .get();
        return !!row;
    }

    /**
     * 更新片段的不喜欢标记。
     *
     * @param key 片段键。
     * @param disliked 是否不喜欢。
     * @returns 是否命中并更新记录。
     */
    public async setDisliked(key: string, disliked: boolean): Promise<boolean> {
        const result = db.update(videoLearningClip)
            .set({
                disliked,
                updated_at: TimeUtil.timeUtc(),
            })
            .where(eq(videoLearningClip.key, key))
            .run();
        return result.changes > 0;
    }

    /**
     * 按来源视频聚合已采集片段与命中生词统计，按最近添加时间倒序返回。
     *
     * @returns 来源视频聚合列表。
     */
    public async listSourceVideos(): Promise<SourceVideoStatsRow[]> {
        const rows = await db
            .select({
                videoName: videoLearningClip.video_name,
                clipCount: sql<number>`count(distinct ${videoLearningClip.key})`,
                dislikedCount: sql<number>`count(distinct case when ${videoLearningClip.disliked} = 1 then ${videoLearningClip.key} end)`,
                wordCount: sql<number>`count(distinct ${videoLearningClipWord.word})`,
                lastAddedAt: sql<string>`max(${videoLearningClip.created_at})`,
            })
            .from(videoLearningClip)
            .leftJoin(videoLearningClipWord, eq(videoLearningClip.key, videoLearningClipWord.clip_key))
            .where(and(isNotNull(videoLearningClip.video_name), ne(videoLearningClip.video_name, '')))
            .groupBy(videoLearningClip.video_name)
            .orderBy(desc(sql`max(${videoLearningClip.created_at})`));

        return rows
            .filter((row): row is typeof row & { videoName: string } => typeof row.videoName === 'string' && row.videoName.length > 0)
            .map((row) => ({
                videoName: row.videoName,
                clipCount: Number(row.clipCount) || 0,
                dislikedCount: Number(row.dislikedCount) || 0,
                wordCount: Number(row.wordCount) || 0,
                lastAddedAt: row.lastAddedAt ?? '',
            }));
    }

    /**
     * 查询每个来源视频下属的全部片段键。
     */
    public async listClipKeysByVideoNames(): Promise<Map<string, string[]>> {
        const rows = await db
            .select({
                videoName: videoLearningClip.video_name,
                key: videoLearningClip.key,
            })
            .from(videoLearningClip)
            .where(and(isNotNull(videoLearningClip.video_name), ne(videoLearningClip.video_name, '')));

        const grouped = new Map<string, string[]>();
        for (const row of rows) {
            if (!row.videoName) {
                continue;
            }
            const list = grouped.get(row.videoName);
            if (list) {
                list.push(row.key);
            } else {
                grouped.set(row.videoName, [row.key]);
            }
        }
        return grouped;
    }

    /**
     * 原子删除指定来源视频关联的全部片段及单词关系。
     *
     * @param videoName 源视频路径或名称。
     * @returns 被删除的片段键数组。
     */
    public async deleteByVideoName(videoName: string): Promise<string[]> {
        if (!videoName) {
            return [];
        }

        return db.transaction((tx) => {
            const matched = tx
                .select({ key: videoLearningClip.key })
                .from(videoLearningClip)
                .where(eq(videoLearningClip.video_name, videoName))
                .all();
            const keys = matched.map((row) => row.key);
            if (keys.length === 0) {
                return [];
            }

            for (let i = 0; i < keys.length; i += SQLITE_IN_CHUNK_SIZE) {
                const chunk = keys.slice(i, i + SQLITE_IN_CHUNK_SIZE);
                tx.delete(videoLearningClipWord).where(inArray(videoLearningClipWord.clip_key, chunk)).run();
                tx.delete(videoLearningClip).where(inArray(videoLearningClip.key, chunk)).run();
            }
            return keys;
        });
    }

    /**
     * 原子地按片段键集合批量删除学习片段及单词关联。
     *
     * @param keys 待删除的片段键集合。
     * @returns 实际从片段主表删除的行数。
     */
    public async deleteByKeys(keys: string[]): Promise<number> {
        if (keys.length === 0) {
            return 0;
        }

        return db.transaction((tx) => {
            let deletedCount = 0;
            for (let i = 0; i < keys.length; i += SQLITE_IN_CHUNK_SIZE) {
                const chunk = keys.slice(i, i + SQLITE_IN_CHUNK_SIZE);
                tx.delete(videoLearningClipWord).where(inArray(videoLearningClipWord.clip_key, chunk)).run();
                const res = tx.delete(videoLearningClip).where(inArray(videoLearningClip.key, chunk)).run();
                deletedCount += res.changes;
            }
            return deletedCount;
        });
    }

    /**
     * 原子地保存一个视频学习片段及其单词关系。
     *
     * 行为说明：
     * - 片段按 key upsert，单词关系按唯一索引去重；
     * - 整个写入在一个事务内完成，任一步失败都会整体回滚。
     *
     * @param clip 片段内容。
     * @param words 该片段关联的单词关系列表。
     */
    public async saveClipWithWords(clip: NewVideoLearningClip, words: NewVideoLearningClipWord[]): Promise<void> {
        db.transaction((tx) => {
            const now = TimeUtil.timeUtc();
            const clipValues: InsertVideoLearningClip = {
                ...clip,
                created_at: clip.created_at ?? now,
                updated_at: clip.updated_at ?? now,
            };
            tx.insert(videoLearningClip)
                .values(clipValues)
                .onConflictDoUpdate({
                    target: [videoLearningClip.key],
                    set: {
                        video_name: clip.video_name,
                        srt_clip: clip.srt_clip,
                        srt_context: clip.srt_context,
                        updated_at: clip.updated_at ?? now,
                    },
                })
                .run();

            if (words.length > 0) {
                const wordValues: InsertVideoLearningClipWord[] = words.map((item) => ({
                    ...item,
                    created_at: item.created_at ?? now,
                    updated_at: item.updated_at ?? now,
                }));
                tx.insert(videoLearningClipWord).values(wordValues).onConflictDoNothing().run();
            }
        });
    }

    /**
     * 原子地删除一个片段及其全部单词关联。
     *
     * 行为说明：
     * - 片段记录与其单词关联在一个事务内删除，避免留下孤儿关联导致统计虚高。
     *
     * @param key 片段键。
     */
    public async deleteClipWithWords(key: string): Promise<void> {
        db.transaction((tx) => {
            tx.delete(videoLearningClipWord).where(eq(videoLearningClipWord.clip_key, key)).run();
            tx.delete(videoLearningClip).where(eq(videoLearningClip.key, key)).run();
        });
    }

    /**
     * 原子地清空视频学习片段与单词关系两张表，并重灌一批数据。
     *
     * 行为说明：
     * - 先清空 dp_video_learning_clip 与 dp_video_learning_clip_word，再按传入列表逐条写入；
     * - 整个替换在一个事务内完成，任一步失败都会整体回滚，避免片段与单词关系不一致。
     *
     * @param clips 重灌的片段列表。
     * @param words 重灌的片段-单词关系列表。
     */
    public async replaceAll(clips: NewVideoLearningClip[], words: NewVideoLearningClipWord[]): Promise<void> {
        db.transaction((tx) => {
            tx.delete(videoLearningClip).where(sql`1=1`).run();
            tx.delete(videoLearningClipWord).where(sql`1=1`).run();

            for (const values of clips) {
                const now = TimeUtil.timeUtc();
                const clipValues: InsertVideoLearningClip = {
                    ...values,
                    disliked: Boolean(values.disliked),
                    created_at: values.created_at ?? now,
                    updated_at: values.updated_at ?? now,
                };
                tx.insert(videoLearningClip)
                    .values(clipValues)
                    .onConflictDoUpdate({
                        target: [videoLearningClip.key],
                        set: {
                            video_name: values.video_name,
                            srt_clip: values.srt_clip,
                            srt_context: values.srt_context,
                            disliked: Boolean(values.disliked),
                            updated_at: values.updated_at ?? now,
                        },
                    })
                    .run();
            }

            // 单词关系分块写入，避免单条 INSERT 超过 SQLite 变量数量上限
            // （每行 4 个字段，默认上限 32766，故每块不超过 8000 行）
            const WORD_CHUNK_SIZE = 8000;
            for (let i = 0; i < words.length; i += WORD_CHUNK_SIZE) {
                const chunk: InsertVideoLearningClipWord[] = words.slice(i, i + WORD_CHUNK_SIZE);
                tx.insert(videoLearningClipWord).values(chunk).onConflictDoNothing().run();
            }
        });
    }
}
