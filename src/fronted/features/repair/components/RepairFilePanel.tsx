import React, { useCallback, useMemo, useState } from 'react';
import useSWR from 'swr';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Folder, FolderPlus } from 'lucide-react';
import ProjectListComp from '@/fronted/features/file-browser/components/project-list-comp';
import BackNavItem from '@/fronted/features/file-browser/components/BackNavItem';
import ProjItem2 from '@/fronted/features/file-browser/components/ProjItem2';
import VideoItem2 from '@/fronted/features/file-browser/components/VideoItem2';
import { Button } from '@/fronted/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import PathUtil from '@/common/utils/PathUtil';
import type WatchHistoryVO from '@/common/types/WatchHistoryVO';
import i18n from '@/fronted/i18n';
import RepairFileSelector from './RepairFileSelector';
import RepairFolderSelector from './RepairFolderSelector';
import { repairApi } from '../repairApi';

/**
 * 修复页面左栏最近浏览与文件导入面板的输入属性。
 */
export interface RepairFilePanelProps {
    /** 当前已在右侧队列中的所有媒体绝对路径集合。 */
    queuedFiles: ReadonlySet<string>;
    /** 缓存变更版本号（任务完成或清理缓存后递增，触发左栏实时重刷「已优化」状态）。 */
    cacheRevision: number;
    /** 通过本地文件弹窗导入一组单文件。 */
    onImportFiles: (filePaths: string[]) => Promise<void>;
    /** 通过本地目录弹窗或最近列表整文件夹一键入队。 */
    onEnqueueFolders: (folderPaths: string[]) => Promise<void>;
    /** 点击最近列表单文件/单集：加入右侧单文件队列（若已入队则定位过去）。 */
    onSelectRecentFile: (filePath: string) => Promise<void>;
}

/**
 * 渲染列表项右侧的状态徽章：存在有效受管缓存时标「已优化」，在右侧队列中时标「队列中」。
 */
function RecentItemBadge({
    isCached,
    isQueued,
}: {
    isCached: boolean;
    isQueued: boolean;
}) {
    const { t } = useTranslation('pages');
    if (isCached) {
        return (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-2.5 w-2.5" />
                {t('playbackRepair.recent.cachedBadge')}
            </span>
        );
    }
    if (isQueued) {
        return (
            <span className="inline-flex shrink-0 items-center rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                {t('playbackRepair.recent.queuedBadge')}
            </span>
        );
    }
    return null;
}

/**
 * 播放修复页面左栏：结合本地文件/文件夹选择器与最近浏览媒体列表，
 * 支持快速发现并选中文件或整季文件夹送入右侧检查队列，同时直接标识已有受管缓存的媒体。
 */
const RepairFilePanel = ({
    queuedFiles,
    cacheRevision,
    onImportFiles,
    onEnqueueFolders,
    onSelectRecentFile,
}: RepairFilePanelProps) => {
    const { t } = useTranslation('pages');
    const [visibleItems, setVisibleItems] = useState<WatchHistoryVO[]>([]);
    const [currentFolderPath, setCurrentFolderPath] = useState<string>('');

    const handleItemsChange = useCallback((items: WatchHistoryVO[]) => {
        setVisibleItems(items);
    }, []);

    const visibleMediaPaths = useMemo(
        () => visibleItems
            .filter((item) => !item.isFolder)
            .map((item) => PathUtil.join(item.basePath, item.fileName)),
        [visibleItems],
    );
    const visibleKey = useMemo(() => visibleMediaPaths.join('|'), [visibleMediaPaths]);

    const { data: cachedPaths = [] } = useSWR(
        visibleMediaPaths.length > 0 ? ['repair/check-cached-files', visibleKey, cacheRevision] : null,
        () => repairApi.checkCachedFiles(visibleMediaPaths),
        { revalidateOnFocus: false, dedupingInterval: 1000 },
    );

    const cachedSet = useMemo(() => new Set(cachedPaths), [cachedPaths]);

    return (
        <div className="flex-1 flex flex-col h-full min-h-0 rounded-2xl border border-border/70 bg-card p-3 overflow-hidden shadow-2xs">
            {/* 顶部本地导入按钮：用于导入尚未打开过的新媒体文件/文件夹 */}
            <div className="flex items-center gap-2 pb-3 border-b border-border/50">
                <div className="flex-1 min-w-0">
                    <RepairFileSelector onSelected={onImportFiles} />
                </div>
                <div className="flex-1 min-w-0">
                    <RepairFolderSelector
                        onSelected={(folders) => {
                            void onEnqueueFolders(folders);
                        }}
                    />
                </div>
            </div>

            {/* 副标题与当前下钻文件夹快捷全选 */}
            <div className="flex items-center justify-between gap-2 pt-2.5 pb-1 px-1">
                <span className="text-[11px] font-medium text-muted-foreground">
                    {t('playbackRepair.recent.sectionTitle')}
                </span>
                {currentFolderPath && (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px] font-medium text-primary hover:bg-primary/10 gap-1"
                        onClick={() => void onEnqueueFolders([currentFolderPath])}
                    >
                        <FolderPlus className="h-3 w-3" />
                        <span>{t('playbackRepair.recent.enqueueCurrentFolder')}</span>
                    </Button>
                )}
            </div>

            {/* 最近浏览列表 */}
            <div className="flex-1 min-h-0 overflow-hidden">
                <ProjectListComp
                    onItemsChange={handleItemsChange}
                    onPathChange={setCurrentFolderPath}
                    backEle={(root, currentPath, hc) => (
                        <BackNavItem
                            root={root}
                            currentPath={currentPath}
                            onClick={hc}
                        />
                    )}
                    videoEle={(pv) => {
                        const filePath = PathUtil.join(pv.basePath, pv.fileName);
                        const isCached = cachedSet.has(filePath);
                        const isQueued = queuedFiles.has(filePath);
                        const ctxMenus = [
                            {
                                icon: <Folder />,
                                text: i18n.t('common:showInExplorer'),
                                onClick: async () => {
                                    await repairApi.openFolder(filePath);
                                },
                            },
                        ];
                        return (
                            <VideoItem2
                                pv={pv}
                                ctxMenus={ctxMenus}
                                badge={<RecentItemBadge isCached={isCached} isQueued={isQueued} />}
                                variant={isQueued ? 'lowlight' : 'normal'}
                                onClick={() => {
                                    void onSelectRecentFile(filePath);
                                }}
                            />
                        );
                    }}
                    projEle={(p, hc) => {
                        const filePath = PathUtil.join(p.basePath, p.fileName);
                        const isCached = !p.isFolder && cachedSet.has(filePath);
                        const isQueued = !p.isFolder && queuedFiles.has(filePath);
                        const ctxMenus = p.isFolder
                            ? [
                                {
                                    icon: <FolderPlus />,
                                    text: t('playbackRepair.recent.enqueueFolder'),
                                    onClick: async () => {
                                        await onEnqueueFolders([p.basePath]);
                                    },
                                },
                                {
                                    icon: <Folder />,
                                    text: i18n.t('common:showInExplorer'),
                                    onClick: async () => {
                                        await repairApi.openFolder(p.basePath);
                                    },
                                },
                            ]
                            : [
                                {
                                    icon: <Folder />,
                                    text: i18n.t('common:showInExplorer'),
                                    onClick: async () => {
                                        await repairApi.openFolder(filePath);
                                    },
                                },
                            ];
                        const extraAction = p.isFolder ? (
                            <TooltipProvider delayDuration={300}>
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <Button
                                            type="button"
                                            size="icon"
                                            variant="ghost"
                                            className="h-7 w-7 rounded-lg text-muted-foreground opacity-70 transition-opacity hover:opacity-100 hover:bg-primary/10 hover:text-primary shrink-0"
                                            onClick={(event) => {
                                                event.stopPropagation();
                                                void onEnqueueFolders([p.basePath]);
                                            }}
                                        >
                                            <FolderPlus className="h-3.5 w-3.5" />
                                        </Button>
                                    </TooltipTrigger>
                                    <TooltipContent side="bottom">
                                        {t('playbackRepair.recent.enqueueFolder')}
                                    </TooltipContent>
                                </Tooltip>
                            </TooltipProvider>
                        ) : undefined;

                        return (
                            <ProjItem2
                                v={p}
                                ctxMenus={ctxMenus}
                                badge={!p.isFolder ? <RecentItemBadge isCached={isCached} isQueued={isQueued} /> : undefined}
                                extraAction={extraAction}
                                variant={isQueued ? 'lowlight' : 'normal'}
                                onClick={() => {
                                    hc();
                                    if (!p.isFolder) {
                                        void onSelectRecentFile(filePath);
                                    }
                                }}
                            />
                        );
                    }}
                    className="w-full h-full scrollbar-none"
                />
            </div>
        </div>
    );
};

export default RepairFilePanel;
