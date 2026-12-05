import { mutate } from 'swr';
import type { RendererApiDefinitions } from '@/common/api/renderer-api-def';
import type { VideoLearningClipStatusVO } from '@/common/types/vo/VideoLearningClipStatusVO';

/** 视频学习状态缓存切片的扩展字段。 */
export interface ClipStatusState extends VideoLearningClipStatusVO {
    message?: string;
}

/** `AutoClipButton` 使用的剪裁状态 SWR 键前缀。 */
export const CLIP_STATUS_SWR_PREFIX = 'video-learning/detect-clip-status';

/**
 * 将后端推送的视频学习片段状态写入对应 SWR 缓存，防止切换视频后回退到旧快照。
 *
 * 行为说明：
 * - 按 `srtKey`（SWR key 第三项）精准匹配当前打开或缓存过的视频状态；
 * - 使用递增序号 `seq` 丢弃乱序到达的旧状态推送。
 *
 * @param params 主进程推送的片段裁切状态事件负载。
 */
export function handleClipStatusUpdate(
    params: RendererApiDefinitions['video-learning/clip-status-update']['params'],
): void {
    void mutate(
        (key) => Array.isArray(key) && key[0] === CLIP_STATUS_SWR_PREFIX && key[2] === params.srtKey,
        (prev: ClipStatusState | undefined): ClipStatusState | undefined => {
            if (prev?.seq !== undefined && params.seq !== undefined && params.seq <= prev.seq) {
                return prev;
            }

            const isAnalyzing = params.status === 'analyzing';
            const analyzingProgress = isAnalyzing
                ? params.analyzingProgress ?? prev?.analyzingProgress ?? 0
                : params.analyzingProgress;

            return {
                status: params.status,
                pendingCount:
                    params.status === 'pending'
                        ? params.pendingCount ?? 0
                        : params.pendingCount,
                inProgressCount:
                    params.status === 'in_progress'
                        ? params.inProgressCount ?? 0
                        : params.inProgressCount,
                completedCount: params.completedCount,
                message: params.message,
                analyzingProgress,
                seq: params.seq ?? prev?.seq,
            };
        },
        { revalidate: false },
    );
}
