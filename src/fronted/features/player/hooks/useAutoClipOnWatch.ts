import { useEffect, useRef } from 'react';
import { useSWRConfig } from 'swr';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { usePlayer } from '@/fronted/features/player/playerStore';
import { useVocabularyState } from '@/fronted/features/player/vocabularyStore';
import useSetting from '@/fronted/features/settings/settingsStore';
import { videoLearningApi } from '@/fronted/features/video-learning/videoLearningApi';
import { CLIP_STATUS_SWR_PREFIX } from '@/fronted/features/video-learning/videoLearningEvents';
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
 * 去重与重试策略：
 * - 只有后端返回 `started` / `already_triggered` / `already_in_progress` 时才永久记入会话去重表并停止轮询；
 * - 若当时返回 `no_pending`（暂无未剪裁生词），会记录当时已检查的词表版本号；后续用户新收藏生词使词表版本号递增时会自动补检一次。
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
    const vocabularyVersion = useVocabularyState((s) => s.version);

    // 已经确认触发、已触发过或正在队列中的字幕哈希，避免同会话重复请求
    const settledSrtKeysRef = useRef<Set<string>>(new Set());
    // 返回 no_pending 时记录已检查过的词表版本；仅当用户新收藏词使版本变化时才重新触发一次检查
    const checkedNoPendingVersionRef = useRef<Map<string, number>>(new Map());
    // 按视频+字幕维度持久化已达标的累计观看秒数，避免词表变化重跑 effect 时清零计时
    const watchedSecondsRef = useRef<Map<string, number>>(new Map());
    const inFlightRef = useRef<boolean>(false);

    useEffect(() => {
        if (!autoClipEnabled || !videoPath || !srtHash || !subtitlePath) {
            return;
        }
        if (settledSrtKeysRef.current.has(srtHash)) {
            return;
        }
        const checkedVersion = checkedNoPendingVersionRef.current.get(srtHash);
        if (checkedVersion !== undefined && checkedVersion === vocabularyVersion) {
            return;
        }

        const watchKey = `${videoPath}::${srtHash}`;
        let cancelled = false;
        let lastWallMs = Date.now();
        let lastMediaTime = usePlayer.getState().internal.exactPlayTime;

        const timer = window.setInterval(() => {
            if (cancelled || inFlightRef.current) {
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

            if (isGenuineForwardPlay) {
                const nextWatched = (watchedSecondsRef.current.get(watchKey) ?? 0) + wallDelta;
                watchedSecondsRef.current.set(watchKey, nextWatched);
            }

            const watchedSeconds = watchedSecondsRef.current.get(watchKey) ?? 0;
            const thresholdSeconds = computeAutoClipWatchThresholdSeconds(duration);
            if (watchedSeconds < thresholdSeconds) {
                return;
            }

            inFlightRef.current = true;
            const checkingVersion = vocabularyVersion;
            void videoLearningApi
                .tryAutoClipOnWatch(videoPath, srtHash, subtitlePath)
                .then((result) => {
                    if (cancelled) {
                        return;
                    }
                    if (!result) {
                        window.clearInterval(timer);
                        return;
                    }

                    if (result.reason === 'no_pending') {
                        checkedNoPendingVersionRef.current.set(srtHash, checkingVersion);
                        window.clearInterval(timer);
                        return;
                    }

                    // started / already_triggered / already_in_progress 均不再在本会话重复触发
                    settledSrtKeysRef.current.add(srtHash);
                    checkedNoPendingVersionRef.current.delete(srtHash);
                    window.clearInterval(timer);

                    if (!result.triggered) {
                        return;
                    }
                    toast.success(t('autoClip.autoTriggered'));
                    void mutate('video-learning/clip-queue-status');
                    void mutate([CLIP_STATUS_SWR_PREFIX, videoPath, srtHash, subtitlePath]);
                })
                .catch((error) => {
                    logger.error('观看达标触发自动生词剪裁失败', { videoPath, srtHash, error });
                    window.clearInterval(timer);
                })
                .finally(() => {
                    inFlightRef.current = false;
                });
        }, WATCH_SAMPLE_INTERVAL_MS);

        return () => {
            cancelled = true;
            window.clearInterval(timer);
        };
    }, [autoClipEnabled, videoPath, srtHash, subtitlePath, vocabularyVersion, mutate, t]);
}
