/**
 * 单词持久化记录。
 */
export interface WordRecord {
    id: number;
    word: string;
    stem: string | null;
    translate: string | null;
    note: string | null;
    mastered: boolean;
    created_at: string;
    updated_at: string;
}

/**
 * 批量替换单词表时的写入结构。
 */
export interface NewWordRecord {
    word: string;
    translate: string | null;
    mastered?: boolean;
    created_at?: string;
    updated_at?: string;
}

/**
 * 单词列表查询参数。
 */
export interface GetAllWordsQuery {
    search?: string;
    /** 按掌握状态筛选；省略时返回全部。 */
    mastered?: boolean;
}

/**
 * 单词写入内容。
 */
export interface WordContent {
    /** 单词（基础形态，小写）。 */
    word: string;
    /** 中文释义，可为空。 */
    translate: string | null;
}

/**
 * 单词仓储接口。
 */
export default interface WordsRepository {
    getAll(query?: GetAllWordsQuery): Promise<WordRecord[]>;
    replaceAll(values: NewWordRecord[]): Promise<void>;
    /**
     * 按单词查找记录，匹配不区分大小写。
     *
     * @param word 单词。
     * @returns 命中的记录；不存在时返回 null。
     */
    findByWord(word: string): Promise<WordRecord | null>;
    /**
     * 插入单个单词。
     *
     * @param value 单词与释义。
     */
    insertOne(value: WordContent): Promise<void>;
    /**
     * 按旧单词定位记录并更新单词与释义（匹配不区分大小写）。
     *
     * @param oldWord 更新前的单词。
     * @param value 更新后的单词与释义。
     */
    updateByWord(oldWord: string, value: WordContent): Promise<void>;
    /**
     * 按单词更新已掌握状态，匹配不区分大小写。
     *
     * @param word 单词。
     * @param mastered 是否已掌握。
     */
    setMastered(word: string, mastered: boolean): Promise<void>;

    /**
     * 按单词删除记录，匹配不区分大小写。
     *
     * @param word 单词。
     */
    deleteByWord(word: string): Promise<void>;
}
