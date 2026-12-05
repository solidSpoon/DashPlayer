import UrlUtil from '@/common/utils/UrlUtil';

/**
 * 修复产物的客户端轻量化验收。
 *
 * 后端已通过 ffprobe 校验容器结构、流完整性和时长一致。客户端仅用原生 `<video>`
 * 验证浏览器能成功加载元数据、拿到有效时长且预期有视频流时 `videoWidth > 0`。
 * 不再依赖 1.6s 静音离屏试播字节计数器（片头黑场/静音和离屏解码节流极易误杀正常产物）。
 */

/** 等待元数据或媒体错误事件的超时时间（毫秒）。 */
const METADATA_TIMEOUT_MS = 12000;

export interface PlaybackVerificationTarget {
    /** 该媒体预期要有视频画面。 */
    expectVideo: boolean;
    /** 该媒体预期要有声音。 */
    expectAudio: boolean;
}

export interface PlaybackVerificationResult {
    /** 验收是否通过。 */
    ok: boolean;
    /** 结论是否确定；目前元数据与尺寸判定均为确定性结果。 */
    conclusive: boolean;
    /** 未通过的维度；用于日志归因。 */
    failedDimensions?: Array<'video' | 'audio'>;
    /** 未通过时的简短原因。 */
    detail?: string;
}

export interface PlaybackSignalSnapshot {
    /** 实际解析出的画面宽度；0 表示没有画面。 */
    videoWidth: number;
    /** 媒体总时长（秒）。 */
    duration: number;
    /** 是否在加载过程中触发了媒体错误事件。 */
    hasMediaError?: boolean;
}

/**
 * 根据浏览器媒体元素的元数据与画面尺寸判定修复产物是否可加载播放。
 *
 * @param target 预期要有的流。
 * @param snapshot 媒体元素元数据快照。
 * @returns 校验结果及失败维度。
 */
export function assessPlaybackVerification(
    target: PlaybackVerificationTarget,
    snapshot: PlaybackSignalSnapshot,
): { ok: boolean; failedDimensions: Array<'video' | 'audio'> } {
    if (snapshot.hasMediaError || !(snapshot.duration > 0)) {
        const dims: Array<'video' | 'audio'> = [];
        if (target.expectVideo) dims.push('video');
        if (target.expectAudio) dims.push('audio');
        return { ok: false, failedDimensions: dims };
    }

    const failedDimensions: Array<'video' | 'audio'> = [];
    if (target.expectVideo && !(snapshot.videoWidth > 0)) {
        failedDimensions.push('video');
    }
    return { ok: failedDimensions.length === 0, failedDimensions };
}

/**
 * 在隐藏媒体元素中加载修复产物元数据并验收。
 *
 * @param outputPath 修复缓存产物绝对路径。
 * @param target 期望解出的流。
 * @returns 验收结论。
 */
export async function verifyRepairedPlayback(
    outputPath: string,
    target: PlaybackVerificationTarget,
): Promise<PlaybackVerificationResult> {
    const element = document.createElement('video');
    element.src = UrlUtil.toUrl(outputPath);
    element.preload = 'metadata';
    element.muted = true;
    element.style.position = 'fixed';
    element.style.left = '-10000px';
    element.style.width = '2px';
    element.style.height = '2px';
    document.body.appendChild(element);

    try {
        const loaded = await waitForMetadata(element);
        if (!loaded) {
            return {
                ok: false,
                conclusive: true,
                detail: element.error ? `media-error:${element.error.code}` : 'meta-load-failed',
            };
        }
        const assessment = assessPlaybackVerification(target, {
            videoWidth: element.videoWidth,
            duration: element.duration,
            hasMediaError: Boolean(element.error),
        });
        if (!assessment.ok) {
            return {
                ok: false,
                conclusive: true,
                failedDimensions: assessment.failedDimensions,
                detail: `invalid-output:${assessment.failedDimensions.join('+')}:${element.videoWidth}x${element.videoHeight}`,
            };
        }
        return { ok: true, conclusive: true };
    } finally {
        element.removeAttribute('src');
        element.load();
        element.remove();
    }
}

/**
 * 等待媒体元数据加载或报错。
 *
 * @param element 媒体元素。
 * @returns 加载成功时返回 `true`。
 */
function waitForMetadata(element: HTMLMediaElement): Promise<boolean> {
    return new Promise((resolve) => {
        const finish = (ok: boolean) => {
            clearTimeout(timer);
            element.removeEventListener('loadedmetadata', onLoaded);
            element.removeEventListener('error', onError);
            resolve(ok);
        };
        const onLoaded = () => finish(true);
        const onError = () => finish(false);
        const timer = setTimeout(() => finish(false), METADATA_TIMEOUT_MS);
        element.addEventListener('loadedmetadata', onLoaded, { once: true });
        element.addEventListener('error', onError, { once: true });
    });
}
