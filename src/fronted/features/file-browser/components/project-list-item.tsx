import useSWR from 'swr';
import { cn } from '@/fronted/lib/utils';
import React from 'react';
import { SWR_KEY, swrApiMutate } from '@/fronted/lib/swr-util';
import { Button } from '@/fronted/components/ui/button';
import { Film, ListVideo, Trash2 } from 'lucide-react'; // 添加 Music 图标导入
import TimeUtil from '@/common/utils/TimeUtil';
import { Progress } from '@/fronted/components/ui/progress';
import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuItem,
    ContextMenuTrigger
} from '@/fronted/components/ui/context-menu';
import HoverVideoThumbnail from '@/fronted/components/shared/common/HoverVideoThumbnail';
import type WatchHistoryVO from '@/common/types/WatchHistoryVO';
import PathUtil from '@/common/utils/PathUtil';
import MediaUtil from '@/common/utils/MediaUtil';
import MusicCard from '@/fronted/features/file-browser/components/music-card';
import { fileBrowserApi } from '@/fronted/features/file-browser/fileBrowserApi';
import useInView from '@/fronted/hooks/useInView';
import i18n from '@/fronted/i18n';

/** 较早的观看记录使用紧凑行展示，保留预览和管理操作。 */
const ProjectListItem = ({ video, onSelected }: {
    video: WatchHistoryVO,
    onSelected: () => void;
}) => {
    const title = video.isFolder ? video.fileName : PathUtil.parse(video.fileName).name;
    const isAudio = MediaUtil.isAudio(video.fileName);
    const position = !video.isFolder && video.current_position > 0
        ? i18n.t(isAudio ? 'common:listenedTo' : 'common:watchedTo', {
            time: TimeUtil.secondToTimeStrCompact(video.current_position),
        })
        : '';
    const showDuration = !video.isFolder && video.duration > 0;
    const containerRef = React.useRef<HTMLDivElement | null>(null);
    const inView = useInView(containerRef);

    const { data: url } = useSWR(
        inView && !isAudio ? [SWR_KEY.SPLIT_VIDEO_THUMBNAIL, video.basePath, video.fileName, video.current_position] : null,
        async ([, path, file, time]) => {
            return await fileBrowserApi.getThumbnail(PathUtil.join(path, file), time);
        }
    );

    const [hover, setHover] = React.useState(false);
    const [contextMenu, setContextMenu] = React.useState(false);

    return (
        <ContextMenu
            onOpenChange={(open) => {
                setContextMenu(open);
            }}
        >
            <ContextMenuTrigger>
                <div
                    ref={containerRef}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                        // 仅处理容器自身的按键，避免拦截子按钮的 Enter/Space
                        if (e.currentTarget === e.target && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            onSelected();
                        }
                    }}
                    onMouseEnter={() => setHover(true)}
                    onMouseLeave={() => setHover(false)}
                    onClick={onSelected}
                    className={cn(
                        'group relative flex items-center gap-4 py-2 -mx-2 px-2 rounded-xl transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-yellow-500',
                        (hover || contextMenu) ? 'bg-muted/60' : 'hover:bg-muted/30'
                    )}>
                    <div className={cn('relative aspect-video w-26 shrink-0 rounded-[10px] overflow-hidden bg-muted/60')}>
                        {isAudio ? (
                            <MusicCard fileName={video.fileName}/>
                        ) : (
                            <HoverVideoThumbnail
                                hovered={hover && !contextMenu}
                                previewPath={video.playbackPath || PathUtil.join(video.basePath, video.fileName)}
                                thumbnailPath={url}
                                thumbnailTime={video.current_position}
                                alt={video.fileName}
                                className="absolute inset-0 h-full w-full"
                                mediaClassName="motion-safe:transition-transform duration-300 motion-safe:group-hover:scale-105"
                                fallback={
                                    <div className="absolute inset-0 bg-muted/80 flex items-center justify-center text-muted-foreground/60">
                                        <Film className="w-6 h-6 stroke-1" />
                                    </div>
                                }
                            />
                        )}
                        {(showDuration || video.isFolder) && (
                            <div
                                className={cn('z-10 absolute bottom-1.5 right-1.5 text-white/95 bg-black/60 rounded-md px-1.5 py-0.5 text-[11px] font-medium flex items-center gap-1 shadow-2xs')}>
                                {!video.isFolder ? TimeUtil.secondToTimeStrCompact(video?.duration) : <>
                                    <ListVideo className={'w-3.5 h-3.5'} /></>}
                            </div>
                        )}
                        {showDuration && (
                            <Progress
                                className={cn('z-10 absolute bottom-0 left-0 w-full rounded-none h-0.5 bg-black/30')}
                                value={Math.floor((video?.current_position || 0) / (video?.duration || 1) * 100)}
                            />
                        )}
                    </div>
                    <div className="flex-1 min-w-0 flex flex-col justify-center gap-1">
                        <div className="text-[15px] font-medium text-foreground truncate group-hover:text-foreground/85 transition-colors" title={video.fileName}>
                            {title}
                        </div>
                    </div>
                    <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground group-hover:invisible"
                        title={TimeUtil.dateToRelativeTime(video.updatedAt)}>
                        {position || TimeUtil.dateToRelativeTime(video.updatedAt)}
                    </span>
                    {hover && (
                        <Button
                            className="absolute right-2 w-8 h-8 rounded-xl shrink-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                            aria-label={i18n.t('common:delete')}
                            size="icon"
                            variant="ghost"
                            onClick={async (e) => {
                                e.stopPropagation();
                                await fileBrowserApi.deleteWatchHistoryGroup(video.id);
                                await swrApiMutate('watch-history/list');
                            }}
                        >
                            <Trash2 className="w-4 h-4" />
                        </Button>
                    )}
                </div>
            </ContextMenuTrigger>
            <ContextMenuContent>
                <ContextMenuItem
                    onClick={async () => {
                        await fileBrowserApi.openFolder(video.basePath);
                    }}
                >{i18n.t('common:showInExplorer')}</ContextMenuItem>
                <ContextMenuItem
                    onClick={async () => {
                        await fileBrowserApi.deleteWatchHistoryGroup(video.id);
                        await swrApiMutate('watch-history/list');
                    }}
                >{i18n.t('common:delete')}</ContextMenuItem>
            </ContextMenuContent>
        </ContextMenu>
    );
};

export default ProjectListItem;
