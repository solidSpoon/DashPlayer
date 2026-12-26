import React from 'react';
import { useNavigate } from 'react-router-dom';
import { cn } from '@/fronted/lib/utils';
import { Card, CardContent } from '@/fronted/components/ui/card';
import useFile from '@/fronted/features/file-browser/fileStore';
import ProjectListComp from '@/fronted/features/file-browser/components/project-list-comp';
import { Folder } from 'lucide-react';
import { historyActions } from './FileMenu';
import { apiPath } from '@/fronted/lib/swr-util';
import FolderSelector, { FolderSelectAction } from '@/fronted/features/file-browser/components/FolderSelector';
import FileSelector, { FileAction } from '@/fronted/features/file-browser/components/FileSelector';
import VideoItem2 from '@/fronted/features/file-browser/components/VideoItem2';
import ProjItem2 from '@/fronted/features/file-browser/components/ProjItem2';
import PathUtil from '@/common/utils/PathUtil';
import useSWR from 'swr';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import BackNavItem from '@/fronted/features/file-browser/components/BackNavItem';
import { fileBrowserApi } from '@/fronted/features/file-browser/fileBrowserApi';
import { useTranslation } from 'react-i18next';

const logger = getRendererLogger('FileBrowser');
/** 展示播放侧栏的文件与目录，仅在顶行按需预留窗口拖动区。 */
const FileBrowser = ({ reserveTitleBar }: { reserveTitleBar: boolean }) => {
    const navigate = useNavigate();
    const { t } = useTranslation('common');
    const file = useFile(state => state.videoPath);
    const playbackPath = useFile(state => state.playbackPath);
    const videoId = useFile(state => state.videoId);

    const { data: folder, error } = useSWR(
        videoId ? [apiPath('watch-history/folder'), videoId] : null,
        ([, id]) => fileBrowserApi.getWatchHistoryFolder(id),
        { revalidateOnFocus: false, keepPreviousData: true },
    );
    if (error) {
        throw error;
    }

    const currentPlayingRepaired = Boolean(file && playbackPath && playbackPath !== file);
    /** 可见项使用预览结果，正在播放的修复版沿用本次播放状态。 */
    const renderRepairedBadge = (itemPath: string, repaired: boolean) => {
        if (!repaired && !(itemPath === file && currentPlayingRepaired)) {
            return undefined;
        }
        return (
            <span
                title={t('repairedBadgeTooltip')}
                className="inline-flex items-center rounded px-1 py-0.5 ui-badge leading-none bg-muted/80 text-muted-foreground/85 shrink-0"
            >
                {t('repairedBadge')}
            </span>
        );
    };

    return (
        <Card
            role="region"
            aria-label={t('videoExplorer')}
            onClick={(e) => {
                e.stopPropagation();
            }}
            className="workspace-surface h-full w-full flex flex-col rounded-2xl overflow-hidden"
        >
            <CardContent className={cn('h-0 flex-1 w-full flex flex-col gap-3.5 p-4 overflow-hidden', reserveTitleBar && 'pt-9')}>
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
                    {(!videoId || folder !== undefined) && <ProjectListComp
                        enterProj={videoId ? folder : ''}
                        backEle={(root, currentPath, hc) => (
                            <BackNavItem
                                root={root}
                                currentPath={currentPath}
                                onClick={hc}
                            />
                        )}
                        videoEle={(pv) => {
                            const itemPath = PathUtil.join(pv.basePath, pv.fileName);
                            return (
                                <VideoItem2
                                    onClick={() => navigate(`/player/${pv.id}`)}
                                    pv={pv}
                                    badge={repaired => renderRepairedBadge(itemPath, repaired)}
                                    ctxMenus={[
                                        {
                                            icon: <Folder />,
                                            text: t('showInExplorer'),
                                            onClick: async () => {
                                                await fileBrowserApi.openFolder(pv.basePath);
                                            }
                                        }
                                    ]} variant={file === itemPath ? 'highlight' : 'normal'} />
                            );
                        }}
                        projEle={(p, hc) => {
                            const itemPath = PathUtil.join(p.basePath, p.fileName);
                            const ctxMenus = historyActions(p, file === itemPath);
                            return (
                                <ProjItem2 v={p}
                                           badge={repaired => !p.isFolder && renderRepairedBadge(itemPath, repaired)}
                                           variant={file === itemPath ? 'highlight' : 'normal'}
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
                    />}
                </div>
            </CardContent>
        </Card>
    );
};

export default FileBrowser;
