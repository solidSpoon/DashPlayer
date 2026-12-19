import { inject, injectable } from 'inversify';
import TYPES from '@/backend/ioc/types';
import type WordsRepository from '@/backend/services/repositories/WordsRepository';
import type { EnglishTextAnalyzer } from '@/backend/services/gateways/language/EnglishTextAnalyzer';
import { VocabularyMatcher } from '@/backend/services/language/VocabularyMatcher';
import type { SentenceStruct } from '@/common/types/SentenceStruct';

/**
 * 词表匹配选项。
 */
export interface WordMatchOptions {
    /**
     * 是否包含已掌握单词；默认 false（仅匹配仍在学习中的生词）。
     * 重建片段索引或解析已掌握词例句高亮时应传 true。
     */
    includeMastered?: boolean;
}

/** 按词表版本匹配纯文本或已解析字幕。 */
export interface WordMatchService {
    /** 返回单段英文命中的词条，默认只匹配学习中的单词。 */
    matchWordsInText(text: string, options?: WordMatchOptions): Promise<MatchedWord[]>;
    /** 按输入顺序逐行匹配，结构化句子不会重复分词。 */
    matchWordsInTexts(texts: (string | SentenceStruct)[], options?: WordMatchOptions): Promise<MatchedWord[][]>;
    /**
     * 获取当前词表版本，用于区分不同词表快照生成的分析结果。
     */
    getVocabularyRevision(): number;
    /** 词表变更后清空索引，并递增共享版本。 */
    invalidateVocabularyCache(): void;
}

/** 句中原始词形和命中的词表原形。 */
export interface MatchedWord {
    original: string;
    lemma: string;
}

/** 管理词表索引，复用句中原形执行匹配。 */
@injectable()
export class WordMatchServiceImpl implements WordMatchService {

    /** 按是否包含已掌握单词分别缓存词表索引。 */
    private readonly matchers = new Map<boolean, VocabularyMatcher>();
    private vocabularyRevision = 0;

    /** 注入词表仓储和纯文本入口使用的英文解析器。 */
    public constructor(
        @inject(TYPES.WordsRepository) private readonly wordsRepository: WordsRepository,
        @inject(TYPES.EnglishTextAnalyzer) private readonly analyzer: EnglishTextAnalyzer,
    ) {}

    /** 匹配单段纯文本，保留原始词形。 */
    async matchWordsInText(text: string, options?: WordMatchOptions): Promise<MatchedWord[]> {
        const [matches] = await this.matchWordsInTexts([text], options);
        return matches;
    }

    /** 按行匹配，已有字幕结构直接使用句中原形，仅分析未解析的纯文本。 */
    async matchWordsInTexts(texts: (string | SentenceStruct)[], options?: WordMatchOptions): Promise<MatchedWord[][]> {
        if (!texts.length) return [];
        const matcher = await this.getMatcher(Boolean(options?.includeMastered));
        return texts.map(text => matcher.match(typeof text === 'string' ? this.analyzer.analyze(text) : text));
    }

    /** 只缓存当前词表的索引，读取期间发生词表变更时重新加载。 */
    private async getMatcher(includeMastered: boolean): Promise<VocabularyMatcher> {
        const cached = this.matchers.get(includeMastered);
        if (cached) return cached;
        const revision = this.vocabularyRevision;
        const words = await this.wordsRepository.getAll(includeMastered ? undefined : { mastered: false });
        if (revision !== this.vocabularyRevision) return this.getMatcher(includeMastered);
        const matcher = new VocabularyMatcher(words.map(word => word.word));
        this.matchers.set(includeMastered, matcher);
        return matcher;
    }

    /**
     * 获取当前词表版本。
     *
     * @returns 当前进程内词表缓存版本。
     */
    getVocabularyRevision(): number {
        return this.vocabularyRevision;
    }

    /**
     * 清除词表缓存并使基于旧词表的分析结果失效。
     */
    invalidateVocabularyCache(): void {
        this.matchers.clear();
        this.vocabularyRevision += 1;
    }
}
