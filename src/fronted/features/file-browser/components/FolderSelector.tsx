import { SWR_KEY, swrApiMutate, swrMutate } from '@/fronted/lib/swr-util';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import React from 'react';
import { emptyFunc } from '@/common/utils/Util';
import { cn } from '@/fronted/lib/utils';
import { Button } from '@/fronted/components/ui/button';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import { fileBrowserApi } from '@/fronted/features/file-browser/fileBrowserApi';
import { useTranslation } from 'react-i18next';
import { Folder } from 'lucide-react';

const logger = getRendererLogger('FolderSelector');

export interface FolderSelectorProps {
    onSelected?: (fp: string) => void;
    className?: string;
}

export class FolderSelectAction {
    public static defaultAction(onSelected?: (vid: string) => void) {
        return async (fp: string) => {
            const [id] = await fileBrowserApi.createWatchHistory([fp]);
            onSelected?.(id);
            await swrMutate(SWR_KEY.PLAYER_P);
            await swrApiMutate('watch-history/list');
            await swrMutate(SWR_KEY.WATCH_PROJECT_DETAIL);
        };
    }

    public static defaultAction2(onSelected: (vid: string, fp: string) => void) {
        return async (fp: string) => {
            const [id] = await fileBrowserApi.createWatchHistory([fp]);
            logger.debug('Created watch history', { id });
            onSelected(id, fp);
            await swrMutate(SWR_KEY.PLAYER_P);
            await swrApiMutate('watch-history/list');
            await swrMutate(SWR_KEY.WATCH_PROJECT_DETAIL);
        };
    }
}

/** 打开目录选择器，将选中的项目交给当前页面。 */
const FolderSelector = ({ onSelected, className }: FolderSelectorProps) => {
    const { t } = useTranslation('common');
    const handleClick = async () => {
        const ps = await fileBrowserApi.selectFolder({});
        logger.debug('Selected folder projects', { projectCount: ps.length, firstProject: ps[0] });
        if (ps.length > 0) {
            onSelected?.(ps[0]);
        }
    };

    return (
        <TooltipProvider>
            <Tooltip>
                <TooltipTrigger asChild>
                    <Button
                        onClick={() => handleClick()}
                        variant="secondary"
                        className={cn('w-full h-10 rounded-xl px-2 gap-2 hover:bg-foreground/10', className)}
                    >
                        <Folder className="h-4 w-4 text-muted-foreground shrink-0" />
                        <span className="truncate">{t('openFolder')}</span>
                    </Button>
                </TooltipTrigger>
                <TooltipContent>
                    {t('folderPairingHint')}
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    );
};

FolderSelector.defaultProps = {
    onSelected: emptyFunc,
    className: ''
};

export default FolderSelector;
