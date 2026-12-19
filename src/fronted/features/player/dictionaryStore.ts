import { useEffect, useState } from 'react';
import type { DictionaryCard, DictionaryContext, DictionaryProgress } from '@/common/types/DictionaryResult';
import type { Sentence } from '@/common/types/SentenceC';
import type { AnalyzedToken } from '@/common/types/SentenceStruct';
import { playerApi } from './playerApi';
import useVocabulary from './vocabularyStore';
import { usePlayer } from './playerStore';

const listeners = new Map<string, (update: DictionaryProgress) => void>();

/** 按单次请求分发流式词卡，已关闭弹窗的迟到消息直接丢弃。 */
export function receiveDictionaryProgress(update: DictionaryProgress): void {
    listeners.get(update.requestId)?.(update);
}

/** 仅单词可触发查词，起始位置用于区分同句中相同的拼写。 */
export type WordToken = Extract<AnalyzedToken, { kind: 'word' }>;

/** 按字幕实际排列取前后各三条英文字幕，找不到当前行时不拼接其他片段。 */
function buildContext(sentence: Pick<Sentence, 'key' | 'text'>, token: Pick<WordToken, 'text' | 'start'>): DictionaryContext {
    const lines = usePlayer.getState().sentences;
    const index = lines.findIndex(line => line.key === sentence.key && line.text === sentence.text);
    return {
        sentence: sentence.text, start: token.start, surface: token.text,
        previous: index > 0 ? lines.slice(Math.max(0, index - 3), index).map(line => line.text).join('\n') : undefined,
        next: index >= 0 && index + 1 < lines.length ? lines.slice(index + 1, index + 4).map(line => line.text).join('\n') : undefined,
    };
}

/** 弹窗出现先读本地；停留满 300 毫秒后合并缺失项，手动刷新立即执行。 */
export function useDictionaryCard(sentence: Sentence, token: WordToken, enabled: boolean) {
    const [card, setCard] = useState<DictionaryCard>();
    const [progress, setProgress] = useState<DictionaryProgress>();
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState(false);
    const [refresh, setRefresh] = useState(0);
    const lemma = useVocabulary(s => enabled ? token.lemma : s.corrections.get(token) ?? token.lemma);
    const { key, text: line } = sentence;

    useEffect(() => {
        const started = performance.now();
        const requestId = crypto.randomUUID();
        let disposed = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const request = {
            requestId, word: lemma,
            context: enabled ? buildContext({ key, text: line }, token) : undefined,
        };

        /** 只使用完整的语境结果核对原形，防止流式片段污染收藏。 */
        const showCard = (result: DictionaryCard) => {
            if (result.context) {
                const vocabulary = useVocabulary.getState();
                const confirmed = result.context.lemma;
                vocabulary.confirmLemma(token, confirmed);
                if (result.correctedWordInVocabulary && !vocabulary.vocabularyWords.has(confirmed)) {
                    vocabulary.addVocabularyWords([confirmed]);
                }
            }
            setCard(result);
        };

        /** 同一次请求的片段只用于预览，收藏和缓存均使用通过校验的最终结果。 */
        const generate = async () => {
            if (disposed) return;
            listeners.set(requestId, setProgress);
            try {
                const result = await playerApi.translateWord({ ...request, mode: refresh ? 'refresh' : 'generate' });
                if (disposed) return;
                if (result.failed) setError(true);
                else showCard(result);
            } catch {
                if (!disposed) setError(true);
            } finally {
                listeners.delete(requestId);
                if (!disposed) {
                    setProgress(undefined);
                    setBusy(false);
                }
            }
        };

        /** 读取本机缓存不触发模型，等待时间从弹窗挂载开始计算。 */
        const preview = async () => {
            try {
                const local = await playerApi.translateWord({ ...request, mode: 'preview' });
                if (disposed) return;
                showCard(local);
                if (!local.provider || (local.entry && (!enabled || local.context))) {
                    setBusy(false);
                    return;
                }
                timer = setTimeout(generate, Math.max(0, 300 - (performance.now() - started)));
            } catch {
                if (!disposed) {
                    setBusy(false);
                    setError(true);
                }
            }
        };
        if (refresh) void generate();
        else void preview();
        return () => {
            disposed = true;
            clearTimeout(timer);
            listeners.delete(requestId);
        };
    }, [key, line, token, lemma, enabled, refresh]);

    /** 手动刷新保留上一次可读的词条，失败后仍可继续使用。 */
    const retry = () => {
        setBusy(true);
        setError(false);
        setRefresh(n => n + 1);
    };
    return { card, progress, busy, error, refresh: retry };
}
