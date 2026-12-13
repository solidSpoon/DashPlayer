import React from 'react';
import { Menu } from 'lucide-react';
import { useMobileDrawer } from './DrawerContext';
import { t } from './lib';

/** 统一一级页面顶栏入参。 */
export interface MobileTopBarProps {
    /** 页面标题文案。 */
    title: React.ReactNode;
    /** 标题右侧可选的状态徽标（例如漫游计数）。 */
    status?: React.ReactNode;
    /** 顶栏右侧操作区内容。 */
    right?: React.ReactNode;
    /** 自定义左侧按钮；省略时默认展示全局侧边抽屉菜单按钮。 */
    left?: React.ReactNode;
    /** 顶栏视觉变体：`standard` 为流式顶栏，`overlay` 为悬浮渐变顶栏（用于最近播放页）。 */
    variant?: 'standard' | 'overlay';
}

/**
 * 手机端统一一级页面顶栏。
 *
 * 收口全站顶栏高度、安全区避让、菜单按钮与标题排版，消除各页面各自为政与互借类名的问题。
 */
export const MobileTopBar = ({
    title,
    status,
    right,
    left,
    variant = 'standard',
}: MobileTopBarProps) => {
    const { openDrawer } = useMobileDrawer();
    const isOverlay = variant === 'overlay';

    return (
        <header className={isOverlay ? 'home-head' : 'mobile-topbar'}>
            <div className="mobile-topbar-left">
                {left ?? (
                    <button
                        type="button"
                        className="mobile-icon-btn"
                        aria-label={t('打开菜单', 'Open menu')}
                        onClick={openDrawer}
                    >
                        <Menu size={21} />
                    </button>
                )}
                <h1 className={isOverlay ? 'home-title' : 'mobile-topbar-title'}>{title}</h1>
                {status}
            </div>
            {right && <div className="mobile-topbar-right">{right}</div>}
        </header>
    );
};
