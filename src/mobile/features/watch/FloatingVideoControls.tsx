import React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeftRight, Pause, Play } from 'lucide-react';
import { savePref, t } from '../../shared/lib';

const WIDTH_KEY = 'dashplayer.mobile.floatingWidth';

/** 未调整时由样式决定初始宽度，保存的像素宽度由当前阅读区域限制。 */
function readWidth(): number | null {
    const saved = localStorage.getItem(WIDTH_KEY);
    if (saved === null) return null;
    const value = Number(saved);
    if (!Number.isFinite(value) || value <= 0) {
        throw new Error(t('保存的小窗宽度无效', 'Invalid saved video width'));
    }
    return value;
}

/** 记录拖动起点及手指与小窗顶边中点的偏移，防止按下瞬间窗口跳到指尖。 */
interface Drag {
    id: number;
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
}

/** 复用播放页原有的视频元素。轻触显隐操作按钮，拖动、折叠与缩放不改变播放状态。 */
export default function FloatingVideoControls({ paused, onPlay }: {
    paused: boolean;
    onPlay: () => void;
}) {
    const controls = React.useRef<HTMLDivElement>(null);
    const [visible, setVisible] = React.useState(false);
    const [interacting, setInteracting] = React.useState(false);
    const [left, setLeft] = React.useState(false);
    const [folded, setFolded] = React.useState(false);
    const [anchor, setAnchor] = React.useState({ x: 100, y: 100 });
    const drag = React.useRef<Drag | null>(null);
    const dragged = React.useRef(false);
    const [width, setWidth] = React.useState(readWidth);
    const resize = React.useRef<{ id: number; x: number; width: number; limit: number; latest?: number } | null>(null);
    const Arrow = left ? ChevronLeft : ChevronRight;

    React.useEffect(() => {
        if (!visible || interacting) return;
        const timer = window.setTimeout(() => setVisible(false), 3000);
        return () => window.clearTimeout(timer);
    }, [visible, interacting]);

    React.useLayoutEffect(() => {
        const player = controls.current?.parentElement;
        if (!player) return;
        player.style.setProperty('--cx', `${anchor.x}%`);
        player.style.setProperty('--anchor-top', `${anchor.y}%`);
        if (width !== null) player.style.setProperty('--preferred-width', `${width}px`);
        return () => {
            player.style.removeProperty('--preferred-width');
            player.style.removeProperty('--cx');
            player.style.removeProperty('--anchor-top');
        };
    }, [anchor, width]);

    /** 只从靠近正文的把手开始缩放，固定靠屏幕一侧的边缘。 */
    const beginResize = (event: React.PointerEvent<HTMLButtonElement>) => {
        const player = controls.current?.parentElement;
        const area = player?.closest('.watch-layout');
        if (!player || !area || !event.isPrimary || event.button !== 0 || drag.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        resize.current = {
            id: event.pointerId,
            x: event.clientX,
            width: player.getBoundingClientRect().width,
            limit: Math.min(area.clientWidth * 0.8, area.clientHeight * 16 / 9),
        };
    };

    /** 左右停靠时拖动方向相反，窄屏优先保证小窗不越界。 */
    const moveResize = (event: React.PointerEvent<HTMLButtonElement>) => {
        const start = resize.current;
        if (!start || start.id !== event.pointerId) return;
        const delta = (event.clientX - start.x) * (left ? 1 : -1);
        start.latest = Math.min(start.limit, Math.max(144, start.width + delta));
        setWidth(start.latest);
    };

    /** 松手时记住本设备的宽度，折叠再展开或下次打开时复用。 */
    const endResize = (event: React.PointerEvent<HTMLButtonElement>) => {
        if (resize.current?.id !== event.pointerId) return;
        const latest = resize.current.latest;
        resize.current = null;
        if (latest !== undefined) savePref(WIDTH_KEY, String(latest));
    };

    /** 小窗和折叠按钮都以顶边为锚点，捕获指针直到松手。 */
    const begin = (event: React.PointerEvent<HTMLButtonElement>) => {
        if (!event.isPrimary || event.button !== 0 || resize.current) return;
        dragged.current = false;
        const rect = controls.current?.getBoundingClientRect();
        if (!rect) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
            id: event.pointerId, x: event.clientX, y: event.clientY, moved: false,
            offsetX: rect.left + rect.width / 2 - event.clientX,
            offsetY: rect.top - event.clientY,
        };
    };

    /** 只在阅读区域内移动，百分比坐标在旋转设备后仍可用。 */
    const move = (event: React.PointerEvent<HTMLButtonElement>) => {
        const start = drag.current;
        if (!start || start.id !== event.pointerId) return;
        if (!start.moved && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 8) return;
        const area = event.currentTarget.closest('.watch-layout')?.getBoundingClientRect();
        if (!area) return;
        start.moved = true;
        setAnchor({
            x: 100 * (event.clientX + start.offsetX - area.left) / area.width,
            y: 100 * (event.clientY + start.offsetY - area.top) / area.height,
        });
    };

    /** 拖动结束只吸附，避免松手触发展开或播放。 */
    const end = (event: React.PointerEvent<HTMLButtonElement>) => {
        const start = drag.current;
        if (!start || start.id !== event.pointerId) return;
        drag.current = null;
        dragged.current = start.moved;
        if (start.moved) {
            setLeft(anchor.x < 50);
            setAnchor({ x: anchor.x < 50 ? 0 : 100, y: anchor.y });
        }
    };

    return (
        <div ref={controls} className="float-controls" data-folded={folded} data-left={left} data-visible={visible}
            onPointerDownCapture={() => setInteracting(true)}
            onPointerUpCapture={() => setInteracting(false)}
            onPointerCancelCapture={() => setInteracting(false)}>
            {!folded && (
                <button type="button" className="float-drag" aria-label={t('小窗控制', 'Video controls')}
                    aria-expanded={visible}
                    onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
                    onClick={event => {
                        // 等本次点击已经派发再显示中央按钮，避免同一次触摸还触发播放。
                        if (!dragged.current || event.detail === 0) setVisible(value => !value);
                    }} />
            )}
            {!folded && (
                <button type="button" className="float-play" aria-label={paused ? t('播放', 'Play') : t('暂停', 'Pause')}
                    onClick={onPlay}>
                    {paused ? <Play size={21} fill="currentColor" aria-hidden /> : <Pause size={20} aria-hidden />}
                </button>
            )}
            {!folded && (
                <button type="button" className="float-resize" aria-label={t('拖动调整小窗大小', 'Drag to resize video')}
                    onPointerDown={beginResize} onPointerMove={moveResize}
                    onPointerUp={endResize} onPointerCancel={endResize}
                    onClick={event => {
                        if (event.detail !== 0) return;
                        const next = (controls.current?.parentElement?.clientWidth ?? 0) > 240 ? 180 : 360;
                        setWidth(next);
                        savePref(WIDTH_KEY, String(next));
                    }}>
                    <ChevronsLeftRight size={19} aria-hidden />
                </button>
            )}
            <button type="button" className="float-fold"
                onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
                onClick={event => {
                    if (dragged.current && event.detail !== 0) return;
                    setVisible(folded);
                    setFolded(!folded);
                }}
                aria-label={folded ? t('展开视频小窗', 'Expand video') : t('收起视频小窗', 'Collapse video')}>
                {!folded && <Arrow size={20} aria-hidden />}
            </button>
        </div>
    );
}
