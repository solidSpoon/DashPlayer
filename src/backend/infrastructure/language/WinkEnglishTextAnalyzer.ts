import { injectable } from 'inversify';
import winkNLP, { type ItsFunction } from 'wink-nlp';
import model from 'wink-eng-lite-web-model';
import type { AnalyzedToken } from '@/common/types/SentenceStruct';
import type { EnglishTextAnalyzer } from '@/backend/services/gateways/language/EnglishTextAnalyzer';

/** 使用本地英文模型分析整句，保留原始大小写、空白和标点。 */
@injectable()
export class WinkEnglishTextAnalyzer implements EnglishTextAnalyzer {
    private readonly nlp = winkNLP(model);

    /** 根据分词顺序定位原文，模型输出无法对齐时立即报告异常。 */
    analyze(text: string): AnalyzedToken[] {
        if (!text) return [];
        const tokens = this.nlp.readDoc(text).tokens();
        const { value, lemma, type, pos } = this.nlp.its;
        const values = tokens.out(value as unknown as ItsFunction<string>) as string[];
        const lemmas = tokens.out(lemma as unknown as ItsFunction<string>) as string[];
        const types = tokens.out(type as unknown as ItsFunction<string>) as string[];
        const poses = tokens.out(pos as unknown as ItsFunction<string>) as string[];
        const result: AnalyzedToken[] = [];
        let cursor = 0;
        for (const [index, token] of values.entries()) {
            const start = text.indexOf(token, cursor);
            if (start < 0 || !token || !types[index]) throw new Error('英文分词结果与原文不一致');
            if (start > cursor) {
                result.push({ kind: 'text', text: text.slice(cursor, start), start: cursor, length: start - cursor });
            }
            const span = { text: token, start, length: token.length };
            if (types[index] === 'word') {
                if (!lemmas[index] || !poses[index]) throw new Error('英文单词缺少原形或词性');
                result.push({ ...span, kind: 'word', lemma: lemmas[index].toLowerCase(), pos: poses[index] });
            } else {
                result.push({ ...span, kind: 'text' });
            }
            cursor = start + token.length;
        }
        if (cursor < text.length) {
            result.push({ kind: 'text', text: text.slice(cursor), start: cursor, length: text.length - cursor });
        }
        return result;
    }
}
