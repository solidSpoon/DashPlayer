import React from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { LocateFixed, Subtitles } from 'lucide-react';
import { Virtuoso } from 'react-virtuoso';
import type { MobileVideoTranscriptionStatus, MobileWatchDetail } from '@/common/contracts/mobile-web';
import type { PlaybackModePresetDTO } from '@/common/contracts/playback-mode';
import { mobileApi } from './api';
import DictionaryBar from './DictionaryBar';
import MainSubtitle from './MainSubtitle';
import PauseMenu from './PauseMenu';
import PlaybackControls from './PlaybackControls';
import SettingsSheet, { getMobilePresetDisplayName } from './SettingsSheet';
import SubtitleRow from './SubtitleRow';
import VideoBar from './VideoBar';
import { t } from './lib';
import { useWatchPlayer } from './useWatchPlayer';

/**
 * 字幕列表末尾的占位：把最后一行的滚动余量抬到控制坞上方。
 *
 * 必须定义在组件外：Virtuoso 的 components 每次渲染换引用会重挂 Footer，滚动会跳。
 */
const SubtitleListTail = () => <div className="subs-tail" aria-hidden="true" />;

/** Virtuoso 的自定义组件，空定义一次、全局复用。 */
const VIRTUOSO_COMPONENTS = { Footer: SubtitleListTail };

/**
 * 播放页主体：视频、字幕列表、底部三键和设置面板。
 *
 * 播放器返回值在这里**逐个解构**，不要改回 `player.xxx` 的写法：
 * useWatchPlayer 的返回对象里同时装着若干个 ref（videoRef / virtuosoRef /
 * dictRef / scrollerRef），React Compiler 会把「装着 ref 的对象」整体当成
 * ref 结构，于是渲染期读它的任何属性都会被 `react-hooks/refs` 判为
 * “Cannot access refs during render”。解构后每个字段各自独立，编译器只把
 * 真正的 ref 当 ref，也能正常为这个组件做记忆化。
 *
 * @param detail 播放详情。
 */
const WatchPlayer = ({
    detail,
    autoStartTranscription,
    onRefreshSubtitles,
}: {
    detail: MobileWatchDetail;
    autoStartTranscription: boolean;
    onRefreshSubtitles: () => Promise<void>;
}) => {
    const [transcription, setTranscription] = React.useState<MobileVideoTranscriptionStatus | null>(null);
    const [transcriptionNotice, setTranscriptionNotice] = React.useState<string | null>(null);
    const [presets, setPresets] = React.useState<PlaybackModePresetDTO[]>([]);
    const [activePresetId, setActivePresetId] = React.useState<string | null>(null);
    const autoStartedRef = React.useRef(false);

    const isTranscribing = transcription?.status === 'init' || transcription?.status === 'in_progress';
    const effectiveDetail = React.useMemo<MobileWatchDetail>(() => {
        const incremental = transcription?.incrementalSubtitles ?? [];
        if (isTranscribing && incremental.length > 0) {
            return { ...detail, subtitles: incremental };
        }
        if (detail.subtitles.length === 0 && incremental.length > 0) {
            return { ...detail, subtitles: incremental };
        }
        return detail;
    }, [detail, isTranscribing, transcription]);

    const {
        videoRef,
        virtuosoRef,
        dictRef,
        handleScrollerRef,
        currentIndex,
        currentLine,
        currentTranslation,
        showEnglish,
        showTranslation,
        showFollow,
        videoError,
        paused,
        position,
        duration,
        settingsOpen,
        dict,
        repeatOn,
        autoPauseOn,
        speed,
        theme,
        openSettings,
        closeSettings,
        toggleEnglish,
        toggleTranslation,
        followCurrent,
        toggleRepeat,
        toggleAutoPause,
        changeSpeed,
        changeTheme,
        seekLine,
        togglePlay,
        seekTo,
        enterFullscreen,
        stepLine,
        replayCurrent,
        lookupWord,
        handleScroll,
        handleUserScroll,
        handleRangeChanged,
        handleLoadedMetadata,
        handleTimeUpdate,
        handleSeeking,
        handleSeeked,
        handlePause,
        handlePlay,
        handleEnded,
        handleError,
        handleLoadedData,
    } = useWatchPlayer(effectiveDetail);
    const navigate = useNavigate();
    const pauseMenuOpen = paused && !videoError;

    const startTranscription = React.useCallback(async () => {
        setTranscriptionNotice(null);
        try {
            const currentPos = videoRef.current ? videoRef.current.currentTime : undefined;
            const res = await mobileApi.startVideoTranscription(detail.id, currentPos);
            if (res.modelMissing) {
                setTranscriptionNotice(res.message || t('电脑端字幕模型尚未下载', 'Subtitle model not downloaded on computer'));
                return;
            }
            if (res.started) {
                setTranscription({ status: 'init', progress: null, incrementalSubtitles: [] });
            }
        } catch (err: unknown) {
            setTranscriptionNotice(err instanceof Error ? err.message : String(err));
        }
    }, [detail.id, videoRef]);

    const cancelTranscription = React.useCallback(async () => {
        try {
            await mobileApi.cancelVideoTranscription(detail.id);
            const latest = await mobileApi.getVideoTranscriptionStatus(detail.id);
            setTranscription(latest);
        } catch (err: unknown) {
            setTranscriptionNotice(err instanceof Error ? err.message : String(err));
        }
    }, [detail.id]);

    // 首次进入拉取字幕生成状态与共享播放模式预设
    React.useEffect(() => {
        let cancelled = false;
        void mobileApi.getVideoTranscriptionStatus(detail.id)
            .then((st) => {
                if (!cancelled) {
                    setTranscription(st);
                }
            })
            .catch(() => {});
        void mobileApi.getPlaybackModes()
            .then((cfg) => {
                if (!cancelled && cfg.presets.length > 0) {
                    setPresets(cfg.presets);
                }
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [detail.id]);

    // 从下载页点「生成字幕」跳转过来时自动触发一次转录
    React.useEffect(() => {
        if (!autoStartTranscription || autoStartedRef.current || detail.subtitles.length > 0) {
            return;
        }
        autoStartedRef.current = true;
        let cancelled = false;
        const currentPos = videoRef.current ? videoRef.current.currentTime : undefined;
        mobileApi.startVideoTranscription(detail.id, currentPos)
            .then((res) => {
                if (cancelled) {
                    return;
                }
                if (res.modelMissing) {
                    setTranscriptionNotice(res.message || t('电脑端字幕模型尚未下载', 'Subtitle model not downloaded on computer'));
                } else if (res.started) {
                    setTranscription({ status: 'init', progress: null, incrementalSubtitles: [] });
                }
            })
            .catch((err: unknown) => {
                if (!cancelled) {
                    setTranscriptionNotice(err instanceof Error ? err.message : String(err));
                }
            });
        return () => {
            cancelled = true;
        };
    }, [autoStartTranscription, detail.id, detail.subtitles.length, videoRef]);

    // 转录进行中定时轮询并上报当前播放位置，完成后热加载正式字幕
    React.useEffect(() => {
        if (!isTranscribing) {
            return;
        }
        let cancelled = false;
        const timer = window.setInterval(() => {
            const currentPos = videoRef.current ? videoRef.current.currentTime : undefined;
            void mobileApi.getVideoTranscriptionStatus(detail.id, currentPos)
                .then((latest) => {
                    if (cancelled) {
                        return;
                    }
                    setTranscription(latest);
                    if (latest.status === 'done') {
                        void onRefreshSubtitles();
                    }
                })
                .catch(() => {});
        }, 1500);
        return () => {
            cancelled = true;
            window.clearInterval(timer);
        };
    }, [detail.id, isTranscribing, onRefreshSubtitles, videoRef]);

    // 切回前台且当前暂停时，静默同步电脑端最新进度（不改变暂停状态）
    React.useEffect(() => {
        const handleVisibility = (): void => {
            const video = videoRef.current;
            if (document.visibilityState !== 'visible' || !video || !video.paused) {
                return;
            }
            void mobileApi.getProgress(detail.id)
                .then((remotePos) => {
                    if (!video.paused) {
                        return;
                    }
                    if (Math.abs(remotePos - video.currentTime) >= 3) {
                        video.currentTime = remotePos;
                    }
                })
                .catch(() => {});
        };
        document.addEventListener('visibilitychange', handleVisibility);
        return () => document.removeEventListener('visibilitychange', handleVisibility);
    }, [detail.id, videoRef]);

    const handleSelectPreset = (preset: PlaybackModePresetDTO): void => {
        setActivePresetId(preset.id);
        const targetRate = preset.speed.mode === 'progressive'
            ? (preset.speed.rates[0] ?? 1.0)
            : preset.speed.rate;
        changeSpeed(targetRate);
        const wantRepeat = preset.repeat.type === 'infinite' || (preset.repeat.type === 'count' && preset.repeat.times > 1);
        if (wantRepeat !== repeatOn) {
            toggleRepeat();
        }
        const wantAutoPause = preset.gap.mode === 'manual';
        if (wantAutoPause !== autoPauseOn) {
            toggleAutoPause();
        }
    };

    const activePreset = presets.find((p) => p.id === activePresetId);
    const modeLabel = activePreset
        ? getMobilePresetDisplayName(activePreset)
        : repeatOn
            ? t('循环', 'Repeat')
            : autoPauseOn
                ? t('句末暂停', 'Pause')
                : speed !== 1
                    ? `${speed}×`
                    : t('常规', 'Normal');

    const transcriptionBadge = isTranscribing
        ? (transcription?.status === 'init'
            ? t('排队中', 'Queued')
            : transcription?.progress != null
                ? `${transcription.progress}%`
                : t('生成中', 'Generating'))
        : null;

    /**
     * 点视频切播放 / 暂停。
     *
     * 视频上所有控件（圆钮、进度条）都叠在它上面，点它们不能顺带切到播放，
     * 所以先看事件源是不是落在了交互元素里。
     *
     * @param event 点击事件。
     */
    const handlePlayerClick = (event: React.MouseEvent<HTMLDivElement>): void => {
        if (videoError) {
            return;
        }
        if ((event.target as HTMLElement).closest('button, input, a')) {
            return;
        }
        togglePlay();
    };

    return (
        <div className="view watch">
            {/* 点视频切播放/暂停是触屏习惯；键盘和读屏用户走 VideoBar 里的播放键（有 aria-label）。 */}
            {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
            <div className={`player${detail.isAudio ? ' audio' : ''}`} onClick={handlePlayerClick}>
                {/* 字幕由页面自绘，不使用 WebVTT track，关闭 jsx-a11y 的 captions 规则。 */}
                {/* 不用 controls：iOS 会在暂停时浮出系统控件层，位置不受页面控制且会和叠在视频上的圆钮重叠；
                    播放/进度/全屏由 VideoBar 自绘。 */}
                {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                <video
                    ref={videoRef}
                    playsInline
                    preload="metadata"
                    src={detail.streamUrl}
                    onLoadedMetadata={handleLoadedMetadata}
                    onTimeUpdate={handleTimeUpdate}
                    onSeeking={handleSeeking}
                    onSeeked={handleSeeked}
                    onPause={handlePause}
                    onPlay={handlePlay}
                    onEnded={handleEnded}
                    onError={handleError}
                    onLoadedData={handleLoadedData}
                />
                {videoError && (
                    <div className="video-note">
                        <div className="video-note-title">
                            {t('手机浏览器放不了这个格式', 'This format cannot play in the phone browser')}
                        </div>
                        <div className="video-note-text">
                            {t(
                                '可以回到电脑上，用 DashPlayer 的「播放修复」生成 MP4 后再试。',
                                'Run Playback Repair in DashPlayer on your computer to make an MP4, then try again.',
                            )}
                        </div>
                    </div>
                )}
                <PauseMenu
                    open={pauseMenuOpen}
                    modeLabel={modeLabel}
                    transcriptionBadge={transcriptionBadge}
                    onSettings={openSettings}
                    onHome={() => navigate('/', { replace: true })}
                />
                <VideoBar
                    paused={paused}
                    position={position}
                    duration={duration}
                    disabled={videoError}
                    onTogglePlay={togglePlay}
                    onSeek={seekTo}
                    onFullscreen={enterFullscreen}
                />
            </div>

            <div className="subs-wrap">
                <MainSubtitle
                    line={currentLine}
                    translation={currentTranslation}
                    showEnglish={showEnglish}
                    showTranslation={showTranslation}
                    onWord={lookupWord}
                    onLongPress={openSettings}
                />
                <div
                    className="subs"
                    onTouchMove={handleUserScroll}
                    onWheel={handleUserScroll}
                >
                    {effectiveDetail.subtitles.length === 0 ? (
                        <div className="subs-empty">
                            <div>{t('当前视频暂无字幕', 'No subtitles matched this video.')}</div>
                            {transcriptionNotice && <div className="subs-empty-err">{transcriptionNotice}</div>}
                            {isTranscribing ? (
                                <button
                                    type="button"
                                    className="dl-secondary-btn"
                                    onClick={() => void cancelTranscription()}
                                >
                                    {t(`字幕生成中（${transcriptionBadge ?? ''}）· 取消`, `Generating (${transcriptionBadge ?? ''}) · Cancel`)}
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    className="dl-primary-btn"
                                    onClick={() => void startTranscription()}
                                >
                                    <Subtitles size={16} />
                                    <span>{t('在电脑端生成字幕', 'Generate subtitles on computer')}</span>
                                </button>
                            )}
                        </div>
                    ) : (
                        <Virtuoso
                            ref={virtuosoRef}
                            scrollerRef={handleScrollerRef}
                            style={{ height: '100%' }}
                            data={effectiveDetail.subtitles}
                            components={VIRTUOSO_COMPONENTS}
                            computeItemKey={(index) => index}
                            defaultItemHeight={42}
                            increaseViewportBy={300}
                            minOverscanItemCount={{ top: 4, bottom: 8 }}
                            onScroll={handleScroll}
                            rangeChanged={handleRangeChanged}
                            itemContent={(index, line) => (
                                <SubtitleRow
                                    line={line}
                                    index={index}
                                    active={index === currentIndex}
                                    onSeek={seekLine}
                                />
                            )}
                        />
                    )}
                </div>
                {showFollow && (
                    <div className="follow-btn-wrap">
                        <button type="button" className="follow-btn" onClick={followCurrent}>
                            <LocateFixed size={14} strokeWidth={2.4} aria-hidden />
                            <span>{t('回到当前播放句', 'Back to current')}</span>
                        </button>
                    </div>
                )}
            </div>

            <div className="controls-wrap">
                <PlaybackControls
                    hasSubtitles={effectiveDetail.subtitles.length > 0}
                    onPrevious={() => stepLine(-1)}
                    onCurrent={replayCurrent}
                    onNext={() => stepLine(1)}
                />
            </div>

            <SettingsSheet
                open={settingsOpen}
                onClose={closeSettings}
                presets={presets}
                activePresetId={activePresetId}
                onSelectPreset={handleSelectPreset}
                isTranscribing={isTranscribing}
                hasSubtitles={effectiveDetail.subtitles.length > 0}
                onStartTranscription={() => void startTranscription()}
                onCancelTranscription={() => void cancelTranscription()}
                showEnglish={showEnglish}
                showTranslation={showTranslation}
                onToggleEnglish={toggleEnglish}
                onToggleTranslation={toggleTranslation}
                repeatOn={repeatOn}
                onToggleRepeat={toggleRepeat}
                autoPauseOn={autoPauseOn}
                onToggleAutoPause={toggleAutoPause}
                speed={speed}
                onChangeSpeed={changeSpeed}
                theme={theme}
                onChangeTheme={changeTheme}
            />

            <DictionaryBar ref={dictRef} dict={dict} />
        </div>
    );
};

/**
 * 单个视频的加载外壳：负责拉详情，拿到后挂播放器。
 *
 * 外层用 `key={id}` 挂载它，换视频时组件整体重挂、state 自然回到初始值；
 * 因此**不要**在 effect 里先 setState(null) 清空旧数据（那是同步 setState，
 * 只会多一轮级联渲染），也不要换成在 effect 里比对 id 再改 state 的写法。
 *
 * @param videoId 已确认非空的视频标识。
 */
const WatchDetailLoader = ({
    videoId,
    autoStartTranscription,
}: {
    videoId: string;
    autoStartTranscription: boolean;
}) => {
    const [detail, setDetail] = React.useState<MobileWatchDetail | null>(null);
    const [error, setError] = React.useState<string | null>(null);

    const refreshSubtitles = React.useCallback(async () => {
        try {
            const refreshed = await mobileApi.getWatchDetail(videoId);
            setDetail((prev) => (prev
                ? {
                    ...prev,
                    subtitles: refreshed.subtitles,
                    subtitleMismatchSuspected: refreshed.subtitleMismatchSuspected,
                }
                : refreshed));
        } catch {
            // 静默忽略刷新失败
        }
    }, [videoId]);

    React.useEffect(() => {
        let cancelled = false;
        document.title = 'DashPlayer';
        mobileApi.getWatchDetail(videoId)
            .then((next) => {
                if (cancelled) {
                    return;
                }
                setDetail(next);
                document.title = `${next.title || 'DashPlayer'} · DashPlayer`;
            })
            .catch((reason: unknown) => {
                if (!cancelled) {
                    setError(reason instanceof Error ? reason.message : String(reason));
                }
            });
        return () => {
            cancelled = true;
        };
    }, [videoId]);

    if (error !== null) {
        return (
            <div className="view watch">
                <div className="state">
                    <div className="state-title">{t('打不开这个视频', 'Cannot open this video')}</div>
                    <div className="state-text">{error}</div>
                    <Link className="retry-btn" to="/">
                        {t('返回最近播放', 'Back to recent plays')}
                    </Link>
                </div>
            </div>
        );
    }

    if (!detail) {
        return (
            <div className="view watch">
                <div className="state">
                    <div className="state-title">{t('正在加载…', 'Loading…')}</div>
                </div>
            </div>
        );
    }

    return (
        <WatchPlayer
            key={detail.id}
            detail={detail}
            autoStartTranscription={autoStartTranscription}
            onRefreshSubtitles={refreshSubtitles}
        />
    );
};

/**
 * 手机版播放页：校验视频标识后交给加载外壳。
 */
const WatchPage = () => {
    const { id } = useParams<{ id: string }>();
    const [searchParams] = useSearchParams();
    const autoStartTranscription = searchParams.get('transcribe') === '1';
    if (!id) {
        return (
            <div className="view watch">
                <div className="state">
                    <div className="state-title">{t('打不开这个视频', 'Cannot open this video')}</div>
                    <div className="state-text">{t('缺少视频标识', 'Missing video id')}</div>
                    <Link className="retry-btn" to="/">
                        {t('返回最近播放', 'Back to recent plays')}
                    </Link>
                </div>
            </div>
        );
    }
    return <WatchDetailLoader key={id} videoId={id} autoStartTranscription={autoStartTranscription} />;
};

export default WatchPage;
