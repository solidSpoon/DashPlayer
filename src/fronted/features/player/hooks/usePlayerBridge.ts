/**
 * 负责把文件状态、字幕解析、播放历史和播放器 store 串起来。
 */
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { playerActions } from '@/fronted/features/player/components/PlayerActions';
import { usePlayer } from '@/fronted/features/player/playerStore';
import useFile from '@/fronted/features/file-browser/fileStore';
import StrUtil from '@/common/utils/str-util';
import UrlUtil from '@/common/utils/UrlUtil';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import { computeResumeTime } from '@/fronted/lib/playerResume';
import { playerApi } from '@/fronted/features/player/playerApi';
import useTranslation from '@/fronted/features/player/translationStore';
import useVocabulary from '@/fronted/features/player/vocabularyStore';
import { transcriptApi } from '@/fronted/features/transcript/transcriptApi';
import { TRANSCRIPTION_CHUNK_SECONDS } from '@/common/contracts/transcript/transcript-task';
import { useAutoClipOnWatch } from '@/fronted/features/player/hooks/useAutoClipOnWatch';
import { detectChineseOnlySubtitle } from '@/common/utils/detectChineseOnlySubtitle';
import {
    mergeChineseOnlySuspicion,
    useSubtitleSuspicion,
} from '@/fronted/features/player/subtitleSuspicion';

const logger = getRendererLogger('usePlayerBridge');

async function waitForPlayerDuration(timeoutMs = 1500): Promise<number> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const d = usePlayer.getState().duration;
        if (d > 0) return d;
        await new Promise((r) => setTimeout(r, 50));
    }
    return usePlayer.getState().duration;
}

/**
 * 绑定播放源并返回就绪和连播回调。跨页进入时只恢复进度，显式播放后再允许出声。
 * @param navigate 播放下一条记录时使用的页内导航。
 * @param startPaused 当前记录是否仍在等待用户确认播放。
 */
export function usePlayerBridge(navigate: (path: string) => void, startPaused: boolean) {
    const videoPath = useFile((s) => s.videoPath);
    const playbackPath = useFile((s) => s.playbackPath);
    const subtitlePath = useFile((s) => s.subtitlePath);
    const srtHash = useFile((s) => s.srtHash);
    const subtitleSessionId = useFile((s) => s.subtitleSessionId);
    const videoId = useFile((s) => s.videoId);
    /** 字幕重载令牌；增量转录会话结束后由 renderer api 递增，触发字幕回退重载。 */
    const subtitleReloadToken = useFile((s) => s.subtitleReloadToken);

    const effectiveMediaPath = playbackPath ?? videoPath;
    const readyRequest = useRef<{ path: string } | null>(null);
    const pauseOnReady = useRef(startPaused);
    useLayoutEffect(() => {
        pauseOnReady.current = startPaused;
    }, [startPaused]);

    // 开启智能自动剪裁后，在常驻播放桥接层追踪真实有效观看时长
    useAutoClipOnWatch({ videoPath, srtHash, subtitlePath });

    // 与收藏和配音页在同一阶段交接播放源，先清理上一页，再设置当前媒体。
    useEffect(() => {
        playerActions.setSource(effectiveMediaPath ? UrlUtil.toUrl(effectiveMediaPath) : null);
        return () => {
            readyRequest.current = null;
            const file = useFile.getState();
            if (file.videoLoaded && file.videoPath && (file.playbackPath ?? file.videoPath) === effectiveMediaPath) {
                const currentPosition = usePlayer.getState().internal.exactPlayTime;
                void playerApi.updateProgress({ file: file.videoPath, currentPosition }).catch((error) => {
                    logger.error('failed to update watch history progress', { error: String(error) });
                });
                useFile.setState({ videoLoaded: false });
            }
            playerActions.setSource(null);
        };
    }, [effectiveMediaPath]);

    useEffect(() => {
        let cancelled = false;
        /**
         * 按当前字幕路径重建前端字幕上下文。
         *
         * 行为说明：
         * - 切换字幕时先清空旧字幕与旧翻译上下文，避免旧句子继续触发懒加载副作用。
         * - 新字幕解析成功后，先激活新的 fileHash，再加载字幕，确保依赖当前句子的副作用看到的是一致上下文。
         */
        const loadSubtitles = async () => {
            useVocabulary.getState().clearVocabularyWords();
            const currentVideoId = videoId;
            if (StrUtil.isBlank(currentVideoId)) {
                return;
            }
            // 先清掉上一视频残留的字幕哈希与翻译上下文，避免增量分支提前返回时旧状态继续生效。
            useFile.setState({
                srtHash: null,
                subtitleSessionId: null,
            });
            useTranslation.getState().setActiveFileHash(null);
            playerActions.clearSubtitles();
            const currentPath = StrUtil.isBlank(subtitlePath) ? null : subtitlePath!;
            const incrementalSnapshot = StrUtil.isNotBlank(videoPath)
                ? await transcriptApi.getSessionSnapshot(videoPath!)
                : null;
            if (cancelled || videoPath !== useFile.getState().videoPath) return;
            if (incrementalSnapshot && incrementalSnapshot.sentences.length > 0) {
                // 转录进行中：增量字幕优先于已挂载的 SRT，直到会话结束。
                // 字幕正在重新生成，之前“字幕不对”的引导不再成立。
                useSubtitleSuspicion.getState().setReasons([]);
                useTranslation.getState().setActiveFileHash(incrementalSnapshot.sessionId);
                playerActions.loadSubtitles(incrementalSnapshot.sentences);
                return;
            }
            const playbackSessionId = crypto.randomUUID();
            logger.info('subtitle parsing started', {
                videoId: currentVideoId,
                subtitlePath: currentPath,
                playbackSessionId,
            });
            try {
                const result = await playerApi.parseSubtitleToSentences({
                    subtitlePath: currentPath,
                    videoId: currentVideoId!,
                    playbackSessionId,
                });
                if (
                    cancelled
                    || currentPath !== useFile.getState().subtitlePath
                    || currentVideoId !== useFile.getState().videoId
                ) {
                    return;
                }
                if (!result) {
                    useFile.setState({ subtitlePath: null });
                    useTranslation.getState().setActiveFileHash(null);
                    playerActions.clearSubtitles();
                    return;
                }
                useFile.setState({
                    srtHash: result.fileHash,
                    subtitleSessionId: playbackSessionId,
                });
                useTranslation.getState().setActiveFileHash(result.fileHash);
                playerActions.loadSubtitles(result.sentences);
                // 字幕解析完成后才能判断是否纯中文，以增删方式合并进可疑结论
                const chineseOnly = detectChineseOnlySubtitle(result.sentences);
                mergeChineseOnlySuspicion(chineseOnly);
                logger.info('subtitle parsing completed', {
                    videoId: currentVideoId,
                    subtitlePath: currentPath,
                    fileHash: result.fileHash,
                    sentenceCount: result.sentences.length,
                    chineseOnlySuspected: chineseOnly,
                    playbackSessionId,
                });
            } catch (error) {
                logger.error('failed to load subtitles', { error: error instanceof Error ? error.message : String(error) });
            }
        };

        loadSubtitles().then();
        return () => {
            cancelled = true;
        };
    }, [subtitlePath, videoId, videoPath, subtitleReloadToken]);

    useEffect(() => {
        if (StrUtil.isBlank(videoPath)) return;
        /**
         * 上报播放位置驱动后端调整待识别块优先级。
         *
         * 按 1/4 批窗口（30 秒）去重上报：暂停时零上报，正常播放约每 30 秒至多一次，
         * 中短距离跳转或回看也能快速触发后端切换就近与前方回看窗口。
         */
        const demandGranularity = TRANSCRIPTION_CHUNK_SECONDS / 4;
        /** 最近一次已上报位置所在的半块区间；-1 保证首次检查必定上报一次。 */
        let lastReportedBucket = -1;
        const reportDemand = () => {
            const position = usePlayer.getState().internal.exactPlayTime;
            const bucket = Math.floor(position / demandGranularity);
            if (bucket === lastReportedBucket) return;
            lastReportedBucket = bucket;
            void transcriptApi.updateDemand(videoPath!, position).catch((error) => {
                logger.warn('failed to update transcription demand', {
                    videoPath,
                    position,
                    error: error instanceof Error ? error.message : String(error),
                });
            });
        };
        const timer = window.setInterval(reportDemand, 2000);
        return () => window.clearInterval(timer);
    }, [videoPath]);

    useEffect(() => {
        let cancelled = false;

        /**
         * 在字幕已经交给播放器后，独立匹配当前字幕中出现的用户生词。
         *
         * 结果必须与当前字幕哈希一致，避免切换视频后旧任务覆盖新页面。
         */
        const loadVocabulary = async () => {
            if (
                StrUtil.isBlank(srtHash)
                || StrUtil.isBlank(subtitleSessionId)
                || StrUtil.isBlank(videoId)
            ) {
                return;
            }

            const currentFileHash = srtHash!;
            const currentSessionId = subtitleSessionId!;
            const currentVideoId = videoId!;
            try {
                const result = await playerApi.matchSubtitleVocabulary({
                    fileHash: currentFileHash,
                    videoId: currentVideoId,
                    playbackSessionId: currentSessionId,
                });
                if (
                    cancelled
                    || result.cancelled
                    || result.videoId !== currentVideoId
                    || result.playbackSessionId !== currentSessionId
                    || result.fileHash !== currentFileHash
                    || useFile.getState().srtHash !== currentFileHash
                    || useFile.getState().subtitleSessionId !== currentSessionId
                    || useFile.getState().videoId !== currentVideoId
                ) {
                    return;
                }
                useVocabulary.getState().setVocabularyWords(result.vocabularyWords);
            } catch (error) {
                logger.error('failed to match subtitle vocabulary', {
                    error: error instanceof Error ? error.message : String(error),
                    fileHash: currentFileHash,
                });
            }
        };

        loadVocabulary().then();
        return () => {
            cancelled = true;
        };
    }, [srtHash, subtitleSessionId, videoId]);

    useEffect(() => {
        if (!videoId) return;
        let stopped = false;
        let counter = 0;
        // 上次上报的位置与播放状态；用于判断是否真的需要上报，避免暂停期间每 5 秒空刷日志。
        let lastReportedPosition = -1;
        let lastReportedPlaying: boolean | null = null;
        /**
         * 定时上报播放进度：仅当位置变化超过 1 秒或播放/暂停状态切换时才上报，
         * 正常播放保持每 5 秒一次的节奏，暂停/位置不变时零上报。
         */
        const tick = async () => {
            if (stopped) return;
            try {
                if (useFile.getState().videoLoaded) {
                    const file = useFile.getState().videoPath;
                    if (StrUtil.isNotBlank(file)) {
                        counter += 1;
                        if (counter % 5 === 0) {
                            const playTime = usePlayer.getState().internal.exactPlayTime;
                            const playing = usePlayer.getState().playing;
                            const positionMoved = Math.abs(playTime - lastReportedPosition) >= 1;
                            const stateChanged = playing !== lastReportedPlaying;
                            if (positionMoved || stateChanged) {
                                lastReportedPosition = playTime;
                                lastReportedPlaying = playing;
                                await playerApi.updateProgress({
                                    file,
                                    currentPosition: playTime
                                });
                            }
                        }
                    }
                }
            } catch (error) {
                logger.error('failed to update watch history progress', { error: error instanceof Error ? error.message : String(error) });
            } finally {
                setTimeout(tick, 1000);
            }
        };
        tick();
        return () => {
            stopped = true;
        };
    }, [videoId]);

    /**
     * PlayerEngine 的 onReady 回调（canplay 事件）：恢复播放进度并把视频标记为已加载。
     *
     * onReady 在每次 seek/缓冲完成后都会重放（训练模式连续 seek 时可达每秒数次），
     * 按媒体路径去重；守卫命中是常规路径，只在 debug 级留下痕迹。
     */
    const handlePlayerReady = useCallback(async () => {
        const logicalFile = useFile.getState().videoPath;
        const activeMediaPath = useFile.getState().playbackPath ?? logicalFile;
        const currentVideoId = useFile.getState().videoId;
        logger.debug('player ready callback entered', {
            videoId: currentVideoId,
            videoPath: logicalFile,
            playbackPath: activeMediaPath,
            lastLoadedFile: readyRequest.current?.path,
            videoLoaded: useFile.getState().videoLoaded,
        });
        if (StrUtil.isBlank(logicalFile) || StrUtil.isBlank(activeMediaPath) || StrUtil.isBlank(currentVideoId)) {
            logger.warn('player ready callback skipped: missing file context', {
                videoId: currentVideoId,
                videoPath: logicalFile,
            });
            return;
        }
        if (readyRequest.current?.path === activeMediaPath) {
            return;
        }
        const request = { path: activeMediaPath };
        readyRequest.current = request;
        try {
            const result = await playerApi.getPlayerDetail(currentVideoId);
            if (readyRequest.current !== request) return;
            const progress = result?.current_position ?? 0;
            const duration = await waitForPlayerDuration();
            if (readyRequest.current !== request) return;
            const resumeTime = computeResumeTime({ progress, duration });
            logger.debug('jumping to history progress', { progress, duration, resumeTime });

            if (resumeTime === 0 && progress > 0) {
                await playerApi.updateProgress({ file: logicalFile, currentPosition: 0 });
            }

            if (readyRequest.current !== request) return;
            playerActions.seekTo({ time: resumeTime, play: !pauseOnReady.current });
        } catch (error) {
            logger.error('failed to jump to history progress', { error: error instanceof Error ? error.message : String(error) });
        }
        if (readyRequest.current !== request) return;
        useFile.getState().loadedVideo(activeMediaPath);
        logger.info('player ready callback completed', {
            videoId: currentVideoId,
            videoPath: logicalFile,
            playbackPath: activeMediaPath,
            videoLoaded: useFile.getState().videoLoaded,
        });
    }, []);

    const handleAutoPlayNext = useCallback(async () => {
        const currentVideoId = useFile.getState().videoId;
        const autoPlayNext = usePlayer.getState().autoPlayNext;
        if (!autoPlayNext || !currentVideoId) {
            return;
        }
        try {
            const request = readyRequest.current;
            const nextVideo = await playerApi.getNextVideo(currentVideoId);
            if (!request || readyRequest.current !== request) return;
            if (nextVideo) {
                logger.info('auto playing next video', { fileName: nextVideo.fileName });
                navigate(`/player/${nextVideo.id}`);
            } else {
                logger.debug('no next video found');
            }
        } catch (error) {
            logger.error('failed to get next video', { error: error instanceof Error ? error.message : String(error) });
        }
    }, [navigate]);

    return {
        handlePlayerReady,
        handleAutoPlayNext
    };
}
