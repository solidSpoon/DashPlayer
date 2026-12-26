import React from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { controlFocus } from '@/fronted/components/ui/controlStyles';
import { cn } from '@/fronted/lib/utils';
import useLayout from '@/fronted/hooks/useLayout';
import { useSubtitleScrollState } from '@/fronted/features/player/hooks/useSubtitleScroll';
import { swrApiMutate } from '@/fronted/lib/swr-util';
import { useHotkeys } from 'react-hotkeys-hook';
import useSetting from '@/fronted/features/settings/settingsStore';
import useChatPanel from '@/fronted/features/chat/chatStore';
import { LayoutGrid, LocateFixed, Maximize2 } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';

const process = (values: string) => values
    .split(',')
    .map((k) => k.replaceAll(' ', ''))
    .filter((k) => k !== '')
    // 方向键和空格留给播放操作。
    .filter((k) => k !== 'left' && k !== 'right' && k !== 'up' && k !== 'down' && k !== 'space');

const buttonBase = cn(
    controlFocus,
    'pointer-events-auto grid size-10 shrink-0 cursor-pointer place-items-center rounded-full border',
    'shadow-[0_2px_6px_rgb(0_0_0/0.08)] hover:shadow-[0_3px_10px_rgb(0_0_0/0.13)]',
    'motion-safe:transition-[color,background-color,border-color,box-shadow,scale] duration-150 motion-safe:active:scale-95',
);

const floatingButton = cn(
    buttonBase,
    'border-black/[0.08] bg-white/95 text-stone-600 hover:bg-white hover:text-stone-950',
    'dark:border-white/10 dark:bg-[#2e2f32]/95 dark:text-neutral-200 dark:hover:bg-[#3a3b3e] dark:hover:text-white',
);

const expandButton = cn(
    buttonBase,
    'border-black/10 bg-[#ffcf51] text-[#30230d] hover:bg-[#ffda75] active:bg-[#ffc333]',
    'shadow-[0_3px_9px_rgb(62_40_0/0.16),inset_0_1px_0_rgb(255_255_255/0.4)]',
);

const panelIcon = 'col-start-1 row-start-1 motion-safe:transition-opacity duration-150';

/** 两种布局共用同一圆钮。仅主动点击进入沉浸模式时触发播放，展开控制面板时不干预。 */
export default function ControlButton({ onEnter }: { onEnter: () => void }) {
    const { t } = useTranslation('player');
    const changeSideBar = useLayout((s) => s.changeSideBar);
    const showSideBar = useLayout((s) => s.showSideBar);
    const pauseMeasurement = useSubtitleScrollState((state) => state.pauseMeasurement);
    const scrollState = useSubtitleScrollState((state) => state.scrollState);
    const onUserFinishScrolling = useSubtitleScrollState((state) => state.onUserFinishScrolling);
    const fullScreen = useLayout((s) => s.fullScreen);
    const learningVisible = useChatPanel((s) => s.learningVisible);
    const openControlPanelShortcut = useSetting((s) => s.values.get('shortcut.openControlPanel') ?? '');

    const reduceMotion = useReducedMotion();
    const panelLabel = showSideBar ? t('controlButton.closePanel') : t('controlButton.openPanel');
    const isBrowsing = !showSideBar && scrollState === 'USER_BROWSING';

    useHotkeys(process(openControlPanelShortcut), () => {
        changeSideBar(!showSideBar);
    }, { enabled: !learningVisible }, [changeSideBar, showSideBar]);

    if (fullScreen || learningVisible) return null;

    return (
        <TooltipProvider delayDuration={300}>
            <div className="pointer-events-none fixed bottom-8 right-8 z-[99] flex select-none flex-col items-center gap-2">
                <AnimatePresence>
                    {isBrowsing && (
                        <motion.div
                            key="locate-popup-button"
                            initial={{ opacity: 0, y: reduceMotion ? 0 : 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: reduceMotion ? 0 : 6 }}
                            transition={{ duration: reduceMotion ? 0 : 0.16, ease: 'easeOut' }}
                        >
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <button
                                        type="button"
                                        onClick={() => onUserFinishScrolling()}
                                        className={floatingButton}
                                        aria-label={t('controlButton.backToPlayhead')}
                                    >
                                        <LocateFixed size={18} strokeWidth={1.75} />
                                    </button>
                                </TooltipTrigger>
                                <TooltipContent side="left">{t('controlButton.backToPlayhead')}</TooltipContent>
                            </Tooltip>
                        </motion.div>
                    )}
                </AnimatePresence>
                <Tooltip>
                    <TooltipTrigger asChild>
                        <button
                            type="button"
                            onClick={() => {
                                pauseMeasurement();
                                if (showSideBar) onEnter();
                                else changeSideBar(true);
                                void swrApiMutate('watch-history/list');
                            }}
                            className={showSideBar ? expandButton : floatingButton}
                            aria-label={panelLabel}
                            aria-expanded={showSideBar}
                        >
                            <Maximize2 size={18} className={cn(panelIcon, !showSideBar && 'opacity-0')} aria-hidden />
                            <LayoutGrid size={18} strokeWidth={1.75} className={cn(panelIcon, showSideBar && 'opacity-0')} aria-hidden />
                        </button>
                    </TooltipTrigger>
                    <TooltipContent side="left">
                        {panelLabel}
                        {openControlPanelShortcut ? ` (${openControlPanelShortcut})` : ''}
                    </TooltipContent>
                </Tooltip>
            </div>
        </TooltipProvider>
    );
}
