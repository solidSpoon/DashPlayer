import React from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/fronted/lib/utils';
import { CornerUpLeft, History } from 'lucide-react';
import PathUtil from '@/common/utils/PathUtil';

/** 当前目录及返回最近浏览列表的操作。 */
interface BackNavItemProps {
    root: boolean;
    currentPath: string;
    onClick: () => void;
}

/** 根目录显示最近浏览入口，进入目录后显示返回操作与当前路径。 */
const BackNavItem = ({ root, currentPath, onClick }: BackNavItemProps) => {
    const { t } = useTranslation('nav');
    const label = root ? '' : PathUtil.parse(currentPath).base;
    const Icon = root ? History : CornerUpLeft;
    const title = root ? t('backNavRecent') : t('backNavUp');
    const subtitle = root ? t('backNavRecentHint') : label ? t('backNavCurrentDir', { dir: label }) : '';

    return (
        <button
            type="button"
            className="group flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted/60"
            title={subtitle}
            onClick={onClick}
        >
            <Icon className={cn('size-4 shrink-0 text-muted-foreground transition-transform', !root && 'group-hover:-translate-x-0.5')} />
            <span className="shrink-0 text-sm font-semibold">{title}</span>
            {!root && label && (
                <span className="truncate text-xs text-muted-foreground">{label}</span>
            )}
        </button>
    );
};

export default BackNavItem;
