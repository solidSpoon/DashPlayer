export type ClipVocabularyEntry = {
    /**
     * 词表中的基础单词。
     */
    word: string;
    /**
     * 当前片段里实际命中的词形列表。
     */
    matchedForms: string[];
};

export type VideoLearningClipVO = {
    // 基础标识信息
    key: string;
    sourceType: 'oss' | 'local';
    
    // 视频信息
    videoName: string;
    videoPath: string;
    
    // 时间信息
    createdAt: number;
    
    /** 是否被用户标为不喜欢。 */
    disliked?: boolean;

    // 字幕内容
    clipContent: Array<{
        index: number;
        start: number;
        end: number;
        contentEn: string;
        contentZh: string;
        isClip: boolean;
    }>;
    vocabulary: ClipVocabularyEntry[];
};

/**
 * 词汇工坊来源视频聚合摘要。
 */
export interface SourceVideoSummaryVO {
    /** 源视频路径或名称。 */
    videoName: string;
    /** 该视频已生成的学习片段总数。 */
    clipCount: number;
    /** 其中标为不喜欢的片段数量。 */
    dislikedCount: number;
    /** 该视频片段命中的不重复生词数量。 */
    wordCount: number;
    /** 最近一次添加片段的时间（UTC/ISO 字符串）。 */
    lastAddedAt: string;
}

export type VideoLearningClipPage = {
    items: VideoLearningClipVO[];
    total: number;
    page: number;
    pageSize: number;
};
