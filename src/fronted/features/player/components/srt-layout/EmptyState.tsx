import React, {useCallback} from 'react';
import useSWR from 'swr';
import {useNavigate} from 'react-router-dom';
import {Play, Film} from 'lucide-react';
import {Button} from '@/fronted/components/ui/button';
import {cn} from '@/fronted/lib/utils';
import { useHistoryPreview, useWatchHistory } from '@/fronted/features/file-browser/useWatchHistory';
import {SWR_KEY} from '@/fronted/lib/swr-util';
import type WatchHistoryVO from '@/common/types/WatchHistoryVO';
import PathUtil from '@/common/utils/PathUtil';
import UrlUtil from '@/common/utils/UrlUtil';
import MediaUtil from '@/common/utils/MediaUtil';
import TimeUtil from '@/common/utils/TimeUtil';
import {getRendererLogger} from '@/fronted/log/simple-logger';
import { playerApi } from '@/fronted/features/player/playerApi';
import { useTranslation as useI18nTranslation } from 'react-i18next';

const logger = getRendererLogger('PlaybackEmptyState');

type PlaybackEmptyStateProps = {
    className?: string;
};

/** 展示最近观看项，未知时长时允许从原进度继续。 */
const PlaybackEmptyState: React.FC<PlaybackEmptyStateProps> = ({className}) => {
    const { t } = useI18nTranslation('player');
    const navigate = useNavigate();
    const { data: history } = useWatchHistory();
    const featured = useHistoryPreview(history?.[0], true);
    const isAudio = featured ? MediaUtil.isAudio(featured.fileName) : false;

    // 仅在已知有效时长时判断是否接近片尾。
    const hasProgress = featured && featured.current_position !== undefined && featured.current_position > 0;
    const isNearEnd = featured && featured.duration > 0 && featured.current_position !== undefined ?
        (featured.duration - featured.current_position) <= 5 : false;

    const {data: thumbnail} = useSWR<string | null>(
        featured && !isAudio
            ? [
                SWR_KEY.SPLIT_VIDEO_THUMBNAIL,
                featured.basePath,
                featured.fileName,
                featured.current_position ?? 0,
                'ultra' // Use ultra quality for HD background
            ]
            : null,
        async ([, basePath, fileName, time]) => {
            return await playerApi.getThumbnail({
                filePath: PathUtil.join(basePath as string, fileName as string),
                time: time as number,
                quality: 'ultra', // Ultra HD quality
                width: 1920, // Full HD width
                format: 'jpg'
            });
        }
    );

    const handleNavigate = useCallback((target: WatchHistoryVO | undefined) => {
        if (!target) {
            return;
        }
        navigate(`/player/${target.id}`);
    }, [navigate]);

    const handleContinue = useCallback(() => {
        handleNavigate(featured);
    }, [handleNavigate, featured]);

    const handleRestart = useCallback(async () => {
        if (!featured) {
            return;
        }
        try {
            await playerApi.updateProgress({
                file: PathUtil.join(featured.basePath, featured.fileName),
                currentPosition: 0,
            });
        } catch (error) {
            logger.error('failed to reset watch progress', {
                error: error instanceof Error ? error.message : String(error),
            });
        }
        handleNavigate(featured);
    }, [featured, handleNavigate]);

    if (!featured) {
        return (
            <div className={cn(
                'relative h-full w-full overflow-hidden',
                'bg-gradient-to-br from-slate-900 to-black',
                className
            )}>
                <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent" />
                <div className="relative mx-auto flex h-full max-w-5xl flex-col items-center justify-center px-6 text-center">
                    <div className="mb-6">
                        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-white/10 ring-1 ring-white/10">
                            <Film className="h-10 w-10 text-white/80" />
                        </div>
                    </div>

                    <h1 className="text-white font-bold leading-tight text-6xl sm:text-7xl md:text-8xl">
                        {t('emptyState.heroTitle')}
                    </h1>
                    <p className="mt-4 text-white/85 leading-snug text-2xl sm:text-3xl md:text-4xl">
                        {t('emptyState.heroDescription')}
                    </p>

                    <div className="mt-6 inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-xl text-white/80 ring-1 ring-white/10">
                        <span className="h-3 w-3 rounded-full bg-emerald-400 animate-pulse" />
                        {t('emptyState.ready')}
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className={cn('relative h-full w-full overflow-hidden', className)}>
            {/* 背景与遮罩 */}
            <div className="absolute inset-0">
                {thumbnail ? (
                    <img
                        src={UrlUtil.toUrl(thumbnail)}
                        alt={featured.fileName}
                        className="h-full w-full object-cover"
                    />
                ) : (
                    <div className="flex h-full w-full items-center justify-center bg-black">
                        <Film className="h-24 w-24 text-zinc-600" />
                    </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/30 to-transparent" />
            </div>

            {/* 内容区 */}
            <div className="relative flex h-full flex-col justify-end px-6 pb-12 sm:px-8 md:px-12 lg:px-16">
                <div className="max-w-5xl space-y-6">
                    <h1 className="line-clamp-2 text-white font-bold leading-tight text-3xl sm:text-4xl md:text-5xl drop-shadow-md">
                        {featured.fileName}
                    </h1>

                    {hasProgress && featured.duration > 0 && (
                        <div className="space-y-1.5 max-w-md">
                            <div className="flex items-center justify-between text-xs font-mono font-medium text-white/80">
                                <span>{t('emptyState.continueWatching')}</span>
                                <span>
                                    {TimeUtil.secondToTimeStrCompact(featured.current_position ?? 0)} / {TimeUtil.secondToTimeStrCompact(featured.duration)}
                                </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/20 backdrop-blur-sm">
                                <div
                                    className="h-full bg-white transition-all duration-300 rounded-full"
                                    style={{
                                        width: `${Math.min(100, Math.max(0, ((featured.current_position ?? 0) / featured.duration) * 100))}%`
                                    }}
                                />
                            </div>
                        </div>
                    )}

                    <div className="flex flex-col gap-4 sm:flex-row pt-1">
                        <Button
                            className="
                                group flex items-center gap-2.5 h-12 rounded-xl
                                bg-white px-7 text-base sm:text-lg font-semibold text-black
                                hover:bg-zinc-100 focus:outline-none focus:ring-2 focus:ring-white/40
                                active:scale-95 transition shadow-lg
                            "
                            onClick={hasProgress && !isNearEnd ? handleContinue : handleRestart}
                            aria-label={hasProgress && !isNearEnd ? t('emptyState.continueWatching') : t('emptyState.restartWatching')}
                        >
                            <Play className="h-5 w-5 fill-black" />
                            {hasProgress && !isNearEnd ? t('emptyState.continueWatching') : t('emptyState.restartWatching')}
                        </Button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default PlaybackEmptyState;
