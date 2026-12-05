import { useEffect, useRef } from 'react';
import { useSWRConfig } from 'swr';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { usePlayer } from '@/fronted/features/player/playerStore';
import useSetting from '@/fronted/features/settings/settingsStore';
import { videoLearningApi } from '@/fronted/features/video-learning/videoLearningApi';
import { getRendererLogger } from '@/fronted/log/simple-logger';

const logger = getRendererLogger('useAutoClipOnWatch');

/** 采样玩家有效观看时长的轮询间隔（毫秒）。 */
const WATCH_SAMPLE_INTERVAL_MS = 1000;

/** 常规视频按总时长比例计算阈值的比例（30%）。 */
const NORMAL_VIDEO_WATCH_RATIO = 0.3;

/** 常规视频观看触发下限（秒，即 1 分钟）。 */
const MIN_WATCH_THRESHOLD_SECONDS = 60;

/** 观看触发上限（秒，即 8 分钟）。 */
const MAX_WATCH_THRESHOLD_SECONDS = 480;

/** 极短视频分界线（秒，不足 1 分钟）。 */
const VERY_SHORT_VIDEO_DURATION_SECONDS = 60;

/** 短视频分界线（秒，1~2 分钟）。 */
const SHORT_VIDEO_DURATION_SECONDS = 120;

/** 极短视频按总时长比例计算阈值的比例（60%）。 */
const VERY_SHORT_VIDEO_WATCH_RATIO = 0.6;

/** 短视频（1~2 分钟）按总时长比例计算阈值的比例（50%）。 */
const SHORT_VIDEO_WATCH_RATIO = 0.5;

/** 极短视频观看触发最低下限（秒）。 */
const VERY_SHORT_VIDEO_MIN_THRESHOLD_SECONDS = 10;

/** 短视频（1~2 分钟）观看触发下限（秒）。 */
const SHORT_VIDEO_MIN_THRESHOLD_SECONDS = 30;

/**
 * 依据视频总时长计算触发智能自动剪裁所需的真实有效观看秒数。
 *
 * 规则：
 * - 总时长未知或无效时，使用上限默认值 480 秒（8 分钟）；
 * - 极短视频（< 60 秒）采用总时长的 60% 且不低于 10 秒；
 * - 1~2 分钟短视频（60~120 秒）采用总时长的 50% 且不低于 30 秒；
 * - 常规及长视频（>= 120 秒）按总时长的 30% 计算，限制在 [60 秒, 480 秒] 区间内。
 *
 * @param durationSeconds 视频总时长（秒）。
 * @returns 需要达到的有效观看时长（秒）。
 */
export function computeAutoClipWatchThresholdSeconds(durationSeconds: number): number {
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        return MAX_WATCH_THRESHOLD_SECONDS;
    }
    if (durationSeconds < VERY_SHORT_VIDEO_DURATION_SECONDS) {
        return Math.max(
            VERY_SHORT_VIDEO_MIN_THRESHOLD_SECONDS,
            Math.round(durationSeconds * VERY_SHORT_VIDEO_WATCH_RATIO),
        );
    }
    if (durationSeconds < SHORT_VIDEO_DURATION_SECONDS) {
        return Math.max(
            SHORT_VIDEO_MIN_THRESHOLD_SECONDS,
            Math.round(durationSeconds * SHORT_VIDEO_WATCH_RATIO),
        );
    }
    return Math.min(
        MAX_WATCH_THRESHOLD_SECONDS,
        Math.max(MIN_WATCH_THRESHOLD_SECONDS, Math.round(durationSeconds * NORMAL_VIDEO_WATCH_RATIO)),
    );
}

/** 观看自动剪裁追踪参数。 */
export interface UseAutoClipOnWatchParams {
    /** 当前播放的视频绝对路径。 */
    videoPath?: string | null;
    /** 当前字幕文件哈希。 */
    srtHash?: string | null;
    /** 当前字幕文件绝对路径。 */
    subtitlePath?: string | null;
}

/**
 * 追踪当前视频的真实有效观看时长，达标后保守地触发一次自动生词剪裁。
 *
 * 有效观看判定：
 * - 全局开启 `player.autoClipOnWatch`；
 * - 页面处于前台可见且播放器正在播放；
 * - 媒体播放时间自然向前推进（排除暂停、挂机、手动拖拽大跨度跳转与停滞）。
 *
 * @param params 当前播放媒体与字幕标识。
 */
export function useAutoClipOnWatch({
    videoPath,
    srtHash,
    subtitlePath,
}: UseAutoClipOnWatchParams): void {
    const { t } = useTranslation('player');
    const { mutate } = useSWRConfig();
    const autoClipEnabled = useSetting((s) => s.setting('player.autoClipOnWatch')) === 'true';

    // 当前应用会话内已经检查或触发过的字幕哈希，避免对同一视频重复轮询或请求后端
    const attemptedSrtKeysRef = useRef<Set<string>>(new Set());

    useEffect(() => {
        if (!autoClipEnabled || !videoPath || !srtHash || !subtitlePath) {
            return;
        }
        if (attemptedSrtKeysRef.current.has(srtHash)) {
            return;
        }

        let cancelled = false;
        let lastWallMs = Date.now();
        let lastMediaTime = usePlayer.getState().internal.exactPlayTime;
        let watchedSeconds = 0;

        const timer = window.setInterval(() => {
            if (cancelled) {
                return;
            }

            const now = Date.now();
            const { playing, duration, playbackRate, internal } = usePlayer.getState();
            const mediaTime = internal.exactPlayTime;
            const wallDelta = (now - lastWallMs) / 1000;
            const mediaDelta = mediaTime - lastMediaTime;

            lastWallMs = now;
            lastMediaTime = mediaTime;

            const isVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
            const maxExpectedMediaDelta = wallDelta * Math.max(playbackRate, 1) * 1.8 + 0.5;
            const isGenuineForwardPlay =
                playing &&
                isVisible &&
                wallDelta > 0 &&
                wallDelta <= 3 &&
                mediaDelta > 0.1 &&
                mediaDelta <= maxExpectedMediaDelta;

            if (!isGenuineForwardPlay) {
                return;
            }

            watchedSeconds += wallDelta;
            const thresholdSeconds = computeAutoClipWatchThresholdSeconds(duration);
            if (watchedSeconds < thresholdSeconds) {
                return;
            }

            attemptedSrtKeysRef.current.add(srtHash);
            window.clearInterval(timer);

            void videoLearningApi
                .tryAutoClipOnWatch(videoPath, srtHash, subtitlePath)
                .then((result) => {
                    if (cancelled || !result?.triggered) {
                        return;
                    }
                    toast.success(t('autoClip.autoTriggered'));
                    void mutate('video-learning/clip-queue-status');
                    void mutate(['video-learning/detect-clip-status', videoPath, srtHash, subtitlePath]);
                })
                .catch((error) => {
                    logger.error('观看达标触发自动生词剪裁失败', { videoPath, srtHash, error });
                });
        }, WATCH_SAMPLE_INTERVAL_MS);

        return () => {
            cancelled = true;
            window.clearInterval(timer);
        };
    }, [autoClipEnabled, videoPath, srtHash, subtitlePath, mutate, t]);
}
