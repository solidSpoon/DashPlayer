/**
 * 负责计算字幕容器的可视边界（包含上下安全内边距），并同步给字幕滚动状态机使用。
 */
import { useEffect, useRef } from 'react';
import useSubtitleScroll from './useSubtitleScroll';

export interface Ele {
    /**
     * y 顶部安全边界（基于 viewport 绝对坐标）
     */
    yt: number;
    /**
     * y 底部安全边界（基于 viewport 绝对坐标）
     */
    yb: number;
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

/** 注册字幕容器的实时测量函数，返回绑定容器的引用。安全间距以像素计。 */
const useBoundary = (options?: UseBoundaryOptions) => {
    const boundaryRef = useRef<HTMLDivElement>(null);
    const paddingTop = options?.paddingTop ?? DEFAULT_SAFE_PADDING_TOP;
    const paddingBottom = options?.paddingBottom ?? DEFAULT_SAFE_PADDING_BOTTOM;

    useEffect(() => {
        const element = boundaryRef.current;
        if (!element) {
            return;
        }

        /** 预览缩放和平移不会触发尺寸观察器，切句时必须与字幕行一起读取视口坐标。 */
        const measureBoundary = (): Ele | null => {
            const rect = element.getBoundingClientRect();
            if (rect.height === 0) {
                return null;
            }
            const yt = rect.top + paddingTop;
            return { yt, yb: Math.max(yt, rect.bottom - paddingBottom) };
        };

        /** 容器尺寸变化时，即使没有切句也要重新检查当前行。 */
        const updateBoundary = () => useSubtitleScroll.getState().setBoundaryReader(measureBoundary);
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
    };
};

export default useBoundary;

