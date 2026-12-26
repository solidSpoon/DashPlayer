import useSWR from 'swr';
import { Play, Disc3, Film } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/fronted/lib/utils';
import { SWR_KEY } from '@/fronted/lib/swr-util';
import { computeResumeTime } from '@/fronted/lib/playerResume';
import type WatchHistoryVO from '@/common/types/WatchHistoryVO';
import PathUtil from '@/common/utils/PathUtil';
import UrlUtil from '@/common/utils/UrlUtil';
import MediaUtil from '@/common/utils/MediaUtil';
import TimeUtil from '@/common/utils/TimeUtil';
import { playerApi } from '../../playerApi';
import { usePlayer } from '../../playerStore';
import useFile from '../../../file-browser/fileStore';

/** 首次进入播放页时展示指定影片，无指定影片时使用最近观看记录。 */
type PlaybackEmptyStateProps = {
    featured?: WatchHistoryVO | null;
    pending: boolean;
    isPreview: boolean;
    onPlay: () => void;
};

/** 使用与播放器一致的片尾判定，固定片名、进度和播放入口，封面到达只改变背景。 */
export default function PlaybackEmptyState({ featured, pending, isPreview, onPlay }: PlaybackEmptyStateProps) {
    const { t } = useTranslation('player');
    const ready = useFile((s) => s.videoLoaded && s.videoId === featured?.id);
    const duration = usePlayer((s) => ready ? s.duration : featured?.duration ?? 0);
    const position = usePlayer((s) => ready ? s.seekTime.time : featured?.current_position ?? 0);
    const progress = computeResumeTime({ progress: position, duration });
    const audio = featured && MediaUtil.isAudio(featured.fileName);
    const path = featured && !audio ? featured.playbackPath ?? PathUtil.join(featured.basePath, featured.fileName) : null;
    const { data: thumbnail } = useSWR(
        path ? [SWR_KEY.SPLIT_VIDEO_THUMBNAIL, path, progress, 'ultra'] : null,
        ([, filePath, time]) => playerApi.getThumbnail({ filePath, time, quality: 'ultra', width: 1920, format: 'jpg' }),
        { revalidateOnFocus: false }
    );

    return (
        <div className={cn('group absolute inset-0 z-20 overflow-hidden bg-[#101115] text-white', isPreview && 'rounded-[34px]')}>
            {thumbnail && <img src={UrlUtil.toUrl(thumbnail)} alt="" className="absolute inset-0 size-full object-cover motion-safe:transition-transform motion-safe:duration-[1400ms] motion-safe:ease-out motion-safe:group-hover:scale-[1.035]" />}
            {audio && (
                <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_75%_35%,#b67845,#45292c_48%,#101115_80%)]">
                    <Disc3 className="absolute -right-[6%] top-[5%] size-[90%] text-amber-100/25" strokeWidth={0.35} />
                </div>
            )}
            <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(7,8,12,.84),transparent_82%),linear-gradient(0deg,rgba(7,8,12,.94),transparent_75%)]" />
            <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_68%_35%,transparent_26%,rgba(0,0,0,.38))] motion-safe:transition-opacity motion-safe:duration-700 group-hover:opacity-30" />
            {featured && (
                <button type="button" onClick={onPlay}
                    aria-label={progress > 0 ? t('emptyState.continueWatching') : t('controlBar.play')}
                    className="absolute inset-0 z-10 cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white" />
            )}
            {featured ? (
                <div className="absolute bottom-[12%] left-[6%] flex w-[75%] flex-col items-start gap-[3vh]">
                    <h1 className="line-clamp-3 text-balance break-words text-[clamp(32px,4.1vw,84px)] leading-[1.09] font-bold tracking-[-0.035em]" title={featured.fileName}>
                        {PathUtil.parse(featured.fileName).name}
                    </h1>
                    <div className="flex h-6 w-[min(36vw,540px)] items-center gap-5">
                        {duration > 0 && (
                            <>
                                <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
                                    <div className="h-full bg-[#ffcc52]" style={{ width: `${progress / duration * 100}%` }} />
                                </div>
                                <span className="text-[clamp(14px,1.25vw,22px)] font-medium tabular-nums text-white/85">
                                    {TimeUtil.secondToTimeStrCompact(progress)} / {TimeUtil.secondToTimeStrCompact(duration)}
                                </span>
                            </>
                        )}
                    </div>
                    <span aria-hidden className="flex h-[clamp(48px,5vw,78px)] cursor-pointer items-center gap-3 rounded-xl bg-white px-[2.3vw] text-[clamp(18px,1.6vw,30px)] font-semibold text-black shadow-lg transition-colors group-hover:bg-[#ffda79] group-focus-within:bg-[#ffda79] group-active:bg-[#ffca45]">
                        <Play className="size-[1.1em] fill-current" />
                        {progress > 0 ? t('emptyState.continueWatching') : t('controlBar.play')}
                    </span>
                </div>
            ) : !pending && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-5 text-center">
                    <Film className="size-16 text-amber-300" strokeWidth={1.5} />
                    <h1 className="text-4xl font-semibold">{t('emptyState.heroTitle')}</h1>
                    <p className="text-xl text-white/70">{t('emptyState.heroDescription')}</p>
                </div>
            )}
        </div>
    );
}
