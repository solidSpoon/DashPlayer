import type { SentenceStruct } from '@/common/types/SentenceStruct';

/** 英文文本分析能力，调用方无需了解具体模型。 */
export interface EnglishTextAnalyzer {
    /** 按原文顺序返回完整的元素序列，单词原形取自整句上下文。 */
    analyze(text: string): SentenceStruct;
}
