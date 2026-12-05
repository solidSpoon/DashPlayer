/** 单个单词的片段统计：总数、有效片段数及最近一次被添加视频的时间。 */
export interface WordClipStats {
    /** 该单词关联的视频片段总数（含不喜欢）。 */
    count: number;
    /** 未标记为不喜欢的有效片段数量，用于随机漫游推荐。 */
    activeCount: number;
    /** 最近一次被添加视频的时间（ISO/UTC 字符串）；无关联时为空字符串。 */
    lastAddedAt: string;
}

/** 片段与单词的关联关系条目。 */
export interface ClipWordLinkRow {
    clipKey: string;
    word: string;
}

export default interface VideoLearningClipWordRepository {
    findClipKeysByWord(word: string): Promise<string[]>;
    getWordsMapByClipKeys(keys: string[]): Promise<Map<string, string[]>>;
    /**
     * 列出全部片段与单词的关联关系，用于全局清理计算。
     */
    listAllClipWordLinks(): Promise<ClipWordLinkRow[]>;
    /**
     * 按单词聚合片段统计。
     *
     * @returns 单词到片段数量与最近添加视频时间的映射。
     */
    statsGroupedByWord(): Promise<Record<string, WordClipStats>>;
    /**
     * 将某单词的全部片段关联迁移到新单词。
     *
     * 行为说明：
     * - 与新单词已存在的同一片段关联会被去重，避免触碰唯一索引。
     *
     * @param oldWord 原单词。
     * @param newWord 新单词。
     */
    renameWord(oldWord: string, newWord: string): Promise<void>;
    /**
     * 删除某单词的全部片段关联。
     *
     * @param word 单词。
     */
    deleteByWord(word: string): Promise<void>;
}
