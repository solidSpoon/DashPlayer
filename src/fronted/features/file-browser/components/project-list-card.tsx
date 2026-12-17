import useSWR from 'swr';
import { cn } from '@/fronted/lib/utils';
import React from 'react';
import { SWR_KEY, swrApiMutate } from '@/fronted/lib/swr-util';
import { Film, ListVideo, Trash2 } from 'lucide-react';
import { Button } from '@/fronted/components/ui/button';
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
import { getRendererLogger } from '@/fronted/log/simple-logger';
import { fileBrowserApi } from '@/fronted/features/file-browser/fileBrowserApi';
import useInView from '@/fronted/hooks/useInView';
import i18n from '@/fronted/i18n';

const logger = getRendererLogger('ProjectListCard');

/** 最近观看的封面支持续播、悬停预览和右键管理。 */
const ProjectListCard = ({ video, onSelected }: {
    video: WatchHistoryVO;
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

    // 音频使用专属封面，无需生成视频缩略图。
    const { data: url } = useSWR(
        inView && !isAudio
            ? [SWR_KEY.SPLIT_VIDEO_THUMBNAIL, video.basePath, video.fileName, video.current_position]
            : null,
        async ([_key, path, file, time]) => {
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
                    className="group flex flex-col gap-2.5 text-left cursor-pointer rounded-2xl focus-visible:outline-2 focus-visible:outline-yellow-500"
                    onClick={onSelected}
                >
                    <div
                        className={cn(
                            'relative aspect-video w-full rounded-2xl overflow-hidden bg-muted/60 transition-shadow duration-300 group-hover:shadow-lg'
                        )}
                    >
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
                                mediaClassName={cn(
                                    'motion-safe:transition-transform duration-300 motion-safe:group-hover:scale-105',
                                    contextMenu && 'brightness-90'
                                )}
                                fallback={
                                    <div className="absolute inset-0 bg-muted/80 flex items-center justify-center text-muted-foreground/60">
                                        <Film className="w-8 h-8 stroke-1" />
                                    </div>
                                }
                            />
                        )}

                        {(showDuration || position || video.isFolder) && (
                            <div
                                className={cn(
                                    'z-10 absolute bottom-2.5 right-2.5 text-white/95 bg-black/65 rounded-lg px-2 py-0.5 text-xs font-medium flex items-center gap-1 shadow-2xs'
                                )}
                                title={showDuration ? TimeUtil.secondToTimeStrCompact(video.duration) : undefined}
                            >
                                {!video.isFolder ? (
                                    position || TimeUtil.secondToTimeStrCompact(video.duration)
                                ) : (
                                    <ListVideo className="w-3.5 h-3.5" />
                                )}
                            </div>
                        )}

                        {/* 进度条 */}
                        {showDuration && (
                            <Progress
                                className={cn('z-10 absolute bottom-0 left-0 w-full rounded-none h-0.5 bg-black/30')}
                                value={Math.floor(
                                    ((video?.current_position || 0) / (video?.duration || 1)) * 100
                                )}
                            />
                        )}

                        {/* 悬浮时展示删除按钮 */}
                        {hover && (
                            <Button
                                className="z-20 absolute top-2.5 right-2.5 w-7 h-7 rounded-lg bg-black/60 hover:bg-destructive text-white backdrop-blur-sm transition-colors shadow-2xs"
                                aria-label={i18n.t('common:delete')}
                                size="icon"
                                variant="ghost"
                                onClick={async (e) => {
                                    e.stopPropagation();
                                    logger.debug('Deleting video from watch history', { id: video.id });
                                    await fileBrowserApi.deleteWatchHistoryGroup(video.id);
                                    await swrApiMutate('watch-history/list');
                                }}
                            >
                                <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                        )}
                    </div>

                    <div
                        className={cn(
                            'w-full text-[15px] font-semibold text-foreground line-clamp-2 break-words leading-[1.45] group-hover:text-foreground/80 transition-colors'
                        )}
                        title={video.fileName}
                    >
                        {title}
                    </div>
                </div>
            </ContextMenuTrigger>
            <ContextMenuContent>
                <ContextMenuItem
                    onClick={async () => {
                        await fileBrowserApi.openFolder(video.basePath);
                    }}
                >
                    {i18n.t('common:showInExplorer')}
                </ContextMenuItem>
                <ContextMenuItem
                    onClick={async () => {
                        await fileBrowserApi.deleteWatchHistoryGroup(video.id);
                        await swrApiMutate('watch-history/list');
                    }}
                >
                    {i18n.t('common:delete')}
                </ContextMenuItem>
            </ContextMenuContent>
        </ContextMenu>
    );
};

export default ProjectListCard;
