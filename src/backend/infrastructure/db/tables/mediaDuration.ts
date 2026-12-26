import { integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** 同一路径只保留最近一次成功探测的时长，独立文件和目录记录共享。 */
export const mediaDuration = sqliteTable('dp_media_duration', {
    folder: text('folder').notNull(),
    name: text('name').notNull(),
    size: integer('size').notNull(),
    mtimeMs: real('mtime_ms').notNull(),
    seconds: real('seconds').notNull(),
}, table => [primaryKey({ columns: [table.folder, table.name] })]);
