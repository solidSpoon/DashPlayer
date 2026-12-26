import { useHistoryPreview } from '../useWatchHistory';
import { FileMenuItems, type FileActionItem } from './FileMenu';
import type { BrowserItemVariant } from '@/fronted/features/file-browser/components/VideoItem2';
import React from 'react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuTrigger
} from '@/fronted/components/ui/context-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import { EllipsisVertical, FileAudio2, FileVideo2, Folder, Loader2 } from 'lucide-react';
import MediaUtil from '@/common/utils/MediaUtil';
import { Button } from '@/fronted/components/ui/button';
import type WatchHistoryVO from '@/common/types/WatchHistoryVO';
import PathUtil from '@/common/utils/PathUtil';
import TimeUtil from '@/common/utils/TimeUtil';
import { Progress } from '@/fronted/components/ui/progress';
import { SWR_KEY } from '@/fronted/lib/swr-util';
import HoverVideoThumbnail from '@/fronted/components/shared/common/HoverVideoThumbnail';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuTrigger
} from '@/fronted/components/ui/dropdown-menu';
import { fileBrowserApi } from '@/fronted/features/file-browser/fileBrowserApi';
import useInView from '@/fronted/hooks/useInView';

/** 展示最近浏览的文件或目录，右侧保留业务状态与快捷操作。 */
const ProjItem2 = ({ v: item, onClick, ctxMenus, variant = 'normal', badge, extraAction }: {
    v: WatchHistoryVO;
    variant?: BrowserItemVariant;
    onClick?: () => void,
    ctxMenus: FileActionItem[],
    /** 根据本行预览是否命中修复版渲染状态徽章。 */
    badge?: (repaired: boolean) => React.ReactNode;
    /** 行尾三点菜单前的快捷操作插槽（如「整文件夹加入检查」）。 */
    extraAction?: React.ReactNode;
}) => {
    const containerRef = React.useRef<HTMLDivElement | null>(null);
    const inView = useInView(containerRef, undefined, false);
    const v = useHistoryPreview(item, inView && !item.isFolder);
    const { t } = useTranslation('common');
    const [contextMenu, setContextMenu] = React.useState(false);
    const [hover, setHover] = React.useState(false);

    const isFolder = v.isFolder;
    const isAudio = !isFolder && MediaUtil.isAudio(v?.fileName);
    const isVideo = !isFolder && MediaUtil.isVideo(v?.fileName);
    const shouldLoadThumbnail = isVideo;
    const { data: thumbnail, isLoading: thumbnailLoading } = useSWR(
        inView && shouldLoadThumbnail
            ? [SWR_KEY.SPLIT_VIDEO_THUMBNAIL, v.basePath, v.fileName, v.current_position]
            : null,
        async ([_key, path, file, time]) => {
            return await fileBrowserApi.getThumbnail(PathUtil.join(path, file), time);
        }
    );
    const progress = !isFolder && v?.duration
        ? Math.min(100, Math.floor(((v?.current_position ?? 0) / v.duration) * 100))
        : 0;
    return (
        <ContextMenu
            onOpenChange={(open) => {
                setContextMenu(open);
            }}
        >
            <ContextMenuTrigger>
                <TooltipProvider>
                    <Tooltip>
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
                                    void onClick?.();
                                }
                            }}
                            className="file-list-row group/file-item"
                            data-variant={variant}
                            data-menu={contextMenu}
                            onClick={async () => {
                                onClick?.();
                            }}
                        >
                            <TooltipTrigger asChild>
                                <div className="flex min-w-0 flex-1 items-center gap-2">
                                    <div className="file-list-cover">
                                        {isFolder ? (
                                            <div className="absolute inset-0 flex flex-col items-center justify-center bg-amber-100/50 dark:bg-amber-300/10">
                                                <Folder className="size-8 stroke-[1.4] fill-amber-300/65 text-amber-600 dark:text-amber-300" />
                                            </div>
                                        ) : isAudio ? (
                                            <div className="absolute inset-0 flex items-center justify-center bg-indigo-100/60 text-indigo-600 dark:bg-indigo-300/10 dark:text-indigo-300">
                                                <FileAudio2 className="h-1/2 w-auto stroke-[1.6]" />
                                            </div>
                                        ) : shouldLoadThumbnail ? (
                                            <HoverVideoThumbnail
                                                hovered={hover && !contextMenu}
                                                previewPath={v.playbackPath || PathUtil.join(v.basePath, v.fileName)}
                                                thumbnailPath={thumbnail}
                                                thumbnailLoading={thumbnailLoading}
                                                thumbnailTime={v.current_position}
                                                alt={v.fileName}
                                                className="absolute inset-0 h-full w-full"
                                                mediaClassName="transition-transform duration-200 group-hover/file-item:scale-105"
                                                loadingFallback={
                                                    <div className="absolute inset-0 flex items-center justify-center text-muted-foreground">
                                                        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground/70" />
                                                    </div>
                                                }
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
                                        {!isFolder && !isAudio && v?.duration > 0 && (
                                            <div className="file-list-duration">
                                                {TimeUtil.secondToTimeStrCompact(v.duration)}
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
                                                title={isFolder ? PathUtil.parse(v.basePath).base : v.fileName}
                                            >
                                                {isFolder ? PathUtil.parse(v.basePath).base : v.fileName}
                                            </div>
                                            {badge?.(Boolean(v.playbackPath))}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 ui-meta tabular-nums">
                                            {v?.updatedAt && (
                                                <span>{TimeUtil.dateToRelativeTime(v.updatedAt)}</span>
                                            )}
                                            {!isFolder && v?.duration > 0 && (
                                                <>
                                                    <span className="file-list-separator text-muted-foreground/40">•</span>
                                                    <span>
                                                        {TimeUtil.secondToTimeStrCompact(v.current_position ?? 0)} / {TimeUtil.secondToTimeStrCompact(v.duration)}
                                                    </span>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </TooltipTrigger>
                            {extraAction}
                            {ctxMenus?.length > 0 && (
                                <DropdownMenu>
                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <DropdownMenuTrigger asChild>
                                                <Button
                                                    aria-label={t('moreActions')}
                                                    size="icon"
                                                    variant="ghost"
                                                    className="h-7 w-7 rounded-lg text-muted-foreground opacity-65 transition-opacity hover:bg-background focus-visible:opacity-100 group-hover/file-item:opacity-100 shrink-0"
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                    }}
                                                >
                                                    <EllipsisVertical className="h-3.5 w-3.5" />
                                                </Button>
                                            </DropdownMenuTrigger>
                                        </TooltipTrigger>
                                        <TooltipContent side="bottom">{t('moreActions')}</TooltipContent>
                                    </Tooltip>
                                    <DropdownMenuContent
                                        align="end"
                                        onClick={(event) => event.stopPropagation()}
                                    >
                                        <FileMenuItems actions={ctxMenus} trigger="more" />
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            )}
                        </div>
                        <TooltipContent
                            side={'bottom'}
                            align={'start'}
                        >
                            {v.fileName}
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
export default ProjItem2;
