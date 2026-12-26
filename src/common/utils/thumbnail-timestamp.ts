/** 返回播放位置所属的预览区间起点（秒），供图片地址和取帧逻辑复用。 */
export function thumbnailIntervalStart(seconds: number): number {
    return Math.floor(seconds / 15) * 15;
}

/**
 * 计算与后端封面截图一致的视频时间戳（单位：秒）。
 *
 * 将请求时间落入所属 15 秒区间的中点（第 7 秒），并钳制在 `[0, floor(duration) - 1]` 范围内，
 * 以便静态封面截图与悬停视频起播帧精确对齐，同时复用缓存分段截图。
 *
 * @param timestamp 请求的参考时间（如当前播放进度），单位为秒；未提供时默认取视频总时长中点。
 * @param duration 媒体总时长，单位为秒；必须为正数。
 * @returns 实际截图与预览起播时间戳，单位为秒。
 * @throws 当传入的 `timestamp` 不是有限数字时抛出异常。
 */
export function calculateThumbnailTimestamp(timestamp: number | undefined, duration: number): number {
    if (timestamp !== undefined && !Number.isFinite(timestamp)) {
        throw new Error('缩略图时间必须是有限数字');
    }

    const requestedTimestamp = timestamp ?? duration / 2;
    const timestampInRange = Math.min(Math.max(requestedTimestamp, 0), duration);
    const intervalMiddle = thumbnailIntervalStart(timestampInRange) + 7;
    const latestSafeTimestamp = Math.max(Math.floor(duration) - 1, 0);
    return Math.min(intervalMiddle, latestSafeTimestamp);
}
