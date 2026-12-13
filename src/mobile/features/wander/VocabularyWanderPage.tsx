import React from 'react';
import { useParams } from 'react-router-dom';
import {
    CheckCircle2,
    ChevronDown,
    Clock,
    Layers,
    Loader2,
    Menu,
    MoreHorizontal,
    Play,
    Repeat,
    Repeat1,
    Volume2,
} from 'lucide-react';
import type {
    MobileVocabularyClipLine,
    MobileWanderWordItem,
    MobileWordClipsDetail,
} from '@/common/contracts/mobile-web';
import { mobileApi } from '../../shared/api';
import { useMobileDrawer } from '../../shared/DrawerContext';
import { t, tapFeedback, tokenizeSubtitle } from '../../shared/lib';
import { PageState } from '../../shared/PageState';
import { Snackbar, useSnackbar } from '../../shared/Snackbar';
import SubtitleTender from '../watch/subtitleTender';
import {
    DEFAULT_WANDER_PLAN,
    formatWordSummary,
    getListeningModeLabel,
    LISTENING_MODE_OPTIONS,
    type ListeningMode,
    type WanderPlan,
    WanderSession,
} from './wanderSession';
import WanderWordHeader from './WanderWordHeader';
import WanderSettingsModal from './WanderSettingsModal';

/** 漫游页跳句预卷提前量（秒），与 Android 端保持一致。 */
const WANDER_PREROLL_SEC = 0.08;

/** 历史栈最大深度。 */
const MAX_WORD_HISTORY = 30;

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

/** 相邻词预渲染预览项（用于上下真翻页时的相邻全屏卡片）。 */
interface WanderCardPreview {
    /** 单词详情。 */
    detail: MobileWordClipsDetail;
    /** 选中的片段索引。 */
    clipIndex: number;
}

/**
 * 渲染上下相邻屏的轻量预览卡（与当前屏像素级对齐，保证翻页落位无缝零闪烁）。
 */
const WanderNeighborCard = ({
    preview,
    slot,
    mode,
    highlightNormal,
}: {
    preview: WanderCardPreview | null;
    slot: 'prev' | 'next';
    mode: ListeningMode;
    highlightNormal: boolean;
}) => {
    const blind = mode === 'audio';
    const clip = preview?.detail.clips[preview.clipIndex] ?? null;
    const lines = clip?.clipContent ?? [];
    const mainIdx = resolveMainSentenceIndex(lines);
    const mainLine = lines[mainIdx] ?? null;
    const summary = preview && !blind ? formatWordSummary(preview.detail, mode === 'normal') : '';

    return (
        <div className={`wander-neighbor-slide ${slot}`} aria-hidden="true">
            {clip?.thumbnailUrl && (
                <img
                    className="wander-feed-poster"
                    src={clip.thumbnailUrl}
                    alt=""
                    decoding="async"
                />
            )}
            <div className="wander-scrim-top" />
            <div className="wander-scrim-bottom" />

            <div className="wander-float-topbar">
                <div className="wander-float-left">
                    <span className="wander-float-icon-btn">
                        <Menu size={21} />
                    </span>
                    {preview && (
                        blind ? (
                            <span className="wander-topbar-blind-btn">
                                {t('盲听中 · 点此揭晓', 'Blind · Tap to reveal')}
                            </span>
                        ) : (
                            <span className="wander-topbar-word-wrap">
                                <span className="wander-topbar-word">{preview.detail.word}</span>
                                <span className="wander-speak-btn">
                                    <Volume2 size={18} />
                                </span>
                            </span>
                        )
                    )}
                </div>
            </div>

            {preview && (
                <div className="wander-feed-overlay">
                    {!blind && summary && (
                        <div className="wander-summary-bar">
                            <span className="wander-summary-text">{summary}</span>
                        </div>
                    )}
                    {!blind && mainLine && (
                        <div className="wander-feed-slots">
                            {lines[mainIdx - 1] && (
                                <div className="wander-feed-slot">
                                    <div className="wander-feed-en">{lines[mainIdx - 1].en}</div>
                                </div>
                            )}
                            <div className="wander-feed-slot center">
                                <div className="wander-feed-en">{mainLine.en}</div>
                                {highlightNormal && mainLine.zh && (
                                    <div className="wander-feed-zh">{mainLine.zh}</div>
                                )}
                            </div>
                            {lines[mainIdx + 1] && (
                                <div className="wander-feed-slot">
                                    <div className="wander-feed-en">{lines[mainIdx + 1].en}</div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

/**
 * 停止浏览器/WebView 正在播放的语音合成。
 */
const stopSpeech = (): void => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
    }
};

/**
 * 手机网页版词汇漫游页，布局与交互对齐 Android 端最新 `VocabularyWanderScreen`：
 * - 分级盲听（正常 / 隐藏中文 / 纯盲听）、固定高度词头与单词朗读；
 * - 字幕区顶栏左侧 `< 1 / N >` 翻页、右侧固定宽度的单句/整段循环与倍速胶囊；
 * - 支持自动漫游调度（次数/片段数/切换停顿）、本次学习统计与“稍后再看”延后复习；
 * - 底部 4 等宽操作栏：上一个 / 稍后再看 / 已熟悉（二次确认 + 撤销） / 下一个。
 */
const VocabularyWanderPage = () => {
    const { word: routeWord } = useParams<{ word?: string }>();
    const { openDrawer } = useMobileDrawer();
    const { snackbar, show: showSnackbar, dismiss: dismissSnackbar } = useSnackbar(4200);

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
    const [videoReady, setVideoReady] = React.useState(false);
    const [videoError, setVideoError] = React.useState<string | null>(null);
    const [userPaused, setUserPaused] = React.useState(false);
    const [currentPosSec, setCurrentPosSec] = React.useState(0);
    const [durationSec, setDurationSec] = React.useState(0);

    const [mode, setMode] = React.useState<ListeningMode>('normal');
    const [modeMenuOpen, setModeMenuOpen] = React.useState(false);
    const [revealed, setRevealed] = React.useState(false);
    const [plan, setPlan] = React.useState<WanderPlan>(DEFAULT_WANDER_PLAN);
    const [panelOpen, setPanelOpen] = React.useState(false);
    const [visit, setVisit] = React.useState(0);
    const [clipNumber, setClipNumber] = React.useState(1);
    const [iteration, setIteration] = React.useState(1);
    const [waiting, setWaiting] = React.useState(false);
    const [restartToken, setRestartToken] = React.useState(0);
    const [sessionStats, setSessionStats] = React.useState({
        seenCount: 0,
        masteredCount: 0,
        playedCount: 0,
        elapsedMs: 0,
    });

    const [canGoPrevWord, setCanGoPrevWord] = React.useState(false);
    const [pressedSlotIdx, setPressedSlotIdx] = React.useState<number | null>(null);
    const [prevPreview, setPrevPreview] = React.useState<WanderCardPreview | null>(null);
    const [nextPreview, setNextPreview] = React.useState<WanderCardPreview | null>(null);
    const [trackOffsetPx, setTrackOffsetPx] = React.useState(0);
    const [trackAnimating, setTrackAnimating] = React.useState(false);
    const [pagingDirection, setPagingDirection] = React.useState<'next' | 'prev' | null>(null);
    const [delayedSpinnerKey, setDelayedSpinnerKey] = React.useState<string | null>(null);

    const swipeRef = React.useRef<{
        startX: number;
        startY: number;
        startTime: number;
        active: boolean;
        deltaY: number;
    } | null>(null);
    const pageAnimTimerRef = React.useRef<number | null>(null);
    const loadingSpinnerTimerRef = React.useRef<number | null>(null);
    const pagingRef = React.useRef(false);
    const loadedStreamUrlRef = React.useRef<string | null>(null);
    const soughtStreamUrlRef = React.useRef<string | null>(null);
    const pendingTransitionRef = React.useRef<{ streamUrl: string; startSec: number } | null>(null);
    const suppressNextClickRef = React.useRef(false);
    const prefetchedNextRef = React.useRef<{
        word: string;
        detail: MobileWordClipsDetail;
        clipIndex: number;
    } | null>(null);
    const prefetchSeqRef = React.useRef(0);

    const sessionRef = React.useRef<WanderSession>(new WanderSession());
    const playStartedAtRef = React.useRef<number | null>(null);
    const allWordsRef = React.useRef<MobileWanderWordItem[]>([]);
    const bagRef = React.useRef<string[]>([]);
    const historyRef = React.useRef<Array<{ word: string; clipIndex: number; detail: MobileWordClipsDetail }>>([]);
    const detailRef = React.useRef<MobileWordClipsDetail | null>(null);
    const clipIndexRef = React.useRef(0);
    const activeLineIndexRef = React.useRef(0);
    const singleLoopRef = React.useRef(true);
    const speedRef = React.useRef(1.0);
    const userPausedRef = React.useRef(false);
    const planRef = React.useRef<WanderPlan>(DEFAULT_WANDER_PLAN);
    const iterationRef = React.useRef(1);
    const clipNumberRef = React.useRef(1);
    const waitingRef = React.useRef(false);
    const blockedRef = React.useRef(false);
    const seekTargetRef = React.useRef<number | null>(null);
    const initializedVisitClipRef = React.useRef<string | null>(null);
    const cycleHandlingRef = React.useRef(false);
    const autoPauseTimerRef = React.useRef<number | null>(null);
    const confirmTimerRef = React.useRef<number | null>(null);

    const videoRef = React.useRef<HTMLVideoElement>(null);
    const stageViewportRef = React.useRef<HTMLDivElement>(null);
    const modeMenuRef = React.useRef<HTMLDivElement>(null);

    const busy = loading || switchingWord || markingMastered;
    const blocked = busy || panelOpen || confirmMastered;
    const blind = mode === 'audio' && !revealed;
    const hideChinese = mode !== 'normal' && !revealed;

    const syncSessionStats = React.useCallback(() => {
        const s = sessionRef.current;
        setSessionStats({
            seenCount: s.seen.size,
            masteredCount: s.mastered.size,
            playedCount: s.played.size,
            elapsedMs: s.elapsedMs,
        });
    }, []);

    /** 结算当前播放段累计时长并同步统计快照。 */
    const flushElapsedPlayTime = React.useCallback(() => {
        if (playStartedAtRef.current !== null) {
            sessionRef.current.elapsedMs += Math.max(0, performance.now() - playStartedAtRef.current);
            playStartedAtRef.current = null;
            syncSessionStats();
        }
    }, [syncSessionStats]);

    React.useEffect(() => {
        allWordsRef.current = allWords;
    }, [allWords]);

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
        userPausedRef.current = userPaused;
    }, [userPaused]);

    React.useEffect(() => {
        planRef.current = plan;
    }, [plan]);

    React.useEffect(() => {
        iterationRef.current = iteration;
    }, [iteration]);

    React.useEffect(() => {
        clipNumberRef.current = clipNumber;
    }, [clipNumber]);

    React.useEffect(() => {
        waitingRef.current = waiting;
    }, [waiting]);

    React.useEffect(() => {
        blockedRef.current = blocked;
    }, [blocked]);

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
    const subtitleTender = React.useMemo(() => new SubtitleTender(clipLines), [clipLines]);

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

    const cancelAutoPauseTimer = React.useCallback(() => {
        if (autoPauseTimerRef.current !== null) {
            window.clearTimeout(autoPauseTimerRef.current);
            autoPauseTimerRef.current = null;
        }
        cycleHandlingRef.current = false;
        waitingRef.current = false;
        setWaiting(false);
    }, []);

    React.useEffect(() => {
        return () => {
            stopSpeech();
            if (autoPauseTimerRef.current !== null) {
                window.clearTimeout(autoPauseTimerRef.current);
            }
            if (confirmTimerRef.current !== null) {
                window.clearTimeout(confirmTimerRef.current);
            }
            if (pageAnimTimerRef.current !== null) {
                window.clearTimeout(pageAnimTimerRef.current);
            }
            if (loadingSpinnerTimerRef.current !== null) {
                window.clearTimeout(loadingSpinnerTimerRef.current);
            }
        };
    }, []);

    // 仅当同一片段缓冲超过 350ms 仍未出帧时再显示转圈，避免正常切词时在封面图上闪出加载图标
    React.useEffect(() => {
        if (loadingSpinnerTimerRef.current !== null) {
            window.clearTimeout(loadingSpinnerTimerRef.current);
            loadingSpinnerTimerRef.current = null;
        }
        if (videoReady || videoError || userPaused || pagingDirection !== null || !activeClipKey) {
            return;
        }
        const targetKey = `${visit}::${activeClipKey}`;
        loadingSpinnerTimerRef.current = window.setTimeout(() => {
            loadingSpinnerTimerRef.current = null;
            setDelayedSpinnerKey(targetKey);
        }, 350);
    }, [activeClipKey, pagingDirection, userPaused, videoError, videoReady, visit]);

    // 切词、开始播放或切换听力模式时停止单词朗读
    React.useEffect(() => {
        stopSpeech();
    }, [detailWord, isPlaying, mode]);

    // 点击听力模式下拉外部收起菜单
    React.useEffect(() => {
        if (!modeMenuOpen) {
            return;
        }
        const handlePointerDown = (event: PointerEvent): void => {
            const target = event.target as HTMLElement | null;
            if (target && modeMenuRef.current?.contains(target)) {
                return;
            }
            setModeMenuOpen(false);
        };
        document.addEventListener('pointerdown', handlePointerDown);
        return () => document.removeEventListener('pointerdown', handlePointerDown);
    }, [modeMenuOpen]);

    /**
     * 单一出口同步复用 `<video>` 的播放地址，避免重复赋值同一个 `src` 触发浏览器重新加载而黑屏闪烁。
     *
     * @param video 视频元素节点。
     * @param streamUrl 目标视频流地址。
     * @returns 本次是否实际切换了视频源。
     */
    const syncVideoSource = React.useCallback((video: HTMLVideoElement | null, streamUrl: string | null): boolean => {
        if (!video || !streamUrl) {
            return false;
        }
        if (loadedStreamUrlRef.current === streamUrl) {
            return false;
        }
        loadedStreamUrlRef.current = streamUrl;
        soughtStreamUrlRef.current = null;
        video.src = streamUrl;
        return true;
    }, []);

    /**
     * 安全触发视频播放；仅当真正被浏览器策略拒绝（NotAllowedError）时才回退为暂停态露出播放按钮，
     * 切源导致的 AbortError 属于正常中断，绝不能误判为用户暂停。
     */
    const tryPlayVideo = React.useCallback((video: HTMLVideoElement | null): void => {
        if (!video) {
            return;
        }
        const promise = video.play();
        if (promise && typeof promise.catch === 'function') {
            promise.catch((err: unknown) => {
                if (err instanceof DOMException && err.name === 'AbortError') {
                    return;
                }
                if (err instanceof DOMException && err.name === 'NotAllowedError') {
                    userPausedRef.current = true;
                    setUserPaused(true);
                    setIsPlaying(false);
                }
            });
        }
    }, []);

    // 受弹窗、二次确认或用户手动暂停影响时统一控制视频启停，并作为唯一入口同步当前片段的视频流地址
    React.useEffect(() => {
        const video = videoRef.current;
        if (!video || pagingRef.current) {
            return;
        }
        if (!activeClip) {
            video.pause();
            return;
        }
        syncVideoSource(video, activeClip.streamUrl);
        if (blocked || userPaused) {
            if (autoPauseTimerRef.current !== null) {
                window.clearTimeout(autoPauseTimerRef.current);
                autoPauseTimerRef.current = null;
            }
            cycleHandlingRef.current = false;
            waitingRef.current = false;
            video.pause();
        } else if (!waitingRef.current) {
            tryPlayVideo(video);
        }
    }, [activeClip, blocked, clipIndex, syncVideoSource, tryPlayVideo, userPaused, visit]);

    const refillBag = React.useCallback((pool: MobileWanderWordItem[], lastWord: string | null) => {
        const shuffled = shuffleWords(pool.map((item) => item.word));
        if (lastWord && shuffled.length > 1 && shuffled[0].toLowerCase() === lastWord.toLowerCase()) {
            const swapIdx = 1 + Math.floor(Math.random() * (shuffled.length - 1));
            [shuffled[0], shuffled[swapIdx]] = [shuffled[swapIdx], shuffled[0]];
        }
        bagRef.current = shuffled;
    }, []);

    /**
     * 切换词或片段时重置循环与播放计数状态。
     *
     * @param nextLines 目标片段字幕行列表。
     * @param keepLoopMode 是否沿用当前单句/整段模式（自动漫游开启时保持当前模式）。
     * @param nextStreamUrl 目标片段的视频流地址；若翻页动画期间已提前解码并定位就绪，可直接无缝切入避免重闪封面。
     */
    const resetClipPlaybackState = React.useCallback((
        nextLines: MobileVocabularyClipLine[],
        keepLoopMode: boolean,
        nextStreamUrl?: string | null,
    ) => {
        cancelAutoPauseTimer();
        const nextSingle = keepLoopMode ? singleLoopRef.current : true;
        const nextMainIdx = resolveMainSentenceIndex(nextLines);
        const startIdx = nextSingle ? nextMainIdx : 0;

        initializedVisitClipRef.current = null;
        singleLoopRef.current = nextSingle;
        activeLineIndexRef.current = startIdx;
        seekTargetRef.current = startIdx;
        iterationRef.current = 1;

        const video = videoRef.current;
        const alreadyDecoded = Boolean(
            video
            && nextStreamUrl
            && loadedStreamUrlRef.current === nextStreamUrl
            && soughtStreamUrlRef.current === nextStreamUrl
            && video.readyState >= 2
            && !video.seeking,
        );

        setSingleSentenceLoop(nextSingle);
        setActiveLineIndex(startIdx);
        setIteration(1);
        setVideoReady(alreadyDecoded);
        setVideoError(null);
        setCurrentPosSec(alreadyDecoded && video ? video.currentTime : 0);
        setDurationSec(alreadyDecoded && video && Number.isFinite(video.duration) ? video.duration : 0);
    }, [cancelAutoPauseTimer]);

    /**
     * 后台静默预加载下一条待刷词汇的详情与视频流，让上滑切词几乎零等待。
     *
     * @param pool 当前可用词池。
     * @param currentWord 当前正在播放的单词。
     */
    const schedulePrefetchNext = React.useCallback((
        pool: MobileWanderWordItem[],
        currentWord: string | null,
    ): void => {
        if (pool.length <= 1) {
            prefetchedNextRef.current = null;
            return;
        }
        const existing = prefetchedNextRef.current;
        if (existing && existing.word.toLowerCase() !== currentWord?.toLowerCase()
            && pool.some((w) => w.word.toLowerCase() === existing.word.toLowerCase())) {
            return;
        }
        const validSet = new Set(pool.map((item) => item.word.toLowerCase()));
        bagRef.current = bagRef.current.filter((w) => validSet.has(w.toLowerCase()));
        if (bagRef.current.length === 0) {
            refillBag(pool, currentWord);
        }
        if (bagRef.current.length === 1 && bagRef.current[0] === currentWord && pool.length > 1) {
            refillBag(pool, currentWord);
        }
        const candidate = sessionRef.current.draw(bagRef.current, currentWord);
        if (!candidate || candidate.toLowerCase() === currentWord?.toLowerCase()) {
            return;
        }
        const seq = prefetchSeqRef.current + 1;
        prefetchSeqRef.current = seq;
        void mobileApi.getWordClips(candidate)
            .then((res) => {
                if (prefetchSeqRef.current !== seq) {
                    return;
                }
                const nextClipIdx = res.clips.length === 0
                    ? 0
                    : Math.floor(Math.random() * res.clips.length);
                prefetchedNextRef.current = {
                    word: res.word,
                    detail: res,
                    clipIndex: nextClipIdx,
                };
                setNextPreview({ detail: res, clipIndex: nextClipIdx });
                const nextThumb = res.clips[nextClipIdx]?.thumbnailUrl;
                if (nextThumb) {
                    const preloader = new Image();
                    preloader.src = nextThumb;
                }
            })
            .catch(() => {
                // 预加载失败不影响主流程，切词时按常规请求兜底。
            });
    }, [refillBag]);

    /**
     * 将已获取到的单词详情直接应用为当前播放词（支持命中预加载缓存零延迟切换）。
     */
    const applyLoadedWordDetail = React.useCallback((
        res: MobileWordClipsDetail,
        nextClipIdx: number,
        recordHistory: boolean,
    ): void => {
        const prevDetail = detailRef.current;
        const prevClipIdx = clipIndexRef.current;
        if (recordHistory && prevDetail && prevDetail.word.toLowerCase() !== res.word.toLowerCase()) {
            historyRef.current.push({ word: prevDetail.word, clipIndex: prevClipIdx, detail: prevDetail });
            if (historyRef.current.length > MAX_WORD_HISTORY) {
                historyRef.current.shift();
            }
            const top = historyRef.current[historyRef.current.length - 1];
            setPrevPreview(top ? { detail: top.detail, clipIndex: top.clipIndex } : null);
            setCanGoPrevWord(historyRef.current.length > 0);
        }

        // 切到新词自动恢复播放，避免上一条暂停或误触导致后续新视频全部黑屏静止。
        userPausedRef.current = false;
        setUserPaused(false);
        setConfirmMastered(false);

        sessionRef.current.visited(res.word);
        bagRef.current = bagRef.current.filter((w) => w.toLowerCase() !== res.word.toLowerCase());
        syncSessionStats();

        setDetail(res);
        setRevealed(false);
        setVisit((prev) => prev + 1);
        clipNumberRef.current = 1;
        setClipNumber(1);
        setClipIndex(nextClipIdx);
        const nextClip = res.clips[nextClipIdx];
        resetClipPlaybackState(nextClip?.clipContent ?? [], planRef.current.enabled, nextClip?.streamUrl);

        if (res.clips.length === 0 && planRef.current.enabled) {
            const stoppedPlan = { ...planRef.current, enabled: false };
            planRef.current = stoppedPlan;
            setPlan(stoppedPlan);
            showSnackbar({ message: t('没有可播放片段，已停止自动漫游', 'No playable clips, auto-wander stopped') });
        }

        // 当前词落位后立刻在后台预加载下一条。
        schedulePrefetchNext(allWordsRef.current, res.word);
    }, [resetClipPlaybackState, schedulePrefetchNext, showSnackbar, syncSessionStats]);

    /**
     * 成功载入目标单词后更新会话统计、历史栈与默认片段。
     *
     * @param word 目标单词。
     * @param preferredClipIndex 指定优先定位的片段索引；为 null 时随机选取。
     * @param recordHistory 是否将当前词记入回退历史栈。
     * @param initialLoad 是否为首屏加载。
     * @returns 加载成功返回 true，失败返回 false。
     */
    const loadWordDetail = React.useCallback(async (
        word: string,
        preferredClipIndex: number | null,
        recordHistory: boolean,
        initialLoad = false,
    ): Promise<boolean> => {
        cancelAutoPauseTimer();
        videoRef.current?.pause();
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
            applyLoadedWordDetail(res, nextClipIdx, recordHistory);
            return true;
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : t('加载词汇片段失败', 'Failed to load clips');
            setError(message);
            userPausedRef.current = true;
            setUserPaused(true);
            if (planRef.current.enabled) {
                const stoppedPlan = { ...planRef.current, enabled: false };
                planRef.current = stoppedPlan;
                setPlan(stoppedPlan);
            }
            if (detailRef.current) {
                showSnackbar({ message });
            }
            return false;
        } finally {
            setLoading(false);
            setSwitchingWord(false);
        }
    }, [applyLoadedWordDetail, cancelAutoPauseTimer, showSnackbar]);

    /**
     * 按延后复习优先策略抽取下一个单词。
     *
     * @param pool 当前可用词池。
     * @param initialLoad 是否首屏加载。
     * @param recordHistory 是否记入回退历史。
     */
    const pickNextWord = React.useCallback(async (
        pool: MobileWanderWordItem[],
        initialLoad = false,
        recordHistory = true,
    ): Promise<void> => {
        if (pool.length === 0) {
            setDetail(null);
            setLoading(false);
            return;
        }
        const validSet = new Set(pool.map((item) => item.word.toLowerCase()));
        const prefetched = prefetchedNextRef.current;
        if (!initialLoad && prefetched && validSet.has(prefetched.word.toLowerCase())) {
            prefetchedNextRef.current = null;
            cancelAutoPauseTimer();
            // 若翻页动画开始时已通过 syncVideoSource 提前切源，这里直接复用避免二次重载导致黑屏闪烁。
            const video = videoRef.current;
            const nextStream = prefetched.detail.clips[prefetched.clipIndex]?.streamUrl ?? null;
            if (video && nextStream) {
                const changed = syncVideoSource(video, nextStream);
                if (changed || video.paused) {
                    tryPlayVideo(video);
                }
            }
            applyLoadedWordDetail(prefetched.detail, prefetched.clipIndex, recordHistory);
            return;
        }

        bagRef.current = bagRef.current.filter((w) => validSet.has(w.toLowerCase()));
        const currentWord = detailRef.current?.word ?? null;
        if (bagRef.current.length === 0) {
            refillBag(pool, currentWord);
        }
        if (bagRef.current.length === 1 && bagRef.current[0] === currentWord && pool.length > 1) {
            refillBag(pool, currentWord);
        }
        const nextWord = sessionRef.current.draw(bagRef.current, currentWord);
        if (!nextWord) {
            setDetail(null);
            setLoading(false);
            return;
        }
        await loadWordDetail(nextWord, null, recordHistory && !initialLoad, initialLoad);
    }, [applyLoadedWordDetail, cancelAutoPauseTimer, loadWordDetail, refillBag, syncVideoSource, tryPlayVideo]);

    /** 刷新可用词库并保留本次学习统计。 */
    const reloadAll = React.useCallback(async (preferredWord?: string | null): Promise<void> => {
        cancelAutoPauseTimer();
        videoRef.current?.pause();
        setLoading(true);
        setError(null);
        historyRef.current = [];
        setPrevPreview(null);
        setNextPreview(null);
        prefetchedNextRef.current = null;
        setCanGoPrevWord(false);
        try {
            const list = await mobileApi.listWanderWords();
            sessionRef.current.retainWords(new Set(list.map((item) => item.word)));
            setAllWords(list);
            allWordsRef.current = list;
            bagRef.current = [];
            const target = preferredWord?.trim() || null;
            if (target) {
                await loadWordDetail(target, null, false, true);
            } else if (list.length > 0) {
                await pickNextWord(list, true, false);
            } else {
                setDetail(null);
                setLoading(false);
            }
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : t('无法加载词汇列表', 'Failed to load words');
            setError(message);
            userPausedRef.current = true;
            setUserPaused(true);
            if (detailRef.current) {
                showSnackbar({ message });
            }
            setLoading(false);
        }
    }, [cancelAutoPauseTimer, loadWordDetail, pickNextWord, showSnackbar]);

    React.useEffect(() => {
        document.title = `${t('词汇漫游', 'Vocabulary wander')} · DashPlayer`;
        let cancelled = false;
        const decoded = routeWord ? decodeURIComponent(routeWord).trim() : '';

        mobileApi.listWanderWords()
            .then(async (list) => {
                if (cancelled) {
                    return;
                }
                sessionRef.current.retainWords(new Set(list.map((item) => item.word)));
                setAllWords(list);
                allWordsRef.current = list;
                bagRef.current = [];
                historyRef.current = [];
                setCanGoPrevWord(false);

                const targetWord = decoded || (() => {
                    if (list.length === 0) {
                        return '';
                    }
                    refillBag(list, null);
                    return sessionRef.current.draw(bagRef.current, null);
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
                sessionRef.current.visited(res.word);
                bagRef.current = bagRef.current.filter((w) => w.toLowerCase() !== res.word.toLowerCase());
                syncSessionStats();
                setDetail(res);
                setRevealed(false);
                setVisit((prev) => prev + 1);
                clipNumberRef.current = 1;
                setClipNumber(1);
                setClipIndex(nextClipIdx);
                resetClipPlaybackState(res.clips[nextClipIdx]?.clipContent ?? [], planRef.current.enabled);
                setError(null);
                setLoading(false);
                schedulePrefetchNext(list, res.word);
            })
            .catch((err: unknown) => {
                if (!cancelled) {
                    const message = err instanceof Error ? err.message : t('无法加载词汇列表', 'Failed to load words');
                    setError(message);
                    setLoading(false);
                }
            });

        return () => {
            cancelled = true;
        };
    }, [refillBag, resetClipPlaybackState, routeWord, schedulePrefetchNext, syncSessionStats]);

    /**
     * 计算目标片段进入时的初始起播秒数（用于翻页动画期间提前定位）。
     */
    const resolveClipStartSec = React.useCallback((lines: MobileVocabularyClipLine[]): number => {
        const nextSingle = planRef.current.enabled ? singleLoopRef.current : true;
        if (!nextSingle || lines.length === 0) {
            return 0;
        }
        const mainIdx = resolveMainSentenceIndex(lines);
        const line = lines[mainIdx];
        return line ? Math.max(0, line.start - WANDER_PREROLL_SEC) : 0;
    }, []);

    /**
     * 以整屏滑移过渡切换到下一条或上一条词（落位瞬间无缝归零并切入新词）。
     *
     * @param direction 翻页方向（`next` 上滑切下一条，`prev` 下滑回上一条）。
     * @param commit 动画结束后执行的切词提交函数。
     * @param syncTarget 若已命中缓存，在手势同步阶段提前切换复用的 video 源并记录目标起播时间，保住 iOS 自动播放授权且零二次重载。
     */
    const animatePageTransition = React.useCallback((
        direction: 'next' | 'prev',
        commit: () => void,
        syncTarget?: { streamUrl: string; startSec: number } | null,
    ): void => {
        if (pageAnimTimerRef.current !== null) {
            window.clearTimeout(pageAnimTimerRef.current);
            pageAnimTimerRef.current = null;
        }
        const viewportH = stageViewportRef.current?.clientHeight || window.innerHeight || 720;
        const targetOffset = direction === 'next' ? -viewportH : viewportH;

        pagingRef.current = true;
        pendingTransitionRef.current = syncTarget ?? null;
        setPagingDirection(direction);
        setTrackAnimating(true);
        setTrackOffsetPx(targetOffset);

        if (syncTarget && videoRef.current) {
            syncVideoSource(videoRef.current, syncTarget.streamUrl);
            tryPlayVideo(videoRef.current);
        }

        // CSS 过渡为 220ms，定时 235ms 保证落位完全静止后再原子切换，消除尾帧跳动
        pageAnimTimerRef.current = window.setTimeout(() => {
            pageAnimTimerRef.current = null;
            pagingRef.current = false;
            pendingTransitionRef.current = null;
            setTrackAnimating(false);
            setTrackOffsetPx(0);
            setPagingDirection(null);
            commit();
            const video = videoRef.current;
            if (video && !video.paused) {
                setIsPlaying(true);
                if (playStartedAtRef.current === null) {
                    playStartedAtRef.current = performance.now();
                }
            }
        }, 235);
    }, [syncVideoSource, tryPlayVideo]);

    /** 触发整屏上滑切到下一个词。 */
    const triggerPagedNextWord = React.useCallback((recordHistory = true): void => {
        if (pagingDirection !== null || busy || allWordsRef.current.length === 0) {
            return;
        }
        const prefetched = prefetchedNextRef.current;
        const nextClip = prefetched?.detail.clips[prefetched.clipIndex];
        const syncTarget = nextClip?.streamUrl
            ? { streamUrl: nextClip.streamUrl, startSec: resolveClipStartSec(nextClip.clipContent ?? []) }
            : null;
        animatePageTransition('next', () => {
            void pickNextWord(allWordsRef.current, false, recordHistory);
        }, syncTarget);
    }, [animatePageTransition, busy, pagingDirection, pickNextWord, resolveClipStartSec]);

    /** 触发整屏下滑回到上一个词（直接命中历史缓存，零接口等待）。 */
    const triggerPagedPrevWord = React.useCallback((): void => {
        if (pagingDirection !== null || busy || historyRef.current.length === 0) {
            return;
        }
        const prev = historyRef.current[historyRef.current.length - 1];
        const prevClip = prev.detail.clips[prev.clipIndex];
        const syncTarget = prevClip?.streamUrl
            ? { streamUrl: prevClip.streamUrl, startSec: resolveClipStartSec(prevClip.clipContent ?? []) }
            : null;
        animatePageTransition('prev', () => {
            const popped = historyRef.current.pop();
            const nextTop = historyRef.current[historyRef.current.length - 1];
            setPrevPreview(nextTop ? { detail: nextTop.detail, clipIndex: nextTop.clipIndex } : null);
            setCanGoPrevWord(historyRef.current.length > 0);
            if (popped) {
                cancelAutoPauseTimer();
                applyLoadedWordDetail(popped.detail, popped.clipIndex, false);
            }
        }, syncTarget);
    }, [animatePageTransition, applyLoadedWordDetail, busy, cancelAutoPauseTimer, pagingDirection, resolveClipStartSec]);

    // 1:1 真实整屏上下滑动切词手势：上滑推走当前屏、下一屏紧贴底部滑上来；下滑拉出上一屏。
    const handleStageTouchStart = (event: React.TouchEvent<HTMLDivElement>): void => {
        if (event.touches.length !== 1 || busy || panelOpen || modeMenuOpen || pagingDirection !== null) {
            return;
        }
        const target = event.target as HTMLElement | null;
        if (target?.closest('button, .wander-mode-dropdown')) {
            return;
        }
        const touch = event.touches[0];
        setTrackAnimating(false);
        swipeRef.current = {
            startX: touch.clientX,
            startY: touch.clientY,
            startTime: performance.now(),
            active: false,
            deltaY: 0,
        };
    };

    const handleStageTouchMove = (event: React.TouchEvent<HTMLDivElement>): void => {
        const s = swipeRef.current;
        if (!s || event.touches.length !== 1) {
            return;
        }
        const touch = event.touches[0];
        const dx = touch.clientX - s.startX;
        const dy = touch.clientY - s.startY;
        if (!s.active) {
            if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 10) {
                swipeRef.current = null;
                return;
            }
            if (Math.abs(dy) > 10) {
                s.active = true;
            }
        }
        if (s.active) {
            const viewportH = stageViewportRef.current?.clientHeight || window.innerHeight || 720;
            // 无历史词时向下滑加轻阻尼；其余方向 1:1 真实跟手推动整屏。
            const offset = dy > 0 && !canGoPrevWord
                ? Math.min(72, dy * 0.18)
                : Math.max(-viewportH, Math.min(viewportH, dy));
            s.deltaY = offset;
            setTrackOffsetPx(offset);
        }
    };

    const handleStageTouchEnd = (): void => {
        const s = swipeRef.current;
        swipeRef.current = null;
        if (!s || !s.active) {
            return;
        }
        // 发生过滑动拖拽时，吞掉紧随其后的合成 click，避免误触发播放/暂停。
        suppressNextClickRef.current = true;
        window.setTimeout(() => {
            suppressNextClickRef.current = false;
        }, 260);

        const viewportH = stageViewportRef.current?.clientHeight || window.innerHeight || 720;
        const elapsed = Math.max(1, performance.now() - s.startTime);
        const velocity = s.deltaY / elapsed;
        const threshold = viewportH * 0.18;

        if (s.deltaY <= -threshold || (s.deltaY <= -36 && velocity <= -0.45)) {
            tapFeedback();
            triggerPagedNextWord(true);
            return;
        }
        if (canGoPrevWord && (s.deltaY >= threshold || (s.deltaY >= 36 && velocity >= 0.45))) {
            tapFeedback();
            triggerPagedPrevWord();
            return;
        }

        // 未达翻页阈值，丝滑回弹到原位。
        setTrackAnimating(true);
        setTrackOffsetPx(0);
    };

    /**
     * 跳转到指定字幕句并按需起播；主动跳句会取消尚未完成的自动切换倒计时。
     *
     * @param lineIdx 目标字幕索引。
     * @param autoPlay 是否自动播放。
     */
    const seekToClipLine = React.useCallback((lineIdx: number, autoPlay: boolean) => {
        if (lineIdx < 0 || lineIdx >= clipLines.length) {
            return;
        }
        cancelAutoPauseTimer();
        setRestartToken((prev) => prev + 1);
        const target = clipLines[lineIdx];
        seekTargetRef.current = lineIdx;
        activeLineIndexRef.current = lineIdx;
        subtitleTender.primeIndex(lineIdx);
        setActiveLineIndex(lineIdx);
        const startSec = Math.max(0, target.start - WANDER_PREROLL_SEC);
        setCurrentPosSec(startSec);

        const video = videoRef.current;
        if (video) {
            video.playbackRate = speedRef.current;
            video.currentTime = startSec;
            if (autoPlay) {
                setConfirmMastered(false);
                userPausedRef.current = false;
                setUserPaused(false);
                void video.play().catch(() => {});
            }
        }
    }, [cancelAutoPauseTimer, clipLines, subtitleTender]);

    /**
     * 当新片段视频元数据就绪时，定位到主句（单句模式）或开头（整段模式）并按需起播。
     */
    const applyInitialClipSeek = React.useCallback(() => {
        const visitClipId = `${visit}::${clipIndex}::${activeClipKey ?? ''}`;
        if (!activeClipKey || pagingRef.current || initializedVisitClipRef.current === visitClipId) {
            return;
        }
        const video = videoRef.current;
        if (!video) {
            return;
        }
        initializedVisitClipRef.current = visitClipId;
        if (Number.isFinite(video.duration) && video.duration > 0) {
            setDurationSec(video.duration);
        }
        video.playbackRate = speedRef.current;

        const currentStream = activeClip?.streamUrl ?? null;
        const alreadySought = Boolean(currentStream && soughtStreamUrlRef.current === currentStream);
        const startIdx = singleLoopRef.current ? mainSentenceIndex : 0;
        const targetLine = clipLines[startIdx];

        if (!alreadySought) {
            if (singleLoopRef.current && targetLine) {
                const startSec = Math.max(0, targetLine.start - WANDER_PREROLL_SEC);
                seekTargetRef.current = startIdx;
                video.currentTime = startSec;
                setCurrentPosSec(startSec);
            } else {
                seekTargetRef.current = 0;
                video.currentTime = 0;
                setCurrentPosSec(0);
            }
            if (currentStream) {
                soughtStreamUrlRef.current = currentStream;
            }
        } else {
            seekTargetRef.current = null;
            setCurrentPosSec(video.currentTime);
            if (video.readyState >= 2 && !video.seeking) {
                setVideoReady(true);
            }
        }

        if (!blockedRef.current && !userPausedRef.current) {
            tryPlayVideo(video);
        }
    }, [activeClip, activeClipKey, clipIndex, clipLines, mainSentenceIndex, tryPlayVideo, visit]);

    /**
     * 仅在当前视频已真正解码出可渲染画面（readyState >= 2 且不在 seek 中）时才揭开封面垫图，彻底杜绝黑屏闪烁。
     */
    const markVideoFrameReady = React.useCallback((video: HTMLVideoElement): void => {
        if (pagingRef.current || video.seeking || video.readyState < 2) {
            return;
        }
        if (activeClip?.streamUrl && loadedStreamUrlRef.current !== activeClip.streamUrl) {
            return;
        }
        setVideoReady(true);
    }, [activeClip]);

    // 若新片段视频已在缓存或翻页预切阶段就绪，挂载后立即执行初始定位
    React.useEffect(() => {
        const video = videoRef.current;
        if (video && !pagingRef.current && video.readyState >= 1) {
            applyInitialClipSeek();
        }
    }, [activeClipKey, applyInitialClipSeek, clipIndex, visit]);

    /**
     * 统一处理单句播完或整段结束后的循环计数与自动漫游切换。
     */
    const handleCycleFinished = React.useCallback(() => {
        if (cycleHandlingRef.current || blockedRef.current || userPausedRef.current) {
            return;
        }
        const video = videoRef.current;
        const currentDetail = detailRef.current;
        if (!video || !currentDetail) {
            return;
        }
        const currentPlan = planRef.current;
        const clips = currentDetail.clips;
        const lines = clips[clipIndexRef.current]?.clipContent ?? [];
        const isSentenceMode = singleLoopRef.current && lines.length > 0;

        if (currentPlan.enabled && iterationRef.current >= currentPlan.repeats) {
            cycleHandlingRef.current = true;
            video.pause();
            waitingRef.current = true;
            setWaiting(true);

            autoPauseTimerRef.current = window.setTimeout(() => {
                autoPauseTimerRef.current = null;
                waitingRef.current = false;
                setWaiting(false);
                cycleHandlingRef.current = false;

                if (blockedRef.current || userPausedRef.current) {
                    return;
                }
                const latestDetail = detailRef.current;
                if (!latestDetail || latestDetail.clips.length === 0) {
                    return;
                }
                const targetClips = Math.min(currentPlan.clips ?? latestDetail.clips.length, latestDetail.clips.length);
                if (clipNumberRef.current < targetClips) {
                    const nextClipNumber = clipNumberRef.current + 1;
                    clipNumberRef.current = nextClipNumber;
                    setClipNumber(nextClipNumber);
                    const nextIdx = (clipIndexRef.current + 1) % latestDetail.clips.length;
                    setClipIndex(nextIdx);
                    resetClipPlaybackState(latestDetail.clips[nextIdx]?.clipContent ?? [], true);
                } else {
                    void pickNextWord(allWordsRef.current, false, true);
                }
            }, currentPlan.pauseSeconds * 1000);
            return;
        }

        if (currentPlan.enabled) {
            const nextIter = iterationRef.current + 1;
            iterationRef.current = nextIter;
            setIteration(nextIter);
        }

        const loopIdx = isSentenceMode
            ? Math.max(0, Math.min(lines.length - 1, activeLineIndexRef.current))
            : 0;
        seekTargetRef.current = loopIdx;
        const startSec = isSentenceMode
            ? Math.max(0, lines[loopIdx].start - WANDER_PREROLL_SEC)
            : 0;
        video.playbackRate = speedRef.current;
        video.currentTime = startSec;
        setCurrentPosSec(startSec);
        void video.play().catch(() => {});
    }, [pickNextWord, resetClipPlaybackState]);

    // 50ms 精确定时器驱动单句边界检测、整段字幕跟踪与自动漫游计数
    React.useEffect(() => {
        if (!activeClipKey || blocked || userPaused) {
            return;
        }
        const timer = window.setInterval(() => {
            const video = videoRef.current;
            if (!video || waitingRef.current) {
                return;
            }
            if (Number.isFinite(video.duration) && video.duration > 0) {
                setDurationSec(video.duration);
            }
            const posSec = video.currentTime;
            setCurrentPosSec(posSec);

            const isSentenceMode = singleLoopRef.current && clipLines.length > 0;
            if (isSentenceMode) {
                const loopIdx = Math.max(0, Math.min(clipLines.length - 1, activeLineIndexRef.current));
                const loopLine = clipLines[loopIdx];
                if (!loopLine) {
                    return;
                }
                if (seekTargetRef.current !== null && posSec >= loopLine.start) {
                    seekTargetRef.current = null;
                }
                if (!video.paused && seekTargetRef.current === null && posSec >= loopLine.end - 0.05) {
                    handleCycleFinished();
                }
            } else if (clipLines.length > 0) {
                const guardIdx = seekTargetRef.current;
                if (guardIdx !== null && guardIdx >= 0 && guardIdx < clipLines.length) {
                    const guardLine = clipLines[guardIdx];
                    // 等待浏览器 seek 完成且播放时间真正进入目标句起始时间后再交回时间桶跟踪，避免预卷提前量反咬上一句。
                    if (!video.seeking && posSec >= guardLine.start && posSec <= guardLine.end + 0.08) {
                        seekTargetRef.current = null;
                    } else {
                        return;
                    }
                }
                if (video.seeking) {
                    return;
                }
                const resolvedIdx = subtitleTender.getIndexByTime(posSec);
                if (resolvedIdx >= 0 && resolvedIdx !== activeLineIndexRef.current) {
                    activeLineIndexRef.current = resolvedIdx;
                    setActiveLineIndex(resolvedIdx);
                }
            }
        }, 50);
        return () => window.clearInterval(timer);
    }, [activeClipKey, blocked, clipLines, handleCycleFinished, restartToken, subtitleTender, userPaused]);

    const handleVideoEnded = (): void => {
        if (blockedRef.current || userPausedRef.current) {
            return;
        }
        handleCycleFinished();
    };

    const handleTogglePlay = (): void => {
        if (suppressNextClickRef.current) {
            suppressNextClickRef.current = false;
            return;
        }
        const video = videoRef.current;
        if (!video) {
            return;
        }
        setConfirmMastered(false);
        const shouldPause = !video.paused || waitingRef.current;
        if (shouldPause) {
            cancelAutoPauseTimer();
            userPausedRef.current = true;
            setUserPaused(true);
            video.pause();
        } else {
            userPausedRef.current = false;
            setUserPaused(false);
            setVideoError(null);
            if (video.readyState === 0) {
                video.load();
            }
            tryPlayVideo(video);
        }
    };

    const handlePickLine = (idx: number): void => {
        if (idx < 0 || idx >= clipLines.length) {
            return;
        }
        iterationRef.current = 1;
        setIteration(1);
        const nextSingle = idx === mainSentenceIndex;
        setSingleSentenceLoop(nextSingle);
        singleLoopRef.current = nextSingle;
        seekToClipLine(idx, true);
    };

    const handleToggleLoopMode = (): void => {
        if (clipLines.length === 0) {
            return;
        }
        iterationRef.current = 1;
        setIteration(1);
        if (singleSentenceLoop) {
            setSingleSentenceLoop(false);
            singleLoopRef.current = false;
            seekToClipLine(0, true);
        } else {
            setSingleSentenceLoop(true);
            singleLoopRef.current = true;
            seekToClipLine(mainSentenceIndex, true);
        }
    };

    /** 手动切换当前单词的片段，并重置本词自动播放片段计数。 */
    const handleSelectClip = (nextIdx: number): void => {
        if (!detail || busy || nextIdx < 0 || nextIdx >= detail.clips.length) {
            return;
        }
        setConfirmMastered(false);
        clipNumberRef.current = 1;
        setClipNumber(1);
        setClipIndex(nextIdx);
        resetClipPlaybackState(detail.clips[nextIdx]?.clipContent ?? [], planRef.current.enabled);
    };

    const handleNextWord = (): void => {
        triggerPagedNextWord(true);
    };

    const handleRevisitLater = (): void => {
        if (!detail || busy || allWords.length <= 1) {
            return;
        }
        sessionRef.current.revisit(detail.word, allWords.length);
        triggerPagedNextWord(true);
    };

    const handleSpeakWord = (): void => {
        if (!detail) {
            return;
        }
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
            showSnackbar({ message: t('当前浏览器不支持系统语音朗读', 'Speech synthesis is not supported') });
            return;
        }
        cancelAutoPauseTimer();
        userPausedRef.current = true;
        setUserPaused(true);
        videoRef.current?.pause();

        try {
            window.speechSynthesis.cancel();
            const utterance = new SpeechSynthesisUtterance(detail.word);
            utterance.lang = 'en-US';
            utterance.onerror = () => {
                showSnackbar({ message: t('单词发音失败，请检查系统语音设置', 'Failed to pronounce word') });
            };
            window.speechSynthesis.speak(utterance);
        } catch {
            showSnackbar({ message: t('系统语音服务不可用', 'Speech service unavailable') });
        }
    };

    const handleUpdatePlan = (nextPlan: WanderPlan): void => {
        const enabling = nextPlan.enabled && !planRef.current.enabled;
        planRef.current = nextPlan;
        setPlan(nextPlan);
        iterationRef.current = 1;
        setIteration(1);
        clipNumberRef.current = 1;
        setClipNumber(1);
        if (enabling && activeClip) {
            userPausedRef.current = false;
            setUserPaused(false);
            const targetIdx = singleLoopRef.current ? activeLineIndexRef.current : 0;
            if (clipLines.length > 0) {
                seekToClipLine(Math.max(0, Math.min(clipLines.length - 1, targetIdx)), false);
            }
        }
    };

    const handleUndoMastered = async (
        targetWord: string,
        prevClipIdx: number,
        prevClipCount: number,
    ): Promise<void> => {
        dismissSnackbar();
        setMarkingMastered(true);
        try {
            await mobileApi.setWordMastered(targetWord, false);
            sessionRef.current.mastered.delete(targetWord);
            syncSessionStats();
            setAllWords((prev) => {
                if (prev.some((w) => w.word.toLowerCase() === targetWord.toLowerCase())) {
                    return prev;
                }
                return [...prev, { word: targetWord, clipCount: prevClipCount }];
            });
            await loadWordDetail(targetWord, prevClipIdx, false);
        } catch (err: unknown) {
            showSnackbar({ message: err instanceof Error ? err.message : t('撤销失败', 'Undo failed') });
        } finally {
            setMarkingMastered(false);
        }
    };

    const markCurrentWordMastered = async (): Promise<void> => {
        if (!detail || busy) {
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
            allWordsRef.current = remaining;
            bagRef.current = bagRef.current.filter((w) => w.toLowerCase() !== targetWord.toLowerCase());
            historyRef.current = historyRef.current.filter((h) => h.word.toLowerCase() !== targetWord.toLowerCase());
            setCanGoPrevWord(historyRef.current.length > 0);

            sessionRef.current.mastered.add(targetWord);
            sessionRef.current.forgetReminder(targetWord);
            syncSessionStats();

            if (remaining.length > 0) {
                await pickNextWord(remaining, false, false);
            } else {
                setDetail(null);
            }

            showSnackbar({
                message: t(`已标记「${targetWord}」为已熟悉`, `Marked "${targetWord}" as mastered`),
                actionLabel: t('撤销', 'Undo'),
                onAction: () => {
                    void handleUndoMastered(targetWord, prevClipIdx, prevClipCount);
                },
            });
        } catch (err: unknown) {
            showSnackbar({ message: err instanceof Error ? err.message : t('标记已熟悉失败', 'Failed to mark mastered') });
        } finally {
            setMarkingMastered(false);
        }
    };

    const handleMasteredClick = (): void => {
        if (busy) {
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

    const effectiveWaiting = waiting && !blocked && !userPaused;
    const autoBadgeText = effectiveWaiting
        ? t('即将切换', 'Switching...')
        : plan.enabled
            ? t(`自动 ${iteration}/${plan.repeats}`, `Auto ${iteration}/${plan.repeats}`)
            : null;

    return (
        <div className="view wander-view wander-tiktok">
            {loading && !detail ? (
                <PageState loading />
            ) : error && !detail ? (
                <PageState
                    title={t('加载失败', 'Failed to load')}
                    description={error}
                    action={(
                        <button type="button" className="dl-primary-btn" onClick={() => void reloadAll()}>
                            {t('重试', 'Retry')}
                        </button>
                    )}
                />
            ) : allWords.length === 0 && !detail ? (
                <PageState
                    title={t('暂无待学习的漫游词汇', 'No clips to wander')}
                    description={t(
                        '可在桌面端词汇工坊为生词生成视频片段，即可在这里随机刷词。',
                        'Generate vocabulary clips in desktop DashPlayer first, then review them here.',
                    )}
                />
            ) : detail ? (
                <div
                    ref={stageViewportRef}
                    className="wander-feed-viewport"
                    onTouchStart={handleStageTouchStart}
                    onTouchMove={handleStageTouchMove}
                    onTouchEnd={handleStageTouchEnd}
                    onTouchCancel={handleStageTouchEnd}
                >
                    <div
                        className="wander-feed-track"
                        style={{
                            transform: trackOffsetPx !== 0 ? `translate3d(0, ${trackOffsetPx}px, 0)` : undefined,
                            transition: trackAnimating ? 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
                            willChange: trackOffsetPx !== 0 || trackAnimating ? 'transform' : undefined,
                        }}
                    >
                        {/* 上槽：上一个词全屏预览卡（向下滑时从顶部真实拉入） */}
                        {canGoPrevWord && (
                            <WanderNeighborCard
                                preview={prevPreview}
                                slot="prev"
                                mode={mode}
                                highlightNormal={mode === 'normal'}
                            />
                        )}

                        {/* 中槽：当前词真实播放全屏舞台 */}
                        <div className="wander-feed-stage">
                    {/* 底层全屏视频舞台：轻点播放/暂停 */}
                    {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
                    <div
                        className="wander-feed-video-layer"
                        onClick={activeClip ? handleTogglePlay : undefined}
                    >
                        {!activeClip ? (
                            <div className="wander-video-empty">
                                {t('该词暂无可播放片段', 'No playable clip for this word')}
                            </div>
                        ) : (
                            <>
                                {/* 首帧封面垫图常驻渲染：翻页开始瞬间 0ms 覆盖旧视频，新视频首帧真正解码后再淡出 */}
                                {activeClip.thumbnailUrl && !videoError && (
                                    <img
                                        className={`wander-feed-poster${videoReady && pagingDirection === null ? ' hidden' : ''}`}
                                        src={activeClip.thumbnailUrl}
                                        alt=""
                                        decoding="sync"
                                    />
                                )}
                                {/* 复用同一个 video 节点（不加动态 key、src 由 syncVideoSource 单一出口控制），保住 iOS Safari 手势授权且杜绝二次重载闪烁 */}
                                {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                                <video
                                    ref={videoRef}
                                    className="wander-feed-video"
                                    playsInline
                                    preload="metadata"
                                    onLoadedMetadata={(event) => {
                                        const video = event.currentTarget;
                                        if (pagingRef.current) {
                                            const pending = pendingTransitionRef.current;
                                            if (pending && loadedStreamUrlRef.current === pending.streamUrl) {
                                                video.playbackRate = speedRef.current;
                                                video.currentTime = pending.startSec;
                                                soughtStreamUrlRef.current = pending.streamUrl;
                                            }
                                            return;
                                        }
                                        setVideoError(null);
                                        applyInitialClipSeek();
                                    }}
                                    onLoadedData={(event) => markVideoFrameReady(event.currentTarget)}
                                    onCanPlay={(event) => markVideoFrameReady(event.currentTarget)}
                                    onSeeked={(event) => markVideoFrameReady(event.currentTarget)}
                                    onPlaying={(event) => markVideoFrameReady(event.currentTarget)}
                                    onError={(event) => {
                                        if (pagingRef.current) {
                                            return;
                                        }
                                        const mediaErr = event.currentTarget.error;
                                        const codeMap: Record<number, string> = {
                                            1: t('加载被中断', 'Aborted'),
                                            2: t('网络错误', 'Network error'),
                                            3: t('视频解码失败', 'Decode error'),
                                            4: t('iOS Safari 不支持该视频编码格式', 'Format/codec not supported by Safari'),
                                        };
                                        const codeText = mediaErr ? (codeMap[mediaErr.code] ?? `code ${mediaErr.code}`) : t('未知错误', 'Unknown error');
                                        setVideoReady(true);
                                        setIsPlaying(false);
                                        setVideoError(codeText);
                                    }}
                                    onPlay={(event) => {
                                        if (pagingRef.current) {
                                            return;
                                        }
                                        markVideoFrameReady(event.currentTarget);
                                        setVideoError(null);
                                        setIsPlaying(true);
                                        if (playStartedAtRef.current === null) {
                                            playStartedAtRef.current = performance.now();
                                        }
                                        if (detailRef.current && activeClip) {
                                            sessionRef.current.markPlayed(detailRef.current.word, activeClip.key);
                                            syncSessionStats();
                                        }
                                    }}
                                    onPause={() => {
                                        if (pagingRef.current) {
                                            return;
                                        }
                                        setIsPlaying(false);
                                        flushElapsedPlayTime();
                                    }}
                                    onEnded={() => {
                                        if (pagingRef.current) {
                                            return;
                                        }
                                        setIsPlaying(false);
                                        flushElapsedPlayTime();
                                        handleVideoEnded();
                                    }}
                                />
                                {videoError && (
                                    <div className="wander-video-empty">
                                        {t(`无法播放视频：${videoError}`, `Cannot play video: ${videoError}`)}
                                    </div>
                                )}
                                {!videoError && !userPaused && !videoReady && pagingDirection === null && delayedSpinnerKey === `${visit}::${activeClipKey ?? ''}` && (
                                    <div className="wander-loading-indicator" aria-live="polite">
                                        <Loader2 size={24} className="dl-spin" aria-hidden />
                                    </div>
                                )}
                                {!videoError && pagingDirection === null && userPaused && (
                                    <div className="wander-play-overlay" aria-hidden="true">
                                        <Play size={30} fill="currentColor" />
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    {/* 上下柔和暗幕渐隐，保证叠加文字在任何视频画面上都清晰可读 */}
                    <div className="wander-scrim-top" aria-hidden="true" />
                    <div className="wander-scrim-bottom" aria-hidden="true" />

                    {/* 悬浮顶栏：菜单 + 当前词 + 朗读 | 听力模式 + 更多 */}
                    <header className="wander-float-topbar">
                        <div className="wander-float-left">
                            <button
                                type="button"
                                className="wander-float-icon-btn"
                                aria-label={t('打开菜单', 'Open menu')}
                                onClick={openDrawer}
                            >
                                <Menu size={21} />
                            </button>
                            {blind ? (
                                <button
                                    type="button"
                                    className="wander-topbar-blind-btn"
                                    onClick={() => setRevealed(true)}
                                >
                                    {t('盲听中 · 点此揭晓', 'Blind · Tap to reveal')}
                                </button>
                            ) : (
                                <span className="wander-topbar-word-wrap">
                                    <span className="wander-topbar-word">{detail.word}</span>
                                    <button
                                        type="button"
                                        className="wander-speak-btn"
                                        aria-label={t('朗读单词', 'Pronounce word')}
                                        onClick={handleSpeakWord}
                                    >
                                        <Volume2 size={18} />
                                    </button>
                                </span>
                            )}
                            {autoBadgeText && (
                                <span className="wander-status-badge active">{autoBadgeText}</span>
                            )}
                        </div>

                        <div className="wander-float-right">
                            <div className="wander-mode-dropdown" ref={modeMenuRef}>
                                <button
                                    type="button"
                                    className={`wander-mode-trigger on-dark${mode !== 'normal' ? ' active' : ''}`}
                                    aria-haspopup="menu"
                                    aria-expanded={modeMenuOpen}
                                    onClick={() => setModeMenuOpen((prev) => !prev)}
                                >
                                    <span>{getListeningModeLabel(mode)}</span>
                                    <ChevronDown size={15} aria-hidden />
                                </button>
                                {modeMenuOpen && (
                                    <div className="wander-mode-menu" role="menu">
                                        {LISTENING_MODE_OPTIONS.map((option) => (
                                            <button
                                                key={option.value}
                                                type="button"
                                                role="menuitemradio"
                                                aria-checked={mode === option.value}
                                                className={`wander-mode-menu-item${mode === option.value ? ' active' : ''}`}
                                                onClick={() => {
                                                    setModeMenuOpen(false);
                                                    setMode(option.value);
                                                    setRevealed(false);
                                                }}
                                            >
                                                {t(option.labelZh, option.labelEn)}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                            <button
                                type="button"
                                className="wander-float-icon-btn"
                                aria-label={t('漫游设置与本次统计', 'Wander settings and stats')}
                                onClick={() => {
                                    flushElapsedPlayTime();
                                    setPanelOpen(true);
                                }}
                            >
                                <MoreHorizontal size={20} />
                            </button>
                        </div>
                    </header>

                    {/* 右侧抖音风竖排悬浮操作栏 */}
                    <aside className="wander-rail" aria-label={t('快捷操作', 'Quick actions')}>
                        <button
                            type="button"
                            className={`wander-rail-btn${confirmMastered ? ' active' : ''}`}
                            disabled={busy}
                            onClick={handleMasteredClick}
                        >
                            <span className="wander-rail-circle">
                                <CheckCircle2 size={21} strokeWidth={2} />
                            </span>
                            <span className="wander-rail-label">
                                {confirmMastered ? t('确认？', 'Sure?') : t('已熟悉', 'Master')}
                            </span>
                        </button>

                        <button
                            type="button"
                            className="wander-rail-btn"
                            disabled={allWords.length <= 1 || busy}
                            onClick={handleRevisitLater}
                        >
                            <span className="wander-rail-circle">
                                <Clock size={20} strokeWidth={2} />
                            </span>
                            <span className="wander-rail-label">{t('稍后看', 'Later')}</span>
                        </button>

                        <button
                            type="button"
                            className={`wander-rail-btn${singleSentenceLoop ? ' active' : ''}`}
                            onClick={handleToggleLoopMode}
                        >
                            <span className="wander-rail-circle">
                                {singleSentenceLoop ? <Repeat1 size={20} /> : <Repeat size={20} />}
                            </span>
                            <span className="wander-rail-label">
                                {singleSentenceLoop ? t('单句', 'Line') : t('整段', 'Clip')}
                            </span>
                        </button>

                        <button
                            type="button"
                            className={`wander-rail-btn${playbackSpeed !== 1.0 ? ' active' : ''}`}
                            onClick={() => setPlaybackSpeed((prev) => (prev === 1.0 ? 0.75 : 1.0))}
                        >
                            <span className="wander-rail-circle text">{`${playbackSpeed}×`}</span>
                            <span className="wander-rail-label">{t('倍速', 'Speed')}</span>
                        </button>

                        {detail.clips.length > 1 && (
                            <button
                                type="button"
                                className="wander-rail-btn"
                                disabled={busy}
                                onClick={() => handleSelectClip((clipIndex + 1) % detail.clips.length)}
                            >
                                <span className="wander-rail-circle">
                                    <Layers size={19} />
                                </span>
                                <span className="wander-rail-label">{`${clipIndex + 1}/${detail.clips.length}`}</span>
                            </button>
                        )}

                        <button
                            type="button"
                            className="wander-rail-btn next"
                            disabled={busy || allWords.length === 0}
                            onClick={handleNextWord}
                        >
                            <span className="wander-rail-circle accent">
                                <ChevronDown size={22} strokeWidth={2.4} />
                            </span>
                            <span className="wander-rail-label">{t('下一个', 'Next')}</span>
                        </button>
                    </aside>

                    {/* 左下悬浮文案与字幕区（音标释义 + 中心固定三行槽位） */}
                    <div className="wander-feed-overlay">
                        <WanderWordHeader
                            detail={detail}
                            mode={mode}
                            revealed={revealed}
                            onToggleReveal={() => setRevealed((prev) => !prev)}
                        />

                        {blind ? (
                            <button
                                type="button"
                                className="wander-feed-blind-sub"
                                onClick={() => setRevealed(true)}
                            >
                                {t('轻点显示字幕', 'Tap to reveal subtitles')}
                            </button>
                        ) : clipLines.length > 0 ? (
                            <div className="wander-feed-slots">
                                {[-1, 0, 1].map((offset) => {
                                    const anchorIdx = activeLineIndex >= 0 && activeLineIndex < clipLines.length
                                        ? activeLineIndex
                                        : 0;
                                    const targetIdx = anchorIdx + offset;
                                    const line = clipLines[targetIdx];
                                    const isCenter = offset === 0;
                                    if (!line) {
                                        return null;
                                    }
                                    const tokens = tokenizeSubtitle(line.en);
                                    return (
                                        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
                                        <div
                                            key={`slot-${offset}`}
                                            className={`wander-feed-slot${isCenter ? ' center' : ''}${pressedSlotIdx === targetIdx ? ' pressing' : ''}`}
                                            onPointerDown={() => setPressedSlotIdx(targetIdx)}
                                            onPointerUp={() => setPressedSlotIdx(null)}
                                            onPointerCancel={() => setPressedSlotIdx(null)}
                                            onPointerLeave={() => setPressedSlotIdx(null)}
                                            onClick={() => handlePickLine(targetIdx)}
                                        >
                                            {line.en && (
                                                <div className="wander-feed-en">
                                                    {tokens.map((token, tokenIdx) => {
                                                        if (token.type !== 'word') {
                                                            return <React.Fragment key={tokenIdx}>{token.value}</React.Fragment>;
                                                        }
                                                        const isHighlighted = highlightForms.has(token.value.toLowerCase());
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
                                            {isCenter && !hideChinese && line.zh && (
                                                <div className="wander-feed-zh">{line.zh}</div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        ) : null}
                    </div>

                    {/* 贴底 2px 极细进度条 */}
                    <div className="wander-feed-progress-track">
                        <div
                            className="wander-progress-fill"
                            style={{ width: `${loopProgress * 100}%` }}
                        />
                    </div>
                        </div>

                        {/* 下槽：下一个预加载词全屏预览卡（向上滑时从底部 1:1 真实滑上来） */}
                        <WanderNeighborCard
                            preview={nextPreview}
                            slot="next"
                            mode={mode}
                            highlightNormal={mode === 'normal'}
                        />
                    </div>
                </div>
            ) : null}

            <WanderSettingsModal
                open={panelOpen}
                plan={plan}
                stats={sessionStats}
                busy={busy}
                onUpdatePlan={handleUpdatePlan}
                onRefresh={() => void reloadAll()}
                onClose={() => setPanelOpen(false)}
            />

            <Snackbar state={snackbar} onDismiss={dismissSnackbar} />
        </div>
    );
};

export default VocabularyWanderPage;
