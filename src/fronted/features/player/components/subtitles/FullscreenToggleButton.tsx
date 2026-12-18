import {Tooltip, TooltipContent, TooltipProvider, TooltipTrigger} from '@/fronted/components/ui/tooltip';
import React from 'react';
import {useTranslation} from 'react-i18next';
import {Maximize, Minimize} from "lucide-react";
import {Button} from "@/fronted/components/ui/button";
import { DARK_BAR_BUTTON_HOVER } from '../playbackBarStyles';
import { cn } from '@/fronted/lib/utils';

/** 切换全屏状态，并提示不同平台的系统快捷键。 */
const FullscreenToggleButton = ({fullScreen, changeFullScreen}: {
    fullScreen: boolean;
    changeFullScreen: (v: boolean) => void;
}) => {
    const {t} = useTranslation('player');
    return (
        <TooltipProvider delayDuration={300}>
            <Tooltip>
                <TooltipTrigger asChild>
                    <Button
                        size={'icon'}
                        variant={'ghost'}
                        onClick={() => {
                            changeFullScreen(!fullScreen);
                        }}
                        aria-label={t('fullscreenHint.toggle')}
                        className={cn('size-8 @max-[440px]/bar:size-7 rounded-lg text-white/90', DARK_BAR_BUTTON_HOVER)}
                    >
                        {fullScreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                    </Button>
                </TooltipTrigger>
                <TooltipContent
                    side="top"
                    align="end"
                    sideOffset={10}
                    className="max-w-xs p-3 bg-[#1d1e21] dark:bg-[#1d1e21] border border-white/10 text-white dark:text-white shadow-lg backdrop-blur-none rounded-xl text-xs space-y-1.5"
                >
                    <div className="font-semibold text-sm text-neutral-100">{t('fullscreenHint.toggle')}</div>
                    <div className="text-neutral-400 text-[11px] leading-relaxed">
                        {t('fullscreenHint.title')}<br />
                        <span className="text-neutral-300 font-medium">Windows:</span> {t('fullscreenHint.windows')}<br />
                        <span className="text-neutral-300 font-medium">Mac:</span> {t('fullscreenHint.mac')}
                    </div>
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    );
};


export default FullscreenToggleButton;
