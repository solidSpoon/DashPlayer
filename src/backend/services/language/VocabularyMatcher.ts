import type { SentenceStruct } from '@/common/types/SentenceStruct';
import type { MatchedWord } from '@/backend/services/WordMatchService';

/** 编译原样词表，只使用句中已经确定的原形查找词条。 */
export class VocabularyMatcher {
    private readonly index = new Set<string>();

    /** 建立忽略大小写的索引，不重新还原词表条目。 */
    constructor(words: string[]) {
        for (const word of words) {
            this.index.add(word.trim().toLowerCase());
        }
    }

    /** 逐词匹配，保留原文和同一单词的多次出现。 */
    match(tokens: SentenceStruct): MatchedWord[] {
        const matches: MatchedWord[] = [];
        for (const token of tokens) {
            if (token.kind === 'word' && this.index.has(token.lemma)) {
                matches.push({ original: token.text, lemma: token.lemma });
            }
        }
        return matches;
    }
}
