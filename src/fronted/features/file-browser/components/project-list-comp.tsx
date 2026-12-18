import React from 'react';
import useSWR from 'swr';
import { apiPath } from '@/fronted/lib/swr-util';
import { cn } from '@/fronted/lib/utils';
import type WatchHistoryVO from '@/common/types/WatchHistoryVO';
import StrUtil from '@/common/utils/str-util';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import { fileBrowserApi } from '@/fronted/features/file-browser/fileBrowserApi';

import './FileList.css';

const logger = getRendererLogger('ProjectListComp');

/** 按目录提供行渲染、返回导航和可见条目通知。 */
export interface ProjectListCompProps {
    projEle: (p: WatchHistoryVO, handleClick: () => void) => React.JSX.Element;
    videoEle: (p: WatchHistoryVO) => React.JSX.Element;
    backEle?: (root: boolean, currentPath: string, handleClick: () => void) => React.JSX.Element;
    className?: string;
    enterProj?: string;
    /** 当前展示的列表数据变化时回调（用于外部按可见路径查询附加状态）。 */
    onItemsChange?: (items: WatchHistoryVO[]) => void;
}

/** 根据当前目录切换最近浏览和目录内容，保留调用页面传入的行操作。 */
const ProjectListComp = ({ className, videoEle, projEle, backEle, enterProj = '', onItemsChange }: ProjectListCompProps) => {
    const [basePath, setBasePath] = React.useState<string|null>(null);
    const finalPath = basePath ?? enterProj;
    logger.debug('Project list final path', { finalPath });
    const { data: basicData } = useSWR(
        [apiPath('watch-history/list/basic'), finalPath],
        ([, bp]) => fileBrowserApi.listBasicWatchHistoryByPath(bp)
    );
    const [fullData, setFullData] = React.useState<typeof basicData>(undefined);
    const data = fullData ?? basicData;
    const isRoot = StrUtil.isBlank(finalPath);
    React.useEffect(() => {
        onItemsChange?.(data ?? []);
    }, [data, onItemsChange]);
    React.useEffect(() => {
        let cancelled = false;
        window.setTimeout(() => setFullData(undefined), 0);
        const idleId = window.requestIdleCallback(() => {
            fileBrowserApi.listWatchHistoryByPath(finalPath)
                .then((result) => {
                    if (!cancelled) {
                        setFullData(result);
                    }
                })
                .catch((error) => {
                    logger.warn('failed to load full watch history list', {
                        error: error instanceof Error ? error.message : String(error)
                    });
                });
        }, { timeout: 1500 });

        return () => {
            cancelled = true;
            window.cancelIdleCallback(idleId);
        };
    }, [finalPath]);
    const backNode = backEle?.(isRoot, finalPath, () => {
        setBasePath('');
    });
    return (
        <div className={cn('file-list flex flex-col h-full', className)}>
            {backNode && <div className="mb-1 shrink-0">{backNode}</div>}
            <div className="h-0 flex-1 overflow-y-auto scrollbar-none flex flex-col gap-0.5">
                {isRoot && data?.map((item) => {
                    const handleClick = () => {
                        if (item.isFolder) {
                            setBasePath(item.basePath);
                        }
                    };
                    return React.cloneElement(projEle(item, handleClick), { key: item.id });
                })}
                {!isRoot && data?.map((item) => {
                    return React.cloneElement(videoEle(item), { key: item.id });
                })}
            </div>
        </div>
    );
};
ProjectListComp.defaultProps = {
    className: '',
    backEle: () => <></>
};

export default ProjectListComp;
