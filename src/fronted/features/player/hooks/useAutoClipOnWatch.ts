import { computeAutoClipWatchThresholdSeconds, isNaturalPlayback } from '@/common/utils/autoClipWatch';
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
            if (playing && isVisible && isNaturalPlayback(wallDelta, mediaDelta, playbackRate)) {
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
