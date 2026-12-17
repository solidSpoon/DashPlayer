import { useLocation, useNavigate } from 'react-router-dom';
import React, { cloneElement, type ReactElement } from 'react';
import { cn } from '@/fronted/lib/utils';
import './SideBar.css';
import useFile from '@/fronted/features/file-browser/fileStore';
import { AudioLines, BookOpen, Captions, Download, Rotate3D, Settings, Star, Video } from 'lucide-react';
import { useTranslation as useI18nTranslation } from 'react-i18next';

export interface SideBarProps {
    compact?: boolean;
}

/** 展示桌面导航，紧凑模式只显示图标。点击品牌按钮可切换星星位置，不改变当前页面。 */
const SideBar = ({ compact }: SideBarProps) => {
    const { t } = useI18nTranslation('nav');
    const navigate = useNavigate();
    const location = useLocation();
    const videoId = useFile((s) => s.videoId);
    const [joined, setJoined] = React.useState(false);
    const item = (
        text: string,
        path: string,
        key: string,
        icon: ReactElement
    ) => {
        const isPlayer = key === 'pa-player';
        const isActive = isPlayer
            ? location.pathname.startsWith('/player')
            : location.pathname.includes(key);
        return (
            <div
                onMouseDown={() => navigate(path)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate(path);
                    }
                }}
                className={cn(
                    'w-full px-2 flex justify-start items-center gap-2 rounded-xl h-10 transition-all',
                    isActive
                        ? 'bg-white dark:bg-neutral-900 shadow-[0_2px_8px_rgba(0,0,0,0.06)] dark:shadow-none text-foreground font-medium'
                        : 'text-foreground/80 hover:bg-black/5 dark:hover:bg-white/5',
                    compact && 'justify-center'
                )}
            >
                {cloneElement(icon as ReactElement<{ className?: string }>, {
                    className: cn('w-5 h-5 text-yellow-600 text-yellow-500 flex-shrink-0')
                })}
                {!compact && (
                    <div className={cn('text-base text-foreground  truncate w-0 flex-1')}>
                        {text}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className={cn('w-full h-full flex flex-col text-black ')}>
            <div
                className={cn(
                    'flex-1 flex items-center justify-center min-h-fit py-10'
                )}
            >
                <button
                    type="button"
                    className={cn(
                        'sidebar-duet no-drag cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-yellow-500',
                        compact ? 'w-16 h-12' : 'w-36 h-27'
                    )}
                    aria-label={t('joinStar')}
                    aria-pressed={joined}
                    onClick={() => setJoined(!joined)}
                />
            </div>
            <div className={cn('basis-3/4 flex flex-col p-3 gap-1')}>
                {item(
                    t('playbackLab'),
                    `/player/${videoId}?sideBarAnimation=false`,
                    'pa-player',
                    <Video />
                )}
                {item(
                    t('savedMoments'),
                    '/favorite',
                    'favorite',
                    <Star />
                )}
                {item(
                    t('vocabularyStudio'),
                    '/vocabulary',
                    'vocabulary',
                    <BookOpen />
                )}
                {item(
                    t('mediaDownload'),
                    '/download',
                    'download',
                    <Download />
                )}
                {item(
                    t('subtitleWorkspace'),
                    '/transcript',
                    'transcript',
                    <Captions />
                )}
                {item(
                    t('dubbingExport'),
                    '/dubbing',
                    'dubbing',
                    <AudioLines />
                )}
                {item(
                    t('playbackRepair'),
                    '/repair',
                    'repair',
                    <Rotate3D />
                )}
                {item(t('settingsCenter'), '/settings', 'settings', <Settings />)}
            </div>
        </div>
    );
};

SideBar.defaultProps = {
    compact: false
};

export default SideBar;
