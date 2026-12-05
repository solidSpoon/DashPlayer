import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

export const videoLearningClip = sqliteTable('dp_video_learning_clip', {
    key: text('key').primaryKey(),
    video_name: text('video_name'),
        /**
     * 收藏的行
     */
    srt_clip: text('srt_clip'),
    /**
     * 周围的字幕
     */
    srt_context: text('srt_context'),
    /**
     * 是否被用户标为不喜欢；标为不喜欢后在列表中沉底淡化，且不参与随机漫游推荐。
     */
    disliked: integer('disliked', { mode: 'boolean' })
        .notNull()
        .default(false),
    created_at: text('created_at')
        .notNull()
        .default(sql`CURRENT_TIMESTAMP`),
    updated_at: text('updated_at')
        .notNull()
        .default(sql`CURRENT_TIMESTAMP`),
}, (table) => ({
    dislikedCreatedAtIdx: index('idx_dp_video_learning_clip_disliked_created_at').on(table.disliked, table.created_at),
    videoNameIdx: index('idx_dp_video_learning_clip_video_name').on(table.video_name),
}));

export type VideoLearningClip = typeof videoLearningClip.$inferSelect;
export type InsertVideoLearningClip = typeof videoLearningClip.$inferInsert;
