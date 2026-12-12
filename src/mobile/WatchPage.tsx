import React from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MoreHorizontal, Pause, Play, Subtitles } from 'lucide-react';
import type { MobileVideoTranscriptionStatus, MobileWatchDetail } from '@/common/contracts/mobile-web';
import type { PlaybackModePresetDTO } from '@/common/contracts/playback-mode';
import { mobileApi } from './api';
import DictionaryBar from './DictionaryBar';
import MainSubtitle from './MainSubtitle';
import PauseMenu from './PauseMenu';
import SettingsSheet, { getMobilePresetDisplayName } from './SettingsSheet';
import VideoBar from './VideoBar';
import { t, tapFeedback, tokenizeSubtitle } from './lib';
import { useWatchPlayer } from './useWatchPlayer';

/** 固定槽位单行高度（px）与行间距（px），与 Android 端保持一致。 */
const FIXED_SLOT_HEIGHT = 58;
const FIXED_SLOT_GAP = 6;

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
    const [replayPulse, setReplayPulse] = React.useState(false);
    const [sideSlots, setSideSlots] = React.useState(2);
    const [isFullscreen, setIsFullscreen] = React.useState(false);
    const [fsOverlayOpen, setFsOverlayOpen] = React.useState(false);
    const autoStartedRef = React.useRef(false);
    const slotsContainerRef = React.useRef<HTMLDivElement>(null);
    const playerContainerRef = React.useRef<HTMLDivElement>(null);
    const pulseTimerRef = React.useRef<number | null>(null);
    const fsOverlayTimerRef = React.useRef<number | null>(null);
    const fsGestureRef = React.useRef<{
        pointerId: number;
        startX: number;
        startY: number;
        moved: boolean;
        longPressed: boolean;
        longPressTimer: number | null;
    } | null>(null);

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
        dictRef,
        currentIndex,
        currentLine,
        currentTranslation,
        showEnglish,
        showTranslation,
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
        toggleRepeat,
        toggleAutoPause,
        changeSpeed,
        changeTheme,
        seekLine,
        togglePlay,
        seekTo,
        stepLine,
        replayCurrent,
        lookupWord,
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
    const hasSubtitles = effectiveDetail.subtitles.length > 0;
    const showFullscreenOverlay = isFullscreen && (fsOverlayOpen || paused || videoError);
    const pauseMenuOpen = isFullscreen ? showFullscreenOverlay && !videoError : paused && !videoError;
    const fullscreenTokens = React.useMemo(
        () => (currentLine ? tokenizeSubtitle(currentLine.en) : []),
        [currentLine],
    );

    // 监听系统全屏退出（如按 Esc 或系统返回手势），保持状态一致
    React.useEffect(() => {
        const handleFullscreenChange = (): void => {
            if (!document.fullscreenElement) {
                setIsFullscreen(false);
                setFsOverlayOpen(false);
            }
        };
        document.addEventListener('fullscreenchange', handleFullscreenChange);
        return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
    }, []);

    // 全屏播放中浮层 3 秒无操作自动收起
    React.useEffect(() => {
        if (fsOverlayTimerRef.current !== null) {
            window.clearTimeout(fsOverlayTimerRef.current);
            fsOverlayTimerRef.current = null;
        }
        if (isFullscreen && fsOverlayOpen && !paused && !videoError) {
            fsOverlayTimerRef.current = window.setTimeout(() => {
                setFsOverlayOpen(false);
                fsOverlayTimerRef.current = null;
            }, 3000);
        }
        return () => {
            if (fsOverlayTimerRef.current !== null) {
                window.clearTimeout(fsOverlayTimerRef.current);
                fsOverlayTimerRef.current = null;
            }
        };
    }, [isFullscreen, fsOverlayOpen, paused, videoError]);

    /**
     * 切换网页自定义全屏模式：优先拉起容器级浏览器真全屏，不支持时平滑退化为铺满视口的网页全屏。
     */
    const handleToggleFullscreen = React.useCallback((): void => {
        if (isFullscreen) {
            setIsFullscreen(false);
            setFsOverlayOpen(false);
            if (document.fullscreenElement) {
                void document.exitFullscreen().catch(() => {});
            }
            return;
        }
        setIsFullscreen(true);
        setFsOverlayOpen(paused);
        const container = playerContainerRef.current;
        if (container && typeof container.requestFullscreen === 'function') {
            void container.requestFullscreen().catch(() => {});
        }
    }, [isFullscreen, paused]);

    const clearFsLongPress = (): void => {
        const g = fsGestureRef.current;
        if (g && g.longPressTimer !== null) {
            window.clearTimeout(g.longPressTimer);
            g.longPressTimer = null;
        }
    };

    /**
     * 全屏手势起点：记录坐标并启动长按暂停计时。
     */
    const handleFsPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
        if (!isFullscreen || videoError) {
            return;
        }
        if (event.pointerType === 'mouse' && event.button !== 0) {
            return;
        }
        if ((event.target as HTMLElement).closest('button, input, a, .fs-sub-overlay')) {
            return;
        }
        clearFsLongPress();
        const timer = window.setTimeout(() => {
            const current = fsGestureRef.current;
            if (!current || current.moved) {
                return;
            }
            current.longPressed = true;
            tapFeedback();
            const willPause = !paused;
            togglePlay();
            if (willPause) {
                setFsOverlayOpen(true);
            }
        }, 450);
        fsGestureRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            moved: false,
            longPressed: false,
            longPressTimer: timer,
        };
    };

    const handleFsPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
        const g = fsGestureRef.current;
        if (!g || g.pointerId !== event.pointerId) {
            return;
        }
        if (!g.moved && Math.hypot(event.clientX - g.startX, event.clientY - g.startY) > 12) {
            g.moved = true;
            clearFsLongPress();
        }
    };

    /**
     * 全屏手势收口：识别左/右滑切句、下滑退出全屏，以及零延迟左/中/右分区域点击。
     */
    const handleFsPointerUp = (event: React.PointerEvent<HTMLDivElement>): void => {
        const g = fsGestureRef.current;
        if (!g || g.pointerId !== event.pointerId) {
            return;
        }
        clearFsLongPress();
        fsGestureRef.current = null;
        if (g.longPressed) {
            return;
        }

        const dx = event.clientX - g.startX;
        const dy = event.clientY - g.startY;
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);

        if (absX > absY * 1.2 && absX >= 64) {
            if (hasSubtitles) {
                tapFeedback();
                stepLine(dx < 0 ? 1 : -1);
            }
            return;
        }
        if (dy > 0 && absY > absX * 1.2 && absY >= 56) {
            tapFeedback();
            handleToggleFullscreen();
            return;
        }
        if (g.moved) {
            return;
        }

        if (showFullscreenOverlay) {
            if (!paused) {
                setFsOverlayOpen(false);
            } else {
                togglePlay();
                setFsOverlayOpen(false);
            }
            return;
        }
        if (!hasSubtitles) {
            setFsOverlayOpen(true);
            return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        const width = Math.max(1, rect.width);
        const relX = event.clientX - rect.left;
        const edgeWidth = Math.min(width * 0.22, 160);
        tapFeedback();
        if (relX < edgeWidth) {
            stepLine(-1);
        } else if (relX <= width - edgeWidth) {
            replayCurrent();
        } else {
            stepLine(1);
        }
    };

    const handleFsPointerCancel = (): void => {
        clearFsLongPress();
        fsGestureRef.current = null;
    };

    // 按容器实际高度自适应对称槽位数（每侧 1~3 个），保证物理坐标完全锁定
    React.useLayoutEffect(() => {
        const el = slotsContainerRef.current;
        if (!el) {
            return;
        }
        const updateSlots = (): void => {
            const avail = el.clientHeight;
            if (avail <= 0) {
                return;
            }
            const next = Math.max(1, Math.min(3, Math.floor(((avail - FIXED_SLOT_HEIGHT - 16) / 2) / (FIXED_SLOT_HEIGHT + FIXED_SLOT_GAP))));
            setSideSlots(next);
        };
        updateSlots();
        const observer = new ResizeObserver(updateSlots);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    React.useEffect(() => {
        return () => {
            if (pulseTimerRef.current !== null) {
                window.clearTimeout(pulseTimerRef.current);
            }
        };
    }, []);

    const handleSlotClick = (targetIdx: number): void => {
        if (targetIdx === currentIndex) {
            setReplayPulse(true);
            if (pulseTimerRef.current !== null) {
                window.clearTimeout(pulseTimerRef.current);
            }
            pulseTimerRef.current = window.setTimeout(() => {
                setReplayPulse(false);
            }, 180);
        }
        seekLine(targetIdx, true);
    };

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
        if (videoError || isFullscreen) {
            return;
        }
        if ((event.target as HTMLElement).closest('button, input, a')) {
            return;
        }
        togglePlay();
    };

    return (
        <div className="view watch">
            <div className="watch-layout">
                <div className="watch-primary">
                    {/* 点视频切播放/暂停是触屏习惯；键盘和读屏用户走 VideoBar 里的播放键（有 aria-label）。 */}
                    {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
                    <div
                        ref={playerContainerRef}
                        className={`player${detail.isAudio ? ' audio' : ''}${isFullscreen ? ' fullscreen' : ''}`}
                        onClick={handlePlayerClick}
                        onPointerDown={handleFsPointerDown}
                        onPointerMove={handleFsPointerMove}
                        onPointerUp={handleFsPointerUp}
                        onPointerCancel={handleFsPointerCancel}
                    >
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

                        {/* 全屏展开控制浮层（含暂停态）时，轻柔指示左/中/右点击分区边界 */}
                        {showFullscreenOverlay && !videoError && hasSubtitles && (
                            <div className="fs-zone-guide" aria-hidden="true">
                                <div className="fs-zone-side">
                                    <span>{t('‹ 上一句', '‹ Prev')}</span>
                                </div>
                                <div className="fs-zone-divider" />
                                <div className="fs-zone-center">
                                    <span>{t('轻点中间 · 重播当前句', 'Tap center · Replay')}</span>
                                </div>
                                <div className="fs-zone-divider" />
                                <div className="fs-zone-side">
                                    <span>{t('下一句 ›', 'Next ›')}</span>
                                </div>
                            </div>
                        )}

                        <PauseMenu
                            open={pauseMenuOpen}
                            title={detail.title}
                            modeLabel={modeLabel}
                            transcriptionBadge={transcriptionBadge}
                            onSettings={openSettings}
                            onHome={isFullscreen ? handleToggleFullscreen : () => navigate('/', { replace: true })}
                        />
                        {pauseMenuOpen && (
                            <button
                                type="button"
                                className="player-center-play"
                                aria-label={paused ? t('播放', 'Play') : t('暂停', 'Pause')}
                                onClick={togglePlay}
                            >
                                {paused
                                    ? <Play size={30} fill="currentColor" aria-hidden />
                                    : <Pause size={30} fill="currentColor" aria-hidden />}
                            </button>
                        )}

                        {/* 全屏浮层收起时，右上角低调小胶囊收纳暂停与展开控制栏 */}
                        {isFullscreen && !showFullscreenOverlay && !videoError && (
                            <div className="fs-mini-capsule">
                                <button
                                    type="button"
                                    className="fs-mini-btn"
                                    aria-label={paused ? t('播放', 'Play') : t('暂停', 'Pause')}
                                    onClick={() => {
                                        const willPause = !paused;
                                        togglePlay();
                                        if (willPause) {
                                            setFsOverlayOpen(true);
                                        }
                                    }}
                                >
                                    {paused
                                        ? <Play size={16} fill="currentColor" aria-hidden />
                                        : <Pause size={16} fill="currentColor" aria-hidden />}
                                </button>
                                <button
                                    type="button"
                                    className="fs-mini-btn"
                                    aria-label={t('展开控制栏', 'Show controls')}
                                    onClick={() => setFsOverlayOpen(true)}
                                >
                                    <MoreHorizontal size={17} aria-hidden />
                                </button>
                            </div>
                        )}

                        {/* 全屏双语字幕浮层：支持直接点词查词 */}
                        {isFullscreen && !videoError && currentLine && (showEnglish || showTranslation) && (
                            <div className={`fs-sub-overlay${showFullscreenOverlay ? ' lifted' : ''}`}>
                                {showEnglish && currentLine.en && (
                                    <div className="fs-sub-en">
                                        {fullscreenTokens.map((token, tokenIdx) => (
                                            token.type === 'word' ? (
                                                <button
                                                    key={tokenIdx}
                                                    type="button"
                                                    className="word"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        lookupWord(token.value);
                                                    }}
                                                >
                                                    {token.value}
                                                </button>
                                            ) : (
                                                <React.Fragment key={tokenIdx}>{token.value}</React.Fragment>
                                            )
                                        ))}
                                    </div>
                                )}
                                {showTranslation && currentTranslation && (
                                    <div className="fs-sub-zh">{currentTranslation}</div>
                                )}
                            </div>
                        )}

                        <VideoBar
                            paused={paused}
                            position={position}
                            duration={duration}
                            disabled={videoError}
                            isFullscreen={isFullscreen}
                            forceVisible={isFullscreen ? showFullscreenOverlay && !videoError : undefined}
                            onTogglePlay={togglePlay}
                            onSeek={seekTo}
                            onFullscreen={handleToggleFullscreen}
                        />
                    </div>

                    <div className="main-sub-card">
                        <MainSubtitle
                            line={currentLine}
                            translation={currentTranslation}
                            showEnglish={showEnglish}
                            showTranslation={showTranslation}
                            onWord={lookupWord}
                            onLongPress={openSettings}
                        />
                    </div>
                </div>

                <div className="watch-slots-card">
                    <div className="fixed-slots-wrap" ref={slotsContainerRef}>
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
                            <div className="fixed-slots-col">
                                {Array.from({ length: sideSlots * 2 + 1 }, (_, i) => {
                                    const offset = i - sideSlots;
                                    const anchorIdx = currentIndex >= 0 && currentIndex < effectiveDetail.subtitles.length
                                        ? currentIndex
                                        : 0;
                                    const targetIdx = anchorIdx + offset;
                                    const line = effectiveDetail.subtitles[targetIdx];
                                    const isCenter = offset === 0;
                                    if (!line) {
                                        return <div key={`empty-${offset}`} className="fixed-slot-empty" aria-hidden="true" />;
                                    }
                                    return (
                                        <button
                                            key={`slot-${offset}`}
                                            type="button"
                                            className={`fixed-slot${isCenter ? ' center' : ''}${isCenter && replayPulse ? ' pulse' : ''}`}
                                            onClick={() => handleSlotClick(targetIdx)}
                                        >
                                            <span className="fixed-slot-text">{line.en}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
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
