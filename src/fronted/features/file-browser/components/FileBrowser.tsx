import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { cn } from '@/fronted/lib/utils';
import { Card, CardContent, CardHeader, CardTitle } from '@/fronted/components/ui/card';
import useFile from '@/fronted/features/file-browser/fileStore';
import ProjectListComp from '@/fronted/features/file-browser/components/project-list-comp';
import { Folder, X } from 'lucide-react';
import { apiPath, swrApiMutate } from '@/fronted/lib/swr-util';
import FolderSelector, { FolderSelectAction } from '@/fronted/features/file-browser/components/FolderSelector';
import FileSelector, { FileAction } from '@/fronted/features/file-browser/components/FileSelector';
import VideoItem2, { type BrowserItemVariant } from '@/fronted/features/file-browser/components/VideoItem2';
import ProjItem2 from '@/fronted/features/file-browser/components/ProjItem2';
import PathUtil from '@/common/utils/PathUtil';
import useSWR from 'swr';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import type WatchHistoryVO from '@/common/types/WatchHistoryVO';
import BackNavItem from '@/fronted/features/file-browser/components/BackNavItem';
import { fileBrowserApi } from '@/fronted/features/file-browser/fileBrowserApi';
import { repairApi } from '@/fronted/features/repair/repairApi';
import { useTranslation } from 'react-i18next';

const logger = getRendererLogger('FileBrowser');
/** 展示播放侧栏的文件与目录，按窗口高度决定是否显示标题。 */
const FileBrowser = () => {
    const navigate = useNavigate();
    const { t } = useTranslation('common');
    const file = useFile(state => state.videoPath);
    const playbackPath = useFile(state => state.playbackPath);
    const videoId = useFile(state => state.videoId);
    const cardRef = useRef<HTMLDivElement>(null);
    const [showTitle, setShowTitle] = useState(true);
    const [visibleMediaPaths, setVisibleMediaPaths] = useState<string[]>([]);

    const [previousData, setPreviousData] = useState<WatchHistoryVO | null>(null);

    useEffect(() => {
        const checkHeight = () => {
            setShowTitle(window.innerHeight > 800);
        };

        checkHeight();
        window.addEventListener('resize', checkHeight);
        return () => window.removeEventListener('resize', checkHeight);
    }, []);
    const { data } = useSWR(
        [apiPath('watch-history/detail'), videoId],
        ([_p, v]) => fileBrowserApi.getWatchHistoryDetail(v ?? ''),
        {
            revalidateOnFocus: false,
            fallbackData: previousData,
            onSuccess: (data) => {
                setPreviousData(data);
            }
        }
    );

    const handleItemsChange = useCallback((items: WatchHistoryVO[]) => {
        const nextPaths = items
            .filter((item) => !item.isFolder && item.fileName)
            .map((item) => PathUtil.join(item.basePath, item.fileName));
        setVisibleMediaPaths(nextPaths);
    }, []);

    const visibleKey = useMemo(() => visibleMediaPaths.join('|'), [visibleMediaPaths]);
    const currentPlayingRepaired = Boolean(file && playbackPath && playbackPath !== file);
    const { data: repairedPaths = [] } = useSWR(
        visibleMediaPaths.length > 0
            ? ['file-browser/repaired-files', visibleKey, file, playbackPath]
            : null,
        () => repairApi.checkCachedFiles(visibleMediaPaths),
        { revalidateOnFocus: false, dedupingInterval: 1000 },
    );

    const repairedSet = useMemo(() => {
        const next = new Set(repairedPaths);
        if (file && currentPlayingRepaired) {
            next.add(file);
        }
        return next;
    }, [repairedPaths, file, currentPlayingRepaired]);

    const renderRepairedBadge = (itemPath: string) => {
        if (!repairedSet.has(itemPath)) {
            return undefined;
        }
        return (
            <span
                title={t('repairedBadgeTooltip')}
                className="inline-flex items-center rounded px-1 py-0.5 text-[9.5px] font-medium leading-none bg-muted/80 text-muted-foreground/85 shrink-0"
            >
                {t('repairedBadge')}
            </span>
        );
    };

    return (
        <Card
            ref={cardRef}
            onClick={(e) => {
                e.stopPropagation();
            }}
            className="workspace-surface h-full w-full flex flex-col rounded-2xl overflow-hidden"
        >
            {showTitle && (
                <CardHeader className="pb-3.5 pt-4 px-4 shrink-0">
                    <CardTitle className="text-base font-semibold tracking-tight text-foreground">{t('videoExplorer')}</CardTitle>
                </CardHeader>
            )}
            <CardContent className={cn('h-0 flex-1 w-full flex flex-col gap-3.5 p-4 pt-0 overflow-hidden')}>
                <div className="flex items-center gap-2.5 shrink-0">
                    <div className="flex-1 min-w-0">
                        <FileSelector
                            withMkv
                            onSelected={FileAction.playerAction(navigate)}
                        />
                    </div>
                    <div className="flex-1 min-w-0">
                        <FolderSelector
                            onSelected={FolderSelectAction.defaultAction2(async (vid) => {
                                navigate(`/player/${vid}`);
                            })}
                        />
                    </div>
                </div>

                <div className="flex-1 min-h-0 overflow-hidden">
                    <ProjectListComp
                        enterProj={data?.isFolder ? data?.basePath : ''}
                        onItemsChange={handleItemsChange}
                        backEle={(root, currentPath, hc) => (
                            <BackNavItem
                                root={root}
                                currentPath={currentPath}
                                onClick={hc}
                            />
                        )}
                        videoEle={(pv) => {
                            const itemPath = PathUtil.join(pv.basePath, pv.fileName);
                            let variant: BrowserItemVariant = 'normal';
                            if (file === itemPath) {
                                variant = 'highlight';
                            } else if (pv.current_position > 5) {
                                variant = 'lowlight';
                            }
                            return (
                                <VideoItem2
                                    onClick={() => navigate(`/player/${pv.id}`)}
                                    pv={pv}
                                    badge={renderRepairedBadge(itemPath)}
                                    ctxMenus={[
                                        {
                                            icon: <Folder />,
                                            text: t('showInExplorer'),
                                            onClick: async () => {
                                                await fileBrowserApi.openFolder(pv.basePath);
                                            }
                                        }
                                    ]} variant={variant} />
                            );
                        }}
                        projEle={(p, hc) => {
                            const itemPath = PathUtil.join(p.basePath, p.fileName);
                            const ctxMenus = [
                                {
                                    icon: <Folder />,
                                    text: t('showInExplorer'),
                                    onClick: async () => {
                                        await fileBrowserApi.openFolder(p.basePath);
                                    }
                                },
                                {
                                    icon: <X />,
                                    text: t('delete'),
                                    disabled: file === itemPath,
                                    onClick: async () => {
                                        await fileBrowserApi.deleteWatchHistoryGroup(p.id);
                                        await swrApiMutate('watch-history/list');
                                    }
                                }
                            ];
                            let variant: BrowserItemVariant = 'normal';
                            if (file === itemPath) {
                                variant = 'highlight';
                            } else if (!p.isFolder && p?.current_position > 5) {
                                variant = 'lowlight';
                            }
                            return (
                                <ProjItem2 v={p}
                                           badge={!p.isFolder ? renderRepairedBadge(itemPath) : undefined}
                                           variant={variant}
                                           onClick={async () => {
                                               logger.debug('project clicked', { projectId: p.id });
                                               hc();
                                               if (!p.isFolder) {
                                                   navigate(`/player/${p.id}`);
                                               }
                                           }}
                                           ctxMenus={ctxMenus} />
                            );
                        }}
                        className="w-full h-full scrollbar-none"
                    />
                </div>
            </CardContent>
        </Card>
    );
};

export default FileBrowser;
