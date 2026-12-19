import React, { useState } from 'react';
import { useHover } from '@uidotdev/usehooks';
import SentenceActions from '../srt-layout/SentenceActions';
import { shallow } from 'zustand/shallow';

import { DARK_BAR_BUTTON_HOVER, playbackPanel, playbackProgress, playbackVolume } from '../playbackBarStyles';
import VolumeSlider from '../VolumeSlider';
import AudioEnhanceControl from '../AudioEnhanceControl';
import { Slider } from '@/fronted/components/ui/slider';
import useLayout from '@/fronted/hooks/useLayout';
import FullscreenToggleButton from './FullscreenToggleButton';
import ControlBarPinButton from './ControlBarPinButton';
import TimeUtil from '@/common/utils/TimeUtil';
import { cn } from '@/fronted/lib/utils';
import { usePlayerState } from '@/fronted/features/player/playerState';
import { usePlayerUi } from '@/fronted/features/player/playerUiStore';
import { playerActions } from '@/fronted/features/player/components/PlayerActions';
import {
    PlaybackModeControls,
    PlaybackNavControls
} from '@/fronted/features/player/components/PlaybackGlobalControls';
import { CONTROL_POPOVER_OFFSET_SINGLE_ROW_BAR } from '@/fronted/features/player/components/ControlPopover';
import {
    FULLSCREEN_CONTROL_BAR_PANEL_HEIGHT_PX,
    FULLSCREEN_CONTROL_BAR_ZONE_PX,
} from '@/fronted/features/player/components/controlBarZone';
import { useHardsubMaskBarAdjust } from '@/fronted/features/player/components/hardsubMaskBarLayout';
import { usePlaybackProgress } from '@/fronted/features/player/components/usePlaybackProgress';

export interface OverlayControlBarProps {
    className?: string;
    onTimeChange?: (time: number) => void;
}

/** 全屏控制条和右上方的当前句操作共用底部感应区，弹窗展开期间保持可见。 */
const OverlayControlBar = ({
    className,
    onTimeChange
}: OverlayControlBarProps) => {
    const {
        duration,
        volume,
        muted
    } = usePlayerState(
        (state) => ({
            duration: state.duration,
            volume: state.volume,
            muted: state.muted
        }),
        shallow
    );

    const [zoneRef, mouseOver] = useHover<HTMLDivElement>();
    // 训练模式/字幕轨道菜单或音频优化弹窗展开期间钉住控制条：鼠标移向菜单会先离开本条区域
    const [modeMenuOpen, setModeMenuOpen] = useState<boolean>(false);
    const [audioMenuOpen, setAudioMenuOpen] = useState<boolean>(false);
    const [adjustOpen, setAdjustOpen] = useState(false);
    const menuOpen = modeMenuOpen || audioMenuOpen || adjustOpen;
    const { displayValue, sliderProps } = usePlaybackProgress({
        onCommit: (next) => {
            onTimeChange?.(next);
            playerActions.setAutoPause(false);
            playerActions.setSingleRepeat(false);
        },
    });

    const fullScreen = useLayout((s) => s.fullScreen);
    const changeFullScreen = useLayout((s) => s.changeFullScreen);
    // 用户钉住后控制条常显，不再受鼠标移出隐藏影响（与普通视图条共用同一开关）
    const pinned = usePlayerUi((s) => s.controlBarPinned);
    // 遮挡贴片对本条的让位 / 幽灵态 / 抬起量：与普通视图条共用同一份判断
    const maskAdjust = useHardsubMaskBarAdjust({
        panelHeightPx: FULLSCREEN_CONTROL_BAR_PANEL_HEIGHT_PX,
        zonePx: FULLSCREEN_CONTROL_BAR_ZONE_PX,
        gapPx: 0,
    });
    const barVisible = (mouseOver || menuOpen || pinned) && !maskAdjust.hiddenByMask;

    return (
        <div
            ref={zoneRef}
            style={{ marginBottom: maskAdjust.liftPx }}
            // 这条感应区整块都能收指针，而全屏遮罩层整体压在贴片（z-15）之上：
            // 贴片压到底部时，落在感应区里的那部分贴片抓不到（从贴片靠上的部分起拖不受影响）。
            // 彻底解法是把「感应区」拆成压在贴片之下的独立图层，与面板分开渲染，属于单独一次改动。
            className={cn(
                'w-full flex flex-col justify-end h-32 px-4 pb-4 pointer-events-auto',
                'transition-[margin] duration-200 ease-out'
            )}
        >
            {/* 隐藏时保留录音卡片的挂载，移出控制条不会中止试听。 */}
            <SentenceActions
                surface="video"
                className={cn('ml-auto mb-2 shrink-0', !barVisible && 'hidden')}
                onAdjustOpenChange={setAdjustOpen}
            />
            <div
                className={cn(
                    playbackPanel,
                    'py-2.5',
                    maskAdjust.ghost
                        ? 'opacity-40 pointer-events-none'
                        : barVisible
                        ? 'opacity-100'
                        : 'opacity-0 pointer-events-none motion-safe:translate-y-1',
                    className
                )}
            >
                <div className="flex items-center w-full gap-1.5 @min-[760px]/bar:gap-3 text-white/90 overflow-x-auto scrollbar-none py-1 -my-1">
                    <div className="flex gap-2 items-center shrink-0">
                        {/* 上一句 / 播放暂停 / 下一句：与普通控制条共用同一份控件 */}
                        <PlaybackNavControls />
                        <div className="h-full flex items-center text-xs font-medium text-white/90 tabular-nums tracking-wide shrink-0">
                            <span>{TimeUtil.secondToTimeStrCompact(displayValue)}</span>
                            {/* 窄面板只留当前时间：与普通控制条一致，窄窗里先让位给右侧按钮 */}
                            <span className="hidden @min-[820px]/bar:inline-flex items-center">
                                <span className="mx-1 text-white/40">/</span>
                                <span className="text-white/55">{TimeUtil.secondToTimeStrCompact(duration)}</span>
                            </span>
                        </div>
                    </div>
                    <div className="flex-1 min-w-12 @min-[820px]/bar:px-2 flex items-center">
                        <Slider
                            {...playbackProgress}
                            max={Math.max(duration, 0.1)}
                            min={0}
                            step={0.1}
                            disabled={duration <= 0}
                            value={[Math.min(Math.max(0, displayValue), Math.max(duration, 0.1))]}
                            {...sliderProps}
                        />
                    </div>
                    {/* 右侧按钮间距跟随播放器可用宽度。 */}
                    <div className="flex justify-center items-center gap-0.5 @min-[620px]/bar:gap-1.5 shrink-0">
                        {/* 播放模式（含倍速与预设）/ 字幕轨道：与普通控制条共用同一份控件 */}
                        <PlaybackModeControls
                            popoverOffset={CONTROL_POPOVER_OFFSET_SINGLE_ROW_BAR}
                            onMenuOpenChange={setModeMenuOpen}
                        />
                        <VolumeSlider
                            muted={muted}
                            onMutedChange={(nextMuted) => playerActions.setMuted(nextMuted)}
                            volume={volume}
                            onVolumeChange={(nextVolume) => playerActions.setVolume(nextVolume)}
                            triggerClassName={DARK_BAR_BUTTON_HOVER}
                            {...playbackVolume}
                            compactInBar
                        />
                        <AudioEnhanceControl
                            popoverOffset={CONTROL_POPOVER_OFFSET_SINGLE_ROW_BAR}
                            triggerClassName={DARK_BAR_BUTTON_HOVER}
                            onOpenChange={setAudioMenuOpen}
                        />
                        <ControlBarPinButton />
                        <FullscreenToggleButton fullScreen={fullScreen} changeFullScreen={changeFullScreen} />
                    </div>
                </div>
            </div>
        </div>
    );
};

OverlayControlBar.defaultProps = {
    className: '',
    onTimeChange: () => {
        //
    }
};

export default OverlayControlBar;
