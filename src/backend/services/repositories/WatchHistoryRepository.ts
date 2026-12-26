/**
 * 观看历史记录的所属类型。
 *
 * FILE 表示独立添加的视频，DIRECTORY 表示目录中的视频。
 */
export enum WatchHistoryProjectType {
    FILE = 1,
    DIRECTORY = 2,
}

/**
 * 观看历史仓储返回的业务记录。
 *
 * 这里使用普通 TypeScript 类型，避免 application 层依赖数据库表定义。
 */
export type WatchHistoryRecord = {
    /** 观看记录的稳定 ID。 */
    id: string;
    /** 视频所在目录的绝对路径。 */
    base_path: string;
    /** 视频文件名。 */
    file_name: string;
    /** 记录所属类型。 */
    project_type: WatchHistoryProjectType;
    missing: boolean;
    /** 当前播放位置，单位为秒。 */
    current_position: number;
    /** 已关联的字幕文件路径；未关联时为 null。 */
    srt_file: string | null;
    /** 记录创建时间，数据库格式的时间字符串。 */
    created_at: string;
    /** 记录最近更新时间，数据库格式的时间字符串。 */
    updated_at: string;
};

/**
 * 新增观看历史记录所需的数据。
 */
export type WatchHistoryInsert = Pick<
    WatchHistoryRecord,
    'id' | 'base_path' | 'file_name' | 'project_type' | 'current_position'
> & Partial<Pick<WatchHistoryRecord, 'srt_file' | 'created_at' | 'updated_at'>>;

/**
 * 观看历史记录允许更新的字段。
 */
export type WatchHistoryUpdatePatch = Partial<
    Pick<WatchHistoryRecord, 'current_position' | 'srt_file' | 'updated_at'>
>;

/** 列表一次查询带出偏好和上次成功探测的时长。 */
export type HistoryListRow = WatchHistoryRecord & {
    seconds: number | null;
    podcastModeUserSet: boolean | null;
    podcastModeManual: boolean | null;
};

/** 观看历史和文件可用性索引。 */
export default interface WatchHistoryRepository {
    /** 空目录表示首页，每个目录只返回最近可用的一项。 */
    listRows(folder: string): HistoryListRow[];
    /** 列出所有独立文件和已登记目录，供同步时检查可用性。 */
    sources(): { files: WatchHistoryRecord[]; folders: string[] };
    /** 隐藏指定目录下的目录记录，保留独立添加的文件和原观看进度。 */
    hideFolder(folder: string): void;
    /** 批量写入新记录并更新缺失状态，保留已有进度和排序。 */
    reconcile(added: WatchHistoryInsert[], missing: string[], restored: string[]): void;
    /** 批量更新用户明确打开的记录。 */
    touch(ids: string[], time: string): void;
    findById(id: string): Promise<WatchHistoryRecord | null>;
    findByBasePathFileName(basePath: string, fileName: string): Promise<WatchHistoryRecord[]>;
    findByBasePathFileNameType(
        basePath: string,
        fileName: string,
        type: WatchHistoryProjectType,
    ): Promise<WatchHistoryRecord[]>;
    listByBasePathAndProjectTypeOrderedByFileName(
        basePath: string,
        type: WatchHistoryProjectType,
    ): Promise<WatchHistoryRecord[]>;
    existsByBasePathAndProjectType(basePath: string, type: WatchHistoryProjectType): Promise<boolean>;
    updateByBasePathFileName(basePath: string, fileName: string, patch: WatchHistoryUpdatePatch): Promise<void>;
    deleteById(id: string): Promise<void>;
    findBySrtFile(srtFile: string): Promise<WatchHistoryRecord[]>;
}
