/**
 * 视频学习片段持久化记录。
 */
export interface VideoLearningClipRecord {
    key: string;
    video_name: string | null;
    srt_clip: string | null;
    srt_context: string | null;
    disliked: boolean;
    created_at: string;
    updated_at: string;
}

/**
 * 新增或更新学习片段的写入结构。
 */
export interface NewVideoLearningClip {
    key: string;
    video_name?: string | null;
    srt_clip?: string | null;
    srt_context?: string | null;
    disliked?: boolean;
    created_at?: string;
    updated_at?: string;
}

/**
 * 片段与单词关联的写入结构。
 */
export interface NewVideoLearningClipWord {
    clip_key: string;
    word: string;
    created_at?: string;
    updated_at?: string;
}

/**
 * 来源视频聚合统计数据库行（不含磁盘体积，磁盘体积由服务层合并）。
 */
export interface SourceVideoStatsRow {
    videoName: string;
    clipCount: number;
    dislikedCount: number;
    wordCount: number;
    lastAddedAt: string;
}

export interface VideoLearningClipPageQuery {
    /** 按关联单词过滤；提供时由仓储在 SQL 内完成连接筛选。 */
    word?: string;
    keys?: string[];
    offset: number;
    limit: number;
}

export interface VideoLearningClipCountQuery {
    /** 按关联单词过滤；提供时由仓储在 SQL 内完成连接计数。 */
    word?: string;
    keys?: string[];
}

/**
 * 用于精简筛选的片段摘要记录。
 */
export interface VideoLearningClipPruneRow {
    key: string;
    disliked: boolean;
    created_at: string;
}

export default interface VideoLearningClipRepository {
    findExistingKeys(keys: string[]): Promise<Set<string>>;
    /**
     * 查询所有已标记为不喜欢的片段键。
     */
    findAllDislikedKeys(): Promise<Set<string>>;
    /**
     * 读取全部片段的精简排序摘要（键、不喜欢状态、创建时间）。
     */
    listAllForPruning(): Promise<VideoLearningClipPruneRow[]>;
    count(query?: VideoLearningClipCountQuery): Promise<number>;
    listPage(query: VideoLearningClipPageQuery): Promise<VideoLearningClipRecord[]>;
    exists(key: string): Promise<boolean>;
    /**
     * 更新指定片段的不喜欢状态。
     *
     * @param key 片段键。
     * @param disliked 是否不喜欢。
     * @returns 是否命中并更新了记录。
     */
    setDisliked(key: string, disliked: boolean): Promise<boolean>;
    /**
     * 按来源视频聚合片段统计，按最近添加时间倒序返回。
     */
    listSourceVideos(): Promise<SourceVideoStatsRow[]>;
    /**
     * 查询每个来源视频下属的全部片段键，用于统计磁盘占用。
     */
    listClipKeysByVideoNames(): Promise<Map<string, string[]>>;
    /**
     * 原子地删除指定来源视频关联的全部片段及单词关系，并返回被删片段键。
     *
     * @param videoName 源视频名称/路径。
     */
    deleteByVideoName(videoName: string): Promise<string[]>;
    /**
     * 原子地批量删除指定片段键及其全部单词关联。
     *
     * @param keys 待删除的片段键数组。
     * @returns 实际删除的片段数量。
     */
    deleteByKeys(keys: string[]): Promise<number>;
    saveClipWithWords(clip: NewVideoLearningClip, words: NewVideoLearningClipWord[]): Promise<void>;
    /**
     * 原子地删除一个片段及其全部单词关联。
     *
     * @param key 片段键。
     */
    deleteClipWithWords(key: string): Promise<void>;
    replaceAll(clips: NewVideoLearningClip[], words: NewVideoLearningClipWord[]): Promise<void>;
}
