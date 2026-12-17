import { MobileTopBar } from '../../shared/PageShell';
import React from 'react';
import useSWRImmutable from 'swr/immutable';
import { flushSync } from 'react-dom';
import { useParams } from 'react-router-dom';
import {
    CheckCircle2,
    ChevronDown,
    Clock,
    Layers,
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
import { useNativePictureInPicture } from '../../shared/nativeBridge';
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

/** 漫游页跳句预卷提前量（秒），与 Android 端及后端封面截帧保持一致。 */
const WANDER_PREROLL_SEC = 0.08;

/** 历史栈最大深度。 */
const MAX_WORD_HISTORY = 30;

/**
 * 将起播时间精确到百分之一秒并钳制为非负数，确保 `<video>` 定位帧与后端封面截帧完全一致。
 *
 * @param sec 原始秒数。
 * @returns 精确到 0.01 秒的非负秒数。
 */
const roundClipTime = (sec: number): number => Math.round(Math.max(0, sec) * 100) / 100;

/**
 * 根据循环模式返回与实际起播首帧对应的封面图地址。
 *
 * 后端默认已在 `thumbnailUrl` 中附带主句起播时间 `?t=...`；若处于整段循环模式（从 0 秒起播），
 * 将查询参数覆写为 `t=0` 以保证封面与整段第一帧精确对齐。
 *
 * @param thumbnailUrl 后端返回的默认封面地址。
 * @param singleLoop 是否为单句模式。
 * @returns 与实际首帧对齐的封面地址。
 */
const resolveClipThumbnailUrl = (
    thumbnailUrl: string | undefined,
    singleLoop: boolean,
): string | undefined => {
    if (!thumbnailUrl || singleLoop) {
        return thumbnailUrl;
    }
    if (/[?&]t=/.test(thumbnailUrl)) {
        return thumbnailUrl.replace(/([?&]t=)[^&]*/, '$10');
    }
    return `${thumbnailUrl}${thumbnailUrl.includes('?') ? '&' : '?'}t=0`;
};

/**
 * 后台预加载并提前解码封面图到显存，避免拖拽首帧因同步解码卡顿或白屏闪烁。
 *
 * @param url 封面图地址。
 */
const preloadThumbnailImage = (url: string | undefined): void => {
    if (!url) {
        return;
    }
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    if (typeof img.decode === 'function') {
        void img.decode().catch(() => {});
    }
};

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
 * 构建指定片段的词形高亮集合，用于在字幕中高亮目标生词。
 *
 * @param word 目标基础词。
 * @param vocabulary 片段关联词汇列表。
 * @returns 小写词形集合。
 */
const buildHighlightForms = (
    word: string,
    vocabulary: ReadonlyArray<{ word: string; matchedForms: string[] }> | undefined,
): Set<string> => {
    const set = new Set<string>();
    if (word) {
        set.add(word.toLowerCase());
    }
    const matched = vocabulary?.find((v) => word && v.word.toLowerCase() === word.toLowerCase());
    matched?.matchedForms.forEach((form) => {
        const clean = form.trim().toLowerCase();
        if (clean) {
            set.add(clean);
        }
    });
    return set;
};

/**
 * 渲染带生词高亮的英文台词内容。
 *
 * @param text 英文台词。
 * @param highlightForms 需要高亮的小写词形集合。
 * @returns 渲染节点列表。
 */
const renderHighlightedEn = (text: string, highlightForms: Set<string>): React.ReactNode => {
    const tokens = tokenizeSubtitle(text);
    return tokens.map((token, tokenIdx) => {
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
    });
};

/** 只为缺少原译的中心句补译。按原文共享请求，切换预览和正片时沿用同一结果。 */
const WanderTranslation = ({ line, onError }: {
    line: MobileVocabularyClipLine;
    onError?: (error: Error) => void;
}) => {
    const original = line.zh.trim();
    const text = line.en.trim();
    const { data, error, isLoading } = useSWRImmutable(
        !original && text ? ['wander-translation', text] : null,
        async ([, sentence]) => {
            const [translated] = await mobileApi.translateTexts([sentence]);
            if (typeof translated !== 'string') {
                throw new Error(t('未收到当前句的翻译结果', 'Missing sentence translation'));
            }
            return translated.trim() === sentence ? '' : translated.trim();
        },
        { shouldRetryOnError: false },
    );
    React.useEffect(() => {
        if (error && onError) {
            onError(error);
        }
    }, [error, onError]);
    const translation = original || data;
    if (!translation && !isLoading) {
        return null;
    }
    return <div className="wander-feed-zh" aria-busy={isLoading}>{translation}</div>;
};

/**
 * 渲染上下相邻屏的轻量预览卡（仅包含随卡片滚动的视频封面与左下字幕，顶栏/右侧栏/进度条固定在视口外层）。
 */
const WanderNeighborCard = React.memo(({
    preview,
    slot,
    mode,
    singleLoop,
}: {
    preview: WanderCardPreview | null;
    slot: 'prev' | 'next';
    mode: ListeningMode;
    singleLoop: boolean;
}) => {
    const blind = mode === 'audio';
    const clip = preview?.detail.clips[preview.clipIndex] ?? null;
    const lines = clip?.clipContent ?? [];
    const mainIdx = singleLoop ? resolveMainSentenceIndex(lines) : 0;
    const mainLine = lines[mainIdx] ?? null;
    const summary = preview && !blind ? formatWordSummary(preview.detail, mode === 'normal') : '';
    const thumbUrl = resolveClipThumbnailUrl(clip?.thumbnailUrl, singleLoop);
    const highlightForms = React.useMemo(
        () => buildHighlightForms(preview?.detail.word ?? '', clip?.vocabulary),
        [clip?.vocabulary, preview?.detail.word],
    );

    return (
        <div className={`wander-neighbor-slide ${slot}`} aria-hidden="true">
            {thumbUrl && (
                <img
                    className="wander-feed-poster"
                    src={thumbUrl}
                    alt=""
                    decoding="async"
                />
            )}
            <div className="wander-scrim-bottom" />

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
                                    <div className="wander-feed-en">
                                        {renderHighlightedEn(lines[mainIdx - 1].en, highlightForms)}
                                    </div>
                                </div>
                            )}
                            <div className="wander-feed-slot center">
                                <div className="wander-feed-en">
                                    {renderHighlightedEn(mainLine.en, highlightForms)}
                                </div>
                                {mode === 'normal' && <WanderTranslation line={mainLine} />}
                            </div>
                            {lines[mainIdx + 1] && (
                                <div className="wander-feed-slot">
                                    <div className="wander-feed-en">
                                        {renderHighlightedEn(lines[mainIdx + 1].en, highlightForms)}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
});
WanderNeighborCard.displayName = 'WanderNeighborCard';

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

    const translationWarning = React.useRef<string | null>(null);
    /** 仅在当前句翻译失败时提醒，同一错误不随连续翻页反复弹出。 */
    const reportTranslationError = React.useCallback((error: Error) => {
        if (translationWarning.current !== error.message) {
            translationWarning.current = error.message;
            showSnackbar({ pose: 'error', message: error.message });
        }
    }, [showSnackbar]);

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
    const [pagingDirection, setPagingDirection] = React.useState<'next' | 'prev' | null>(null);

    const swipeRef = React.useRef<{
        startX: number;
        startY: number;
        lockY: number;
        active: boolean;
        deltaY: number;
        samples: Array<{ y: number; t: number }>;
    } | null>(null);
    const draggingRef = React.useRef(false);
    const trackOffsetRef = React.useRef(0);
    const pendingTrackResetRef = React.useRef(false);
    const bounceTimerRef = React.useRef<number | null>(null);
    const finalizePageTransitionRef = React.useRef<(() => void) | null>(null);
    const pageAnimTimerRef = React.useRef<number | null>(null);
    const pagingRef = React.useRef(false);
    const loadedStreamUrlRef = React.useRef<string | null>(null);
    const soughtStreamUrlRef = React.useRef<string | null>(null);
    const frameRevealTokenRef = React.useRef(0);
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
    const trackRef = React.useRef<HTMLDivElement>(null);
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

    /**
     * 直接在 DOM 上更新翻页轨道的位移与过渡样式，拖拽与动画全程零 React 重渲染。
     *
     * @param offsetPx 纵向位移像素值。
     * @param transitionDurationMs 过渡时长（毫秒）；为 null 时关闭过渡并跟手移动。
     */
    const applyTrackStyle = React.useCallback((offsetPx: number, transitionDurationMs: number | null): void => {
        trackOffsetRef.current = offsetPx;
        const track = trackRef.current;
        if (!track) {
            return;
        }
        if (transitionDurationMs !== null && transitionDurationMs > 0) {
            track.style.transition = `transform ${transitionDurationMs}ms cubic-bezier(0.20, 0.68, 0.28, 1)`;
            track.style.willChange = 'transform';
        } else {
            track.style.transition = 'none';
            track.style.willChange = offsetPx !== 0 ? 'transform' : '';
        }
        track.style.transform = offsetPx !== 0 ? `translate3d(0, ${offsetPx}px, 0)` : '';
    }, []);

    const mainSentenceIndex = React.useMemo(
        () => resolveMainSentenceIndex(clipLines),
        [clipLines],
    );

    const detailWord = detail?.word ?? '';
    const highlightForms = React.useMemo(
        () => buildHighlightForms(detailWord, activeClip?.vocabulary),
        [activeClip?.vocabulary, detailWord],
    );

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
            if (bounceTimerRef.current !== null) {
                window.clearTimeout(bounceTimerRef.current);
            }
        };
    }, []);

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
        frameRevealTokenRef.current += 1;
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
                const nextSingle = planRef.current.enabled ? singleLoopRef.current : true;
                preloadThumbnailImage(
                    resolveClipThumbnailUrl(res.clips[nextClipIdx]?.thumbnailUrl, nextSingle),
                );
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
            if (top) {
                const nextSingle = planRef.current.enabled ? singleLoopRef.current : true;
                preloadThumbnailImage(
                    resolveClipThumbnailUrl(top.detail.clips[top.clipIndex]?.thumbnailUrl, nextSingle),
                );
            }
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

    // 若异步切词在翻页结束后才完成（预加载未命中场景），在 React 提交新词 DOM 后绘制前同步归零轨道。
    React.useLayoutEffect(() => {
        if (pendingTrackResetRef.current && !pagingRef.current && !switchingWord) {
            pendingTrackResetRef.current = false;
            applyTrackStyle(0, null);
        }
    }, [applyTrackStyle, clipIndex, switchingWord, visit]);

    /**
     * 以整屏滑移过渡切换到下一条或上一条词（滑出期间保留上一条视频当前画面，不提前切源黑屏）。
     *
     * @param direction 翻页方向（`next` 上滑切下一条，`prev` 下滑回上一条）。
     * @param commit 动画结束后执行的切词提交函数；返回 true 表示新词已同步写入状态，可同帧原子归零轨道。
     * @param flickVelocityPxPerMs 抬手瞬时纵向速度（px/ms）。
     */
    const animatePageTransition = React.useCallback((
        direction: 'next' | 'prev',
        commit: () => boolean,
        flickVelocityPxPerMs = 0,
    ): void => {
        if (finalizePageTransitionRef.current) {
            finalizePageTransitionRef.current();
        }
        if (bounceTimerRef.current !== null) {
            window.clearTimeout(bounceTimerRef.current);
            bounceTimerRef.current = null;
        }
        const viewportH = stageViewportRef.current?.clientHeight || window.innerHeight || 720;
        const targetOffset = direction === 'next' ? -viewportH : viewportH;
        const remainingPx = Math.abs(targetOffset - trackOffsetRef.current);
        const remainingRatio = Math.min(1, remainingPx / Math.max(1, viewportH));
        // 剩余距离越短、沿翻页方向甩动越快，松手后越快落位。
        const forwardSpeed = Math.max(0, direction === 'next' ? -flickVelocityPxPerMs : flickVelocityPxPerMs);
        const durationMs = window.matchMedia('(prefers-reduced-motion: reduce)').matches
            ? 0
            : Math.round(175 + remainingRatio * (200 - Math.min(110, forwardSpeed * 65)));

        pagingRef.current = true;
        setPagingDirection(direction);

        // 仅暂停旧视频（保留当前已渲染画面，不提前更换 src），彻底避免滑出过程中旧视频黑屏。
        videoRef.current?.pause();

        const track = trackRef.current;
        if (track && trackOffsetRef.current === 0) {
            // 从静止态触发（如点击右侧“下一个”按钮）时，先写入起点再读一次布局确保 CSS 过渡稳定触发。
            track.style.transition = 'none';
            track.style.transform = 'translate3d(0, 0, 0)';
            void track.offsetHeight;
        }
        applyTrackStyle(targetOffset, durationMs);

        let settled = false;
        const handleTransitionEnd = (event: TransitionEvent): void => {
            if (event.target !== track || event.propertyName !== 'transform') {
                return;
            }
            finalize();
        };

        const finalize = (): void => {
            if (settled) {
                return;
            }
            settled = true;
            if (track) {
                track.removeEventListener('transitionend', handleTransitionEnd);
            }
            if (pageAnimTimerRef.current !== null) {
                window.clearTimeout(pageAnimTimerRef.current);
                pageAnimTimerRef.current = null;
            }
            finalizePageTransitionRef.current = null;
            pagingRef.current = false;

            // 先通过 flushSync 让 React 同步提交新词 DOM（新封面盖在 video 上），再在同一绘制帧把轨道归零。
            let committedSync = false;
            flushSync(() => {
                setPagingDirection(null);
                committedSync = commit();
            });
            if (committedSync) {
                pendingTrackResetRef.current = false;
                applyTrackStyle(0, null);
            } else {
                pendingTrackResetRef.current = true;
            }

            const video = videoRef.current;
            if (video && !video.paused) {
                setIsPlaying(true);
                if (playStartedAtRef.current === null) {
                    playStartedAtRef.current = performance.now();
                }
            }
        };

        if (durationMs === 0) {
            finalize();
            return;
        }
        finalizePageTransitionRef.current = finalize;
        if (track) {
            track.addEventListener('transitionend', handleTransitionEnd);
        }
        // 以 transitionend 为主，超时定时器仅作安全兜底（避免隐藏标签页等场景下事件未派发）。
        pageAnimTimerRef.current = window.setTimeout(finalize, durationMs + 48);
    }, [applyTrackStyle]);

    /** 触发整屏上滑切到下一个词。 */
    const triggerPagedNextWord = React.useCallback((recordHistory = true, flickVelocityPxPerMs = 0): void => {
        if (pagingRef.current || busy || allWordsRef.current.length === 0) {
            return;
        }
        animatePageTransition('next', () => {
            const pool = allWordsRef.current;
            const validSet = new Set(pool.map((item) => item.word.toLowerCase()));
            const cached = prefetchedNextRef.current;
            if (cached && validSet.has(cached.word.toLowerCase())) {
                void pickNextWord(pool, false, recordHistory);
                return true;
            }
            void pickNextWord(pool, false, recordHistory);
            return false;
        }, flickVelocityPxPerMs);
    }, [animatePageTransition, busy, pickNextWord]);

    /** 触发整屏下滑回到上一个词（直接命中历史缓存，零接口等待）。 */
    const triggerPagedPrevWord = React.useCallback((flickVelocityPxPerMs = 0): void => {
        if (pagingRef.current || busy || historyRef.current.length === 0) {
            return;
        }
        animatePageTransition('prev', () => {
            const popped = historyRef.current.pop();
            const nextTop = historyRef.current[historyRef.current.length - 1];
            setPrevPreview(nextTop ? { detail: nextTop.detail, clipIndex: nextTop.clipIndex } : null);
            if (nextTop) {
                const nextSingle = planRef.current.enabled ? singleLoopRef.current : true;
                preloadThumbnailImage(
                    resolveClipThumbnailUrl(nextTop.detail.clips[nextTop.clipIndex]?.thumbnailUrl, nextSingle),
                );
            }
            setCanGoPrevWord(historyRef.current.length > 0);
            if (popped) {
                cancelAutoPauseTimer();
                applyLoadedWordDetail(popped.detail, popped.clipIndex, false);
                return true;
            }
            return true;
        }, flickVelocityPxPerMs);
    }, [animatePageTransition, applyLoadedWordDetail, busy, cancelAutoPauseTimer]);

    // 1:1 真实整屏上下滑动切词手势：DOM 直驱位移（零 React 重渲染）、支持连滑打断与瞬时速度判别。
    const handleStageTouchStart = (event: React.TouchEvent<HTMLDivElement>): void => {
        if (event.touches.length !== 1 || busy || panelOpen || modeMenuOpen) {
            return;
        }
        const target = event.target as HTMLElement | null;
        if (target?.closest('button, .wander-mode-dropdown')) {
            return;
        }
        // 若上一页翻页动画仍在收尾，立即落位提交，保证连续快速刷词不吞手势。
        if (finalizePageTransitionRef.current) {
            finalizePageTransitionRef.current();
        }
        if (bounceTimerRef.current !== null) {
            window.clearTimeout(bounceTimerRef.current);
            bounceTimerRef.current = null;
        }
        const touch = event.touches[0];
        if (trackOffsetRef.current !== 0) {
            applyTrackStyle(0, null);
        }
        swipeRef.current = {
            startX: touch.clientX,
            startY: touch.clientY,
            lockY: 0,
            active: false,
            deltaY: 0,
            samples: [],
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
        const now = performance.now();

        if (!s.active) {
            if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 8) {
                swipeRef.current = null;
                return;
            }
            if (Math.abs(dy) > 8) {
                s.active = true;
                // 扣除死区阈值，避免起滑第一帧突然跳变 8px。
                s.lockY = dy;
                draggingRef.current = true;
                setPressedSlotIdx(null);
                s.samples = [{ y: touch.clientY, t: now }];
            }
        }
        if (s.active) {
            const viewportH = stageViewportRef.current?.clientHeight || window.innerHeight || 720;
            const rawDy = dy - s.lockY;
            // 无历史词时向下滑加轻阻尼；其余方向 1:1 真实跟手推动整屏。
            const offset = rawDy > 0 && !canGoPrevWord
                ? Math.min(72, rawDy * 0.18)
                : Math.max(-viewportH, Math.min(viewportH, rawDy));
            s.deltaY = offset;
            s.samples.push({ y: touch.clientY, t: now });
            // 仅保留最近 100ms 采样点以计算抬手瞬时速度。
            while (s.samples.length > 2 && now - s.samples[0].t > 100) {
                s.samples.shift();
            }
            applyTrackStyle(offset, null);
        }
    };

    /** 按拖动距离和松手前的有效速度决定翻页或回弹，停住后不沿用早先的甩动速度。 */
    const handleStageTouchEnd = (): void => {
        const s = swipeRef.current;
        swipeRef.current = null;
        draggingRef.current = false;
        if (!s || !s.active) {
            return;
        }
        // 发生过滑动拖拽时，吞掉紧随其后的合成 click，避免误触发播放/暂停。
        suppressNextClickRef.current = true;
        window.setTimeout(() => {
            suppressNextClickRef.current = false;
        }, 260);

        const viewportH = stageViewportRef.current?.clientHeight || window.innerHeight || 720;
        let velocity = 0;
        if (s.samples.length >= 2) {
            const first = s.samples[0];
            const last = s.samples[s.samples.length - 1];
            const dt = last.t - first.t;
            if (dt >= 8 && performance.now() - last.t <= 100) {
                velocity = (last.y - first.y) / dt;
            }
        }
        const threshold = viewportH * 0.16;

        if (s.deltaY <= -threshold || (s.deltaY <= -28 && velocity <= -0.35)) {
            tapFeedback();
            triggerPagedNextWord(true, velocity);
            return;
        }
        if (canGoPrevWord && (s.deltaY >= threshold || (s.deltaY >= 28 && velocity >= 0.35))) {
            tapFeedback();
            triggerPagedPrevWord(velocity);
            return;
        }

        // 未达翻页阈值，按偏移比例舒缓回弹到原位，回弹结束后清理合成层属性。
        const bounceMs = window.matchMedia('(prefers-reduced-motion: reduce)').matches
            ? 0
            : Math.round(190 + Math.min(60, Math.abs(s.deltaY) / viewportH * 360));
        applyTrackStyle(0, bounceMs);
        bounceTimerRef.current = window.setTimeout(() => {
            bounceTimerRef.current = null;
            if (!draggingRef.current && !pagingRef.current) {
                applyTrackStyle(0, null);
            }
        }, bounceMs + 30);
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
        const startSec = roundClipTime(target.start - WANDER_PREROLL_SEC);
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
     * 等待浏览器视频合成器真正将目标时间点的首帧上屏后再揭开封面图，
     * 消除 `onCanPlay` / `onSeeked` 早于 GPU 上屏或 seek 前误吐出 t=0 帧导致的偶发闪烁。
     *
     * @param video 当前视频元素。
     * @param expectedStreamUrl 期望的视频流地址。
     * @param expectedStartSec 期望的起播时间点（秒）。
     */
    const scheduleRevealWhenFramePresented = React.useCallback((
        video: HTMLVideoElement,
        expectedStreamUrl: string,
        expectedStartSec: number,
    ): void => {
        const token = frameRevealTokenRef.current + 1;
        frameRevealTokenRef.current = token;

        const isStillCurrent = (): boolean => (
            frameRevealTokenRef.current === token
            && !pagingRef.current
            && loadedStreamUrlRef.current === expectedStreamUrl
            && soughtStreamUrlRef.current === expectedStreamUrl
        );

        const rvfc = (video as HTMLVideoElement & {
            requestVideoFrameCallback?: (
                cb: (now: number, metadata: { mediaTime?: number }) => void,
            ) => number;
        }).requestVideoFrameCallback;

        if (typeof rvfc === 'function') {
            let targetFramesSeen = 0;
            let totalAttempts = 0;
            const onFrame = (_now: number, metadata: { mediaTime?: number }): void => {
                if (!isStillCurrent()) {
                    return;
                }
                const mediaTime = typeof metadata?.mediaTime === 'number'
                    ? metadata.mediaTime
                    : video.currentTime;
                const reachedTarget = expectedStartSec <= 0.25
                    || mediaTime >= expectedStartSec - 0.35
                    || totalAttempts >= 16;
                if (video.seeking || !reachedTarget) {
                    totalAttempts += 1;
                    rvfc.call(video, onFrame);
                    return;
                }
                // 播放态等待目标时间点的第 2 个视频帧进入合成器，确保 Android MediaCodec SurfaceTexture 已完成首帧纹理提交后再撤封面。
                targetFramesSeen += 1;
                if (!video.paused && targetFramesSeen < 2) {
                    rvfc.call(video, onFrame);
                    return;
                }
                window.requestAnimationFrame(() => {
                    if (isStillCurrent() && !video.seeking && video.readyState >= 2) {
                        setVideoReady(true);
                    }
                });
            };
            rvfc.call(video, onFrame);
            return;
        }

        // 不支持 requestVideoFrameCallback 的旧内核兜底：等待两帧绘制后再揭开封面。
        window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
                if (isStillCurrent() && !video.seeking && video.readyState >= 2) {
                    setVideoReady(true);
                }
            });
        });
    }, []);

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
        video.playbackRate = speedRef.current;

        const currentStream = activeClip?.streamUrl ?? null;
        const alreadySought = Boolean(currentStream && soughtStreamUrlRef.current === currentStream);
        const startIdx = singleLoopRef.current ? mainSentenceIndex : 0;
        const targetLine = clipLines[startIdx];
        const targetStartSec = singleLoopRef.current && targetLine
            ? roundClipTime(targetLine.start - WANDER_PREROLL_SEC)
            : 0;

        if (!alreadySought) {
            if (singleLoopRef.current && targetLine) {
                seekTargetRef.current = startIdx;
                video.currentTime = targetStartSec;
            } else {
                seekTargetRef.current = 0;
                video.currentTime = 0;
            }
            if (currentStream) {
                soughtStreamUrlRef.current = currentStream;
                scheduleRevealWhenFramePresented(video, currentStream, targetStartSec);
            }
        } else {
            seekTargetRef.current = null;
            if (currentStream) {
                scheduleRevealWhenFramePresented(video, currentStream, targetStartSec);
            }
        }

        if (!blockedRef.current && !userPausedRef.current) {
            tryPlayVideo(video);
        }
    }, [activeClip, activeClipKey, clipIndex, clipLines, mainSentenceIndex, scheduleRevealWhenFramePresented, tryPlayVideo, visit]);

    /**
     * 兜底处理：当视频处于暂停态完成 seek（部分内核暂停时不派发 requestVideoFrameCallback）时，等待两帧绘制后揭开封面。
     */
    const markVideoFrameReadyIfPaused = React.useCallback((video: HTMLVideoElement): void => {
        if (!video.paused || pagingRef.current || video.seeking || video.readyState < 2) {
            return;
        }
        const expectedStream = activeClip?.streamUrl;
        if (!expectedStream || loadedStreamUrlRef.current !== expectedStream || soughtStreamUrlRef.current !== expectedStream) {
            return;
        }
        const token = frameRevealTokenRef.current;
        window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
                if (
                    frameRevealTokenRef.current === token
                    && !pagingRef.current
                    && !video.seeking
                    && video.readyState >= 2
                ) {
                    setVideoReady(true);
                }
            });
        });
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
            ? roundClipTime(lines[loopIdx].start - WANDER_PREROLL_SEC)
            : 0;
        video.playbackRate = speedRef.current;
        video.currentTime = startSec;
        void video.play().catch(() => {});
    }, [pickNextWord, resetClipPlaybackState]);

    // 50ms 精确定时器驱动单句边界检测与整段字幕跟踪（拖拽或翻页期间跳过）
    React.useEffect(() => {
        if (!activeClipKey || blocked || userPaused) {
            return;
        }
        const timer = window.setInterval(() => {
            const video = videoRef.current;
            if (!video || waitingRef.current || draggingRef.current || pagingRef.current) {
                return;
            }
            const posSec = video.currentTime;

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

    useNativePictureInPicture(isPlaying && !videoError && !userPaused, handleTogglePlay);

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
            showSnackbar({ pose: 'error', message: err instanceof Error ? err.message : t('撤销失败', 'Undo failed') });
        } finally {
            setMarkingMastered(false);
        }
    };

    /** 确认标记成功后切换到下一词，保留原片段位置用于撤销。 */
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

            tapFeedback();
            showSnackbar({
                pose: 'mastered',
                message: t(`已标记「${targetWord}」为已熟悉`, `Marked "${targetWord}" as mastered`),
                actionLabel: t('撤销', 'Undo'),
                onAction: () => {
                    void handleUndoMastered(targetWord, prevClipIdx, prevClipCount);
                },
            });
        } catch (err: unknown) {
            showSnackbar({ pose: 'error', message: err instanceof Error ? err.message : t('标记已熟悉失败', 'Failed to mark mastered') });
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

    const effectiveWaiting = waiting && !blocked && !userPaused;
    const autoBadgeText = effectiveWaiting
        ? t('即将切换', 'Switching...')
        : plan.enabled
            ? t(`自动 ${iteration}/${plan.repeats}`, `Auto ${iteration}/${plan.repeats}`)
            : null;
    const neighborSingleLoop = plan.enabled ? singleSentenceLoop : true;
    const activePosterUrl = resolveClipThumbnailUrl(activeClip?.thumbnailUrl, singleSentenceLoop);

    return (
        <div className="view wander-view wander-tiktok">
            {!detail && <MobileTopBar title={t('词汇漫游', 'Wander')} />}
            {loading && !detail ? (
                <PageState loading />
            ) : error && !detail ? (
                <PageState
                    pose="error"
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
                    pose={sessionStats.masteredCount > 0 ? 'smile' : 'blink'}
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
                        ref={trackRef}
                        className="wander-feed-track"
                    >
                        {/* 上槽：上一个词全屏预览卡（向下滑时从顶部真实拉入） */}
                        {canGoPrevWord && (
                            <WanderNeighborCard
                                preview={prevPreview}
                                slot="prev"
                                mode={mode}
                                singleLoop={neighborSingleLoop}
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
                                {/* 首帧封面垫图常驻渲染：仅在新视频尚未解码出首帧时覆盖，滑出旧视频时保持隐藏以保留旧视频实时画面 */}
                                {activePosterUrl && !videoError && (
                                    <img
                                        key={activePosterUrl}
                                        className={`wander-feed-poster${videoReady ? ' hidden' : ''}`}
                                        src={activePosterUrl}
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
                                    preload="auto"
                                    onLoadedMetadata={() => {
                                        if (pagingRef.current) {
                                            return;
                                        }
                                        setVideoError(null);
                                        applyInitialClipSeek();
                                    }}
                                    onSeeked={(event) => markVideoFrameReadyIfPaused(event.currentTarget)}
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
                                    onPlay={() => {
                                        if (pagingRef.current) {
                                            return;
                                        }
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
                                {!videoError && pagingDirection === null && userPaused && (
                                    <div className="wander-play-overlay" aria-hidden="true">
                                        <Play size={30} fill="currentColor" />
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    {/* 底部暗幕渐隐随当前卡片字幕滚动，保证字幕可读性 */}
                    <div className="wander-scrim-bottom" aria-hidden="true" />

                    {/* 左下悬浮文案与字幕区（音标释义 + 中心固定三行槽位，随当前视频卡片一起滚动） */}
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
                                                    {renderHighlightedEn(line.en, highlightForms)}
                                                </div>
                                            )}
                                            {isCenter && !hideChinese && (
                                                <WanderTranslation line={line} onError={reportTranslationError} />
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        ) : null}
                    </div>
                        </div>

                        {/* 下槽：下一个预加载词全屏预览卡（向上滑时从底部 1:1 真实滑上来） */}
                        <WanderNeighborCard
                            preview={nextPreview}
                            slot="next"
                            mode={mode}
                            singleLoop={neighborSingleLoop}
                        />
                    </div>

                    {/* 以下为固定在视口上的全局常驻层：顶部暗幕、顶栏与右侧操作栏，不随视频卡片滚动 */}
                    <div className="wander-scrim-top" aria-hidden="true" />

                    {/* 固定悬浮顶栏：菜单 + 当前词 + 朗读 | 听力模式 + 更多 */}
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

                    {/* 右侧固定抖音风竖排悬浮操作栏 */}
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
