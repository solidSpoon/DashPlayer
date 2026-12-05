import React, { useEffect, useRef, useState } from 'react';
import { calculateThumbnailTimestamp } from '@/common/utils/thumbnail-timestamp';
import UrlUtil from '@/common/utils/UrlUtil';
import { cn } from '@/fronted/lib/utils';

/** 默认悬停防抖时长（毫秒），避免快速划过列表时频繁拉起视频解码。 */
const DEFAULT_HOVER_DELAY_MS = 240;

/** 若当前播放位置与封面截图点偏差小于该阈值（秒），则直接起播无需额外跳转。 */
const SEEK_TOLERANCE_SEC = 0.15;

/**
 * 悬停静音预览视频层属性。
 */
interface PreviewVideoLayerProps {
    /** 经过 `UrlUtil.toUrl` 转换后的视频地址。 */
    src: string;
    /** 封面请求参考时间点（秒），用于对齐起播位置。 */
    thumbnailTime?: number;
    /** 与底层封面共享的图片/视频样式类。 */
    mediaClassName?: string;
    /** 视频首帧是否已准备好并可淡入显示。 */
    videoReady: boolean;
    /** 是否在缩略图底部显示预览实时进度条。 */
    showPreviewProgress: boolean;
    /** 首帧有效画面就绪回调。 */
    onReady: () => void;
    /** 视频流不可解码或播放失败时的回退回调。 */
    onFail: () => void;
}

/**
 * 负责悬停期 `<video>` 生命周期、起播定位、解码失败兜底与卸载资源释放。
 */
function PreviewVideoLayer({
    src,
    thumbnailTime,
    mediaClassName,
    videoReady,
    showPreviewProgress,
    onReady,
    onFail,
}: PreviewVideoLayerProps) {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const progressBarRef = useRef<HTMLDivElement | null>(null);
    const pendingSeekRef = useRef(false);

    useEffect(() => {
        const video = videoRef.current;
        return () => {
            if (!video) {
                return;
            }
            // 移出时立即停止并清空 src，强制释放 Chromium 媒体解码器与本地文件句柄
            video.pause();
            video.removeAttribute('src');
            video.load();
        };
    }, []);

    /** 将视频当前播放比例同步到微进度条，避免触发 React 重渲染。 */
    const syncProgressBar = (video: HTMLVideoElement) => {
        if (!showPreviewProgress || !progressBarRef.current) {
            return;
        }
        const duration = video.duration;
        if (!Number.isFinite(duration) || duration <= 0) {
            return;
        }
        const percent = Math.min(100, Math.max(0, (video.currentTime / duration) * 100));
        progressBarRef.current.style.width = `${percent}%`;
    };

    const handleLoadedMetadata = (event: React.SyntheticEvent<HTMLVideoElement>) => {
        const video = event.currentTarget;
        // 音频可解但视频编码不被支持的容器（如部分未修复 MKV/AVI）宽高为 0，直接放弃预览避免黑屏
        if (video.videoWidth === 0 || video.videoHeight === 0) {
            onFail();
            return;
        }

        const duration = video.duration;
        const safeHint = typeof thumbnailTime === 'number' && Number.isFinite(thumbnailTime)
            ? thumbnailTime
            : undefined;
        const targetTime = Number.isFinite(duration) && duration > 0
            ? calculateThumbnailTimestamp(safeHint, duration)
            : 0;

        if (targetTime > 0 && Math.abs(video.currentTime - targetTime) > SEEK_TOLERANCE_SEC) {
            pendingSeekRef.current = true;
            video.currentTime = targetTime;
            return;
        }

        pendingSeekRef.current = false;
        syncProgressBar(video);
        void video.play().catch(() => {
            onFail();
        });
    };

    const handleSeeked = (event: React.SyntheticEvent<HTMLVideoElement>) => {
        const video = event.currentTarget;
        syncProgressBar(video);
        if (!pendingSeekRef.current) {
            return;
        }
        pendingSeekRef.current = false;
        void video.play().catch(() => {
            onFail();
        });
    };

    const handlePlaying = (event: React.SyntheticEvent<HTMLVideoElement>) => {
        const video = event.currentTarget;
        if (video.videoWidth === 0 || video.videoHeight === 0) {
            onFail();
            return;
        }
        syncProgressBar(video);
        onReady();
    };

    return (
        <>
            <video
                ref={videoRef}
                src={src}
                muted
                loop
                playsInline
                preload="auto"
                aria-hidden="true"
                tabIndex={-1}
                onLoadedMetadata={handleLoadedMetadata}
                onSeeked={handleSeeked}
                onPlaying={handlePlaying}
                onTimeUpdate={(event) => syncProgressBar(event.currentTarget)}
                onError={onFail}
                className={cn(
                    'pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-200',
                    videoReady ? 'opacity-100' : 'opacity-0',
                    mediaClassName,
                )}
            />
            {showPreviewProgress && (
                <div
                    className={cn(
                        'pointer-events-none absolute bottom-0 left-0 right-0 z-20 h-[2px] bg-black/35 transition-opacity duration-150',
                        videoReady ? 'opacity-100' : 'opacity-0',
                    )}
                >
                    <div
                        ref={progressBarRef}
                        className="h-full w-0 bg-primary transition-[width] duration-100 ease-linear"
                    />
                </div>
            )}
        </>
    );
}

/**
 * 通用缩略图组件属性：静态封面做底，鼠标悬停防抖后从封面帧位置无缝淡入静音预览。
 */
export interface HoverVideoThumbnailProps {
    /** 列表项或卡片是否处于悬停状态（右键菜单打开时建议由外层传 `false`）。 */
    hovered: boolean;
    /** 悬停预览使用的视频绝对路径；不支持预览、纯音频或文件夹传 `null`/`undefined`。 */
    previewPath?: string | null;
    /** 静态封面图片绝对路径。 */
    thumbnailPath?: string | null;
    /** 静态封面是否正在加载。 */
    thumbnailLoading?: boolean;
    /** 请求封面截图时使用的参考时间点（秒），用于精确对齐悬停起播帧。 */
    thumbnailTime?: number;
    /** 封面图片的替代描述文本。 */
    alt: string;
    /** 无可用封面且未处于加载状态时的兜底占位内容。 */
    fallback: React.ReactNode;
    /** 封面加载中的占位内容；缺省时展示柔和背景块。 */
    loadingFallback?: React.ReactNode;
    /** 外层缩略图容器样式（用于控制尺寸、圆角、边框与背景等）。 */
    className?: string;
    /** 同时作用在静态封面 `<img>` 与预览 `<video>` 上的样式（如悬停放大）。 */
    mediaClassName?: string;
    /** 是否在预览播放时于底部展示极细实时进度条，默认开启。 */
    showPreviewProgress?: boolean;
    /** 悬停后延迟挂载 `<video>` 的防抖时长（毫秒），默认 240ms。 */
    hoverDelayMs?: number;
    /** 叠加在缩略图上的角标、进度条或快捷操作按钮（建议设置 `z-10`）。 */
    children?: React.ReactNode;
}

/**
 * 通用视频缩略图组件：保留底层静态封面做兜底，鼠标悬停防抖后自动从封面截图时间点起播静音视频并平滑淡入，
 * 在编码不支持或触发异常时静默回退到底层封面，保证零黑屏闪烁。
 */
const HoverVideoThumbnail: React.FC<HoverVideoThumbnailProps> = ({
    hovered,
    previewPath,
    thumbnailPath,
    thumbnailLoading = false,
    thumbnailTime,
    alt,
    fallback,
    loadingFallback,
    className,
    mediaClassName,
    showPreviewProgress = true,
    hoverDelayMs = DEFAULT_HOVER_DELAY_MS,
    children,
}) => {
    const [imgReady, setImgReady] = useState(false);
    const [imgError, setImgError] = useState(false);
    const [lastThumbnailPath, setLastThumbnailPath] = useState(thumbnailPath);
    if (thumbnailPath !== lastThumbnailPath) {
        setLastThumbnailPath(thumbnailPath);
        setImgReady(false);
        setImgError(false);
    }

    const previewKey = hovered && previewPath ? previewPath : null;
    const [previewActive, setPreviewActive] = useState(false);
    const [videoReady, setVideoReady] = useState(false);
    const [videoFailed, setVideoFailed] = useState(false);
    const [lastPreviewKey, setLastPreviewKey] = useState(previewKey);
    if (previewKey !== lastPreviewKey) {
        setLastPreviewKey(previewKey);
        setPreviewActive(false);
        setVideoReady(false);
        setVideoFailed(false);
    }

    useEffect(() => {
        if (!previewKey) {
            return;
        }
        const timer = window.setTimeout(() => {
            setPreviewActive(true);
        }, hoverDelayMs);
        return () => {
            window.clearTimeout(timer);
        };
    }, [previewKey, hoverDelayMs]);

    useEffect(() => {
        if (!previewActive) {
            return;
        }
        const stopPreview = () => {
            setPreviewActive(false);
        };
        const handleVisibilityChange = () => {
            if (document.hidden) {
                setPreviewActive(false);
            }
        };
        window.addEventListener('blur', stopPreview);
        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => {
            window.removeEventListener('blur', stopPreview);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [previewActive]);

    const thumbnailUrl = thumbnailPath ? UrlUtil.toUrl(thumbnailPath) : '';
    const showImage = Boolean(thumbnailUrl) && !imgError;
    const shouldRenderVideo = Boolean(previewActive && previewKey && !videoFailed);

    return (
        <div className={cn('relative overflow-hidden', className)}>
            {showImage ? (
                <>
                    {!imgReady && (
                        loadingFallback ?? <div className="pointer-events-none absolute inset-0 bg-muted/50" />
                    )}
                    <img
                        key={thumbnailUrl}
                        src={thumbnailUrl}
                        alt={alt}
                        onLoad={() => setImgReady(true)}
                        onError={() => setImgError(true)}
                        className={cn(
                            'absolute inset-0 h-full w-full object-cover transition-opacity duration-200',
                            imgReady ? 'opacity-100' : 'opacity-0',
                            mediaClassName,
                        )}
                    />
                </>
            ) : thumbnailLoading ? (
                loadingFallback ?? <div className="pointer-events-none absolute inset-0 bg-muted/50" />
            ) : (
                fallback
            )}

            {shouldRenderVideo && previewKey && (
                <PreviewVideoLayer
                    key={previewKey}
                    src={UrlUtil.toUrl(previewKey)}
                    thumbnailTime={thumbnailTime}
                    mediaClassName={mediaClassName}
                    videoReady={videoReady}
                    showPreviewProgress={showPreviewProgress}
                    onReady={() => setVideoReady(true)}
                    onFail={() => setVideoFailed(true)}
                />
            )}

            {children}
        </div>
    );
};

export default HoverVideoThumbnail;
