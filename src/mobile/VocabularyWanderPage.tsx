import React from 'react';
import { useParams } from 'react-router-dom';
import {
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    Eye,
    EyeOff,
    Gauge,
    Loader2,
    Menu,
    Play,
    RefreshCw,
    Repeat,
    Repeat1,
    RotateCcw,
    Shuffle,
    Undo2,
} from 'lucide-react';
import type {
    MobileVocabularyClipLine,
    MobileWanderWordItem,
    MobileWordClipsDetail,
} from '@/common/contracts/mobile-web';
import { mobileApi } from './api';
import DictionaryBar from './DictionaryBar';
import { t, tokenizeSubtitle } from './lib';
import MobileDrawer from './MobileDrawer';
import type { DictionaryState } from './useWatchPlayer';

/** 漫游页跳句预卷提前量（秒），与 Android 端保持一致。 */
const WANDER_PREROLL_SEC = 0.08;

/** 历史栈最大深度。 */
const MAX_WORD_HISTORY = 30;

/** 词汇漫游撤销提示条状态。 */
interface WanderToastState {
    /** 提示文案。 */
    message: string;
    /** 可撤销的目标单词；为空时不显示撤销按钮。 */
    undoWord?: string;
    /** 撤销后恢复的片段索引。 */
    undoClipIndex?: number;
    /** 撤销后恢复的片段数。 */
    undoClipCount?: number;
}

/**
 * 洗牌算法，用于在单次漫游会话中不重复地随机抽取单词。
 *
 * @param list 待洗牌单词列表。
 * @returns 新的随机排列数组。
 */
const shuffleWords = (list: string[]): string[] => {
    const arr = [...list];
    for (let i = arr.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
};

/**
 * 计算片段中目标主句的索引：优先取 `isClip === true` 的核心句，兜底取中间句。
 *
 * @param lines 片段上下文双语字幕列表。
 * @returns 主句索引（列表为空时返回 0）。
 */
const resolveMainSentenceIndex = (lines: MobileVocabularyClipLine[]): number => {
    if (lines.length === 0) {
        return 0;
    }
    const found = lines.findIndex((line) => line.isClip);
    return found >= 0 ? found : Math.floor(lines.length / 2);
};

/**
 * 按播放时间（秒）匹配当前所处字幕行索引。
 *
 * @param lines 字幕行列表。
 * @param posSec 当前播放时间（秒）。
 * @returns 命中的字幕行索引；未命中返回 -1。
 */
const resolveLineIndexAtTime = (lines: MobileVocabularyClipLine[], posSec: number): number => {
    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (posSec >= line.start - 0.05 && posSec <= line.end + 0.08) {
            return i;
        }
    }
    for (let i = lines.length - 1; i >= 0; i -= 1) {
        if (posSec >= lines[i].start) {
            return i;
        }
    }
    return lines.length > 0 ? 0 : -1;
};

/**
 * 手机网页版词汇漫游页，布局与交互对齐 Android 端 `VocabularyWanderScreen`：
 * - 极简无边框舞台，单词头卡置顶，宽屏/横屏（>= 700px）自动切换左右双栏；
 * - 切换到新词或新片段时自动从目标主句开播并开启**单句循环**；点击非主句上下文切入**整段循环**；
 * - 支持盲听隐藏释义与中文、0.75x/1.0x 倍速切换、目标词高亮与点词查词、上一个词回退、二次点击确认「已熟悉」与撤销。
 */
const VocabularyWanderPage = () => {
    const { word: routeWord } = useParams<{ word?: string }>();
    const [drawerOpen, setDrawerOpen] = React.useState(false);

    const [allWords, setAllWords] = React.useState<MobileWanderWordItem[]>([]);
    const [detail, setDetail] = React.useState<MobileWordClipsDetail | null>(null);
    const [clipIndex, setClipIndex] = React.useState(0);
    const [activeLineIndex, setActiveLineIndex] = React.useState(0);
    const [singleSentenceLoop, setSingleSentenceLoop] = React.useState(true);
    const [playbackSpeed, setPlaybackSpeed] = React.useState<number>(1.0);

    const [loading, setLoading] = React.useState(true);
    const [switchingWord, setSwitchingWord] = React.useState(false);
    const [markingMastered, setMarkingMastered] = React.useState(false);
    const [confirmMastered, setConfirmMastered] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);

    const [isPlaying, setIsPlaying] = React.useState(false);
    const [currentPosSec, setCurrentPosSec] = React.useState(0);
    const [durationSec, setDurationSec] = React.useState(0);

    const [hideChinese, setHideChinese] = React.useState(false);
    const [peekChinese, setPeekChinese] = React.useState(false);
    const [canGoPrevWord, setCanGoPrevWord] = React.useState(false);
    const [toast, setToast] = React.useState<WanderToastState | null>(null);

    const [dict, setDict] = React.useState<DictionaryState | null>(null);

    const bagRef = React.useRef<string[]>([]);
    const historyRef = React.useRef<Array<{ word: string; clipIndex: number }>>([]);
    const detailRef = React.useRef<MobileWordClipsDetail | null>(null);
    const clipIndexRef = React.useRef(0);
    const activeLineIndexRef = React.useRef(0);
    const singleLoopRef = React.useRef(true);
    const speedRef = React.useRef(1.0);
    const userPausedRef = React.useRef(false);
    const seekTargetRef = React.useRef<number | null>(null);
    const initializedClipKeyRef = React.useRef<string | null>(null);
    const toastTimerRef = React.useRef<number | null>(null);
    const confirmTimerRef = React.useRef<number | null>(null);
    const dictSeqRef = React.useRef(0);

    const videoRef = React.useRef<HTMLVideoElement>(null);
    const dictRef = React.useRef<HTMLDivElement>(null);
    const lineRefs = React.useRef<Array<HTMLDivElement | null>>([]);

    React.useEffect(() => {
        detailRef.current = detail;
    }, [detail]);

    React.useEffect(() => {
        clipIndexRef.current = clipIndex;
    }, [clipIndex]);

    React.useEffect(() => {
        activeLineIndexRef.current = activeLineIndex;
    }, [activeLineIndex]);

    React.useEffect(() => {
        singleLoopRef.current = singleSentenceLoop;
    }, [singleSentenceLoop]);

    React.useEffect(() => {
        speedRef.current = playbackSpeed;
        const video = videoRef.current;
        if (video) {
            video.playbackRate = playbackSpeed;
        }
    }, [playbackSpeed]);

    const activeClip = detail?.clips[clipIndex] ?? null;
    const activeClipKey = activeClip?.key ?? null;
    const clipLines = React.useMemo(() => activeClip?.clipContent ?? [], [activeClip]);

    const mainSentenceIndex = React.useMemo(
        () => resolveMainSentenceIndex(clipLines),
        [clipLines],
    );

    const detailWord = detail?.word ?? '';
    const highlightForms = React.useMemo(() => {
        const set = new Set<string>();
        if (detailWord) {
            set.add(detailWord.toLowerCase());
        }
        const matched = activeClip?.vocabulary.find(
            (v) => detailWord && v.word.toLowerCase() === detailWord.toLowerCase(),
        );
        matched?.matchedForms.forEach((form) => {
            const clean = form.trim().toLowerCase();
            if (clean) {
                set.add(clean);
            }
        });
        return set;
    }, [activeClip, detailWord]);

    const showToast = React.useCallback((next: WanderToastState) => {
        setToast(next);
        if (toastTimerRef.current !== null) {
            window.clearTimeout(toastTimerRef.current);
        }
        toastTimerRef.current = window.setTimeout(() => {
            setToast(null);
            toastTimerRef.current = null;
        }, 4200);
    }, []);

    React.useEffect(() => {
        return () => {
            if (toastTimerRef.current !== null) {
                window.clearTimeout(toastTimerRef.current);
            }
            if (confirmTimerRef.current !== null) {
                window.clearTimeout(confirmTimerRef.current);
            }
        };
    }, []);

    // 点击查词卡片外部收起查词面板
    React.useEffect(() => {
        if (!dict) {
            return;
        }
        const handlePointerDown = (event: PointerEvent): void => {
            const target = event.target as HTMLElement | null;
            if (!target) {
                return;
            }
            if (dictRef.current?.contains(target) || target.closest('.wander-word-token')) {
                return;
            }
            setDict(null);
        };
        document.addEventListener('pointerdown', handlePointerDown);
        return () => document.removeEventListener('pointerdown', handlePointerDown);
    }, [dict]);

    const refillBag = React.useCallback((pool: MobileWanderWordItem[], lastWord: string | null) => {
        const shuffled = shuffleWords(pool.map((item) => item.word));
        if (lastWord && shuffled.length > 1 && shuffled[0].toLowerCase() === lastWord.toLowerCase()) {
            const swapIdx = 1 + Math.floor(Math.random() * (shuffled.length - 1));
            [shuffled[0], shuffled[swapIdx]] = [shuffled[swapIdx], shuffled[0]];
        }
        bagRef.current = shuffled;
    }, []);

    /**
     * 切换片段时同步重置为主句单句循环状态，避免在 effect 中同步触发 setState。
     *
     * @param nextLines 目标片段的字幕行列表。
     */
    const resetClipPlaybackState = React.useCallback((nextLines: MobileVocabularyClipLine[]) => {
        const nextMainIdx = resolveMainSentenceIndex(nextLines);
        initializedClipKeyRef.current = null;
        lineRefs.current = [];
        singleLoopRef.current = true;
        activeLineIndexRef.current = nextMainIdx;
        seekTargetRef.current = nextMainIdx;
        setSingleSentenceLoop(true);
        setActiveLineIndex(nextMainIdx);
        setCurrentPosSec(0);
        setDurationSec(0);
    }, []);

    const loadWordDetail = React.useCallback(async (
        word: string,
        preferredClipIndex: number | null,
        recordHistory: boolean,
        initialLoad = false,
    ): Promise<void> => {
        const prevDetail = detailRef.current;
        const prevClipIdx = clipIndexRef.current;
        if (recordHistory && prevDetail && prevDetail.word.toLowerCase() !== word.toLowerCase()) {
            historyRef.current.push({ word: prevDetail.word, clipIndex: prevClipIdx });
            if (historyRef.current.length > MAX_WORD_HISTORY) {
                historyRef.current.shift();
            }
            setCanGoPrevWord(historyRef.current.length > 0);
        }

        if (initialLoad) {
            setLoading(true);
        } else {
            setSwitchingWord(true);
        }
        setError(null);
        setConfirmMastered(false);

        try {
            const res = await mobileApi.getWordClips(word);
            const nextClipIdx = res.clips.length === 0
                ? 0
                : preferredClipIndex !== null
                    ? Math.max(0, Math.min(res.clips.length - 1, preferredClipIndex))
                    : Math.floor(Math.random() * res.clips.length);
            setDetail(res);
            setPeekChinese(false);
            setClipIndex(nextClipIdx);
            resetClipPlaybackState(res.clips[nextClipIdx]?.clipContent ?? []);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('加载词汇片段失败', 'Failed to load clips'));
        } finally {
            setLoading(false);
            setSwitchingWord(false);
        }
    }, [resetClipPlaybackState]);

    const pickNextWord = React.useCallback(async (
        pool: MobileWanderWordItem[],
        initialLoad = false,
    ): Promise<void> => {
        if (pool.length === 0) {
            setDetail(null);
            setLoading(false);
            return;
        }
        const validSet = new Set(pool.map((item) => item.word.toLowerCase()));
        bagRef.current = bagRef.current.filter((w) => validSet.has(w.toLowerCase()));
        if (bagRef.current.length === 0) {
            refillBag(pool, detailRef.current?.word ?? null);
        }
        const nextWord = bagRef.current.shift();
        if (!nextWord) {
            setDetail(null);
            setLoading(false);
            return;
        }
        await loadWordDetail(nextWord, null, !initialLoad, initialLoad);
    }, [loadWordDetail, refillBag]);

    const reloadAll = React.useCallback(async (preferredWord?: string | null): Promise<void> => {
        setLoading(true);
        setError(null);
        historyRef.current = [];
        setCanGoPrevWord(false);
        try {
            const list = await mobileApi.listWanderWords();
            setAllWords(list);
            bagRef.current = [];
            const target = preferredWord?.trim() || null;
            if (target) {
                await loadWordDetail(target, null, false, true);
            } else if (list.length > 0) {
                await pickNextWord(list, true);
            } else {
                setDetail(null);
                setLoading(false);
            }
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('无法加载词汇列表', 'Failed to load words'));
            setLoading(false);
        }
    }, [loadWordDetail, pickNextWord]);

    React.useEffect(() => {
        document.title = `${t('词汇漫游', 'Vocabulary wander')} · DashPlayer`;
        let cancelled = false;
        const decoded = routeWord ? decodeURIComponent(routeWord).trim() : '';

        mobileApi.listWanderWords()
            .then(async (list) => {
                if (cancelled) {
                    return;
                }
                setAllWords(list);
                bagRef.current = [];
                historyRef.current = [];
                setCanGoPrevWord(false);

                const targetWord = decoded || (() => {
                    if (list.length === 0) {
                        return '';
                    }
                    refillBag(list, null);
                    return bagRef.current.shift() ?? '';
                })();

                if (!targetWord) {
                    setDetail(null);
                    setLoading(false);
                    return;
                }
                const res = await mobileApi.getWordClips(targetWord);
                if (cancelled) {
                    return;
                }
                const nextClipIdx = res.clips.length === 0
                    ? 0
                    : Math.floor(Math.random() * res.clips.length);
                setDetail(res);
                setPeekChinese(false);
                setClipIndex(nextClipIdx);
                resetClipPlaybackState(res.clips[nextClipIdx]?.clipContent ?? []);
                setError(null);
                setLoading(false);
            })
            .catch((err: unknown) => {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : t('无法加载词汇列表', 'Failed to load words'));
                    setLoading(false);
                }
            });

        return () => {
            cancelled = true;
        };
    }, [refillBag, resetClipPlaybackState, routeWord]);

    /**
     * 滚动字幕区使目标句居中可见。
     */
    const scrollToLine = React.useCallback((idx: number, smooth: boolean) => {
        const el = lineRefs.current[idx];
        if (!el) {
            return;
        }
        el.scrollIntoView({
            behavior: smooth ? 'smooth' : 'auto',
            block: 'nearest',
        });
    }, []);

    /**
     * 跳转到指定字幕句并按需自动播放。
     *
     * @param lineIdx 目标字幕索引。
     * @param autoPlay 是否自动起播。
     */
    const seekToClipLine = React.useCallback((lineIdx: number, autoPlay: boolean) => {
        if (lineIdx < 0 || lineIdx >= clipLines.length) {
            return;
        }
        const target = clipLines[lineIdx];
        seekTargetRef.current = lineIdx;
        activeLineIndexRef.current = lineIdx;
        setActiveLineIndex(lineIdx);
        const startSec = Math.max(0, target.start - WANDER_PREROLL_SEC);
        setCurrentPosSec(startSec);

        const video = videoRef.current;
        if (video) {
            video.playbackRate = speedRef.current;
            video.currentTime = startSec;
            if (autoPlay) {
                userPausedRef.current = false;
                void video.play().catch(() => {});
            }
        }
        scrollToLine(lineIdx, true);
    }, [clipLines, scrollToLine]);

    /**
     * 当新片段视频元数据就绪时，自动定位到目标主句并按需开播。
     */
    const applyInitialMainSentenceSeek = React.useCallback(() => {
        if (!activeClipKey || initializedClipKeyRef.current === activeClipKey) {
            return;
        }
        const video = videoRef.current;
        if (!video) {
            return;
        }
        initializedClipKeyRef.current = activeClipKey;
        if (Number.isFinite(video.duration) && video.duration > 0) {
            setDurationSec(video.duration);
        }
        video.playbackRate = speedRef.current;

        const targetLine = clipLines[mainSentenceIndex];
        if (targetLine) {
            const startSec = Math.max(0, targetLine.start - WANDER_PREROLL_SEC);
            seekTargetRef.current = mainSentenceIndex;
            video.currentTime = startSec;
            setCurrentPosSec(startSec);
            scrollToLine(mainSentenceIndex, false);
        }
        if (!userPausedRef.current) {
            void video.play().catch(() => {});
        }
    }, [activeClipKey, clipLines, mainSentenceIndex, scrollToLine]);

    // 若新片段视频已在浏览器缓存中就绪，挂载后立即定位主句开播
    React.useEffect(() => {
        const video = videoRef.current;
        if (video && video.readyState >= 1) {
            applyInitialMainSentenceSeek();
        }
    }, [activeClipKey, applyInitialMainSentenceSeek]);

    // 50ms 精确定时器驱动单句循环边界检测与整段高亮跟踪（对齐 Android delay(50L)）
    React.useEffect(() => {
        if (!activeClipKey || clipLines.length === 0) {
            return;
        }
        const timer = window.setInterval(() => {
            const video = videoRef.current;
            if (!video) {
                return;
            }
            if (Number.isFinite(video.duration) && video.duration > 0) {
                setDurationSec(video.duration);
            }
            const posSec = video.currentTime;
            setCurrentPosSec(posSec);

            if (singleLoopRef.current) {
                const loopIdx = Math.max(0, Math.min(clipLines.length - 1, activeLineIndexRef.current));
                const loopLine = clipLines[loopIdx];
                if (!loopLine) {
                    return;
                }
                if (seekTargetRef.current !== null && posSec >= loopLine.start) {
                    seekTargetRef.current = null;
                }
                if (!video.paused && seekTargetRef.current === null && posSec >= loopLine.end - 0.05) {
                    seekTargetRef.current = loopIdx;
                    video.currentTime = Math.max(0, loopLine.start - WANDER_PREROLL_SEC);
                }
            } else {
                const guardIdx = seekTargetRef.current;
                if (guardIdx !== null && guardIdx >= 0 && guardIdx < clipLines.length) {
                    const guardLine = clipLines[guardIdx];
                    if (posSec >= guardLine.start - 0.05 && posSec <= guardLine.end + 0.08) {
                        seekTargetRef.current = null;
                    } else {
                        return;
                    }
                }
                const resolvedIdx = resolveLineIndexAtTime(clipLines, posSec);
                if (resolvedIdx >= 0 && resolvedIdx !== activeLineIndexRef.current) {
                    activeLineIndexRef.current = resolvedIdx;
                    setActiveLineIndex(resolvedIdx);
                    scrollToLine(resolvedIdx, true);
                }
            }
        }, 50);
        return () => window.clearInterval(timer);
    }, [activeClipKey, clipLines, scrollToLine]);

    const handleVideoEnded = (): void => {
        if (clipLines.length === 0 || userPausedRef.current) {
            return;
        }
        const loopIdx = singleLoopRef.current
            ? Math.max(0, Math.min(clipLines.length - 1, activeLineIndexRef.current))
            : 0;
        seekToClipLine(loopIdx, true);
    };

    const handleTogglePlay = (): void => {
        const video = videoRef.current;
        if (!video) {
            return;
        }
        if (video.paused) {
            userPausedRef.current = false;
            void video.play().catch(() => {});
        } else {
            userPausedRef.current = true;
            video.pause();
        }
    };

    const handlePickLine = (idx: number): void => {
        if (idx < 0 || idx >= clipLines.length) {
            return;
        }
        const nextSingle = idx === mainSentenceIndex;
        setSingleSentenceLoop(nextSingle);
        singleLoopRef.current = nextSingle;
        seekToClipLine(idx, true);
    };

    const handleToggleLoopMode = (): void => {
        if (clipLines.length === 0) {
            return;
        }
        if (singleSentenceLoop) {
            setSingleSentenceLoop(false);
            singleLoopRef.current = false;
            const video = videoRef.current;
            if (video && video.paused) {
                userPausedRef.current = false;
                void video.play().catch(() => {});
            }
        } else {
            setSingleSentenceLoop(true);
            singleLoopRef.current = true;
            seekToClipLine(mainSentenceIndex, true);
        }
    };

    const handleReplayLine = (): void => {
        if (clipLines.length === 0) {
            return;
        }
        const target = Math.max(0, Math.min(clipLines.length - 1, activeLineIndex));
        seekToClipLine(target, true);
    };

    const handlePrevWord = (): void => {
        if (historyRef.current.length === 0 || switchingWord) {
            return;
        }
        const prev = historyRef.current.pop();
        setCanGoPrevWord(historyRef.current.length > 0);
        if (prev) {
            void loadWordDetail(prev.word, prev.clipIndex, false);
        }
    };

    const handleNextWord = (): void => {
        if (switchingWord) {
            return;
        }
        void pickNextWord(allWords, false);
    };

    const handleUndoMastered = async (
        targetWord: string,
        prevClipIdx: number,
        prevClipCount: number,
    ): Promise<void> => {
        setToast(null);
        try {
            await mobileApi.setWordMastered(targetWord, false);
            setAllWords((prev) => {
                if (prev.some((w) => w.word.toLowerCase() === targetWord.toLowerCase())) {
                    return prev;
                }
                return [...prev, { word: targetWord, clipCount: prevClipCount }];
            });
            await loadWordDetail(targetWord, prevClipIdx, false);
        } catch (err: unknown) {
            showToast({ message: err instanceof Error ? err.message : t('撤销失败', 'Undo failed') });
        }
    };

    const markCurrentWordMastered = async (): Promise<void> => {
        if (!detail || markingMastered || switchingWord) {
            return;
        }
        const targetWord = detail.word;
        const prevClipIdx = clipIndex;
        const prevClipCount = detail.clips.length;
        setMarkingMastered(true);

        try {
            await mobileApi.setWordMastered(targetWord, true);
            const remaining = allWords.filter((item) => item.word.toLowerCase() !== targetWord.toLowerCase());
            setAllWords(remaining);
            bagRef.current = bagRef.current.filter((w) => w.toLowerCase() !== targetWord.toLowerCase());
            historyRef.current = historyRef.current.filter((h) => h.word.toLowerCase() !== targetWord.toLowerCase());
            setCanGoPrevWord(historyRef.current.length > 0);

            if (remaining.length > 0) {
                await pickNextWord(remaining, false);
            } else {
                setDetail(null);
            }

            showToast({
                message: t(`已标记「${targetWord}」为已熟悉`, `Marked "${targetWord}" as mastered`),
                undoWord: targetWord,
                undoClipIndex: prevClipIdx,
                undoClipCount: prevClipCount,
            });
        } catch (err: unknown) {
            showToast({ message: err instanceof Error ? err.message : t('标记已熟悉失败', 'Failed to mark mastered') });
        } finally {
            setMarkingMastered(false);
        }
    };

    const handleMasteredClick = (): void => {
        if (markingMastered || switchingWord) {
            return;
        }
        if (!confirmMastered) {
            setConfirmMastered(true);
            if (confirmTimerRef.current !== null) {
                window.clearTimeout(confirmTimerRef.current);
            }
            confirmTimerRef.current = window.setTimeout(() => {
                setConfirmMastered(false);
                confirmTimerRef.current = null;
            }, 3000);
        } else {
            if (confirmTimerRef.current !== null) {
                window.clearTimeout(confirmTimerRef.current);
                confirmTimerRef.current = null;
            }
            setConfirmMastered(false);
            void markCurrentWordMastered();
        }
    };

    const openDictionary = (word: string): void => {
        const clean = word.trim();
        if (!clean) {
            return;
        }
        const seq = dictSeqRef.current + 1;
        dictSeqRef.current = seq;
        setDict({ word: clean, loading: true, data: null, error: null });
        void mobileApi.lookupWord(clean)
            .then((data) => {
                if (dictSeqRef.current === seq) {
                    setDict({ word: clean, loading: false, data, error: null });
                }
            })
            .catch((err: unknown) => {
                if (dictSeqRef.current === seq) {
                    setDict({
                        word: clean,
                        loading: false,
                        data: null,
                        error: err instanceof Error ? err.message : t('查词失败', 'Lookup failed'),
                    });
                }
            });
    };

    const loopProgress = React.useMemo(() => {
        if (singleSentenceLoop && activeLineIndex >= 0 && activeLineIndex < clipLines.length) {
            const line = clipLines[activeLineIndex];
            const span = Math.max(0.2, line.end - line.start);
            return Math.max(0, Math.min(1, (currentPosSec - line.start) / span));
        }
        if (durationSec > 0) {
            return Math.max(0, Math.min(1, currentPosSec / durationSec));
        }
        return 0;
    }, [activeLineIndex, clipLines, currentPosSec, durationSec, singleSentenceLoop]);

    const phonetic = detail?.definition?.phonetic?.trim() ?? '';
    const summaryText = React.useMemo(() => {
        const defs = detail?.definition?.definitions ?? [];
        return defs
            .slice(0, 2)
            .map((def) => (def.partOfSpeech ? `${def.partOfSpeech} ${def.meaning}` : def.meaning))
            .join('；');
    }, [detail]);

    const effectiveHideChinese = hideChinese && !peekChinese;

    return (
        <div className="view wander-view">
            <header className="wander-topbar">
                <div className="wander-topbar-left">
                    <button
                        type="button"
                        className="dl-icon-btn"
                        aria-label={t('打开菜单', 'Open menu')}
                        onClick={() => setDrawerOpen(true)}
                    >
                        <Menu size={21} />
                    </button>
                    <h1 className="wander-page-title">{t('词汇漫游', 'Vocabulary wander')}</h1>
                </div>

                <div className="wander-topbar-right">
                    <button
                        type="button"
                        className={`wander-blind-pill${hideChinese ? ' active' : ''}`}
                        onClick={() => {
                            setHideChinese((prev) => !prev);
                            setPeekChinese(false);
                        }}
                    >
                        {hideChinese ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
                        <span>{t('盲听', 'Blind')}</span>
                    </button>
                    <button
                        type="button"
                        className="dl-icon-btn"
                        aria-label={t('刷新词库', 'Refresh words')}
                        onClick={() => void reloadAll()}
                    >
                        <RefreshCw size={18} />
                    </button>
                </div>
            </header>

            {loading && !detail ? (
                <div className="state">
                    <Loader2 size={24} className="dl-spin" />
                </div>
            ) : error && !detail ? (
                <div className="state">
                    <div className="state-title">{t('加载失败', 'Failed to load')}</div>
                    <div className="state-text">{error}</div>
                    <button type="button" className="dl-primary-btn" onClick={() => void reloadAll()}>
                        {t('重试', 'Retry')}
                    </button>
                </div>
            ) : allWords.length === 0 && !detail ? (
                <div className="state">
                    <div className="state-title">{t('暂无待学习的漫游词汇', 'No clips to wander')}</div>
                    <div className="state-text">
                        {t(
                            '可在桌面端词汇工坊为生词生成视频片段，即可在这里随机刷词。',
                            'Generate vocabulary clips in desktop DashPlayer first, then review them here.',
                        )}
                    </div>
                </div>
            ) : detail ? (
                <div className="wander-content">
                    {/* 极简无边框单词头卡：左词+音标+精简释义，右二次确认「已熟悉」 */}
                    <div className="wander-word-header">
                        <div className="wander-word-info">
                            <div className="wander-word-title-row">
                                <span className="wander-word">{detail.word}</span>
                                {phonetic && (
                                    <span className="wander-phonetic">
                                        {`/${phonetic.replace(/^\/+|\/+$/g, '')}/`}
                                    </span>
                                )}
                            </div>
                            {hideChinese && !peekChinese ? (
                                <button
                                    type="button"
                                    className="wander-peek-pill"
                                    onClick={() => setPeekChinese(true)}
                                >
                                    <Eye size={13} aria-hidden />
                                    <span>{t('盲听中 · 轻点偷看释义', 'Tap to peek meaning')}</span>
                                </button>
                            ) : summaryText ? (
                                hideChinese ? (
                                    <button
                                        type="button"
                                        className="wander-summary clickable"
                                        onClick={() => setPeekChinese(false)}
                                    >
                                        {summaryText}
                                    </button>
                                ) : (
                                    <div className="wander-summary">{summaryText}</div>
                                )
                            ) : null}
                        </div>

                        <button
                            type="button"
                            className={`wander-master-pill${confirmMastered ? ' confirm' : ''}`}
                            disabled={markingMastered}
                            onClick={handleMasteredClick}
                        >
                            {markingMastered ? (
                                <Loader2 size={15} className="dl-spin" aria-hidden />
                            ) : (
                                <CheckCircle2 size={16} aria-hidden />
                            )}
                            <span>
                                {confirmMastered ? t('再次点击确认', 'Tap to confirm') : t('已熟悉', 'Mastered')}
                            </span>
                        </button>
                    </div>

                    {/* 主舞台：竖屏上下排，宽屏/横屏（>= 700px）自动切左右双栏 */}
                    <div className="wander-stage">
                        <div className="wander-video-col">
                            {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
                            <div
                                className="wander-video-card"
                                onClick={activeClip ? handleTogglePlay : undefined}
                            >
                                {!activeClip ? (
                                    <div className="wander-video-empty">
                                        {t('该词暂无可播放片段', 'No playable clip for this word')}
                                    </div>
                                ) : (
                                    <>
                                        {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                                        <video
                                            key={activeClip.key}
                                            ref={videoRef}
                                            className="wander-video"
                                            playsInline
                                            preload="auto"
                                            src={activeClip.streamUrl}
                                            onLoadedMetadata={applyInitialMainSentenceSeek}
                                            onPlay={() => setIsPlaying(true)}
                                            onPause={() => setIsPlaying(false)}
                                            onEnded={handleVideoEnded}
                                        />
                                        {!isPlaying && (
                                            <div className="wander-play-overlay" aria-hidden="true">
                                                <Play size={28} fill="currentColor" />
                                            </div>
                                        )}
                                        <div className="wander-progress-track">
                                            <div
                                                className="wander-progress-fill"
                                                style={{ width: `${loopProgress * 100}%` }}
                                            />
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>

                        <section className="wander-sub-section">
                            <div className="wander-sub-toolbar">
                                <button
                                    type="button"
                                    className={`wander-mode-pill${singleSentenceLoop ? ' active' : ''}`}
                                    onClick={handleToggleLoopMode}
                                >
                                    {singleSentenceLoop ? <Repeat1 size={14} aria-hidden /> : <Repeat size={14} aria-hidden />}
                                    <span>{singleSentenceLoop ? t('单句循环', 'Loop line') : t('整段循环', 'Loop clip')}</span>
                                </button>
                                <button
                                    type="button"
                                    className={`wander-mode-pill${playbackSpeed !== 1.0 ? ' active' : ''}`}
                                    onClick={() => setPlaybackSpeed((prev) => (prev === 1.0 ? 0.75 : 1.0))}
                                >
                                    <Gauge size={14} aria-hidden />
                                    <span>{`${playbackSpeed}x`}</span>
                                </button>
                            </div>

                            {clipLines.length === 0 ? (
                                <div className="wander-sub-empty">
                                    {t('该片段暂无字幕上下文', 'No subtitles in this clip')}
                                </div>
                            ) : (
                                <div className="wander-sub-list">
                                    {clipLines.map((line, idx) => {
                                        const isTarget = line.isClip || idx === mainSentenceIndex;
                                        const isActive = idx === activeLineIndex;
                                        const tokens = tokenizeSubtitle(line.en);
                                        return (
                                            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
                                            <div
                                                key={line.index}
                                                ref={(el) => {
                                                    lineRefs.current[idx] = el;
                                                }}
                                                className={`wander-sub-row${isTarget ? ' target' : ''}${isActive ? ' active' : ''}`}
                                                onClick={() => handlePickLine(idx)}
                                            >
                                                {line.en && (
                                                    <div className="wander-sub-en">
                                                        {tokens.map((token, tokenIdx) => {
                                                            if (token.type !== 'word') {
                                                                return <React.Fragment key={tokenIdx}>{token.value}</React.Fragment>;
                                                            }
                                                            const isHighlighted = highlightForms.has(token.value.toLowerCase());
                                                            if (isActive) {
                                                                return (
                                                                    <button
                                                                        key={tokenIdx}
                                                                        type="button"
                                                                        className={`wander-word-token${isHighlighted ? ' hit' : ''}`}
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            openDictionary(token.value);
                                                                        }}
                                                                    >
                                                                        {token.value}
                                                                    </button>
                                                                );
                                                            }
                                                            return (
                                                                <span
                                                                    key={tokenIdx}
                                                                    className={isHighlighted ? 'wander-word-hit' : undefined}
                                                                >
                                                                    {token.value}
                                                                </span>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                                {!effectiveHideChinese && line.zh && (
                                                    <div className="wander-sub-zh">{line.zh}</div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </section>
                    </div>

                    {/* 底部轻盈居中悬浮胶囊栏：上一个词 · < 1/N > · 重播当前句 · 换一个词 */}
                    <div className="wander-bottom-wrap">
                        <div className="wander-bottom-bar">
                            <div className="wander-bottom-left">
                                <button
                                    type="button"
                                    className="wander-bar-icon-btn"
                                    disabled={!canGoPrevWord || switchingWord}
                                    aria-label={t('上一个词', 'Previous word')}
                                    onClick={handlePrevWord}
                                >
                                    <Undo2 size={19} />
                                </button>

                                {detail.clips.length > 1 && (
                                    <div className="wander-clip-pager">
                                        <button
                                            type="button"
                                            className="wander-bar-icon-btn small"
                                            disabled={clipIndex <= 0}
                                            aria-label={t('上一个片段', 'Previous clip')}
                                            onClick={() => {
                                                const nextIdx = Math.max(0, clipIndex - 1);
                                                setClipIndex(nextIdx);
                                                resetClipPlaybackState(detail.clips[nextIdx]?.clipContent ?? []);
                                            }}
                                        >
                                            <ChevronLeft size={18} />
                                        </button>
                                        <span className="wander-clip-count">{`${clipIndex + 1} / ${detail.clips.length}`}</span>
                                        <button
                                            type="button"
                                            className="wander-bar-icon-btn small"
                                            disabled={clipIndex >= detail.clips.length - 1}
                                            aria-label={t('下一个片段', 'Next clip')}
                                            onClick={() => {
                                                const nextIdx = Math.min(detail.clips.length - 1, clipIndex + 1);
                                                setClipIndex(nextIdx);
                                                resetClipPlaybackState(detail.clips[nextIdx]?.clipContent ?? []);
                                            }}
                                        >
                                            <ChevronRight size={18} />
                                        </button>
                                    </div>
                                )}

                                <button
                                    type="button"
                                    className="wander-bar-icon-btn"
                                    disabled={clipLines.length === 0}
                                    aria-label={t('重播当前句', 'Replay current sentence')}
                                    onClick={handleReplayLine}
                                >
                                    <RotateCcw size={18} />
                                </button>
                            </div>

                            <button
                                type="button"
                                className="wander-next-btn"
                                disabled={switchingWord || allWords.length === 0}
                                onClick={handleNextWord}
                            >
                                {switchingWord ? (
                                    <Loader2 size={16} className="dl-spin" aria-hidden />
                                ) : (
                                    <Shuffle size={16} aria-hidden />
                                )}
                                <span>{t('换一个词', 'Next word')}</span>
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}

            {toast && (
                <div className="mobile-snackbar" role="status">
                    <span>{toast.message}</span>
                    {toast.undoWord && (
                        <button
                            type="button"
                            className="mobile-snackbar-action"
                            onClick={() => void handleUndoMastered(
                                toast.undoWord!,
                                toast.undoClipIndex ?? 0,
                                toast.undoClipCount ?? 0,
                            )}
                        >
                            {t('撤销', 'Undo')}
                        </button>
                    )}
                </div>
            )}

            <DictionaryBar ref={dictRef} dict={dict} />
            <MobileDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
        </div>
    );
};

export default VocabularyWanderPage;
