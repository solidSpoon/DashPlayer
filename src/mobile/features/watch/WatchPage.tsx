import { BrandStar } from '../../shared/BrandStar';
import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Headphones, Loader2, MoreHorizontal, Pause, Play } from 'lucide-react';
import type { MobileVideoTranscriptionStatus, MobileWatchDetail } from '@/common/contracts/mobile-web';
import { createDefaultPlaybackModePresets, type PlaybackModePresetDTO } from '@/common/contracts/playback-mode';
import { useNativePictureInPicture } from '../../shared/nativeBridge';
import { setPageChrome } from '../../shared/theme';
import { mobileApi } from '../../shared/api';
import DictionaryBar from '../../shared/DictionaryBar';
import FloatingVideoControls from './FloatingVideoControls';
import AudioReader from './AudioReader';
import MainSubtitle from './MainSubtitle';
import PauseMenu from './PauseMenu';
import {
    type ActivePlaybackMode,
    DEFAULT_ACTIVE_PLAYBACK_MODE,
    generateAutoPresetName,
    getMobilePresetDisplayName,
    formatSpeedRate,
    presetMatchesActive,
    presetToActiveMode,
} from './playbackMode';
import SettingsSheet from './SettingsSheet';
import VideoBar from './VideoBar';
import { loadBoolPref, loadSpeedPref, PREF_KEYS, savePref, t, tapFeedback, tokenizeSubtitle } from '../../shared/lib';
import { detectChineseOnlySubtitle } from '@/common/utils/detectChineseOnlySubtitle';
import { Snackbar, useSnackbar } from '../../shared/Snackbar';
import { computeAutoClipWatchThresholdSeconds, isNaturalPlayback } from '@/common/utils/autoClipWatch';
import { useWatchPlayer } from './useWatchPlayer';

/** 固定槽位单行高度（px）与行间距（px），紧凑排布以便手机竖屏展示 5~7 行。 */
const FIXED_SLOT_HEIGHT = 48;
const FIXED_SLOT_GAP = 4;

/** 透明 1x1 像素占位图，用于屏蔽 Android WebView 在视频首帧前默认绘制的灰色大播放三角。 */
const TRANSPARENT_VIDEO_POSTER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/**
 * 播放页主体：视频、字幕列表、底部三键和设置面板。
 *
 * 视频和播客共用媒体节点与当前字幕快照，生成字幕只更新内容，不切换播放视图。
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
    onRefreshSubtitles,
}: {
    detail: MobileWatchDetail;
    onRefreshSubtitles: () => Promise<void>;
}) => {
    const [transcription, setTranscription] = React.useState<MobileVideoTranscriptionStatus | null>(null);
    const [transcriptionNotice, setTranscriptionNotice] = React.useState<string | null>(null);
    const [presets, setPresets] = React.useState<PlaybackModePresetDTO[]>(() => createDefaultPlaybackModePresets());
    const [activeMode, setActiveMode] = React.useState<ActivePlaybackMode>(DEFAULT_ACTIVE_PLAYBACK_MODE);
    const [pressedSlotIdx, setPressedSlotIdx] = React.useState<number | null>(null);
    const [videoReady, setVideoReady] = React.useState(false);
    const [sideSlots, setSideSlots] = React.useState(2);
    const [isFullscreen, setIsFullscreen] = React.useState(false);
    const [fsOverlayOpen, setFsOverlayOpen] = React.useState(false);
    const [command, setCommand] = React.useState<'check' | 'start' | 'cancel' | 'cancelling' | 'poll' | 'idle'>('check');
    const { snackbar, show, dismiss } = useSnackbar();
    // 只提醒完整字幕的异常，提示浮在内容上方，不挤占字幕行。
    React.useEffect(() => {
        if (!detail.subtitles.length) return;
        const issues: string[] = [];
        if (detail.subtitleMismatchSuspected) {
            issues.push(t('字幕文件名和视频对不上，可能是其他视频的字幕。', 'The subtitle filename may belong to another video.'));
        }
        if (detectChineseOnlySubtitle(detail.subtitles)) {
            issues.push(t('字幕大多只有中文，缺少英文原文。', 'Most lines have Chinese subtitles only.'));
        }
        if (issues.length) show({ message: issues.join(' ') });
    }, [detail.subtitles, detail.subtitleMismatchSuspected, show]);

    React.useEffect(() => {
        if (transcriptionNotice) show({ pose: 'error', message: transcriptionNotice });
    }, [transcriptionNotice, show]);

    const [watchThresholdReached, setWatchThresholdReached] = React.useState(false);
    const clipChecked = React.useRef(false);
    const slotsContainerRef = React.useRef<HTMLDivElement>(null);
    const watchRootRef = React.useRef<HTMLDivElement>(null);
    const playerContainerRef = React.useRef<HTMLDivElement>(null);
    const fsOverlayTimerRef = React.useRef<number | null>(null);
    const fsGestureRef = React.useRef<{
        pointerId: number;
        startX: number;
        startY: number;
        moved: boolean;
        longPressed: boolean;
        longPressTimer: number | null;
    } | null>(null);

    /** 续播被系统拒绝时保留手动继续入口，并展示失败原因。 */
    const onResumeError = React.useCallback((error: Error) => {
        show({ pose: 'error', message: error.message });
    }, [show]);

    const cancelling = command === 'cancel' || command === 'cancelling';
    const isTranscribing = command === 'start' || command === 'poll' || cancelling;
    const incremental = transcription?.incrementalSubtitles;
    const effectiveDetail = React.useMemo<MobileWatchDetail>(() => (
        isTranscribing && incremental?.length ? { ...detail, subtitles: incremental } : detail
    ), [detail, isTranscribing, incremental]);

    const {
        videoRef,
        dictRef,
        currentIndex,
        currentLine,
        currentTranslation,
        translations,
        requestTranslationWindow,
        showEnglish,
        showTranslation,
        videoError,
        paused,
        position,
        duration,
        settingsOpen,
        dict,
        theme,
        openSettings,
        closeSettings,
        toggleEnglish,
        toggleTranslation,
        changeTheme,
        seekLine,
        togglePlay,
        seekTo,
        stepLine,
        replayCurrent,
        lookupWord,
        closeDict,
        handleLoadedMetadata,
        handleTimeUpdate,
        handleSeeking,
        handleSeeked,
        handlePause,
        handlePlay,
        handleEnded,
        handleError,
        handleLoadedData,
    } = useWatchPlayer(effectiveDetail, activeMode, effectiveDetail !== detail, onResumeError);
    const navigate = useNavigate();
    const viewKey = `dashplayer.mobile.podcast.${detail.id}`;
    const [podcast, setPodcast] = React.useState(() => loadBoolPref(viewKey, detail.isAudio));
    const [showFloating, setShowFloating] = React.useState(() => loadBoolPref('dashplayer.mobile.floatingVideo', false));
    const hasSubtitles = effectiveDetail.subtitles.length > 0;
    const reading = podcast && !videoError && !isFullscreen;
    const emptySubtitleHint = isTranscribing
        ? t('正在识别当前位置…', 'Recognizing this section…')
        : t('暂无字幕，可在播放设置中生成', 'No subtitles yet. Generate them in playback settings.');
    React.useLayoutEffect(() => {
        setPageChrome(reading ? 'reader' : 'watch');
    }, [reading]);
    const floating = reading && !detail.isAudio && showFloating;
    useNativePictureInPicture(!reading && !detail.isAudio && !paused && videoReady && !videoError, togglePlay);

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
        // 对整个播放页根节点申请全屏，确保全屏模式下 SettingsSheet 与 DictionaryBar 仍处于同一 Top Layer 内可见。
        const container = watchRootRef.current ?? playerContainerRef.current;
        if (container && typeof container.requestFullscreen === 'function') {
            void container.requestFullscreen().catch(() => {});
        }
    }, [isFullscreen, paused]);

    /** 从设置切换原播放器与播客，按文件在本设备记忆，切到播客时退出视频全屏。 */
    const togglePodcast = (): void => {
        if (isFullscreen) handleToggleFullscreen();
        setPodcast(!reading);
        savePref(viewKey, reading ? '0' : '1');
    };

    /** 所有媒体共用小窗偏好，仅在有视频画面的播客视图中显示小窗。 */
    const toggleFloating = (): void => {
        setShowFloating(!showFloating);
        savePref('dashplayer.mobile.floatingVideo', showFloating ? '0' : '1');
    };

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
            const next = Math.max(1, Math.min(3, Math.floor(((avail - FIXED_SLOT_HEIGHT - 12) / 2) / (FIXED_SLOT_HEIGHT + FIXED_SLOT_GAP))));
            setSideSlots(next);
        };
        updateSlots();
        const observer = new ResizeObserver(updateSlots);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    const handleSlotClick = (targetIdx: number): void => {
        seekLine(targetIdx, true);
    };

    /** 从播放设置启动生成，保持当前播放视图。 */
    const startTranscription = (): void => {
        setTranscriptionNotice(null);
        setTranscription(null);
        setCommand('start');
    };

    /** 取消请求只发送一次，随后仅查询状态，直到后台确认任务结束。 */
    const cancelTranscription = (): void => {
        if (command === 'poll') {
            setCommand('cancel');
        }
    };

    // 首次进入拉取共享播放模式预设
    React.useEffect(() => {
        let cancelled = false;
        void mobileApi.getPlaybackModes()
            .then((cfg) => {
                if (cancelled) return;
                const matched = cfg.presets.find((p) => p.id === cfg.activePresetId);
                if (!matched) throw new Error(t('找不到当前播放预设', 'Active preset not found'));
                setPresets(cfg.presets);
                const next = presetToActiveMode(matched);
                if (next.speed.mode === 'fixed') {
                    next.speed.rate = loadSpeedPref(matched.id, next.speed.rate);
                }
                setActiveMode((current) => current === DEFAULT_ACTIVE_PLAYBACK_MODE ? next : current);
            })
            .catch((error: Error) => {
                if (!cancelled) show({ pose: 'error', message: error.message });
            });
        return () => {
            cancelled = true;
        };
    }, [detail.id, show]);

    // 启动、首次查询与轮询互斥，上一轮返回后才安排下一轮。
    React.useEffect(() => {
        if (command === 'idle') {
            return;
        }
        let cancelled = false;
        let timer: number | undefined;
        /** 只有正式字幕加载成功后才撤下最后一批增量字幕。 */
        const sync = async (): Promise<void> => {
            try {
                const video = videoRef.current;
                const position = video && video.readyState > 0 ? video.currentTime : detail.currentPosition;
                if (command === 'start') {
                    const result = await mobileApi.startVideoTranscription(detail.id, position);
                    if (cancelled) {
                        return;
                    }
                    if (!result.started) {
                        throw new Error(result.message || t('无法启动字幕生成', 'Failed to start transcription'));
                    }
                    setCommand('poll');
                    return;
                }
                if (command === 'cancel') {
                    const result = await mobileApi.cancelVideoTranscription(detail.id);
                    if (cancelled) return;
                    if (!result.cancelled) {
                        show({ pose: 'error', message: t('未找到可取消的字幕任务', 'No active subtitle task to cancel') });
                    }
                    setCommand(result.cancelled ? 'cancelling' : 'poll');
                    return;
                }
                const latest = await mobileApi.getVideoTranscriptionStatus(detail.id, position);
                if (cancelled) {
                    return;
                }
                if (latest.status === 'done' && command !== 'check') {
                    await onRefreshSubtitles();
                    if (cancelled) {
                        return;
                    }
                }
                setTranscriptionNotice(latest.status === 'failed'
                    ? latest.error || latest.message || t('字幕生成失败', 'Transcription failed')
                    : null);
                setTranscription(latest);
                if (latest.status === 'init' || latest.status === 'in_progress') {
                    if (command === 'poll' || command === 'cancelling') {
                        timer = window.setTimeout(sync, 1500);
                    } else {
                        setCommand('poll');
                    }
                } else {
                    setCommand('idle');
                }
            } catch (err: unknown) {
                if (cancelled) {
                    return;
                }
                setTranscriptionNotice(err instanceof Error ? err.message : String(err));
                if (command === 'cancel') {
                    setCommand('poll');
                } else if (command === 'poll' || command === 'cancelling') {
                    timer = window.setTimeout(sync, 3000);
                } else {
                    setCommand('idle');
                }
            }
        };
        void sync();
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [command, detail.id, detail.currentPosition, onRefreshSubtitles, show, videoRef]);

    // 观看时长独立于转录进度。即使达标后暂停，也能在正式字幕就绪时触发。
    React.useEffect(() => {
        const video = videoRef.current;
        if (!video) {
            return;
        }
        let watchedSeconds = 0;
        let lastTime = performance.now();
        let lastPosition = video.currentTime;
        const timer = window.setInterval(() => {
            const now = performance.now();
            const elapsed = (now - lastTime) / 1000;
            const delta = video.currentTime - lastPosition;
            lastTime = now;
            lastPosition = video.currentTime;
            if (document.visibilityState !== 'visible' || video.paused || video.seeking
                || !isNaturalPlayback(elapsed, delta, video.playbackRate)) {
                return;
            }
            watchedSeconds += elapsed;
            if (watchedSeconds >= computeAutoClipWatchThresholdSeconds(video.duration)) {
                window.clearInterval(timer);
                setWatchThresholdReached(true);
            }
        }, 1000);
        return () => window.clearInterval(timer);
    }, [videoRef]);

    React.useEffect(() => {
        if (!watchThresholdReached || command !== 'idle' || !detail.subtitles.length || clipChecked.current) {
            return;
        }
        clipChecked.current = true;
        void mobileApi.tryAutoClipOnWatch(detail.id).then(({ triggered }) => {
            if (triggered) {
                show({ message: t('已开始自动裁切生词片段', 'Started clipping vocabulary examples') });
            }
        }).catch((err: unknown) => {
            show({ pose: 'error', message: err instanceof Error ? err.message : String(err) });
        });
    }, [command, detail.id, detail.subtitles.length, show, watchThresholdReached]);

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

    /** 持久化预设列表到电脑端共享配置。 */
    const persistPresetsToDesktop = React.useCallback((nextPresets: PlaybackModePresetDTO[], nextActiveId: string): void => {
        void mobileApi.savePlaybackModes({
            presets: nextPresets,
            activePresetId: nextActiveId,
            initialized: true,
        }).catch((error: Error) => show({ pose: 'error', message: error.message }));
    }, [show]);

    /** 显式选择共享预设时结束本机的临时调速。 */
    const handleSelectPreset = (preset: PlaybackModePresetDTO): void => {
        savePref(PREF_KEYS.speedSource, '');
        const nextMode = presetToActiveMode(preset);
        setActiveMode(nextMode);
        persistPresetsToDesktop(presets, preset.id);
    };

    const handleUpdateCurrentPreset = (presetId: string): void => {
        const nextPresets = presets.map((p) => (p.id === presetId
            ? {
                ...p,
                speed: activeMode.speed,
                repeat: activeMode.repeat,
                gap: activeMode.gap,
                skipGap: activeMode.skipGap,
                rewindOnResume: activeMode.rewindOnResume,
            }
            : p));
        setPresets(nextPresets);
        persistPresetsToDesktop(nextPresets, presetId);
    };

    const handleSaveAsNewPreset = (rawName: string): void => {
        const name = rawName.trim() || generateAutoPresetName(activeMode);
        const newPreset: PlaybackModePresetDTO = {
            id: `custom-${Date.now()}`,
            name,
            builtin: false,
            speed: activeMode.speed,
            repeat: activeMode.repeat,
            gap: activeMode.gap,
            skipGap: activeMode.skipGap,
            rewindOnResume: activeMode.rewindOnResume,
            inCycle: true,
        };
        const nextPresets = [...presets, newPreset];
        setPresets(nextPresets);
        setActiveMode((cur) => ({ ...cur, activePresetId: newPreset.id }));
        persistPresetsToDesktop(nextPresets, newPreset.id);
    };

    /** 删除指定预设，若正在使用则同步切换到保留的预设。 */
    const handleDeletePreset = (presetId: string): void => {
        if (presetId === 'normal') {
            return;
        }
        const nextPresets = presets.filter((p) => p.id !== presetId);
        const fallback = nextPresets.find((p) => p.id === 'normal') ?? nextPresets[0];
        setPresets(nextPresets);
        if (activeMode.activePresetId === presetId && fallback) {
            const nextMode = presetToActiveMode(fallback);
            setActiveMode(nextMode);
            persistPresetsToDesktop(nextPresets, fallback.id);
        } else {
            persistPresetsToDesktop(nextPresets, activeMode.activePresetId);
        }
    };

    /** 恢复内置预设并保留自定义项。 */
    const handleRestoreBuiltinPresets = (): void => {
        const defaults = createDefaultPlaybackModePresets();
        const customPresets = presets.filter((p) => !p.builtin && !defaults.some((d) => d.id === p.id));
        const nextPresets = [...defaults, ...customPresets];
        const nextActive = nextPresets.find((p) => p.id === activeMode.activePresetId) ?? defaults[0];
        setPresets(nextPresets);
        const nextMode = presetToActiveMode(nextActive);
        setActiveMode(nextMode);
        persistPresetsToDesktop(nextPresets, nextActive.id);
    };

    const activePreset = presets.find((p) => p.id === activeMode.activePresetId);
    /** 滑杆与快捷档共用相同的播放参数，临时调速不改写电脑端预设。 */
    const handleUpdateActiveMode = (update: (current: ActivePlaybackMode) => ActivePlaybackMode) => {
        const next = update(activeMode);
        if (next.speed !== activeMode.speed && next.speed.mode === 'fixed' && activePreset?.speed.mode === 'fixed') {
            savePref(PREF_KEYS.speed, String(next.speed.rate));
            savePref(PREF_KEYS.speedSource, `${activePreset.id}:${activePreset.speed.rate}`);
        }
        setActiveMode(next);
    };

    const modeLabel = activePreset && presetMatchesActive(activePreset, activeMode)
        ? getMobilePresetDisplayName(activePreset)
        : activeMode.speed.mode === 'progressive'
            ? t('递进倍速', 'Progressive')
            : formatSpeedRate(activeMode.speed.rate);

    // 启动、排队、整理和取消阶段没有可展示的分块进度，避免沿用上一次的百分比。
    const transcriptionProgress = command === 'poll' && transcription?.status === 'in_progress'
        && transcription.phase === 'generating' ? transcription.progress : null;
    const transcriptionBadge = !isTranscribing ? null
        : command === 'start' ? t('启动中', 'Starting')
        : cancelling ? t('取消中', 'Cancelling')
        : transcription?.status === 'init' ? t('排队中', 'Queued')
        : transcription?.phase === 'preparing' ? t('预处理中', 'Preparing')
        : transcription?.phase === 'finishing' ? t('整理中', 'Finishing')
        : transcriptionProgress !== null ? `${transcriptionProgress}%`
        : t('生成中', 'Generating');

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
        <div className="view watch" ref={watchRootRef}>
            {reading && (
                <AudioReader
                    detail={effectiveDetail}
                    emptySubtitleHint={emptySubtitleHint}
                    transcriptionBadge={transcriptionBadge}
                    currentIndex={currentIndex}
                    translations={translations}
                    requestTranslationWindow={requestTranslationWindow}
                    showEnglish={showEnglish}
                    showTranslation={showTranslation}
                    paused={paused}
                    position={position}
                    duration={duration}
                    onBack={() => navigate('/', { replace: true })}
                    onSettings={openSettings}
                    onPlay={togglePlay}
                    onSeek={seekTo}
                    onSentence={index => seekLine(index, true, 0)}
                    onWord={lookupWord}
                    onDismissDictionary={closeDict}
                />
            )}
            <div className={floating ? 'watch-layout reader-floating' : 'watch-layout'} hidden={reading && !floating}>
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
                            poster={detail.isAudio ? TRANSPARENT_VIDEO_POSTER : detail.thumbnailUrl}
                            src={detail.streamUrl}
                            onLoadedMetadata={() => {
                                setVideoReady(true);
                                handleLoadedMetadata();
                            }}
                            onTimeUpdate={handleTimeUpdate}
                            onSeeking={handleSeeking}
                            onSeeked={handleSeeked}
                            onPause={handlePause}
                            onPlay={handlePlay}
                            onEnded={handleEnded}
                            onError={handleError}
                            onCanPlay={() => setVideoReady(true)}
                            onPlaying={() => setVideoReady(true)}
                            onLoadedData={() => {
                                setVideoReady(true);
                                handleLoadedData();
                            }}
                        />
                        {floating && <FloatingVideoControls paused={paused} onPlay={togglePlay} />}
                        {detail.isAudio && !videoError && (
                            <div className="audio-stage" aria-hidden="true">
                                <div className="audio-stage-badge">
                                    <Headphones size={26} strokeWidth={1.9} />
                                </div>
                                <div className="audio-stage-bars">
                                    <span className={paused ? '' : 'playing'} />
                                    <span className={paused ? '' : 'playing'} />
                                    <span className={paused ? '' : 'playing'} />
                                    <span className={paused ? '' : 'playing'} />
                                </div>
                            </div>
                        )}
                        {!detail.isAudio && !videoReady && !videoError && (
                            <div className="video-loading-overlay" aria-live="polite">
                                <Loader2 size={24} className="dl-spin" aria-hidden />
                                <span>{t('正在加载视频…', 'Loading video…')}</span>
                            </div>
                        )}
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
                        {pauseMenuOpen && (detail.isAudio || videoReady) && (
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
                                                        lookupWord(token.value, token.start, Math.max(0, currentIndex));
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
                            onWord={(word, start) => lookupWord(word, start, Math.max(0, currentIndex))}
                            onDismissDictionary={closeDict}
                        />
                    </div>
                </div>

                <div className="watch-slots-card">
                    <div className="fixed-slots-wrap" ref={slotsContainerRef}>
                        {!hasSubtitles || (isTranscribing && !currentLine) ? (
                            <div className="subs-empty">{emptySubtitleHint}</div>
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
                                            className={`fixed-slot${isCenter ? ' center' : ''}${pressedSlotIdx === targetIdx ? ' pressing' : ''}`}
                                            onPointerDown={() => setPressedSlotIdx(targetIdx)}
                                            onPointerUp={() => setPressedSlotIdx(null)}
                                            onPointerCancel={() => setPressedSlotIdx(null)}
                                            onPointerLeave={() => setPressedSlotIdx(null)}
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
                podcast={reading}
                showFloating={showFloating}
                onToggleFloating={toggleFloating}
                onTogglePodcast={videoError ? undefined : togglePodcast}
                onClose={closeSettings}
                presets={presets}
                activeMode={activeMode}
                onSelectPreset={handleSelectPreset}
                onUpdateActiveMode={handleUpdateActiveMode}
                onUpdateCurrentPreset={handleUpdateCurrentPreset}
                onSaveAsNewPreset={handleSaveAsNewPreset}
                onDeletePreset={handleDeletePreset}
                onRestoreBuiltinPresets={handleRestoreBuiltinPresets}
                transcriptionBadge={transcriptionBadge}
                transcriptionProgress={transcriptionProgress}
                hasSubtitles={hasSubtitles}
                transcriptionPending={command !== 'idle' && command !== 'poll'}
                onStartTranscription={startTranscription}
                onCancelTranscription={cancelTranscription}
                showEnglish={showEnglish}
                showTranslation={showTranslation}
                onToggleEnglish={toggleEnglish}
                onToggleTranslation={toggleTranslation}
                theme={theme}
                onChangeTheme={changeTheme}
            />

            <Snackbar state={snackbar} onDismiss={dismiss} />
            <DictionaryBar ref={dictRef} dict={dict} subtitle />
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
}: {
    videoId: string;
}) => {
    const [detail, setDetail] = React.useState<MobileWatchDetail | null>(null);
    const [error, setError] = React.useState<string | null>(null);

    /** 仅替换字幕数据，保留视频节点和播放位置，读取错误交由轮询展示并重试。 */
    const refreshSubtitles = React.useCallback(async () => {
        const refreshed = await mobileApi.getWatchDetail(videoId);
        setDetail((prev) => prev && ({
            ...prev,
            subtitles: refreshed.subtitles,
            subtitleMismatchSuspected: refreshed.subtitleMismatchSuspected,
        }));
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
                    <BrandStar pose="error" />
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
                    <Loader2 size={26} className="dl-spin" aria-hidden />
                    <div className="state-text">{t('正在加载…', 'Loading…')}</div>
                </div>
            </div>
        );
    }

    return (
        <WatchPlayer
            key={detail.id}
            detail={detail}
            onRefreshSubtitles={refreshSubtitles}
        />
    );
};

/**
 * 手机版播放页：校验视频标识后交给加载外壳。
 */
const WatchPage = () => {
    const { id } = useParams<{ id: string }>();
    if (!id) {
        return (
            <div className="view watch">
                <div className="state">
                    <BrandStar pose="error" />
                    <div className="state-title">{t('打不开这个视频', 'Cannot open this video')}</div>
                    <div className="state-text">{t('缺少视频标识', 'Missing video id')}</div>
                    <Link className="retry-btn" to="/">
                        {t('返回最近播放', 'Back to recent plays')}
                    </Link>
                </div>
            </div>
        );
    }
    return <WatchDetailLoader key={id} videoId={id} />;
};

export default WatchPage;
