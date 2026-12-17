import React from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/fronted/lib/utils';
import './BrandDuet.css';

const JOINED_KEY = 'dashplayer.desktop.sidebar.starJoined';

/** 首页和侧栏共用的品牌按钮，调用方只指定宽度，画布比例和本机偏好由组件维护。 */
export default function BrandDuet({ className }: { className: string }) {
    const { t } = useTranslation('nav');
    const [joined, setJoined] = React.useState(() => window.localStorage.getItem(JOINED_KEY) !== null);

    /** 仅在合体时保留本地标记，重新挂载侧栏时直接显示对应姿势。 */
    const toggleJoined = () => {
        if (joined) {
            window.localStorage.removeItem(JOINED_KEY);
        } else {
            window.localStorage.setItem(JOINED_KEY, '1');
        }
        setJoined(!joined);
    };

    /** 以星星双眼为中心选择视线格，鼠标离开按钮时归中，不监听整页移动。 */
    const followPointer = (event: React.PointerEvent<HTMLButtonElement>) => {
        if (event.pointerType !== 'mouse') return;
        const button = event.currentTarget;
        const { left, top, width, height } = button.getBoundingClientRect();
        const x = Math.round(Math.max(-2, Math.min(2, ((event.clientX - left) / width - .77) * 8)));
        const y = Math.round(Math.max(-2, Math.min(2, ((event.clientY - top) / height - .69) * 8)));
        button.style.setProperty('--gaze', String(12 + y * 5 + x));
    };

    return (
        <button
            type="button"
            className={cn(
                'sidebar-duet aspect-4/3 shrink-0 no-drag cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-yellow-500',
                className
            )}
            aria-label={t('joinStar')}
            aria-pressed={joined}
            onPointerMove={followPointer}
            onPointerLeave={(event) => event.currentTarget.style.removeProperty('--gaze')}
            onClick={toggleJoined}
        />
    );
}
