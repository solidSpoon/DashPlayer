import React from 'react';
import { useParams } from 'react-router-dom';
import {
    Check,
    ChevronLeft,
    ChevronRight,
    Loader2,
    Menu,
    RotateCcw,
    Shuffle,
} from 'lucide-react';
import type {
    MobileWanderWordItem,
    MobileWordClipsDetail,
} from '@/common/contracts/mobile-web';
import { mobileApi } from './api';
import { t } from './lib';
import MobileDrawer from './MobileDrawer';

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
 * 手机网页版词汇漫游页，布局与交互对齐 Android 端 `VocabularyWanderScreen`。
 */
const VocabularyWanderPage = () => {
    const { word: routeWord } = useParams<{ word?: string }>();
    const [drawerOpen, setDrawerOpen] = React.useState(false);
    const [candidates, setCandidates] = React.useState<MobileWanderWordItem[]>([]);
    const [currentWord, setCurrentWord] = React.useState<string | null>(routeWord ? decodeURIComponent(routeWord) : null);
    const [detail, setDetail] = React.useState<MobileWordClipsDetail | null>(null);
    const [clipIndex, setClipIndex] = React.useState(0);
    const [loadingList, setLoadingList] = React.useState(true);
    const [loadingWord, setLoadingWord] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [mastering, setMastering] = React.useState(false);
    const [showDefinitions, setShowDefinitions] = React.useState(true);
    const [activeClipLine, setActiveClipLine] = React.useState<number | null>(null);

    const bagRef = React.useRef<string[]>([]);
    const videoRef = React.useRef<HTMLVideoElement>(null);

    const pickNextFromBag = React.useCallback((pool: MobileWanderWordItem[], excludeWord: string | null): string | null => {
        const validSet = new Set(pool.map((item) => item.word));
        bagRef.current = bagRef.current.filter((w) => validSet.has(w) && w !== excludeWord);
        if (bagRef.current.length === 0) {
            const fresh = pool.map((item) => item.word).filter((w) => w !== excludeWord);
            if (fresh.length === 0) {
                return pool[0]?.word ?? null;
            }
            bagRef.current = shuffleWords(fresh);
        }
        return bagRef.current.pop() ?? null;
    }, []);

    React.useEffect(() => {
        document.title = `${t('词汇漫游', 'Vocabulary wander')} · DashPlayer`;
        let cancelled = false;
        mobileApi.listWanderWords()
            .then((list) => {
                if (cancelled) {
                    return;
                }
                setCandidates(list);
                setError(null);
                setLoadingList(false);
                if (!routeWord && list.length > 0) {
                    const first = pickNextFromBag(list, null);
                    setCurrentWord(first);
                }
            })
            .catch((err: unknown) => {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : String(err));
                    setLoadingList(false);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [pickNextFromBag, routeWord]);

    React.useEffect(() => {
        if (!currentWord) {
            return;
        }
        let cancelled = false;
        mobileApi.getWordClips(currentWord)
            .then((res) => {
                if (cancelled) {
                    return;
                }
                setDetail(res);
                setClipIndex(0);
                setError(null);
                setLoadingWord(false);
            })
            .catch((err: unknown) => {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : String(err));
                    setLoadingWord(false);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [currentWord]);

    const currentClip = detail?.clips[clipIndex] ?? null;

    const handleReplay = (): void => {
        const video = videoRef.current;
        if (!video) {
            return;
        }
        video.currentTime = 0;
        void video.play().catch(() => {});
    };

    const handleNextWord = (): void => {
        const next = pickNextFromBag(candidates, currentWord);
        if (next) {
            setLoadingWord(true);
            setCurrentWord(next);
        }
    };

    const handleMarkMastered = async (): Promise<void> => {
        if (!currentWord || mastering) {
            return;
        }
        setMastering(true);
        try {
            await mobileApi.setWordMastered(currentWord, true);
            const remaining = candidates.filter((item) => item.word !== currentWord);
            setCandidates(remaining);
            const next = pickNextFromBag(remaining, currentWord);
            setCurrentWord(next);
            if (!next) {
                setDetail(null);
            }
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setMastering(false);
        }
    };

    const handleClipTimeUpdate = (): void => {
        const video = videoRef.current;
        if (!video || !currentClip) {
            return;
        }
        const tSec = video.currentTime;
        const found = currentClip.clipContent.find((line) => tSec >= line.start - 0.05 && tSec <= line.end + 0.08);
        setActiveClipLine(found ? found.index : null);
    };

    const handleSeekClipLine = (startSec: number, lineIndex: number): void => {
        const video = videoRef.current;
        if (!video) {
            return;
        }
        setActiveClipLine(lineIndex);
        video.currentTime = Math.max(0, startSec - 0.08);
        void video.play().catch(() => {});
    };

    const handleVideoClick = (): void => {
        const video = videoRef.current;
        if (!video) {
            return;
        }
        if (video.paused) {
            void video.play().catch(() => {});
        } else {
            video.pause();
        }
    };

    return (
        <div className="view dl-view">
            <header className="dl-head">
                <button
                    type="button"
                    className="dl-icon-btn"
                    aria-label={t('打开菜单', 'Open menu')}
                    onClick={() => setDrawerOpen(true)}
                >
                    <Menu size={21} />
                </button>
                <div className="dl-head-text">
                    <div className="dl-head-title">{t('词汇漫游', 'Vocabulary wander')}</div>
                    <div className="dl-head-sub">
                        {candidates.length > 0
                            ? t(`待复习 ${candidates.length} 个词`, `${candidates.length} words to review`)
                            : t('从视频语境中随机复习生词', 'Review words in real video clips')}
                    </div>
                </div>
            </header>

            {error && <div className="dl-error-bar">{error}</div>}

            {loadingList ? (
                <div className="state">
                    <Loader2 size={24} className="dl-spin" />
                </div>
            ) : !currentWord || (!loadingWord && (!detail || detail.clips.length === 0)) ? (
                <div className="state">
                    <div className="state-title">{t('暂无可漫游的词汇片段', 'No clips to wander')}</div>
                    <div className="state-text">
                        {t(
                            '先在电脑端词汇工坊为生词生成视频学习片段，手机端就能在这里随机刷词。',
                            'Generate vocabulary clips in desktop DashPlayer first, then review them here.',
                        )}
                    </div>
                </div>
            ) : (
                <>
                    {/* 视频区固定在顶栏下方，不参与内容区压缩与滚动，避免被字幕和释义挤压遮挡 */}
                    {currentClip && (
                        <div className="wander-video-pinned">
                            <div className="wander-video-box">
                                {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                                <video
                                    key={currentClip.key}
                                    ref={videoRef}
                                    className="wander-video"
                                    playsInline
                                    autoPlay
                                    preload="auto"
                                    src={currentClip.streamUrl}
                                    onClick={handleVideoClick}
                                    onTimeUpdate={handleClipTimeUpdate}
                                />
                            </div>
                            <div className="wander-video-meta">
                                <span className="wander-source">{currentClip.videoName}</span>
                                {detail && detail.clips.length > 1 && (
                                    <div className="wander-clip-nav">
                                        <button
                                            type="button"
                                            className="wander-mini-btn"
                                            disabled={clipIndex <= 0}
                                            onClick={() => {
                                                setClipIndex((i) => Math.max(0, i - 1));
                                                setActiveClipLine(null);
                                            }}
                                            aria-label={t('上一个片段', 'Previous clip')}
                                        >
                                            <ChevronLeft size={16} />
                                        </button>
                                        <span>{`${clipIndex + 1} / ${detail.clips.length}`}</span>
                                        <button
                                            type="button"
                                            className="wander-mini-btn"
                                            disabled={clipIndex >= detail.clips.length - 1}
                                            onClick={() => {
                                                setClipIndex((i) => Math.min(detail.clips.length - 1, i + 1));
                                                setActiveClipLine(null);
                                            }}
                                            aria-label={t('下一个片段', 'Next clip')}
                                        >
                                            <ChevronRight size={16} />
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    <div className="wander-body">
                        <div className="wander-card">
                            <div className="wander-word-row">
                                <div>
                                    <div className="wander-word">{detail?.word ?? currentWord}</div>
                                    {detail?.definition?.phonetic && (
                                        <div className="wander-phonetic">{detail.definition.phonetic}</div>
                                    )}
                                </div>
                                <button
                                    type="button"
                                    className="dl-fold-btn"
                                    onClick={() => setShowDefinitions((prev) => !prev)}
                                >
                                    {showDefinitions ? t('隐藏释义', 'Hide') : t('显示释义', 'Show')}
                                </button>
                            </div>

                            {showDefinitions && detail?.definition?.definitions && detail.definition.definitions.length > 0 && (
                                <div className="wander-defs">
                                    {detail.definition.definitions.slice(0, 4).map((def, idx) => (
                                        <div key={idx} className="wander-def-line">
                                            {def.partOfSpeech && <span className="wander-pos">{def.partOfSpeech}</span>}
                                            <span>{def.meaning}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        {currentClip && currentClip.clipContent.length > 0 && (
                            <div className="wander-subs">
                                {currentClip.clipContent.map((line) => {
                                    const isPlayingLine = activeClipLine === line.index;
                                    return (
                                        <button
                                            key={line.index}
                                            type="button"
                                            className={`wander-sub-line${line.isClip ? ' core' : ''}${isPlayingLine ? ' playing' : ''}`}
                                            onClick={() => handleSeekClipLine(line.start, line.index)}
                                        >
                                            <div className="wander-sub-en">{line.en}</div>
                                            {line.zh && <div className="wander-sub-zh">{line.zh}</div>}
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    <div className="wander-dock">
                        <button
                            type="button"
                            className="dl-secondary-btn"
                            disabled={mastering}
                            onClick={() => void handleMarkMastered()}
                        >
                            <Check size={16} />
                            <span>{t('已熟悉', 'Mastered')}</span>
                        </button>
                        <button
                            type="button"
                            className="dl-primary-btn"
                            onClick={handleReplay}
                        >
                            <RotateCcw size={16} />
                            <span>{t('重播', 'Replay')}</span>
                        </button>
                        <button
                            type="button"
                            className="dl-secondary-btn"
                            disabled={candidates.length <= 1}
                            onClick={handleNextWord}
                        >
                            <Shuffle size={16} />
                            <span>{t('下一个', 'Next')}</span>
                        </button>
                    </div>
                </>
            )}

            <MobileDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
        </div>
    );
};

export default VocabularyWanderPage;
