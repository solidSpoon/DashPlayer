import { useEffect, useState } from 'react';
import type { RefObject } from 'react';

/** 沿用浏览器的视口观察参数。 */
type UseInViewOptions = IntersectionObserverInit | undefined;

/** 默认首次可见后停止观察，持续观察时离屏即返回假，暂停预览请求。 */
const useInView = <T extends Element>(ref: RefObject<T | null>, options?: UseInViewOptions, once = true) => {
    const [inView, setInView] = useState(false);

    useEffect(() => {
        const node = ref.current;
        if (!node) {
            return;
        }

        const observer = new IntersectionObserver(([entry]) => {
            setInView(entry.isIntersecting);
            if (once && entry.isIntersecting) {
                observer.disconnect();
            }
        }, options);

        observer.observe(node);

        return () => observer.disconnect();
    }, [ref, options, once]);

    return inView;
};

export default useInView;
