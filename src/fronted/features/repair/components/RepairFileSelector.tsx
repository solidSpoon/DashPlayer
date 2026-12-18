import React from 'react';
import { Button } from '@/fronted/components/ui/button';
import { MediaFormats } from '@/common/utils/MediaUtil';
import { cn } from '@/fronted/lib/utils';
import { FilePlus2 } from 'lucide-react';
import { repairApi } from '../repairApi';
import { useTranslation } from 'react-i18next';

/**
 * 本地单文件选择器按钮，供修复页面导入尚未打开过的媒体文件。
 */
export default function RepairFileSelector({
    onSelected,
    className,
}: {
    onSelected: (ps: string[]) => Promise<void>;
    className?: string;
}) {
    const { t } = useTranslation('common');
    const handleClick = async () => {
        // 需不需要修复要靠探测，不能按扩展名筛：常见扩展名也可能带着放不出的音轨/编码。
        const ps = await repairApi.selectFiles(MediaFormats);
        if (ps.length > 0) {
            await onSelected(ps);
        }
    };

    return (
        <Button
            onClick={() => void handleClick()}
            variant="secondary"
            className={cn('w-full h-10 rounded-xl px-2 gap-2 hover:bg-foreground/10', className)}
        >
            <FilePlus2 className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t('addFile')}</span>
        </Button>
    );
}
