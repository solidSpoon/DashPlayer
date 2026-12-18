import { Link, Outlet, useLocation } from 'react-router-dom';
import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Boxes, Keyboard, Info, Database, Globe, Palette, Smartphone, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import './SettingLayout.css';

/** 与设置子路由对应的分类。 */
export type SettingType =
    | 'resources'
    | 'shortcut'
    | 'storage'
    | 'appearance'
    | 'proxy'
    | 'mobile'
    | 'about';

/** 分类导航所需的路径、图标和翻译键。 */
interface SettingNavDef {
    key: SettingType;
    icon: React.ElementType;
    labelKey: string;
}

const COMPACT_NAV_KEY = 'dashplayer.desktop.settings.compactNavigation';

const SETTING_ITEMS: SettingNavDef[] = [
    { key: 'shortcut', icon: Keyboard, labelKey: 'sections.shortcut' },
    { key: 'appearance', icon: Palette, labelKey: 'sections.appearance' },
    { key: 'resources', icon: Boxes, labelKey: 'sections.resources' },
    { key: 'storage', icon: Database, labelKey: 'sections.storage' },
    { key: 'proxy', icon: Globe, labelKey: 'sections.proxy' },
    { key: 'mobile', icon: Smartphone, labelKey: 'sections.mobile' },
    { key: 'about', icon: Info, labelKey: 'sections.about' },
];

/** 设置分类固定在左侧，长列表与导航独立滚动。设置根路径和通配路由均显示快捷键页。 */
const SettingLayout = () => {
    const { t } = useI18nTranslation('settings');
    const [compact, setCompact] = React.useState(() => window.localStorage.getItem(COMPACT_NAV_KEY) !== null);
    const ToggleIcon = compact ? PanelLeftOpen : PanelLeftClose;
    const toggleLabel = t(compact ? 'expandNavigation' : 'collapseNavigation');
    const reduceMotion = useReducedMotion();
    const { pathname } = useLocation();
    const section = pathname.split('/')[2];
    const current = SETTING_ITEMS.find(({ key }) => key === section)?.key ?? 'shortcut';

    /** 仅在折叠时保存本机标记，首次进入设置中心默认展开。 */
    const toggleNavigation = () => {
        if (compact) {
            window.localStorage.removeItem(COMPACT_NAV_KEY);
        } else {
            window.localStorage.setItem(COMPACT_NAV_KEY, '1');
        }
        setCompact(!compact);
    };

    return (
        <div className="settings-workspace" data-compact={compact}>
            <motion.nav layoutScroll aria-label={t('layoutTitle')} className="settings-navigation">
                <div className="settings-navigation-title">
                    <button
                        type="button"
                        aria-label={toggleLabel}
                        title={toggleLabel}
                        aria-expanded={!compact}
                        aria-controls="settings-categories"
                        onClick={toggleNavigation}
                    >
                        <ToggleIcon size={18} strokeWidth={1.7} />
                    </button>
                    <Link to="/settings/shortcut">{t('layoutTitle')}</Link>
                </div>
                <div id="settings-categories">
                    {SETTING_ITEMS.map(({ key, icon: Icon, labelKey }) => (
                        <Link
                            key={key}
                            to={`/settings/${key}`}
                            aria-current={current === key ? 'page' : undefined}
                            title={compact ? t(labelKey) : undefined}
                            className="settings-category"
                        >
                            {current === key && (
                                <motion.span
                                    aria-hidden="true"
                                    layoutId="settings-selection"
                                    transition={reduceMotion ? { duration: 0 } : { duration: 0.2, ease: [0.2, 0.8, 0.3, 1] }}
                                    className="settings-highlight"
                                />
                            )}
                            <Icon aria-hidden="true" size={18} strokeWidth={1.8} />
                            <span className="settings-category-label">{t(labelKey)}</span>
                        </Link>
                    ))}
                </div>
            </motion.nav>
            <main className="settings-content">
                <div className="mx-auto h-full max-w-4xl">
                    <Outlet />
                </div>
            </main>
        </div>
    );
};

export default SettingLayout;
