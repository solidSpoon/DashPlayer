import { useHistoryPreview } from '../useWatchHistory';
import { FileMenuItems, type FileActionItem } from './FileMenu';
import React from 'react';
import useSWR from 'swr';
import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuTrigger
} from '@/fronted/components/ui/context-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import MediaUtil from '@/common/utils/MediaUtil';
import { FileAudio2, FileVideo2 } from 'lucide-react';
import type WatchHistoryVO from '@/common/types/WatchHistoryVO';
import PathUtil from '@/common/utils/PathUtil';
import { Button } from '@/fronted/components/ui/button';
import { Progress } from '@/fronted/components/ui/progress';
import TimeUtil from '@/common/utils/TimeUtil';
import { SWR_KEY } from '@/fronted/lib/swr-util';
import HoverVideoThumbnail from '@/fronted/components/shared/common/HoverVideoThumbnail';
import { fileBrowserApi } from '@/fronted/features/file-browser/fileBrowserApi';
import useInView from '@/fronted/hooks/useInView';

export type BrowserItemVariant = 'highlight' | 'normal' | 'lowlight';

/** 展示目录内的媒体文件，保留预览、上下文菜单和任务状态。 */
const VideoItem2 = ({ pv: item, variant = 'normal', ctxMenus, onClick, badge }: {
    pv: WatchHistoryVO,
    variant?: BrowserItemVariant;
    onClick?: () => void,
    ctxMenus: FileActionItem[],
    /** 根据本行预览是否命中修复版渲染状态徽章。 */
    badge?: (repaired: boolean) => React.ReactNode;
}) => {
    const containerRef = React.useRef<HTMLDivElement | null>(null);
    const inView = useInView(containerRef, undefined, false);
    const pv = useHistoryPreview(item, inView);
    const [contextMenu, setContextMenu] = React.useState(false);
    const [hover, setHover] = React.useState(false);

    const isAudio = MediaUtil.isAudio(pv.fileName);
    const isVideo = MediaUtil.isVideo(pv.fileName);
    const shouldLoadThumbnail = !pv?.isFolder && isVideo;
    const { data: thumbnail, isLoading: thumbnailLoading } = useSWR(
        inView && shouldLoadThumbnail
            ? [SWR_KEY.SPLIT_VIDEO_THUMBNAIL, pv.basePath, pv.fileName, pv.current_position]
            : null,
        async ([_key, path, file, time]: [string, string, string, number]) => {
            return await fileBrowserApi.getThumbnail(PathUtil.join(path, file), time);
        }
    );

    const progress = pv?.duration ? Math.min(100, Math.floor(((pv?.current_position ?? 0) / pv.duration) * 100)) : 0;
    const actionButtons = ctxMenus?.length ? ctxMenus : [];
    return (
        <ContextMenu
            onOpenChange={(open) => {
                setContextMenu(open);
            }}
        >
            <ContextMenuTrigger>
                <TooltipProvider>
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <div
                                ref={containerRef}
                                role="button"
                                tabIndex={0}
                                onMouseEnter={() => setHover(true)}
                                onMouseLeave={() => setHover(false)}
                                onKeyDown={(e) => {
                                    // 仅处理容器自身的按键，避免拦截子按钮的 Enter/Space
                                    if (e.currentTarget === e.target && (e.key === 'Enter' || e.key === ' ')) {
                                        e.preventDefault();
                                        onClick?.();
                                    }
                                }}
                                className="file-list-row group/file-item"
                                data-variant={variant}
                                data-menu={contextMenu}
                                onClick={() => {
                                    onClick?.();
                                }}
                            >
                                <div className="file-list-cover">
                                    {isAudio ? (
                                        <div className="absolute inset-0 flex items-center justify-center bg-indigo-100/60 text-indigo-600 dark:bg-indigo-300/10 dark:text-indigo-300">
                                            <FileAudio2 className="h-1/2 w-auto stroke-[1.6]" />
                                        </div>
                                    ) : shouldLoadThumbnail ? (
                                        <HoverVideoThumbnail
                                            hovered={hover && !contextMenu}
                                            previewPath={pv.playbackPath || PathUtil.join(pv.basePath, pv.fileName)}
                                            thumbnailPath={thumbnail}
                                            thumbnailLoading={thumbnailLoading}
                                            thumbnailTime={pv.current_position}
                                            alt={pv.fileName}
                                            className="absolute inset-0 h-full w-full"
                                            mediaClassName="transition-transform duration-200 group-hover/file-item:scale-105"
                                            fallback={
                                                <div className="absolute inset-0 flex items-center justify-center text-muted-foreground">
                                                    <FileVideo2 className="h-6 w-6 stroke-[1.5] text-muted-foreground/70" />
                                                </div>
                                            }
                                        />
                                    ) : (
                                        <div className="absolute inset-0 flex items-center justify-center text-muted-foreground">
                                            <FileAudio2 className="h-6 w-6 stroke-[1.5] text-muted-foreground/70" />
                                        </div>
                                    )}
                                    {!isAudio && pv?.duration > 0 && (
                                        <div className="file-list-duration">
                                            {TimeUtil.secondToTimeStrCompact(pv.duration)}
                                        </div>
                                    )}
                                    {progress > 0 && (
                                        <Progress
                                            className="z-10 pointer-events-none absolute bottom-0 left-0 h-0.5 w-full rounded-none bg-black/20"
                                            value={progress}
                                        />
                                    )}
                                </div>
                                <div className="flex min-w-0 flex-1 flex-col gap-1">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                        <div
                                            className="file-list-name"
                                            title={pv.fileName}
                                        >
                                            {pv.fileName}
                                        </div>
                                        {badge?.(Boolean(pv.playbackPath))}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 ui-meta tabular-nums">
                                        {pv?.updatedAt && (
                                            <span>{TimeUtil.dateToRelativeTime(pv.updatedAt)}</span>
                                        )}
                                        {!isAudio && pv?.duration > 0 && (
                                            <>
                                                <span className="file-list-separator text-muted-foreground/40">•</span>
                                                <span>
                                                    {TimeUtil.secondToTimeStrCompact(pv.current_position ?? 0)} / {TimeUtil.secondToTimeStrCompact(pv.duration)}
                                                </span>
                                            </>
                                        )}
                                    </div>
                                </div>
                                {actionButtons.length > 0 && (
                                    <div className="flex flex-col items-end gap-1">
                                        {actionButtons.map((item, idx) => (
                                            <Tooltip key={idx}>
                                                <TooltipTrigger asChild>
                                                    <Button
                                                        size="icon"
                                                        variant="ghost"
                                                        disabled={item.disabled ?? false}
                                                        onClick={async (e) => {
                                                            e.stopPropagation();
                                                            if (item.disabled) {
                                                                return;
                                                            }
                                                            await item.onClick();
                                                        }}
                                                        aria-label={item.text}
                                                        className="size-7 [&_svg]:size-4 rounded-lg text-muted-foreground opacity-65 transition-opacity hover:bg-background focus-visible:opacity-100 group-hover/file-item:opacity-100"
                                                    >
                                                        {item.icon}
                                                    </Button>
                                                </TooltipTrigger>
                                                <TooltipContent side="bottom">{item.text}</TooltipContent>
                                            </Tooltip>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </TooltipTrigger>
                        <TooltipContent
                            side={'bottom'}
                            align={'start'}
                        >
                            {PathUtil.join(pv.basePath, pv.fileName)}
                        </TooltipContent>
                    </Tooltip>
                </TooltipProvider>
            </ContextMenuTrigger>
            <ContextMenuContent>
                <FileMenuItems actions={ctxMenus} trigger="context" />
            </ContextMenuContent>
        </ContextMenu>

    );
};

export default VideoItem2;
