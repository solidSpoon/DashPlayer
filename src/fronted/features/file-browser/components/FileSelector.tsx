import React from 'react';
import type { NavigateFunction } from 'react-router-dom';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import { cn } from '@/fronted/lib/utils';
import { Button } from '@/fronted/components/ui/button';
import MediaUtil, {
    AllFormats,
    SupportedFormats,
} from '@/common/utils/MediaUtil';
import useFile from '@/fronted/features/file-browser/fileStore';
import { SWR_KEY, swrApiMutate, swrMutate } from '@/fronted/lib/swr-util';
import useLayout from '@/fronted/hooks/useLayout';
import StrUtil from '@/common/utils/str-util';
import { fileBrowserApi } from '@/fronted/features/file-browser/fileBrowserApi';
import { useTranslation } from 'react-i18next';
import { FileVideo } from 'lucide-react';

/** 将文件选择和观看记录转换为播放器操作。 */
export class FileAction {
    /** 主动选片时直接进入沉浸播放，返回历史页面时不重复触发。 */
    public static async openAndPlay(navigate: NavigateFunction, id: string) {
        await fileBrowserApi.changeWindowSize('player');
        useLayout.getState().changeSideBar(false);
        navigate(`/player/${id}`, { state: { playOnOpen: true } });
    }


    public static playerAction(navigate: (s: string) => void) {
        return async (ps: string[]) => {
            if (ps.length === 1 && MediaUtil.isSubtitle(ps[0])) {
                const videoPath = useFile.getState().videoPath;
                if (StrUtil.isNotBlank(videoPath)) {
                    await fileBrowserApi.attachSubtitle(videoPath, ps[0]);
                    useFile.getState().clearSrt();
                }
            } else {
                // 格式兼容性引导统一由播放页负责（乐观播放 + 失败/无声检测），这里不再预检
                const [id] = await fileBrowserApi.createWatchHistory(ps);
                await fileBrowserApi.changeWindowSize('player');
                navigate(`/player/${id}`);
            }
            await swrMutate(SWR_KEY.PLAYER_P);
            await swrApiMutate('watch-history/list');
            await swrMutate(SWR_KEY.WATCH_PROJECT_DETAIL);
        };

    }

    /** 打开所选媒体并播放。只选中字幕时沿用当前影片。 */
    public static playerAction2(navigate: NavigateFunction) {
        return async (ps: string[]) => {
            if (ps.length === 1 && MediaUtil.isSubtitle(ps[0])) {
                const videoPath = useFile.getState().videoPath;
                if (StrUtil.isNotBlank(videoPath)) {
                    await fileBrowserApi.attachSubtitle(videoPath, ps[0]);
                    useFile.getState().clearSrt();
                }
            } else {
                const [id] = await fileBrowserApi.createWatchHistory(ps);
                await FileAction.openAndPlay(navigate, id);
            }
            await swrMutate(SWR_KEY.PLAYER_P);
            await swrApiMutate('watch-history/list');
            await swrMutate(SWR_KEY.WATCH_PROJECT_DETAIL);
        };

    }
}

/** 按页面支持的媒体格式选择文件，将选中路径交给调用方。 */
export default function FileSelector({
                                         onSelected,
                                         withMkv,
                                         className
                                     }: {
    onSelected: (ps: string[]) => Promise<void>;
    withMkv?: boolean;
    className?: string;
}) {
    const { t } = useTranslation('common');
    const handleClick = async () => {
        const ps = await fileBrowserApi.selectFiles(withMkv ? AllFormats : SupportedFormats);
        if (ps?.length > 0) {
            await onSelected(ps);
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
                        <FileVideo className="h-4 w-4 text-muted-foreground shrink-0" />
                        <span className="truncate">{t('openFile')}</span>
                    </Button>
                </TooltipTrigger>
                <TooltipContent>
                    {t('fileSelectorHint')}
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    );
}
FileSelector.defaultProps = {
    withMkv: false
};
