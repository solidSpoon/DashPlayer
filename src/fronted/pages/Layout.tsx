import React from 'react';
import { Outlet, useMatch } from 'react-router-dom';
import { cn } from '@/fronted/lib/utils';
import useLayout, { cpW } from '@/fronted/hooks/useLayout';
import SideBar from '@/fronted/components/layout/SideBar';

/** 设置页让两级导航共用窗口背景，由设置页自己绘制内容面板；其余页面沿用通用面板。 */
const Layout = () => {
    const settings = useMatch('/settings/*') !== null;
    const width = useLayout((s) => s.width);
    const compact = !cpW(width, settings ? '2xl' : 'xl');

    return (
        <div
            className="grid h-full w-full grid-rows-1"
            style={{ gridTemplateColumns: compact ? '65px minmax(0, 1fr)' : '15% minmax(0, 1fr)' }}
        >
            <SideBar compact={compact} />
            <div className="p-2.5 pl-1.5">
                <div
                    className={cn(
                        'h-full w-full',
                        !settings && 'overflow-hidden rounded-2xl border border-border/80 bg-background shadow-xs'
                    )}
                >
                    <Outlet />
                </div>
            </div>
        </div>
    );
};

export default Layout;
