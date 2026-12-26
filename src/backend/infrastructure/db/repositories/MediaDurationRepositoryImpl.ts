import path from 'path';
import { and, eq } from 'drizzle-orm';
import { inject, injectable } from 'inversify';
import TYPES from '@/backend/ioc/types';
import type { Db } from '../createDb';
import { mediaDuration } from '../tables/mediaDuration';
import type MediaDurationRepository from '@/backend/services/repositories/MediaDurationRepository';
import type { FileVersion } from '@/backend/services/gateways/storage/FileSystemGateway';

/** 跨启动保留每个文件最近探测的时长。 */
@injectable()
export default class MediaDurationRepositoryImpl implements MediaDurationRepository {
    /** 使用应用数据库或独立的测试库。 */
    constructor(@inject(TYPES.Database) private readonly db: Db) {}

    /** 文件大小和修改时间均一致时返回秒数。 */
    find(file: string, version: FileVersion): number | undefined {
        const row = this.db.select().from(mediaDuration).where(and(
            eq(mediaDuration.folder, path.dirname(file)),
            eq(mediaDuration.name, path.basename(file)),
        )).get();
        return row && row.size === version.size && row.mtimeMs === version.mtimeMs ? row.seconds : undefined;
    }

    /** 同路径文件替换后覆盖旧版本，不改变观看顺序。 */
    save(file: string, version: FileVersion, seconds: number): void {
        const values = { ...version, seconds };
        this.db.insert(mediaDuration).values({ folder: path.dirname(file), name: path.basename(file), ...values })
            .onConflictDoUpdate({ target: [mediaDuration.folder, mediaDuration.name], set: values }).run();
    }
}
