import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import WordPop from './word-pop';
import { playWord, getTtsUrl, playAudioUrl } from '@/fronted/infrastructure/audio/AudioPlayer';
import type { OpenAIDictionaryResult } from '@/common/types/DictionaryResult';
import useSWR from 'swr';
import Style from '@/fronted/styles/style';
import { cn } from '@/fronted/lib/utils';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import Eb from '@/fronted/components/shared/common/Eb';
import useVocabulary from '@/fronted/features/player/vocabularyStore';
import { useTransLineTheme } from './translatable-theme';
import { usePlayer } from '@/fronted/features/player/playerStore';
import useDictionaryStream, { createDictionaryRequestId } from '@/fronted/features/player/dictionaryStore';
import { playerApi } from '@/fronted/features/player/playerApi';
import { videoLearningApi } from '@/fronted/features/video-learning/videoLearningApi';

const logger = getRendererLogger('Word');

/** OpenAI 词典词性到缩写的映射；未知词性保留原文。 */
const PART_OF_SPEECH_ABBR: Record<string, string> = {
    noun: 'n.',
    verb: 'v.',
    adjective: 'adj.',
    adverb: 'adv.',
    preposition: 'prep.',
    conjunction: 'conj.',
    pronoun: 'pron.',
    interjection: 'int.',
    numeral: 'num.',
};

const isOpenAIDictionaryResult = (data: unknown): data is OpenAIDictionaryResult => {
    return typeof data === 'object' && data !== null && 'definitions' in data;
};

/**
 * 从弹窗词典结果中提取简明中文释义。
 *
 * 收藏时把已查到的释义一并传给后端入库，避免后端再调一次词典 AI。
 *
 * @param data 弹窗当前的词典结果（预置词典或 AI 生成）；可能还在加载中或已失败。
 * @returns 可入库的释义文本；提取不到时返回空字符串，由后端自行生成。
 */
const buildFavoriteTranslate = (data: OpenAIDictionaryResult | null | undefined): string => {
    if (!isOpenAIDictionaryResult(data)) {
        return '';
    }
    return data.definitions
        .map((definition) => {
            const abbr = PART_OF_SPEECH_ABBR[definition.partOfSpeech] ?? definition.partOfSpeech;
            return `${abbr} ${definition.meaning}`.trim();
        })
        .filter((entry) => entry.length > 0)
        .join('；');
};

export interface WordParam {
    word: string;
    original: string;
    lemma?: string;
    pop: boolean;
    requestPop: () => void;
    show: boolean;
    alwaysDark?: boolean;
    classNames?: {
        word?: string;    // 单词文本容器（非弹层）
        hover?: string;   // 覆盖 hover 背景
        vocab?: string;   // 覆盖词汇高亮
    };
}

/** 二维平面坐标点 `[x, y]`。 */
type Point2D = readonly [number, number];

/**
 * 计算二维向量 `oa × ob` 的叉积，用于判断三点转向与点相对有向边的位置。
 *
 * @param o 原点。
 * @param a 向量 `oa` 终点。
 * @param b 向量 `ob` 终点。
 * @returns 叉积值；在常规正交坐标系中大于 0 表示 `ob` 位于 `oa` 同一旋转方向一侧。
 */
const cross = (o: Point2D, a: Point2D, b: Point2D): number =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/**
 * 获取元素外扩指定边距后的四个矩形角点。
 *
 * @param ele 目标 DOM 元素。
 * @param padding 向四周外扩的像素边距，默认 `2`。
 * @returns 四个角点坐标；元素为空时返回空数组。
 */
const getBoxPoints = (ele: HTMLElement | null, padding = 2): Point2D[] => {
    if (!ele) {
        return [];
    }
    const rect = ele.getBoundingClientRect();
    return [
        [rect.left - padding, rect.top - padding],
        [rect.right + padding, rect.top - padding],
        [rect.right + padding, rect.bottom + padding],
        [rect.left - padding, rect.bottom + padding],
    ];
};

/**
 * 使用 Andrew 单调链算法计算点集的二维凸包顶点序列。
 *
 * 会自动按坐标排序并去重，确保 `eleRef` 与 `popperRef` 重合时也能产出合法凸包。
 *
 * @param points 输入二维点集。
 * @returns 按环绕顺序排列的凸包顶点数组；去重后不足 3 点时直接返回去重点集。
 */
const computeConvexHull = (points: readonly Point2D[]): Point2D[] => {
    const sorted = [...points].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
    const unique: Point2D[] = [];
    for (const pt of sorted) {
        const prev = unique[unique.length - 1];
        if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) {
            unique.push(pt);
        }
    }
    if (unique.length < 3) {
        return unique;
    }

    const lower: Point2D[] = [];
    for (const pt of unique) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pt) <= 0) {
            lower.pop();
        }
        lower.push(pt);
    }

    const upper: Point2D[] = [];
    for (let i = unique.length - 1; i >= 0; i -= 1) {
        const pt = unique[i];
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pt) <= 0) {
            upper.pop();
        }
        upper.push(pt);
    }

    lower.pop();
    upper.pop();
    return [...lower, ...upper];
};

/**
 * 判断点是否位于给定凸多边形内部或边界上。
 *
 * @param point 待检测点 `[x, y]`。
 * @param hull 由 `computeConvexHull` 产出的同向凸包顶点序列。
 * @returns 点在凸包内或边界上返回 `true`，否则或顶点不足 3 个时返回 `false`。
 */
const isPointInConvexPolygon = (point: Point2D, hull: readonly Point2D[]): boolean => {
    if (hull.length < 3) {
        return false;
    }
    for (let i = 0; i < hull.length; i += 1) {
        const a = hull[i];
        const b = hull[(i + 1) % hull.length];
        if (cross(a, b, point) < 0) {
            return false;
        }
    }
    return true;
};
/**
 * 渲染单个字幕原文词，并使用 lemma 判断生词高亮；词典查询仍传递原文。
 * @param props 字幕词原文、lemma 及交互状态。
 */
const Word = ({word, original, lemma, pop, requestPop, show, alwaysDark, classNames}: WordParam) => {
    const pause = usePlayer((s) => s.pause);
    const vocabularyStore = useVocabulary();
    const { t } = useTranslation('common');
    const [hovered, setHovered] = useState(false);
    const [playLoading, setPlayLoading] = useState(false);
    const [isRefreshing, setIsRefreshing] = useState(false);
    // 收藏状态：idle 未收藏；saving 提交中；saved 已加入收藏
    const [favoriteState, setFavoriteState] = useState<'idle' | 'saving' | 'saved'>('idle');
    const [referenceElement, setReferenceElement] = useState<HTMLSpanElement | null>(null);

    const theme = useTransLineTheme();

    // 检查是否是词汇单词
    const cleanWord = (lemma ?? word).toLowerCase().trim();
    const isVocabularyWord = cleanWord && vocabularyStore.isVocabularyWord(cleanWord);

    const hoverBg = classNames?.hover ?? (alwaysDark ? 'hover:bg-neutral-600' : theme.word.hoverBgClass);
    const vocabCls = isVocabularyWord ? (classNames?.vocab ?? theme.word.vocabHighlightClass) : undefined;
    const dictionaryEntry = useDictionaryStream((state) => state.getActiveEntry(original));

    const shouldFetch = hovered;

    const {
        data: dictionaryResponse,
        isLoading: isWordLoading,
        mutate
    } = useSWR(
        shouldFetch ? ['ai-trans/word', original] : null,
        async ([_apiName, wordParam]) => {
            const targetWord = wordParam as string;
            const requestId = createDictionaryRequestId(targetWord);
            useDictionaryStream.getState().startRequest(targetWord, requestId);

            try {
                const result = await playerApi.translateWord({
                    word: targetWord,
                    forceRefresh: false,
                    requestId
                });

                const isOpenAIDictionary = !!result && typeof result === 'object' && 'definitions' in result;
                useDictionaryStream.getState().setFinalResult(
                    targetWord,
                    requestId,
                    isOpenAIDictionary ? result as OpenAIDictionaryResult : null
                );

                return result;
            } catch (error) {
                useDictionaryStream.getState().setFinalResult(targetWord, requestId, null);
                throw error;
            }
        }
    );

    const handleRefresh = async () => {
        setIsRefreshing(true);
        const requestId = createDictionaryRequestId(original);
        useDictionaryStream.getState().startRequest(original, requestId);

        try {
            const newData = await playerApi.translateWord({
                word: original,
                forceRefresh: true,
                requestId
            });

            const isOpenAIDictionary = !!newData && typeof newData === 'object' && 'definitions' in newData;
            useDictionaryStream.getState().setFinalResult(
                original,
                requestId,
                isOpenAIDictionary ? newData as OpenAIDictionaryResult : null
            );

            mutate(newData, { revalidate: false });
        } catch (error) {
            logger.error('failed to refresh dictionary result', { error: error instanceof Error ? error.message : error });
            useDictionaryStream.getState().setFinalResult(original, requestId, null);
        } finally {
            setIsRefreshing(false);
        }
    };

    /**
     * 切换收藏：未收藏时加入词汇工坊，已收藏时从词表移除。
     *
     * 行为说明：
     * - 收藏：传递点击原文与弹窗已查到的释义，由后端还原为原始形态后入库；
     * - 取消收藏：传递点击原文由后端删除，成功后同步移除前端生词高亮词表，
     *   词表版本变化会触发裁切状态自动重检；
     * - 词表中的词（含默认词表）取消收藏即从词表删除，与词汇工坊删除同义。
     */
    const handleFavorite = async () => {
        const favorited = isVocabularyWord || favoriteState === 'saved';
        if (favoriteState === 'saving') {
            return;
        }

        const previousState = favoriteState;
        setFavoriteState('saving');
        try {
            if (favorited) {
                const result = await videoLearningApi.deleteWord(original);
                if (result.success) {
                    const localBase = vocabularyStore.getBaseWord(cleanWord);
                    vocabularyStore.removeVocabularyWords([
                        ...(result.data ? [result.data.word] : []),
                        ...(localBase ? [localBase] : [])
                    ]);
                    setFavoriteState('idle');
                    toast.success(t('wordUnfavorited'));
                } else {
                    setFavoriteState(previousState);
                    toast.error(result.error || t('unfavoriteWordFailed'));
                }
                return;
            }

            const result = await videoLearningApi.favoriteWord(original, buildFavoriteTranslate(dictionaryResponse));
            if (result.success && result.data) {
                vocabularyStore.addVocabularyWords([result.data.word]);
                setFavoriteState('saved');
                toast.success(result.data.alreadyExists ? t('wordAlreadyFavorited') : t('wordFavorited'));
            } else {
                setFavoriteState('idle');
                toast.error(result.error || t('favoriteWordFailed'));
            }
        } catch (error) {
            logger.error('failed to toggle favorite word', { error: error instanceof Error ? error.message : error });
            setFavoriteState(previousState);
            toast.error(favorited ? t('unfavoriteWordFailed') : t('favoriteWordFailed'));
        }
    };

    const eleRef = useRef<HTMLSpanElement | null>(null);
    const popperRef = useRef<HTMLDivElement | null>(null);
    const resquested = useRef(false);

    /**
     * 判断当前是否存在与该单词相关的有效选区。
     *
     * 说明：
     * - 拖拽复制完成后会产生非折叠选区，此时不应触发发音。
     * - 双击被拦截后，正常单击不会留下选区，因此不影响点按发音。
     */
    const hasMeaningfulSelection = (target: HTMLElement): boolean => {
        const selection = window.getSelection();
        if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
            return false;
        }

        return selection.containsNode(target, true);
    };

    useEffect(() => {
        // 如果鼠标移出了凸多边形，就关闭
        let timeout: NodeJS.Timeout;
        const mouseEvent = (e: MouseEvent) => {
            if (!eleRef?.current) {
                return;
            }
            const hull = computeConvexHull([
                ...getBoxPoints(eleRef.current),
                ...getBoxPoints(popperRef.current ?? eleRef.current),
            ]);
            const inside = isPointInConvexPolygon([e.clientX, e.clientY], hull);
            clearTimeout(timeout);
            if (!inside) {
                setHovered(false);
                return;
            }
            timeout = setTimeout(() => {
                if (!resquested.current) {
                    resquested.current = true;
                    requestPop();
                }
            }, 50);
        };
        if (hovered) {
            document.addEventListener('mousemove', mouseEvent);
        } else {
            resquested.current = false;
        }
        return () => {
            document.removeEventListener('mousemove', mouseEvent);
            clearTimeout(timeout);
        };
    }, [hovered, requestPop]);

    /**
     * 单击单词时播放发音；若用户刚通过拖拽产生选区，则跳过播放。
     *
     * 发音链路：本地 sherpa TTS 优先，不可用时回退浏览器语音。
     */
    const playWordAudio = async () => {
        if (playLoading) return;

        setPlayLoading(true);
        try {
            const ttsUrl = await getTtsUrl(word);
            if (ttsUrl) {
                await playAudioUrl(ttsUrl);
            } else {
                await playWord(word);
            }
        } catch (error) {
            logger.error('failed to play pronunciation', { error: error instanceof Error ? error.message : error });
        } finally {
            setPlayLoading(false);
        }
    };

    /**
     * 单击单词时播放发音；若用户刚通过拖拽产生选区，则跳过播放。
     *
     * 单词点击已被“播放发音”消费，需阻止事件冒泡，
     * 避免再触发父级字幕行的点击行为（如播客模式的“跳转到行首”）。
     */
    const handleWordClick = async (event: React.MouseEvent<HTMLSpanElement>) => {
        event.stopPropagation();
        if (hasMeaningfulSelection(event.currentTarget)) {
            return;
        }
        await playWordAudio();
    };

    const setWordRef = (node: HTMLSpanElement | null) => {
        eleRef.current = node;
        setReferenceElement(node);
    };

    return (
        <span className="inline">
            <span
                ref={setWordRef}
                className="rounded cursor-pointer inline"
                role="button"
                tabIndex={0}
                onFocus={() => {
                    setHovered(true);
                }}
                onMouseOver={() => {
                    setHovered(true);
                    pause();
                }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        void playWordAudio();
                        if (!hovered) {
                            setHovered(true);
                        }
                    }
                }}
                onClick={(e) => {
                    void handleWordClick(e);
                    if (!hovered) {
                        setHovered(true);
                    }
                }}
            >
                <span
                    className={cn(
                        'rounded select-text transition-all duration-150',
                        !show && ['text-transparent', Style.word_hover_bg],
                        show && hoverBg,
                        show && vocabCls,
                        hovered && pop && (alwaysDark ? 'bg-neutral-600' : theme.word.popReferenceBgClass),
                        classNames?.word,
                    )}
                >
                    {word}
                </span>
            </span>
            {pop && hovered ? (
                <Eb>
                    <WordPop
                        translation={dictionaryResponse}
                        referenceElement={referenceElement}
                        ref={popperRef}
                        isLoading={isWordLoading || isRefreshing}
                        openaiStreamingData={dictionaryEntry?.data ?? null}
                        isStreaming={!!dictionaryEntry && !dictionaryEntry.isComplete}
                        onRefresh={handleRefresh}
                        onFavorite={handleFavorite}
                        isFavorited={isVocabularyWord || favoriteState === 'saved'}
                        isFavoriting={favoriteState === 'saving'}
                    />
                </Eb>
            ) : null}
        </span>
    );
};

export default Word;

Word.defaultProps = {
    alwaysDark: false,
}
