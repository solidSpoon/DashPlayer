/**
 * 学习片段中命中的单个生词及词形映射。
 */
export type ClipVocabularyEntry = {
    /** 词表中的基础单词。 */
    word: string;
    /** 当前片段里实际命中的词形列表。 */
    matchedForms: string[];
};

/**
 * 词汇工坊学习片段视图对象。
 */
export type VideoLearningClipVO = {
    /** 片段唯一键。 */
    key: string;
    /** 片段来源：已落盘归档为 oss，队列中的本地预剪辑预览为 local。 */
    sourceType: 'oss' | 'local';
    /** 源视频路径或名称。 */
    videoName: string;
    /** 供播放器加载的媒体文件路径。 */
    videoPath: string;
    /** 本地已生成的缩略图绝对路径；排队中或纯音频片段为空。 */
    thumbnailPath?: string;
    /** 片段创建时间戳（毫秒）。 */
    createdAt: number;
    /** 是否已被用户标为不喜欢。 */
    disliked?: boolean;
    /** 片段包含的上下文双语字幕行。 */
    clipContent: Array<{
        index: number;
        start: number;
        end: number;
        contentEn: string;
        contentZh: string;
        isClip: boolean;
    }>;
    /** 片段关联的生词条目。 */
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
    /** 该来源视频下所有片段目录占用的总磁盘字节数。 */
    totalBytes: number;
}

/**
 * 学习片段分页查询结果。
 */
export type VideoLearningClipPage = {
    items: VideoLearningClipVO[];
    total: number;
    page: number;
    pageSize: number;
};

/**
 * 精简多余词汇片段前的预览统计结果。
 */
export interface PruneClipsPreviewVO {
    /** 每个单词保留的最大片段数上限。 */
    maxClipsPerWord: number;
    /** 当前库中词汇学习片段总数量。 */
    totalClipCount: number;
    /** 预计可安全删除的多余片段数量。 */
    removableClipCount: number;
    /** 实际会产生删减的单词数量。 */
    affectedWordCount: number;
    /** 预计可释放的磁盘空间（字节）。 */
    reclaimableBytes: number;
}

/**
 * 精简多余词汇片段的执行结果。
 */
export interface PruneClipsResultVO {
    /** 本次清理使用的单卡单词保留上限。 */
    maxClipsPerWord: number;
    /** 实际删除的片段数量。 */
    deletedClipCount: number;
    /** 实际释放的磁盘空间（字节）。 */
    freedBytes: number;
}
