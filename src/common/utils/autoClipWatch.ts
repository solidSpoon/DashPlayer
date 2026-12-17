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

/** 根据采样间隔、媒体前进秒数和倍速排除卡顿、长时间挂起与大幅跳转。 */
export function isNaturalPlayback(wallDelta: number, mediaDelta: number, playbackRate: number): boolean {
    return wallDelta > 0 && wallDelta <= 3 && mediaDelta > 0.1
        && mediaDelta <= wallDelta * Math.max(playbackRate, 1) * 1.8 + 0.5;
}
