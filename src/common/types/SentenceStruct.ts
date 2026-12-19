/** 英文分析元素，位置和长度按原文字符串的编码单元计算。 */
export type AnalyzedToken = {
    text: string;
    start: number;
    length: number;
} & (
    | {
        kind: 'word';
        /** 根据整句上下文推断的小写原形。 */
        lemma: string;
        /** 通用词性标签。 */
        pos: string;
    }
    | { kind: 'text' }
);

/** 整句按原文顺序排列的元素，包含空白和标点，可直接用于展示和匹配。 */
export type SentenceStruct = AnalyzedToken[];
