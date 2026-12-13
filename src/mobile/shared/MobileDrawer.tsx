import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Download, Globe, List, Moon, PlayCircle, Server, Shuffle, Sun } from 'lucide-react';
import { type MobileLanguage, readLanguage, saveLanguage, t } from './lib';
import { applyTheme, readTheme, saveTheme } from './theme';

/** Android 远程加载壳可选注入的极简原生桥接口。 */
interface DashPlayerNativeBridge {
    /** 打开原生服务器地址配置页。 */
    openServerConfig?: () => void;
}

/** 读取 Android 远程加载壳注入的原生桥；普通浏览器中为 undefined。 */
const getNativeBridge = (): DashPlayerNativeBridge | undefined => {
    return (window as unknown as { DashPlayerNative?: DashPlayerNativeBridge }).DashPlayerNative;
};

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
    const [language, setLanguage] = React.useState<MobileLanguage>(() => readLanguage());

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

    const handleLanguageChange = (next: MobileLanguage): void => {
        setLanguage(next);
        saveLanguage(next);
    };

    return (
        <div
            className={`drawer-layer${open ? ' open' : ''}`}
            role="dialog"
            aria-modal={open}
            aria-hidden={!open}
            aria-label={t('导航菜单', 'Navigation menu')}
        >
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
                        {getNativeBridge()?.openServerConfig && (
                            <button
                                type="button"
                                className="drawer-item"
                                onClick={() => {
                                    onClose();
                                    getNativeBridge()?.openServerConfig?.();
                                }}
                            >
                                <Server size={20} strokeWidth={2} aria-hidden />
                                <span>{t('切换服务器', 'Switch server')}</span>
                            </button>
                        )}
                    </nav>
                </div>

                <div className="drawer-bottom">
                    <div className="drawer-divider" />
                    <div className="drawer-lang-row">
                        <span className="drawer-theme-left">
                            <Globe size={18} aria-hidden />
                            <span>{t('语言', 'Language')}</span>
                        </span>
                        <div className="drawer-lang-group" role="group" aria-label={t('语言切换', 'Language')}>
                            {([
                                { value: 'auto', label: t('自动', 'Auto') },
                                { value: 'zh', label: '中文' },
                                { value: 'en', label: 'EN' },
                            ] as const).map((opt) => (
                                <button
                                    key={opt.value}
                                    type="button"
                                    className={`drawer-lang-btn${language === opt.value ? ' active' : ''}`}
                                    aria-pressed={language === opt.value}
                                    onClick={() => handleLanguageChange(opt.value)}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>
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
