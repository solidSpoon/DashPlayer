import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { inject, injectable } from 'inversify';

import TYPES from '@/backend/ioc/types';
import type { Db } from '../createDb';
import { watchHistoryExt } from '../tables/watchHistoryExt';
import { mediaDuration } from '../tables/mediaDuration';
import {
    type InsertWatchHistory,
    watchHistory,
    type WatchHistory,
} from '@/backend/infrastructure/db/tables/watchHistory';
import TimeUtil from '@/common/utils/TimeUtil';
import type WatchHistoryRepository from '@/backend/services/repositories/WatchHistoryRepository';
import { type HistoryListRow, type WatchHistoryInsert, WatchHistoryProjectType, type WatchHistoryRecord, type WatchHistoryUpdatePatch } from '@/backend/services/repositories/WatchHistoryRepository';

/**
 * 使用 Drizzle 访问观看历史表，并将数据库行转换为 application 业务记录。
 */
@injectable()
export default class WatchHistoryRepositoryImpl implements WatchHistoryRepository {
    /** 注入应用数据库，测试时使用独立内存库。 */
    constructor(@inject(TYPES.Database) private readonly db: Db) {}

    /** 每个目录取一条可用记录，时间相同按入库顺序选择。 */
    private representativeIds() {
        const h = watchHistory;
        const ranked = this.db.select({
            id: h.id,
            rank: sql<number>`row_number() over (partition by ${h.base_path} order by ${h.updated_at} desc, rowid)`.as('rank'),
        }).from(h).where(and(eq(h.project_type, WatchHistoryProjectType.DIRECTORY), eq(h.missing, false))).as('ranked');
        return this.db.select({ id: ranked.id }).from(ranked).where(eq(ranked.rank, 1));
    }

    /** 首页按目录选取最近一条可用记录，目录页只查当前目录，均一次关联偏好和时长。 */
    public listRows(folder: string): HistoryListRow[] {
        const h = watchHistory;
        const rows = this.db.select({
            history: h,
            seconds: mediaDuration.seconds,
            podcastModeUserSet: watchHistoryExt.podcast_mode_user_set,
            podcastModeManual: watchHistoryExt.podcast_mode_manual,
        }).from(h)
            .leftJoin(watchHistoryExt, eq(watchHistoryExt.watch_history_id, h.id))
            .leftJoin(mediaDuration, and(eq(mediaDuration.folder, h.base_path), eq(mediaDuration.name, h.file_name)))
            .where(and(eq(h.missing, false), folder
                ? and(eq(h.base_path, folder), eq(h.project_type, WatchHistoryProjectType.DIRECTORY))
                : or(eq(h.project_type, WatchHistoryProjectType.FILE), inArray(h.id, this.representativeIds()))))
            .orderBy(folder ? asc(h.file_name) : desc(h.updated_at)).all();
        return rows.map(({ history, ...extra }) => ({ ...this.toRecord(history), ...extra }));
    }

    /** 只取独立文件和去重后的目录路径，包含待恢复的记录。 */
    public sources() {
        const files = this.db.select().from(watchHistory)
            .where(eq(watchHistory.project_type, WatchHistoryProjectType.FILE)).all();
        const folders = this.db.selectDistinct({ folder: watchHistory.base_path }).from(watchHistory)
            .where(eq(watchHistory.project_type, WatchHistoryProjectType.DIRECTORY)).all();
        return { files: this.toRecords(files), folders: folders.map(row => row.folder) };
    }

    /** 仅隐藏不可访问的目录项，不改变播放时间、进度、字幕关联和独立文件。 */
    public hideFolder(folder: string): void {
        this.db.update(watchHistory).set({ missing: true }).where(and(
            eq(watchHistory.base_path, folder),
            eq(watchHistory.project_type, WatchHistoryProjectType.DIRECTORY),
            eq(watchHistory.missing, false),
        )).run();
    }

    /** 仅写入差异，分批限制参数数量，扫描与手动导入重叠时保留先写入的进度。 */
    public reconcile(added: WatchHistoryInsert[], missing: string[], restored: string[]): void {
        if (!added.length && !missing.length && !restored.length) {
            return;
        }
        this.db.transaction(tx => {
            for (let i = 0; i < added.length; i += 100) {
                tx.insert(watchHistory).values(added.slice(i, i + 100)).onConflictDoNothing().run();
            }
            for (const [ids, unavailable] of [[missing, true], [restored, false]] as const) {
                for (let i = 0; i < ids.length; i += 500) {
                    tx.update(watchHistory).set({ missing: unavailable })
                        .where(inArray(watchHistory.id, ids.slice(i, i + 500))).run();
                }
            }
        });
    }

    /** 用户主动打开时批量恢复可见性并更新时间。 */
    public touch(ids: string[], time: string): void {
        for (let i = 0; i < ids.length; i += 500) {
            this.db.update(watchHistory).set({ updated_at: time, missing: false })
                .where(inArray(watchHistory.id, ids.slice(i, i + 500))).run();
        }
    }

    /**
     * 按 ID 查询观看记录。
     *
     * @param id 观看记录 ID。
     * @returns 找到的观看记录；不存在时返回 `null`。
     */
    public async findById(id: string): Promise<WatchHistoryRecord | null> {
        const rows: WatchHistory[] = await this.db
            .select()
            .from(watchHistory)
            .where(eq(watchHistory.id, id));
        return rows[0] ? this.toRecord(rows[0]) : null;
    }

    /**
     * 按目录和文件名查询观看记录。
     *
     * @param basePath 视频所在目录。
     * @param fileName 视频文件名。
     * @returns 匹配的观看记录列表。
     */
    public async findByBasePathFileName(basePath: string, fileName: string): Promise<WatchHistoryRecord[]> {
        const rows = await this.db
            .select()
            .from(watchHistory)
            .where(and(eq(watchHistory.base_path, basePath), eq(watchHistory.file_name, fileName)));
        return this.toRecords(rows);
    }

    /**
     * 按目录、文件名和记录类型查询观看记录。
     *
     * @param basePath 视频所在目录。
     * @param fileName 视频文件名。
     * @param type 记录所属类型。
     * @returns 匹配的观看记录列表。
     */
    public async findByBasePathFileNameType(
        basePath: string,
        fileName: string,
        type: WatchHistoryProjectType,
    ): Promise<WatchHistoryRecord[]> {
        const rows = await this.db
            .select()
            .from(watchHistory)
            .where(
                and(
                    eq(watchHistory.base_path, basePath),
                    eq(watchHistory.file_name, fileName),
                    eq(watchHistory.project_type, type),
                ),
            );
        return this.toRecords(rows);
    }

    /**
     * 查询目录中的观看记录，并按文件名升序排列。
     *
     * @param basePath 视频所在目录。
     * @param type 记录所属类型。
     * @returns 排序后的观看记录列表。
     */
    public async listByBasePathAndProjectTypeOrderedByFileName(
        basePath: string,
        type: WatchHistoryProjectType,
    ): Promise<WatchHistoryRecord[]> {
        const rows = await this.db
            .select()
            .from(watchHistory)
            .where(and(eq(watchHistory.base_path, basePath), eq(watchHistory.project_type, type)))
            .orderBy(asc(watchHistory.file_name));
        return this.toRecords(rows);
    }

    /**
     * 判断目录下是否存在指定类型的观看记录。
     *
     * @param basePath 视频所在目录。
     * @param type 记录所属类型。
     * @returns 存在匹配记录时返回 `true`。
     */
    public async existsByBasePathAndProjectType(basePath: string, type: WatchHistoryProjectType): Promise<boolean> {
        const rows = await this.db.select({ id: watchHistory.id }).from(watchHistory)
            .where(and(eq(watchHistory.base_path, basePath), eq(watchHistory.project_type, type))).limit(1);
        return rows.length > 0;
    }

    /**
     * 按目录和文件名更新观看记录。
     *
     * @param basePath 视频所在目录。
     * @param fileName 视频文件名。
     * @param patch 待更新字段。
     */
    public async updateByBasePathFileName(basePath: string, fileName: string, patch: WatchHistoryUpdatePatch): Promise<void> {
        await this.db
            .update(watchHistory)
            .set({
                ...patch,
                updated_at: patch.updated_at ?? TimeUtil.timeUtc(),
            } satisfies Partial<InsertWatchHistory>)
            .where(and(eq(watchHistory.base_path, basePath), eq(watchHistory.file_name, fileName)));
    }

    /**
     * 删除观看记录，最后一条引用移除后同步清理该路径的时长缓存。
     *
     * @param id 观看记录 ID。
     */
    public async deleteById(id: string): Promise<void> {
        this.db.transaction(tx => {
            const row = tx.delete(watchHistory).where(eq(watchHistory.id, id)).returning().get();
            if (!row) {
                return;
            }
            const referenced = tx.select({ id: watchHistory.id }).from(watchHistory).where(and(
                eq(watchHistory.base_path, row.base_path), eq(watchHistory.file_name, row.file_name),
            )).get();
            if (!referenced) {
                tx.delete(mediaDuration).where(and(
                    eq(mediaDuration.folder, row.base_path), eq(mediaDuration.name, row.file_name),
                )).run();
            }
        });
    }

    /**
     * 查询引用指定字幕文件的观看记录。
     *
     * @param srtFile 字幕文件路径。
     * @returns 引用该字幕文件的观看记录列表。
     */
    public async findBySrtFile(srtFile: string): Promise<WatchHistoryRecord[]> {
        const rows = await this.db
            .select()
            .from(watchHistory)
            .where(eq(watchHistory.srt_file, srtFile));
        return this.toRecords(rows);
    }

    /**
     * 将数据库行转换为 application 层使用的观看历史记录。
     *
     * @param row Drizzle 查询返回的数据库行。
     * @returns 不暴露数据库表类型的业务记录。
     */
    private toRecord(row: WatchHistory): WatchHistoryRecord {
        return {
            ...row,
            project_type: row.project_type as WatchHistoryProjectType,
        };
    }

    /**
     * 批量转换数据库行，保持仓储方法的返回结构简单。
     *
     * @param rows Drizzle 查询返回的数据库行列表。
     * @returns application 层使用的业务记录列表。
     */
    private toRecords(rows: WatchHistory[]): WatchHistoryRecord[] {
        return rows.map((row) => this.toRecord(row));
    }
}
