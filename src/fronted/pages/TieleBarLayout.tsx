import React, { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import {cn} from "@/fronted/lib/utils";
import TitleBar from '@/fronted/components/layout/TitleBar/TitleBar';
import { useTranslation } from 'react-i18next';

/** 桌面窗口外层仅在侧栏出现时展示品牌背景，收起后保持播放区域的原有底色。 */
const TitleBarLayout = () => {
    const { t } = useTranslation('common');
    return (
        <div
            className={cn(
                'workspace-shell w-full h-screen bg-stone-200 flex flex-col font-face-arc overflow-hidden select-none',
                'dark:bg-neutral-700'
            )}
        >
            <TitleBar className="" />
            <Suspense fallback={<div>{t('loading')}</div>}>
                <div className={cn('flex-1 h-0 w-full')}>
                    <Outlet />
                </div>
            </Suspense>
        </div>
    );
};
export default TitleBarLayout;
