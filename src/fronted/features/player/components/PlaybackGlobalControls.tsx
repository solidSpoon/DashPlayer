import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
    Languages,
    Pause,
    Play,
    SkipBack,
    SkipForward,
    SquareDashedBottom,
} from 'lucide-react';
import { useTranslation as useI18nTranslation } from 'react-i18next';

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from '@/fronted/components/ui/popover';
import {
    CONTROL_POPOVER_LABEL,
    CONTROL_POPOVER_PANEL,
    CONTROL_POPOVER_SEPARATOR,
    ControlPopoverRow,
} from '@/fronted/features/player/components/ControlPopover';
import { cn } from '@/fronted/lib/utils';
import { playerActions } from '@/fronted/features/player/components/PlayerActions';
import { usePlayerState } from '@/fronted/features/player/playerState';
import { usePlayer } from '@/fronted/features/player/playerStore';
import { usePlayerUi } from '@/fronted/features/player/playerUiStore';
import { TrainingModeControl } from '@/fronted/features/player/components/TrainingModeControl';
import useLayout from '@/fronted/hooks/useLayout';
import { isSidebarHiddenByEnglish } from '@/fronted/features/player/components/sidePanelVisibility';
import useSetting from '@/fronted/features/settings/settingsStore';
import { DARK_BAR_BUTTON_HOVER, playbackMenuButton } from './playbackBarStyles';

const ICON_BUTTON_CLASS = cn(
    'size-8 @max-[440px]/bar:size-7 inline-flex items-center justify-center rounded-lg text-white/85 transition-colors shrink-0',
    DARK_BAR_BUTTON_HOVER
);

/**
 * 把快捷键配置渲染成提示后缀。
 * @param key 快捷键文本，空表示未配置
 */
function formatShortcut(key?: string): string {
    return key ? ` (${key})` : '';
}

/**
 * 播放导航控件：上一句 / 播放暂停 / 下一句。
 *
 * @param podcast 播客舞台使用随主题变化的大号播放键。
 *
 * @returns 播放导航控件。
 */
export function PlaybackNavControls({ podcast = false }: { podcast?: boolean }) {
    const skipClass = podcast
        ? 'size-9 inline-flex items-center justify-center rounded-full hover:bg-foreground/8 transition-colors'
        : ICON_BUTTON_CLASS;
    const { t } = useI18nTranslation('player');
    const playing = usePlayerState((s) => s.playing);
    const { singleRepeat, sentenceLoop, autoPause } = usePlayer(
        useShallow((s) => ({
            singleRepeat: s.singleRepeat,
            sentenceLoop: s.sentenceLoop,
            autoPause: s.autoPause,
        }))
    );
    const prevShortcut = useSetting((s) => s.setting('shortcut.previousSentence'));
    const nextShortcut = useSetting((s) => s.setting('shortcut.nextSentence'));
    const playPauseShortcut = useSetting((s) => s.setting('shortcut.playPause'));
    const passThroughShortcut = useSetting((s) => s.setting('shortcut.passThroughNextSentence'));
    const canPassThrough = singleRepeat || sentenceLoop !== null || autoPause;

    return (
        <TooltipProvider delayDuration={300}>
            <div className="flex items-center gap-1 @max-[500px]/bar:gap-0 shrink-0">
                <Tooltip>
                    <TooltipTrigger asChild>
                        <button
                            aria-label={t('controlBar.prevSentence')}
                            onClick={() => { void playerActions.prevSentence(); }}
                            className={skipClass}
                        >
                            <SkipBack className="size-4 fill-current" />
                        </button>
                    </TooltipTrigger>
                    <TooltipContent side="top">{t('controlBar.prevSentence')}{formatShortcut(prevShortcut)}</TooltipContent>
                </Tooltip>

                <Tooltip>
                    <TooltipTrigger asChild>
                        <button
                            aria-label={playing ? t('controlBar.pause') : t('controlBar.play')}
                            onClick={() => playerActions.togglePlay()}
                            className={cn(
                                'rounded-full flex items-center justify-center shrink-0 motion-safe:active:scale-95 transition-colors',
                                podcast
                                    ? 'size-11 bg-foreground text-background hover:bg-foreground/85 shadow-sm'
                                    : 'size-9 bg-[#f8f8f5] text-neutral-900 hover:bg-primary'
                            )}
                        >
                            {playing ? <Pause className="size-[18px] fill-current" /> : <Play className="size-[18px] fill-current ml-0.5" />}
                        </button>
                    </TooltipTrigger>
                    <TooltipContent side="top">{playing ? t('controlBar.pause') : t('controlBar.play')}{formatShortcut(playPauseShortcut)}</TooltipContent>
                </Tooltip>

                <Tooltip>
                    <TooltipTrigger asChild>
                        <button
                            aria-label={t('controlBar.nextSentence')}
                            onClick={() => { void playerActions.nextSentence(); }}
                            className={skipClass}
                        >
                            <SkipForward className="size-4 fill-current" />
                        </button>
                    </TooltipTrigger>
                    <TooltipContent side="top" className={canPassThrough && passThroughShortcut ? 'max-w-xs' : undefined}>
                        <div>{t('controlBar.nextSentence')}{formatShortcut(nextShortcut)}</div>
                        {canPassThrough && passThroughShortcut && (
                            <div className="text-[11px] opacity-80 mt-0.5">
                                {t('controlBar.nextSentencePassThroughHint', { shortcut: passThroughShortcut })}
                            </div>
                        )}
                    </TooltipContent>
                </Tooltip>
            </div>
        </TooltipProvider>
    );
}

/**
 * 播放模式与字幕显示控件：训练控制面板 + 字幕轨道下拉 + 硬字幕遮挡开关。
 *
 * 两个下拉与倍速弹窗一样用 Popover（非模态）：非模态浮层不会关掉整页的 pointer-events，
 * 因此展开状态下的第一次点击就能既收起旧的又打开新的；换成默认模态的 DropdownMenu 时，
 * 这次点击会被模态层吃掉，要再点一次才打得开。
 *
 * @param podcast 播客模式使用自适应配色和独立倍速按钮。
 * @param popoverOffset 弹窗底边到按钮顶边的间距，按宿主控制条形状取
 *                      CONTROL_POPOVER_OFFSET_STACKED_BAR / _SINGLE_ROW_BAR，避免弹窗压住本条进度条
 * @param onMenuOpenChange 任一菜单/弹窗展开状态变化时回调：宿主控制条据此保持可见，
 *                         否则鼠标移向菜单时会先触发控制条自身的移出隐藏
 * @returns 播放模式与字幕显示控件。
 */
export function PlaybackModeControls({
    popoverOffset,
    onMenuOpenChange,
    podcast = false,
}: {
    podcast?: boolean;
    popoverOffset: number;
    onMenuOpenChange?: (open: boolean) => void;
}) {
    const { t } = useI18nTranslation('player');
    const triggerClass = podcast
        ? 'text-inherit hover:bg-foreground/8 data-[state=open]:bg-foreground/10'
        : DARK_BAR_BUTTON_HOVER;
    const [trainingMenuOpen, setTrainingMenuOpen] = useState(false);
    const [tracksMenuOpen, setTracksMenuOpen] = useState(false);

    useEffect(() => {
        onMenuOpenChange?.(trainingMenuOpen || tracksMenuOpen);
    }, [trainingMenuOpen, tracksMenuOpen, onMenuOpenChange]);

    const showEn = usePlayerUi((state) => state.showEn);
    const showCn = usePlayerUi((state) => state.showCn);
    const showSourceZh = usePlayerUi((state) => state.showSourceZh);
    const showSideTranslation = usePlayerUi((state) => state.showSideTranslation);
    const syncSide = usePlayerUi((state) => state.syncSide);
    const changeShowEn = usePlayerUi((state) => state.changeShowEn);
    const changeShowCn = usePlayerUi((state) => state.changeShowCn);
    const changeShowSourceZh = usePlayerUi((state) => state.changeShowSourceZh);
    const changeShowSideTranslation = usePlayerUi((state) => state.changeShowSideTranslation);
    const changeSyncSide = usePlayerUi((state) => state.changeSyncSide);
    // 侧栏此刻是否真的被收起：收起时「随英文字幕隐藏」这行的提示要从「会怎样」换成「现在就是这样」
    const sidebarHidden = isSidebarHiddenByEnglish(syncSide, showEn);

    return (
        <TooltipProvider delayDuration={300}>
            <div className="flex items-center gap-1.5 @max-[500px]/bar:gap-0.5 shrink-0">
                {/* 精听与训练控制面板 */}
                <TrainingModeControl
                    triggerClassName={triggerClass}
                    showInlineRate={!podcast}
                    popoverOffset={popoverOffset}
                    onOpenChange={setTrainingMenuOpen}
                />

                {/* 字幕轨道开关下拉菜单（直观展示当前是双语/单英文/单中文/全关状态） */}
                <Popover open={tracksMenuOpen} onOpenChange={setTracksMenuOpen}>
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <PopoverTrigger asChild>
                                <button
                                    className={cn(playbackMenuButton, triggerClass)}
                                >
                                    <Languages className="size-4" />
                                    {/* 窄面板保留图标，当前轨道仍可通过提示查看。 */}
                                    <span className="font-sans @max-[530px]/bar:sr-only">
                                        {showEn && (showCn || showSourceZh)
                                            ? t('controlBar.tracksBilingual')
                                            : showEn
                                            ? t('controlBar.tracksEnglish')
                                            : showCn || showSourceZh
                                            ? t('controlBar.tracksChinese')
                                            : t('controlBar.tracksNone')}
                                    </span>
                                </button>
                            </PopoverTrigger>
                        </TooltipTrigger>
                        <TooltipContent side="top" align="end">
                            {t('controlBar.tracksTooltipPrefix') +
                                (showEn && (showCn || showSourceZh)
                                    ? t('controlBar.tracksTooltipBilingual')
                                    : showEn
                                    ? t('controlBar.tracksTooltipEnglish')
                                    : showCn || showSourceZh
                                    ? t('controlBar.tracksTooltipChinese')
                                    : t('controlBar.tracksTooltipNone'))}
                        </TooltipContent>
                    </Tooltip>
                    <PopoverContent
                        side="top"
                        align="end"
                        sideOffset={popoverOffset}
                        className={cn('w-56', CONTROL_POPOVER_PANEL)}
                    >
                        <div className={CONTROL_POPOVER_LABEL}>
                            {t('controlBox.subtitleTracks')}
                        </div>
                        <div className={CONTROL_POPOVER_SEPARATOR} />
                        <ControlPopoverRow
                            checked={showEn}
                            label={t('controlBox.showEnglish')}
                            onActivate={() => changeShowEn()}
                        />
                        <ControlPopoverRow
                            checked={showCn}
                            label={t('controlBox.showChinese')}
                            onActivate={() => changeShowCn()}
                        />
                        <ControlPopoverRow
                            checked={showSourceZh}
                            label={t('controlBox.showSourceZh')}
                            onActivate={() => changeShowSourceZh()}
                        />
                        {/* 侧栏：译文与「随英文字幕隐藏」同一块栏的两个开关，顺序与播放控制面板保持一致 */}
                        <div className={CONTROL_POPOVER_SEPARATOR} />
                        <div className={CONTROL_POPOVER_LABEL}>
                            {t('controlBox.sideGroupLabel')}
                        </div>
                        <ControlPopoverRow
                            checked={showSideTranslation}
                            label={t('controlBox.showSideTranslation')}
                            title={t('controlBox.sideTranslationHint')}
                            onActivate={() => changeShowSideTranslation()}
                        />
                        <ControlPopoverRow
                            checked={syncSide}
                            label={t('controlBox.sidebarFollowsEnglish')}
                            title={sidebarHidden ? t('controlBox.sidebarHiddenNow') : t('controlBox.sidebarFollowsEnglishHint')}
                            onActivate={() => changeSyncSide()}
                        />
                    </PopoverContent>
                </Popover>

                {/* 硬字幕遮挡：一键开关，位置与大小在画面里直接拖贴片 */}
                <HardsubMaskButton />
            </div>
        </TooltipProvider>
    );
}

/**
 * 硬字幕遮挡开关：视频控制条上的一键开关。
 *
 * 与「播放控制」面板里的开关是同一个状态，两处互相同步；这里只负责开与关，
 * 贴片的位置与大小靠画面里直接拖拽（见 HardsubMask），所以不挂二级弹窗。
 * 播客模式不看画面，遮挡无意义，直接不渲染。
 *
 * 开启态用中性白底而不是彩色：控制条上已经有绿（训练）一种语义色，
 * 再添一种色会让「这个按钮是开着还是被禁用」变成要辨色的谜题。
 *
 * 文字在 lg 以下隐藏：窄窗（≤1000 CSS px）时控制条本来就摆不下，多这一截文字会把最右的图标挤出可视区；
 * 隐藏后仅留图标，无障碍名称改由 aria-label 提供（display:none 的文字节点不在无障碍树里），
 * 视觉用户靠 tooltip 与图标认。
 *
 * @returns 遮挡开关按钮；播客模式下什么都不渲染。
 */
function HardsubMaskButton() {
    const { t } = useI18nTranslation('player');
    const maskOn = usePlayerUi((s) => s.hardsubMaskOn);
    const toggleMask = usePlayerUi((s) => s.toggleHardsubMask);
    const podcastMode = useLayout((s) => s.podcastMode);

    if (podcastMode) {
        return null;
    }

    return (
        <TooltipProvider delayDuration={300}>
            <Tooltip>
                <TooltipTrigger asChild>
                    <button
                        onClick={toggleMask}
                        aria-pressed={maskOn}
                        aria-label={t('hardsubMask.label')}
                        className={cn(
                            'inline-flex items-center justify-center gap-1 h-8 rounded-lg px-2 @max-[440px]/bar:px-1 text-xs font-medium transition-colors',
                            maskOn
                                ? 'bg-primary/15 text-primary hover:bg-primary/20'
                                : cn('text-white/80', DARK_BAR_BUTTON_HOVER)
                        )}
                    >
                        <SquareDashedBottom className="w-3.5 h-3.5" />
                        <span className="font-sans hidden @min-[780px]/bar:inline">{t('hardsubMask.label')}</span>
                    </button>
                </TooltipTrigger>
                <TooltipContent side="top" align="end">
                    {t('hardsubMask.label')}
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    );
}
