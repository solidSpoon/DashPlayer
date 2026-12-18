import { useLocation, useNavigate } from 'react-router-dom';
import React, { type ReactElement } from 'react';
import { cn } from '@/fronted/lib/utils';
import BrandDuet from './BrandDuet';
import './SideBar.css';
import useFile from '@/fronted/features/file-browser/fileStore';
import { AudioLines, BookOpen, Captions, Download, Rotate3D, Settings, Star, Video } from 'lucide-react';
import { useTranslation as useI18nTranslation } from 'react-i18next';

/** 桌面导航的显示选项。 */
export interface SideBarProps {
    compact?: boolean;
}

/** 展示桌面导航，紧凑模式只显示图标。点击品牌按钮可切换星星位置，不改变当前页面。 */
const SideBar = ({ compact }: SideBarProps) => {
    const { t } = useI18nTranslation('nav');
    const navigate = useNavigate();
    const location = useLocation();
    const videoId = useFile((s) => s.videoId);
    /** 导航图标在窄窗口保留可访问名称，当前页沿用播放器的子路由判断。 */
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
                className="workspace-link"
                aria-label={text}
                aria-current={isActive ? 'page' : undefined}
                title={compact ? text : undefined}
            >
                {icon}
                {!compact && <span>{text}</span>}
            </div>
        );
    };

    return (
        <nav className={cn('workspace-nav', compact && 'is-compact')}>
            <BrandDuet className={compact ? 'w-16' : 'w-36'} />
            <div className="workspace-links">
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
        </nav>
    );
};

export default SideBar;
