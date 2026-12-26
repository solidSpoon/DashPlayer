import React from 'react';
import { useTranslation } from 'react-i18next';
import { useWatchHistory } from '../useWatchHistory';
import { cn } from '@/fronted/lib/utils';
import type WatchHistoryVO from '@/common/types/WatchHistoryVO';
import StrUtil from '@/common/utils/str-util';
import { getRendererLogger } from '@/fronted/log/simple-logger';

import './FileList.css';

const logger = getRendererLogger('ProjectListComp');

/** 按目录提供行渲染和返回导航。 */
export interface ProjectListCompProps {
    projEle: (p: WatchHistoryVO, handleClick: () => void) => React.JSX.Element;
    videoEle: (p: WatchHistoryVO) => React.JSX.Element;
    backEle?: (root: boolean, currentPath: string, handleClick: () => void) => React.JSX.Element;
    className?: string;
    enterProj?: string;
}

/** 根据当前目录切换最近浏览和目录内容，保留调用页面传入的行操作。 */
const ProjectListComp = ({ className, videoEle, projEle, backEle, enterProj = '' }: ProjectListCompProps) => {
    const [basePath, setBasePath] = React.useState<string|null>(null);
    const finalPath = basePath ?? enterProj;
    logger.debug('Project list final path', { finalPath });
    const { t } = useTranslation('common');
    const { data, error } = useWatchHistory(finalPath);
    const isRoot = StrUtil.isBlank(finalPath);
    const backNode = backEle?.(isRoot, finalPath, () => {
        setBasePath('');
    });
    return (
        <div className={cn('file-list flex flex-col h-full', className)}>
            {error && <p role="alert">{t('historyLoadFailed')}</p>}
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
