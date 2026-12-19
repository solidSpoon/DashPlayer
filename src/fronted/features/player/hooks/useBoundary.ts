/**
 * 负责计算字幕容器的可视边界（包含上下安全内边距），并同步给字幕滚动状态机使用。
 */
import { useEffect, useRef, useState } from 'react';
import useSubtitleScroll from './useSubtitleScroll';

/** 字幕容器的安全边界，位置与字幕行使用同一视口坐标系。 */
export interface SubtitleBoundary {
    top: number;
    bottom: number;
    /** 垂直方向每个布局像素对应的视口像素数。 */
    scale: number;
}

/**
 * 字幕滚动区域上下预留的安全内边距（像素）。
 * 避免字幕行紧贴容器顶底边缘，为用户视觉和交互提供缓冲。
 */
const DEFAULT_SAFE_PADDING_TOP = 16;
const DEFAULT_SAFE_PADDING_BOTTOM = 24;

interface UseBoundaryOptions {
    paddingTop?: number;
    paddingBottom?: number;
}

/**
 * 同时测量容器位置和纵向缩放比，将布局像素表示的安全间距换算到视口坐标。
 * 容器隐藏或尚无布局高度时不参与跟随。
 */
export function measureSubtitleBoundary(
    element: HTMLDivElement,
    paddingTop = DEFAULT_SAFE_PADDING_TOP,
    paddingBottom = DEFAULT_SAFE_PADDING_BOTTOM,
): SubtitleBoundary | null {
    const rect = element.getBoundingClientRect();
    const layoutHeight = element.offsetHeight;
    if (rect.height <= 0 || layoutHeight <= 0) {
        return null;
    }
    const scale = rect.height / layoutHeight;
    const top = rect.top + paddingTop * scale;
    return { top, bottom: Math.max(top, rect.bottom - paddingBottom * scale), scale };
}

/** 注册字幕容器的实时测量函数，返回绑定容器的引用。安全间距以像素计。 */
const useBoundary = (options?: UseBoundaryOptions) => {
    const boundaryRef = useRef<HTMLDivElement>(null);
    const [viewportShortfall, setViewportShortfall] = useState(0);
    const paddingTop = options?.paddingTop;
    const paddingBottom = options?.paddingBottom;

    useEffect(() => {
        const element = boundaryRef.current;
        if (!element) {
            return;
        }

        /** 预览缩放和平移不会触发尺寸观察器，切句时必须与字幕行一起读取视口坐标。 */
        const measureBoundary = () => measureSubtitleBoundary(element, paddingTop, paddingBottom);

        /** 容器尺寸变化时，即使没有切句也要重新检查当前行。 */
        const updateBoundary = () => {
            // 虚拟列表在尺寸变化时记录的是缩放后的视口高度，补齐少渲染的布局范围。
            setViewportShortfall(Math.max(0, element.offsetHeight - element.getBoundingClientRect().height));
            useSubtitleScroll.getState().setBoundaryReader(measureBoundary);
        };
        updateBoundary();
        const resizeObserver = new ResizeObserver(updateBoundary);
        resizeObserver.observe(element);
        window.addEventListener('resize', updateBoundary);

        return () => {
            useSubtitleScroll.getState().setBoundaryReader(null);
            resizeObserver.disconnect();
            window.removeEventListener('resize', updateBoundary);
        };
    }, [paddingTop, paddingBottom]);

    return {
        setBoundaryRef: boundaryRef,
        viewportShortfall,
    };
};

export default useBoundary;

