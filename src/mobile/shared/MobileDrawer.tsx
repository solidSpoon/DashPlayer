import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { BookOpen, Download, Globe, History, Moon, Server, Shuffle, Sun, X } from 'lucide-react';
import { type MobileLanguage, readLanguage, saveLanguage, t } from './lib';
import { applyTheme, readTheme, saveTheme, subscribeTheme } from './theme';
import motion from '../../../assets/brand/star/duet.webp';
import mark from '../../../assets/brand/star/duet.png';
import { getNativeBridge } from './nativeBridge';

/** 侧栏菜单的展开状态与关闭操作。 */
interface MobileDrawerProps {
    /** 抽屉是否展开。 */
    open: boolean;
    /** 关闭抽屉回调。 */
    onClose: () => void;
}

const NAV_ITEMS = [
    { path: '/', labelZh: '最近学习', labelEn: 'Recent', icon: History },
    { path: '/download', labelZh: '下载视频', labelEn: 'Download', icon: Download },
    { path: '/wander', labelZh: '词汇漫游', labelEn: 'Wander', icon: Shuffle },
    { path: '/vocabulary', labelZh: '词汇表', labelEn: 'Vocabulary', icon: BookOpen },
] as const;

/**
 * 移动端全屏导航，主入口与底部偏好设置分开排列。
 */
const MobileDrawer = ({ open, onClose }: MobileDrawerProps) => {
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const markRef = React.useRef<HTMLImageElement>(null);
    const theme = React.useSyncExternalStore(subscribeTheme, readTheme);
    const [language, setLanguage] = React.useState<MobileLanguage>(() => readLanguage());

    /** 判断当前路由是否属于此入口，首页仅精确匹配。 */
    const isSelected = (itemPath: string): boolean => {
        if (itemPath === '/') {
            return pathname === '/';
        }
        return pathname === itemPath || pathname.startsWith(`${itemPath}/`);
    };

    /** 打开菜单与切换主题时重新指定图片地址，让浏览器从第一帧重播同一段动画。 */
    React.useEffect(() => {
        const image = markRef.current;
        if (open && image && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            image.src = motion;
        }
    }, [open, theme]);

    /** 切换外观，保留用户偏好。 */
    const toggleTheme = (): void => {
        const next = theme === 'dark' ? 'light' : 'dark';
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
                aria-hidden="true"
                tabIndex={-1}
                onClick={onClose}
            />
            <aside className="drawer-panel">
                <div className="drawer-top">
                    <div className="drawer-brand">
                        <picture className="drawer-mark">
                            <source media="(prefers-reduced-motion: reduce)" srcSet={mark} />
                            <img ref={markRef} width={96} height={96} alt="" src={mark} draggable={false} />
                        </picture>
                        <div className="drawer-brand-title">DashPlayer</div>
                        <button type="button" className="drawer-close" aria-label={t('关闭菜单', 'Close menu')} onClick={onClose}>
                            <X size={23} strokeWidth={1.8} aria-hidden />
                        </button>
                    </div>

                    <nav className="drawer-nav">
                        {NAV_ITEMS.map((item) => {
                            const Icon = item.icon;
                            const active = isSelected(item.path);
                            return (
                                <button
                                    key={item.path}
                                    type="button"
                                    className="drawer-item"
                                    aria-current={active ? 'page' : undefined}
                                    onClick={() => {
                                        onClose();
                                        navigate(item.path, { replace: true });
                                    }}
                                >
                                    <Icon size={25} strokeWidth={1.85} aria-hidden />
                                    <span>{t(item.labelZh, item.labelEn)}</span>
                                </button>
                            );
                        })}
                    </nav>
                </div>

                <div className="drawer-bottom">
                    <div className="drawer-lang-group" role="group" aria-label={t('语言切换', 'Language')}>
                        <Globe size={19} aria-hidden />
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
                    <div className="drawer-tools">
                        <button
                            type="button"
                            className="drawer-theme-row"
                            role="switch"
                            aria-label={t('深色外观', 'Dark theme')}
                            aria-checked={theme === 'dark'}
                            onClick={toggleTheme}
                        >
                            {theme === 'dark' ? <Sun size={22} aria-hidden /> : <Moon size={22} aria-hidden />}
                        </button>
                        {getNativeBridge()?.openServerConfig && (
                            <button
                                type="button"
                                aria-label={t('切换服务器', 'Switch server')}
                                onClick={() => {
                                    onClose();
                                    getNativeBridge()?.openServerConfig?.();
                                }}
                            >
                                <Server size={21} aria-hidden />
                            </button>
                        )}
                    </div>
                </div>
            </aside>
        </div>
    );
};

export default MobileDrawer;
