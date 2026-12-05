import type { InsertVideoLearningClip, VideoLearningClip } from '@/backend/infrastructure/db/tables/videoLearningClip';
import type { InsertVideoLearningClipWord } from '@/backend/infrastructure/db/tables/videoLearningClipWord';
import type { SourceVideoSummaryVO } from '@/common/types/vo/VideoLearningClipVO';

export interface VideoLearningClipPageQuery {
    keys?: string[];
    offset: number;
    limit: number;
}

export interface VideoLearningClipCountQuery {
    keys?: string[];
}

export default interface VideoLearningClipRepository {
    findExistingKeys(keys: string[]): Promise<Set<string>>;
    /**
     * 查询所有已标记为不喜欢的片段键。
     */
    findAllDislikedKeys(): Promise<Set<string>>;
    count(query?: VideoLearningClipCountQuery): Promise<number>;
    listPage(query: VideoLearningClipPageQuery): Promise<VideoLearningClip[]>;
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
    listSourceVideos(): Promise<SourceVideoSummaryVO[]>;
    /**
     * 原子地删除指定来源视频关联的全部片段及单词关系，并返回被删片段键。
     *
     * @param videoName 源视频名称/路径。
     */
    deleteByVideoName(videoName: string): Promise<string[]>;
    saveClipWithWords(clip: InsertVideoLearningClip, words: InsertVideoLearningClipWord[]): Promise<void>;
    /**
     * 原子地删除一个片段及其全部单词关联。
     *
     * @param key 片段键。
     */
    deleteClipWithWords(key: string): Promise<void>;
    replaceAll(clips: InsertVideoLearningClip[], words: InsertVideoLearningClipWord[]): Promise<void>;
}
