import React from 'react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import { emptyFunc } from '@/common/utils/Util';
import { cn } from '@/fronted/lib/utils';
import { Button } from '@/fronted/components/ui/button';
import { FolderPlus } from 'lucide-react';
import { repairApi } from '../repairApi';
import { useTranslation } from 'react-i18next';

/** 转码文件夹选择器的输入属性。 */
export interface FolderSelectorProps {
    /** 用户完成选择后的回调。 */
    onSelected?: (folders: string[]) => void;
    /** 附加到按钮的样式类。 */
    className?: string;
}

const RepairFolderSelector = ({ onSelected, className }: FolderSelectorProps) => {
    const { t } = useTranslation('common');
    const handleClick = async () => {
        const ps = await repairApi.selectFolders();
        if (ps.length > 0) {
            onSelected?.(ps);
        }
    };

    return (
        <TooltipProvider>
            <Tooltip>
                <TooltipTrigger asChild>
                    <Button
                        onClick={() => void handleClick()}
                        variant="outline"
                        className={cn('w-full gap-1.5 text-xs h-8', className)}
                    >
                        <FolderPlus className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{t('addFolder')}</span>
                    </Button>
                </TooltipTrigger>
                <TooltipContent>
                    {t('folderPairingHint')}
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    );
};

RepairFolderSelector.defaultProps = {
    onSelected: emptyFunc,
    className: ''
};

export default RepairFolderSelector;
