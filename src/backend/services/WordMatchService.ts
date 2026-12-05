import { inject, injectable } from 'inversify';
import TYPES from '@/backend/ioc/types';
import type WordsRepository from '@/backend/services/repositories/WordsRepository';
import { type WordRecord } from '@/backend/services/repositories/WordsRepository';
import {
    WinkVocabularyMatcher,
    type VocabularyEntry,
    type VocabularyMatcher,
} from '@/backend/utils/language/VocabularyMatcher';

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

export interface WordMatchService {
    matchWordsInText(text: string, options?: WordMatchOptions): Promise<MatchedWord[]>;
    matchWordsInTexts(texts: string[], options?: WordMatchOptions): Promise<MatchedWord[][]>;
    getVocabularyWords(options?: WordMatchOptions): Promise<WordRecord[]>;
    /**
     * 获取当前词表版本，用于区分不同词表快照生成的分析结果。
     */
    getVocabularyRevision(): number;
    invalidateVocabularyCache(): void;
}

export interface MatchedWord {
    original: string;      // 原始形态（如复数、时态等）
    normalized: string;    // canonical lemma
    lemma: string;         // canonical lemma，供调用方明确区分原文
    databaseWord?: WordRecord;   // 数据库中匹配的单词
}


@injectable()
export class WordMatchServiceImpl implements WordMatchService {

    /** 学习中单词（未掌握）缓存与匹配器。 */
    private activeWordsCache: WordRecord[] | null = null;
    private activeMatcherCache: VocabularyMatcher<WordRecord> | null = null;
    /** 全部单词（含已掌握）缓存与匹配器。 */
    private allWordsCache: WordRecord[] | null = null;
    private allMatcherCache: VocabularyMatcher<WordRecord> | null = null;
    /** 词表缓存版本，每次词表失效时递增。 */
    private vocabularyRevision = 0;

    public constructor(
        @inject(TYPES.WordsRepository)
        private readonly wordsRepository: WordsRepository,
    ) {}

    async matchWordsInText(text: string, options?: WordMatchOptions): Promise<MatchedWord[]> {
        const results = await this.matchWordsInTexts([text], options);
        return results[0] || [];
    }

    async matchWordsInTexts(texts: string[], options?: WordMatchOptions): Promise<MatchedWord[][]> {
        if (!Array.isArray(texts) || texts.length === 0) {
            return [];
        }

        const includeMastered = Boolean(options?.includeMastered);
        const vocabularyWords = await this.getVocabularyWords({ includeMastered });
        if (!vocabularyWords || vocabularyWords.length === 0) {
            return texts.map(() => []);
        }

        const vocabularyMatcher = this.getVocabularyMatcher(vocabularyWords, includeMastered);

        return texts.map(text => this.matchSingleText(text, vocabularyMatcher));
    }

    /**
     * 获取词表匹配器缓存。
     *
     * @param vocabularyWords 当前词表快照。
     * @param includeMastered 是否为包含已掌握词的全量匹配器。
     * @returns 已编译的词表匹配器。
     */
    private getVocabularyMatcher(vocabularyWords: WordRecord[], includeMastered: boolean): VocabularyMatcher<WordRecord> {
        const cached = includeMastered ? this.allMatcherCache : this.activeMatcherCache;
        if (cached) {
            return cached;
        }

        const entries: VocabularyEntry<WordRecord>[] = vocabularyWords.map((word) => ({
            text: word.word,
            payload: word,
        }));
        const matcher = new WinkVocabularyMatcher(entries);
        if (includeMastered) {
            this.allMatcherCache = matcher;
        } else {
            this.activeMatcherCache = matcher;
        }
        return matcher;
    }

    /**
     * 匹配单段文本中的词表词条。
     *
     * 行为说明：
     * - 统一交给词表匹配器处理。
     * - 单词词条与词组词条会自动走各自的匹配策略。
     *
     * @param text 待匹配文本。
     * @param vocabularyMatcher 已编译的词表匹配器。
     * @returns 命中的词条列表。
     */
    private matchSingleText(text: string, vocabularyMatcher: VocabularyMatcher<WordRecord>): MatchedWord[] {
        if (!text || typeof text !== 'string' || text.trim().length === 0) {
            return [];
        }

        return vocabularyMatcher.match(text).map((match) => ({
            original: match.original,
            normalized: match.normalized,
            lemma: match.normalized,
            databaseWord: match.payload,
        }));
    }

    /**
     * 获取生词词表；默认仅返回仍在学习中的单词，传入 includeMastered 时返回全部词条。
     *
     * @param options 词表查询选项。
     * @returns 单词记录列表。
     */
    async getVocabularyWords(options?: WordMatchOptions): Promise<WordRecord[]> {
        if (options?.includeMastered) {
            if (this.allWordsCache) {
                return this.allWordsCache;
            }
            this.allWordsCache = await this.wordsRepository.getAll();
            return this.allWordsCache;
        }

        if (this.activeWordsCache) {
            return this.activeWordsCache;
        }

        this.activeWordsCache = await this.wordsRepository.getAll({ mastered: false });
        return this.activeWordsCache;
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
        this.activeWordsCache = null;
        this.activeMatcherCache = null;
        this.allWordsCache = null;
        this.allMatcherCache = null;
        this.vocabularyRevision += 1;
    }
}
