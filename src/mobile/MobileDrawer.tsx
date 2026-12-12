import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Download, List, Moon, PlayCircle, Shuffle, Sun } from 'lucide-react';
import { t } from './lib';
import { applyTheme, readTheme, saveTheme } from './theme';

interface MobileDrawerProps {
    /** 抽屉是否展开。 */
    open: boolean;
    /** 关闭抽屉回调。 */
    onClose: () => void;
}

const NAV_ITEMS = [
    { path: '/', labelZh: '最近学习', labelEn: 'Recent', icon: PlayCircle },
    { path: '/download', labelZh: '下载视频', labelEn: 'Download', icon: Download },
    { path: '/wander', labelZh: '词汇漫游', labelEn: 'Wander', icon: Shuffle },
    { path: '/vocabulary', labelZh: '词汇表', labelEn: 'Vocabulary', icon: List },
] as const;

/**
 * 手机网页版侧边导航抽屉，布局与 Android 客户端 `DashDrawerContent` 对齐。
 */
const MobileDrawer = ({ open, onClose }: MobileDrawerProps) => {
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const [theme, setTheme] = React.useState(() => readTheme());

    if (!open) {
        return null;
    }

    const isSelected = (itemPath: string): boolean => {
        if (itemPath === '/') {
            return pathname === '/';
        }
        return pathname === itemPath || pathname.startsWith(`${itemPath}/`);
    };

    const toggleTheme = (): void => {
        const next = theme === 'dark' ? 'light' : 'dark';
        setTheme(next);
        applyTheme(next);
        saveTheme(next);
    };

    return (
        <div className="drawer-layer" role="dialog" aria-modal="true" aria-label={t('导航菜单', 'Navigation menu')}>
            <button
                type="button"
                className="drawer-backdrop"
                aria-label={t('关闭菜单', 'Close menu')}
                onClick={onClose}
            />
            <aside className="drawer-panel">
                <div className="drawer-top">
                    <div className="drawer-brand">
                        <div className="drawer-brand-title">DashPlayer</div>
                        <div className="drawer-brand-sub">
                            <span className="drawer-status-dot" />
                            <span>{window.location.host}</span>
                        </div>
                    </div>

                    <div className="drawer-divider" />

                    <nav className="drawer-nav">
                        {NAV_ITEMS.map((item) => {
                            const Icon = item.icon;
                            const active = isSelected(item.path);
                            return (
                                <button
                                    key={item.path}
                                    type="button"
                                    className={`drawer-item${active ? ' active' : ''}`}
                                    onClick={() => {
                                        onClose();
                                        navigate(item.path, { replace: true });
                                    }}
                                >
                                    <Icon size={20} strokeWidth={2} aria-hidden />
                                    <span>{t(item.labelZh, item.labelEn)}</span>
                                </button>
                            );
                        })}
                    </nav>
                </div>

                <div className="drawer-bottom">
                    <div className="drawer-divider" />
                    <button
                        type="button"
                        className="drawer-theme-row"
                        onClick={toggleTheme}
                    >
                        <span className="drawer-theme-left">
                            {theme === 'dark' ? <Moon size={18} aria-hidden /> : <Sun size={18} aria-hidden />}
                            <span>{t('深色外观', 'Dark theme')}</span>
                        </span>
                        <span className={`drawer-switch${theme === 'dark' ? ' on' : ''}`}>
                            <span className="drawer-switch-thumb" />
                        </span>
                    </button>
                </div>
            </aside>
        </div>
    );
};

export default MobileDrawer;
