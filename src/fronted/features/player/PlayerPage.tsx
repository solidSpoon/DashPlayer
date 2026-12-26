import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useMediaQuery } from '@uidotdev/usehooks';
import {useLocation, useNavigate, useNavigationType, useParams, useSearchParams} from 'react-router-dom';
import useLayout, {cpW} from '@/fronted/hooks/useLayout';
import {cn} from '@/fronted/lib/utils';
import FileBrowser from '@/fronted/features/file-browser/components/FileBrowser';
import ControlBox from '@/fronted/features/player/components/control-box/ControlBox';
import ControlButton from '@/fronted/features/player/components/ControlButton';
import PlayerNoticeDock from '@/fronted/features/player/components/PlayerNoticeDock';
import useFile from '@/fronted/features/file-browser/fileStore';
import PlayerShortcut from '@/fronted/features/player/components/PlayerShortcut';
import SideBar from '@/fronted/components/layout/SideBar';
import useChatPanel from '@/fronted/features/chat/chatStore';
import useSWR from 'swr';
import { useWatchHistory, useHistoryPreview } from '../file-browser/useWatchHistory';
import PlaybackEmptyState from './components/srt-layout/EmptyState';
import PlaybackLayout from '@/fronted/features/player/components/srt-layout/Layout';
import {SWR_KEY, swrMutate} from '@/fronted/lib/swr-util';
import PathUtil from '@/common/utils/PathUtil';
import MediaUtil from '@/common/utils/MediaUtil';
import {getRendererLogger} from '@/fronted/log/simple-logger';
import toast, { type Toast } from 'react-hot-toast';
import {ModeSwitchToast} from '@/fronted/components/shared/toasts/ModeSwitchToast';
import { useSubtitleSuspicion } from '@/fronted/features/player/subtitleSuspicion';
import useSystem from '@/fronted/hooks/useSystem';
import { playerApi } from '@/fronted/features/player/playerApi';
import { diagnosePlayback, probeClientMediaSupport } from '@/fronted/features/player/repairPlayback';
import { usePlayerRepairStore } from '@/fronted/features/player/playerRepairStore';
import useSubtitleTranslation from '@/fronted/features/player/translationStore';
import { playerActions } from '@/fronted/features/player/components/PlayerActions';
import { usePlayer } from '@/fronted/features/player/playerStore';
import { useDevPlayerEntry } from '@/fronted/features/player/dev/useDevPlayerEntry';

const logger = getRendererLogger('PlayerWithControlsPage');
const MODE_SWITCH_TOAST_ID = 'mode-switch-toast';
/** 根据窗口尺寸排列控制面板和文件列表，仅让顶行面板避开窗口按钮和标题栏拖动区。 */
const PlayerWithControlsPage = () => {
    const {videoId} = useParams();
    const [searchParams] = useSearchParams();
    // dev/qa 入口：`?file=` 直接把路径换成观看记录，跳过「入库 → 点进去」的前置（打包版忽略）
    const devEntry = useDevPlayerEntry(searchParams);
    // 请求了 dev 入口就必须等它给出记录 ID，不能拿路由里的占位 ID 去查详情
    const effectiveVideoId = devEntry.requested ? devEntry.videoId : videoId;
    const {data: video} = useSWR(
        effectiveVideoId ? [SWR_KEY.PLAYER_P, effectiveVideoId] : null,
        ([_key, id]) => playerApi.getPlayerDetail(id)
    );
    logger.debug('pa-player page loaded', {videoId: effectiveVideoId, hasVideo: !!video});
    const { data: windowState } = useSWR(SWR_KEY.WINDOW_SIZE, playerApi.getWindowState);
    const isMac = useSystem((s) => s.isMac);
    const showSideBar = useLayout((state) => state.showSideBar);
    const uiFullScreen = useLayout((s) => s.fullScreen);
    const videoLoaded = useFile((s) => s.videoLoaded);
    const navigate = useNavigate();
    const { data: history } = useWatchHistory('', !effectiveVideoId && !devEntry.requested);
    const recent = useHistoryPreview(!effectiveVideoId ? history?.[0] : undefined, true);
    const location = useLocation();
    // 历史回退会带回原有的路由状态，只有本次主动选片才允许自动播放。
    const playOnOpen = useNavigationType() === 'PUSH' && location.state?.playOnOpen === true;
    const [entry, setEntry] = useState(() => devEntry.requested || playOnOpen ? null : { id: effectiveVideoId });
    const startPaused = entry !== null && entry.id === effectiveVideoId;

    // 仅跨页面进入时展示海报，页内选片、连续播放和普通暂停均不重新遮挡画面。
    if (entry && !startPaused) setEntry(null);
    useEffect(() => {
        if (!startPaused) return;
        return usePlayer.subscribe((state, previous) => {
            if (state.playing && !previous.playing) setEntry(null);
        });
    }, [startPaused]);

    /** 海报与圆钮都收起控制面板并开始播放，媒体仍在准备时由就绪回调接手。 */
    const startPlayback = () => {
        useLayout.getState().changeSideBar(false);
        if (!effectiveVideoId && recent) {
            navigate(`/player/${recent.id}`);
            return;
        }
        if (!effectiveVideoId) return;
        setEntry(null);
        if (videoLoaded && !usePlayer.getState().playing) playerActions.play();
    };

    const w = cpW.bind(
        null,
        useLayout((s) => s.width)
    );
    const h = cpW.bind(
        null,
        useLayout((s) => s.height)
    );
    const referrer = location.state && location.state.referrer;
    logger.debug('page referrer', {referrer});
    const windowButtonsVisibleRef = useRef<boolean | null>(null);
    // 记录最近一次已发起兼容诊断的视频路径；切走再切回时重新诊断以拿到最新缓存态
    const lastProbedVideoRef = useRef<string | null>(null);
    const mediaErrorCode = usePlayer((s) => s.mediaErrorCode);
    const playbackStallCount = usePlayer((s) => s.playbackStallCount);
    useEffect(() => {
        if (!isMac) {
            return;
        }

        const isVideo = !!video && !MediaUtil.isAudio(video.fileName);
        if (!isVideo) {
            playerApi.setWindowButtonsVisibility(true).then();
            windowButtonsVisibleRef.current = true;
            return;
        }

        const setVisible = (visible: boolean) => {
            if (windowButtonsVisibleRef.current === visible) {
                return;
            }
            windowButtonsVisibleRef.current = visible;
            playerApi.setWindowButtonsVisibility(visible).then();
        };

        if (showSideBar) {
            setVisible(true);
            return;
        }

        const HOT_ZONE_WIDTH_PX = 480;
        const HOT_ZONE_HEIGHT_PX = 160;
        const HIDE_DELAY_MS = 250;

        let hideTimeout: NodeJS.Timeout | null = null;
        const scheduleHide = () => {
            if (hideTimeout) {
                clearTimeout(hideTimeout);
            }
            hideTimeout = setTimeout(() => setVisible(false), HIDE_DELAY_MS);
        };

        const onMouseMove = (e: MouseEvent) => {
            const nearTrafficLights = e.clientX <= HOT_ZONE_WIDTH_PX && e.clientY <= HOT_ZONE_HEIGHT_PX;
            if (nearTrafficLights) {
                if (hideTimeout) {
                    clearTimeout(hideTimeout);
                    hideTimeout = null;
                }
                setVisible(true);
            } else {
                scheduleHide();
            }
        };

        setVisible(false);
        window.addEventListener('mousemove', onMouseMove);
        return () => {
            window.removeEventListener('mousemove', onMouseMove);
            if (hideTimeout) {
                clearTimeout(hideTimeout);
            }
            setVisible(true);
        };
    }, [isMac, showSideBar, uiFullScreen, video, windowState]);
    useEffect(() => {
        /**
         * 应用轻量播放详情，并优先把视频源写入播放器状态。
         */
        const runEffect = () => {
            logger.debug('video effect triggered', {video});
            if (!video) {
                // 路由没有指定影片或新详情尚未到达时，避免沿用上一条记录。
                lastProbedVideoRef.current = null;
                useFile.getState().clear();
                usePlayerRepairStore.getState().resetForFile(null);
                useSubtitleTranslation.getState().clearTranslations();
                useSubtitleSuspicion.getState().setReasons([]);
                playerActions.clearSubtitles();
                playerActions.setSource(null);
                return;
            }
            const previousVideoId = useFile.getState().videoId;
            useFile.setState({videoId: video.id});
            const vp = useFile.getState().videoPath;
            const currentPlayback = useFile.getState().playbackPath;
            const videoPath = PathUtil.join(video.basePath, video.fileName);
            const effectivePlaybackPath = video.playbackPath ?? videoPath;
            usePlayerRepairStore.getState().resetForFile(videoPath);
            if (previousVideoId !== video.id) {
                useFile.setState({
                    subtitlePath: null,
                    srtHash: null,
                    subtitleSessionId: null,
                });
                // 换视频后旧字幕的可疑结论不再成立，等 player-subtitle 重新解析
                useSubtitleSuspicion.getState().setReasons([]);
                // 切换视频时退出当前学习视图并清理草稿选中状态（持久化历史保留）
                useChatPanel.getState().onVideoChanged();
            }
            if (videoPath && (vp !== videoPath || currentPlayback !== effectivePlaybackPath)) {
                useFile.getState().updateFile(videoPath, effectivePlaybackPath);
            }

            // 播放兼容预检：毫秒级查流与 MediaCapabilities，识别到问题时点亮持久修复横幅
            setTimeout(() => {
                (async () => {
                    if (!videoPath || lastProbedVideoRef.current === videoPath) {
                        return;
                    }
                    lastProbedVideoRef.current = videoPath;
                    try {
                        const diagnosis = await diagnosePlayback(videoPath);
                        if (usePlayerRepairStore.getState().filePath !== videoPath) {
                            return;
                        }
                        usePlayerRepairStore.getState().setDiagnosis(videoPath, diagnosis);
                        if (!diagnosis.needsRepair) {
                            const unsupportedReason = await probeClientMediaSupport(diagnosis);
                            if (unsupportedReason && usePlayerRepairStore.getState().filePath === videoPath) {
                                usePlayerRepairStore.getState().showBanner(videoPath, unsupportedReason);
                            }
                            return;
                        }
                        usePlayerRepairStore.getState().showBanner(videoPath, diagnosis.reason);
                    } catch (error) {
                        logger.debug('compat probe failed', { error: error instanceof Error ? error.message : String(error) });
                    }
                })().then();
            }, 300);

            if (video) {
                const mediaType: 'audio' | 'video' = MediaUtil.isAudio(video.fileName) ? 'audio' : 'video';
                if (video.podcastModeUserSet) {
                    // 用户手动选择过：直接应用选择，不再自动切换
                    useLayout.getState().setPodcastMode(video.podcastModeManual ?? false);
                } else {
                    // 没有用户偏好：首次打开音频自动进播客模式，视频自动回普通模式
                    if (mediaType === 'audio') {
                        const currentMode = useLayout.getState().podcastMode;
                        if (!currentMode) {
                            useLayout.getState().setPodcastMode(true);
                            toast(
                                (t: Toast) => (
                                    <ModeSwitchToast
                                        mode="podcast"
                                        onCancel={() => {
                                            useLayout.getState().setPodcastMode(false);
                                            void playerApi.setPodcastModePreference(video.id, false);
                                            void swrMutate(SWR_KEY.PLAYER_P);
                                            toast.dismiss(t.id);
                                        }}
                                    />
                                ),
                                {
                                    id: MODE_SWITCH_TOAST_ID,
                                    duration: 5000,
                                }
                            );
                        }
                    } else {
                        const currentMode = useLayout.getState().podcastMode;
                        if (currentMode) {
                            useLayout.getState().setPodcastMode(false);
                            toast(
                                (t: Toast) => (
                                    <ModeSwitchToast
                                        mode="video"
                                        onCancel={() => {
                                            useLayout.getState().setPodcastMode(true);
                                            void playerApi.setPodcastModePreference(video.id, true);
                                            void swrMutate(SWR_KEY.PLAYER_P);
                                            toast.dismiss(t.id);
                                        }}
                                    />
                                ),
                                {
                                    id: MODE_SWITCH_TOAST_ID,
                                    duration: 5000,
                                }
                            );
                        }
                    }
                }
            }
        };
        runEffect();
    }, [video]);
    // dev/qa 入口：视频就绪后跳到 `?seek=` 指定的位置（打包版 seekSeconds 恒为 null）
    useEffect(() => {
        if (devEntry.seekSeconds === null || !videoLoaded) {
            return;
        }
        playerActions.seekTo({ time: devEntry.seekSeconds, play: false });
    }, [devEntry.seekSeconds, videoLoaded]);
    useEffect(() => {
        // 卡死提示 / 播放错误提示：媒体报错或看门狗判定卡死时点亮持久修复横幅
        if (mediaErrorCode === null && playbackStallCount === 0) {
            return;
        }
        const { videoPath } = useFile.getState();
        if (!videoPath) {
            return;
        }
        usePlayerRepairStore.getState().showBanner(videoPath, 'stall');
    }, [mediaErrorCode, playbackStallCount]);
    useEffect(() => {
        let cancelled = false;

        /**
         * 在当前视频完成 ready、恢复进度后，再匹配和解析字幕。
         *
         * 同时校验 store 中的实时状态，避免切换视频时沿用上一条记录的
         * `videoLoaded` 快照，导致新视频尚未 ready 就开始解析字幕。
         */
        const loadSubtitleAfterVideoReady = async () => {
            if (!video || !videoLoaded) {
                return;
            }

            const videoPath = PathUtil.join(video.basePath, video.fileName);
            const fileState = useFile.getState();
            if (
                !fileState.videoLoaded
                || fileState.videoId !== video.id
                || fileState.videoPath !== videoPath
            ) {
                return;
            }

            try {
                const resolution = await playerApi.getPlayerSubtitle(video.id);
                const latestFileState = useFile.getState();
                if (
                    cancelled
                    || !latestFileState.videoLoaded
                    || latestFileState.videoId !== video.id
                    || latestFileState.videoPath !== videoPath
                ) {
                    return;
                }
                if (resolution.subtitlePath) {
                    logger.info('player subtitle resolved', {
                        videoId: video.id,
                        subtitlePath: resolution.subtitlePath,
                        videoPath,
                        mismatchSuspected: resolution.mismatchSuspected,
                    });
                    // 先写可疑结论再更新字幕路径，保证字幕解析副作用读到一致的初始结论
                    useSubtitleSuspicion.getState().setReasons(resolution.mismatchSuspected ? ['name-mismatch'] : []);
                    latestFileState.updateFile(resolution.subtitlePath);
                } else {
                    logger.info('player subtitle not found', {
                        videoId: video.id,
                        videoPath,
                    });
                    useSubtitleSuspicion.getState().setReasons(['no-subtitle']);
                    latestFileState.clearSrt();
                }
            } catch (error) {
                logger.error('failed to resolve player subtitle', {
                    error: error instanceof Error ? error.message : String(error),
                    videoId: video.id,
                });
            }
        };
        loadSubtitleAfterVideoReady().then();
        return () => {
            cancelled = true;
        };
    }, [video, videoLoaded]);
    const showPlayer = w('md') && h('md');
    const showPreview = showSideBar && showPlayer;
    const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
    const playerRef = useRef<HTMLDivElement>(null);
    const lastTransform = useRef<string | null>(null);
    const gridRef = useRef<HTMLDivElement>(null);
    const posRef = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<{ x: number; y: number; scale: number; lift: number } | null>(null);
    const preview = showPreview ? pos : null;
    const transform = preview ? `translate(${preview.x}px, ${preview.y}px) scale(${preview.scale})` : 'none';

    // 只在两种布局之间过渡。初次测量、窗口调整和面板内容变化直接使用新位置。
    useLayoutEffect(() => {
        const player = playerRef.current;
        if (!player || (showPreview && !preview)) return;
        const previous = lastTransform.current;
        lastTransform.current = showPlayer ? transform : null;
        const zoom = player.getAnimations().find(animation => animation.id === 'player-zoom');
        if (!showPlayer || reduceMotion || !previous) {
            zoom?.cancel();
            return;
        }
        if ((previous === 'none') === (transform === 'none')) return;

        // 快速反向切换时从当前画面接续，结束后由静态样式接管，沉浸模式不保留变换层。
        const from = zoom ? getComputedStyle(player).transform : previous;
        zoom?.cancel();
        player.animate([{ transform: from }, { transform }], {
            id: 'player-zoom',
            duration: 240,
            easing: 'cubic-bezier(.22,.75,.25,1)',
        });
    }, [preview, reduceMotion, showPlayer, showPreview, transform]);

    useLayoutEffect(() => {
        if (!showPreview) {
            return;
        }
        /** 按控制区下方的剩余空间等比缩放，保持播放器内部布局与沉浸模式一致。 */
        const updatePos = () => {
            if (posRef.current === null || gridRef.current === null) {
                return;
            }
            const gridRect = gridRef.current.getBoundingClientRect();
            const rect = posRef.current.getBoundingClientRect();
            if (gridRect.width <= 0 || gridRect.height <= 0) {
                return;
            }
            // 按可用区域宽高同时约束缩放比并居中，避免上方控制区撑高时把视频挤出底边
            const scale = Math.min(rect.width / gridRect.width, rect.height / gridRect.height);
            const lift = (rect.height - gridRect.height * scale) / 2;
            setPos({
                x: (rect.left - gridRect.left) + (rect.width - gridRect.width * scale) / 2,
                y: rect.top - gridRect.top + lift,
                lift,
                scale,
            });
        };
        updatePos();
        window.addEventListener('resize', updatePos);
        const observer = typeof ResizeObserver !== 'undefined' && posRef.current
            ? new ResizeObserver(updatePos)
            : null;
        if (observer && posRef.current) {
            observer.observe(posRef.current);
        }
        return () => {
            window.removeEventListener('resize', updatePos);
            observer?.disconnect();
        };
    }, [showPreview]);

    const gridTemplate = () => {
        if (showPlayer && w('xl')) {
            return '15% 60% 25%';
        }
        if (showPlayer) {
            return '65px calc((100% - 65px) * 12 / 17) calc((100% - 65px) * 5 / 17)';
        }
        if (!showPlayer && w('xl')) {
            return '15% 42.5% 42.5%';
        }
        return '65px calc((100% - 65px) * 1 / 2) calc((100% - 65px) * 1 / 2)';
    };
    return (
        <div className={cn('relative w-full h-full ')}>
            <div ref={gridRef} className="absolute inset-0 overflow-hidden">
                <AnimatePresence initial={false}>
                    {showSideBar && (
                        <motion.div
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: reduceMotion || !showPlayer ? 0 : 0.22 }}
                            className="absolute inset-0 grid"
                            style={{ gridTemplateColumns: gridTemplate(), gridTemplateRows: 'auto minmax(0, 1fr)' }}
                        >
                            <div
                                className={cn(
                                    'col-start-1 col-end-2 row-start-1 row-end-3'
                                )}
                            >
                                <SideBar compact={!w('xl')}/>
                            </div>
                            <div
                                className={cn(
                                    'col-start-2 row-start-1 col-end-4 row-end-3 p-2.5 pl-1.5',
                                    h('md') && 'row-start-2',
                                    w('md') && 'row-start-1 col-start-3 pl-1'
                                )}
                            >
                                <FileBrowser reserveTitleBar={w('md') || !h('md')} />
                            </div>

                            <div
                                className={cn(
                                    'hidden min-h-0 flex-col row-start-1 row-end-3 col-start-2 col-end-4 my-2.5 mx-3',
                                    w('md') && 'flex col-end-3',
                                    h('md') && 'flex',
                                    !w('md') && 'row-end-2',
                                    // 左侧导航已有内边距，右侧文件列表只留了四像素。
                                    showPlayer && 'mr-7',
                                    showPlayer && !w('xl') && 'ml-5',
                                    showPlayer && 'mt-10'
                                )}
                            >
                                <div
                                    className={cn(
                                        'workspace-surface flex min-h-0 flex-col overflow-hidden rounded-2xl border',
                                        showPlayer && 'relative mx-[3%] max-h-[46%] -mb-5 rounded-t-[24px] pb-7',
                                        !showPlayer && 'flex-1'
                                    )}
                                    style={preview ? { top: preview.lift } : undefined}
                                >
                                    <ControlBox reserveTitleBar={!showPlayer} />
                                </div>
                                {showPlayer && <div ref={posRef} className="min-h-0 flex-1" />}
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>
                {/* 保持播放器挂载，仅在打开面板时缩放到控制区下方的预留位置。 */}
                <div
                    ref={playerRef}
                    className={cn(
                        'absolute inset-0 flex flex-col origin-top-left',
                        showSideBar && !showPlayer && 'hidden'
                    )}
                    style={{ transform }}
                >
                    <PlaybackLayout isPreview={preview !== null} startPaused={startPaused} />
                    {startPaused && (
                        <PlaybackEmptyState
                            featured={effectiveVideoId ? video : recent}
                            pending={effectiveVideoId ? video === undefined : !history}
                            onPlay={startPlayback}
                            isPreview={preview !== null}
                        />
                    )}
                </div>
                {/* 播放类快捷键在学习页打开期间停用（见 PlayerShortcut）；控制面板与字幕列表保持可用 */}
                {(!startPaused || mediaErrorCode !== null) && <PlayerNoticeDock />}
                <ControlButton onEnter={startPlayback} />
                <PlayerShortcut/>

            </div>
        </div>
    )
        ;
};

export default PlayerWithControlsPage;
