import { useEffect, useRef, useState } from 'react';
import MediaUtil from '@/common/utils/MediaUtil';
import type { VideoClip } from '@/fronted/features/video-learning/types';
import { videoLearningApi } from '@/fronted/features/video-learning/videoLearningApi';
import { getRendererLogger } from '@/fronted/log/simple-logger';

const logger = getRendererLogger('useLocalClipThumbnails');

/** 前端按需临时缩略图缓存条目上限，防止长时间漫游导致内存持续增长。 */
const MAX_LOCAL_THUMBNAIL_CACHE_SIZE = 100;

/**
 * 仅对缺少已落盘 `thumbnailPath` 的片段（例如正在排队裁切的本地预览片段）按需生成缩略图。
 *
 * 行为说明：
 * - 已落盘片段已由后端直接下发 `thumbnailPath`，此处完全跳过，不再触发 `media/thumbnail` IPC；
 * - 纯音频文件直接跳过，避免触发无效的 ffmpeg 截帧调用；
 * - 使用有界 Map 控制缓存体积。
 *
 * @param clips 当前页片段列表。
 * @param isCurrentQueryLoaded 当前查询结果是否已匹配当前筛选词与页码。
 * @returns 片段键到临时缩略图路径的映射。
 */
export function useLocalClipThumbnails(
    clips: VideoClip[],
    isCurrentQueryLoaded: boolean,
): Record<string, string> {
    const [thumbnailUrls, setThumbnailUrls] = useState<Record<string, string>>({});
    const cacheRef = useRef<Map<string, string>>(new Map());
    const inFlightRef = useRef<Set<string>>(new Set());

    useEffect(() => {
        if (!clips.length || !isCurrentQueryLoaded) {
            return;
        }

        const pendingClips = clips.filter((clip) => (
            !clip.thumbnailPath
            && !MediaUtil.isAudio(clip.videoPath)
            && !cacheRef.current.has(clip.key)
            && !inFlightRef.current.has(clip.key)
        ));

        if (pendingClips.length === 0) {
            return;
        }

        let cancelled = false;
        pendingClips.forEach((clip) => inFlightRef.current.add(clip.key));

        void Promise.all(
            pendingClips.map(async (clip) => {
                try {
                    const startTime = clip.clipContent.find((c) => c.isClip)?.start || 0;
                    const pathOrUrl = await videoLearningApi.getThumbnail(clip.videoPath, startTime);
                    if (pathOrUrl) {
                        cacheRef.current.set(clip.key, pathOrUrl);
                        if (cacheRef.current.size > MAX_LOCAL_THUMBNAIL_CACHE_SIZE) {
                            const oldestKey = cacheRef.current.keys().next().value;
                            if (oldestKey !== undefined) {
                                cacheRef.current.delete(oldestKey);
                            }
                        }
                    }
                } catch (error) {
                    logger.error('按需生成队列片段缩略图失败', { clipKey: clip.key, error });
                } finally {
                    inFlightRef.current.delete(clip.key);
                }
            }),
        ).then(() => {
            if (!cancelled) {
                setThumbnailUrls(Object.fromEntries(cacheRef.current));
            }
        });

        return () => {
            cancelled = true;
        };
    }, [clips, isCurrentQueryLoaded]);

    return thumbnailUrls;
}
