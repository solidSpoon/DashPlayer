import SentenceActions from '../srt-layout/SentenceActions';
import VolumeSlider from '../VolumeSlider';
import { usePlayer } from '@/fronted/features/player/playerStore';
import SpeedSlider from '../SpeedSlider';
import AudioEnhanceControl from '../AudioEnhanceControl';
import { CONTROL_POPOVER_OFFSET_STACKED_BAR as offset } from '../ControlPopover';
import { Slider } from '@/fronted/components/ui/slider';
import TimeUtil from '@/common/utils/TimeUtil';
import { usePlaybackProgress } from '../usePlaybackProgress';
import { PlaybackModeControls, PlaybackNavControls } from '../PlaybackGlobalControls';
import { cn } from '@/fronted/lib/utils';
import { playbackProgress, podcastBarSurface } from '../playbackBarStyles';

/** 拖动期间按秒预览字幕，松开或取消时清除预览。 */
export interface PodcastControlBarProps {
    onPreview: (time: number | null) => void;
}

/** 独立订阅高频进度，拖动只改变预览，提交时才跳转并退出单句训练。 */
function PodcastProgress({ onPreview }: PodcastControlBarProps) {
    const duration = usePlayer((s) => s.duration);
    const { displayValue, sliderProps } = usePlaybackProgress({
        onScrubChange: onPreview,
        onCommit: (time) => {
            const player = usePlayer.getState();
            player.seekTo({ time });
            player.setAutoPause(false);
            player.setSingleRepeat(false);
            onPreview(null);
        },
    });

    return (
        <div className="flex items-center gap-3 text-xs font-medium tabular-nums text-zinc-500 dark:text-zinc-400"
            onPointerUp={() => onPreview(null)}
            onPointerCancel={() => onPreview(null)}
            onLostPointerCapture={() => onPreview(null)}
        >
            <span>{TimeUtil.secondToTimeStrCompact(displayValue)}</span>
            <Slider
                {...playbackProgress}
                trackClassName="h-[3px] bg-zinc-200 dark:bg-white/20 group-hover:h-[5px] motion-reduce:transition-none"
                max={Math.max(duration, 0.1)}
                min={0}
                step={0.1}
                disabled={duration <= 0}
                value={[Math.min(Math.max(0, displayValue), Math.max(duration, 0.1))]}
                {...sliderProps}
            />
            <span>{TimeUtil.secondToTimeStrCompact(duration)}</span>
        </div>
    );
}

/** 播客控制台按舞台实际宽度分栏，空间不足时将导航独立放在上排。 */
export default function PodcastControlBar({ onPreview }: PodcastControlBarProps) {
    const volume = usePlayer((s) => s.volume);
    const setVolume = usePlayer((s) => s.setVolume);
    const playbackRate = usePlayer((s) => s.playbackRate);
    const setPlaybackRate = usePlayer((s) => s.setPlaybackRate);
    const muted = usePlayer((s) => s.muted);
    const setMuted = usePlayer((s) => s.setMuted);

    return (
        <div className="w-full max-w-[960px] mx-auto px-3 pb-5 @min-[560px]/stage:px-6">
            <SentenceActions surface="podcast" className="ml-auto mb-2" />
            <div className={cn(podcastBarSurface, '@container/bar rounded-[22px] px-4 pt-2 pb-3')}>
                <PodcastProgress onPreview={onPreview} />
                <div className="mt-1 grid grid-cols-[1fr_auto_1fr] items-center gap-y-1 @max-[260px]/bar:flex @max-[260px]/bar:flex-wrap @max-[260px]/bar:justify-center @max-[560px]/bar:grid-cols-[auto_1fr]">
                    <div className="justify-self-start">
                        <PlaybackModeControls podcast popoverOffset={offset} />
                    </div>
                    <div className="justify-self-center @max-[260px]/bar:w-full @max-[260px]/bar:flex @max-[260px]/bar:justify-center @max-[260px]/bar:order-first @max-[560px]/bar:col-span-2 @max-[560px]/bar:row-start-1">
                        <PlaybackNavControls podcast />
                    </div>
                    <div className="flex items-center justify-self-end gap-0.5 @min-[640px]/bar:gap-2">
                        <SpeedSlider speed={playbackRate} popoverOffset={offset} onSpeedChange={setPlaybackRate} />
                        <VolumeSlider
                            compactInBar
                            railClassName="flex w-12 @max-[300px]/bar:w-8 @min-[680px]/bar:w-20"
                            triggerClassName="px-1"
                            muted={muted}
                            onMutedChange={setMuted}
                            volume={volume}
                            onVolumeChange={setVolume}
                            sliderTrackClassName="bg-zinc-200 dark:bg-zinc-600"
                            sliderRangeClassName="bg-zinc-500 dark:bg-zinc-300"
                            sliderThumbClassName="border-zinc-400 bg-white"
                        />
                        <AudioEnhanceControl popoverOffset={offset} tone="adaptive" />
                    </div>
                </div>
            </div>
        </div>
    );
}
