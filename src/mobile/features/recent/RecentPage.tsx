import { BrandStar } from '../../shared/BrandStar';
import React from 'react';
import { Link } from 'react-router-dom';
import { Headphones, Menu, Play } from 'lucide-react';
import type { MobileRecentItem } from '@/common/contracts/mobile-web';
import { mobileApi } from '../../shared/api';
import { useMobileDrawer } from '../../shared/DrawerContext';
import { formatClock, formatRelative, t, tapFeedback } from '../../shared/lib';

/**
 * 最近播放卡片。
 *
 * @param item 最近播放条目。
 * @param latest 首项有实际进度时突出续播入口。
 */
const RecentCard = ({ item, latest }: { item: MobileRecentItem; latest: boolean }) => {
    const [thumbFailed, setThumbFailed] = React.useState(false);
    const showImage = !item.isAudio && !thumbFailed;
    const mediaClass = [
        'item-media',
        item.isAudio ? 'audio' : 'video',
        thumbFailed ? 'fallback' : '',
    ].filter(Boolean).join(' ');

    return (
        <Link className="item" to={`/watch/${encodeURIComponent(item.id)}`}>
            <div className={mediaClass}>
                {showImage && (
                    <img
                        alt=""
                        loading="lazy"
                        decoding="async"
                        src={item.thumbnailUrl}
                        onError={() => setThumbFailed(true)}
                    />
                )}
                <div className="item-fallback">
                    {item.isAudio && (
                        <>
                            <span className="item-audio-tag">{t('音频', 'AUDIO')}</span>
                            <div className="item-audio-emblem">
                                <Headphones size={26} strokeWidth={1.8} aria-hidden />
                            </div>
                        </>
                    )}
                </div>
                {latest && item.position > 0 && (
                    <span className="item-resume">
                        <Play size={12} fill="currentColor" aria-hidden />
                        {t('继续学习', 'Resume')}
                    </span>
                )}
                {item.position > 0 && (
                    <div className="item-pos">
                        {t(
                            `${item.isAudio ? '听到 ' : '看到 '}${formatClock(item.position)}`,
                            `At ${formatClock(item.position)}`,
                        )}
                    </div>
                )}
            </div>
            <div className="item-body">
                <div className="item-title">{item.title}</div>
                {item.subtitle && <div className="item-sub">{item.subtitle}</div>}
                <div className="item-meta">{formatRelative(item.updatedAt)}</div>
            </div>
        </Link>
    );
};

/**
 * 手机版最近播放页：
 * - 顶栏一体化模糊渐隐；
 * - 支持切回前台自动静默刷新；
 * - 下拉时星星跟随手势放大，跨过封面上沿，松手后收回。
 */
const RecentPage = () => {
    const [items, setItems] = React.useState<MobileRecentItem[] | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const [isInitialLoading, setIsInitialLoading] = React.useState(true);
    const [refreshing, setRefreshing] = React.useState(false);
    const [reloadToken, setReloadToken] = React.useState(0);
    const { openDrawer } = useMobileDrawer();

    const headerRef = React.useRef<HTMLElement>(null);
    const scrollRef = React.useRef<HTMLDivElement>(null);
    const contentRef = React.useRef<HTMLDivElement>(null);
    const indicatorRef = React.useRef<HTMLDivElement>(null);

    const lastFetchedTimeRef = React.useRef(0);
    const isFetchingRef = React.useRef(false);
    const isRefreshingRef = React.useRef(false);
    const itemsRef = React.useRef<MobileRecentItem[] | null>(null);

    // 将 items 同步给 ref，供网络回调安全读取
    React.useEffect(() => {
        itemsRef.current = items;
    });

    React.useEffect(() => {
        document.title = 'DashPlayer';
    }, []);

    /**
     * 响应用户主动下拉或切回前台的静默刷新。
     *
     * @param silent 是否静默拉取。为 true 时保持当前列表，不切骨架屏。
     */
    const fetchList = React.useCallback(async (silent = false): Promise<void> => {
        const now = Date.now();
        // 静默刷新做 3 秒节流，防止频繁切换窗口反复请求
        if (isFetchingRef.current || (silent && now - lastFetchedTimeRef.current < 3000)) {
            return;
        }
        isFetchingRef.current = true;

        try {
            const next = await mobileApi.listRecent();
            setItems(next);
            setError(null);
            lastFetchedTimeRef.current = Date.now();
        } catch (reason: unknown) {
            const message = reason instanceof Error ? reason.message : String(reason);
            // 手动刷新明确反馈失败，后台同步失败时保留已有记录。
            if (!silent || itemsRef.current === null) {
                setError(message);
            }
        } finally {
            isFetchingRef.current = false;
            setIsInitialLoading(false);
        }
    }, []);

    /**
     * 首次挂载与重试触发数据拉取。
     */
    React.useEffect(() => {
        let cancelled = false;
        mobileApi.listRecent()
            .then((next) => {
                if (cancelled) {
                    return;
                }
                setItems(next);
                setError(null);
                setIsInitialLoading(false);
                lastFetchedTimeRef.current = Date.now();
            })
            .catch((reason: unknown) => {
                if (cancelled) {
                    return;
                }
                setIsInitialLoading(false);
                const message = reason instanceof Error ? reason.message : String(reason);
                if (itemsRef.current === null) {
                    setError(message);
                }
            });

        return () => {
            cancelled = true;
        };
    }, [reloadToken]);

    /**
     * 加载失败时手动重试。
     */
    const handleRetry = (): void => {
        setIsInitialLoading(true);
        setError(null);
        setReloadToken((prev) => prev + 1);
    };

    // 切回前台自动静默刷新（从其他 App 切回浏览器或熄屏解锁）
    React.useEffect(() => {
        const handleVisibilityChange = (): void => {
            if (document.visibilityState === 'visible') {
                void fetchList(true);
            }
        };
        const handleFocus = (): void => {
            void fetchList(true);
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('focus', handleFocus);
        return () => {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            window.removeEventListener('focus', handleFocus);
        };
    }, [fetchList]);

    // 只在封面进入顶栏的前一段距离内更新透明度，列表滚动不触发组件重绘。
    React.useLayoutEffect(() => {
        const header = headerRef.current;
        const list = scrollRef.current;
        if (!header || !list) return;
        let previous = -1;
        /** 顶部完全清透，滚过标题下方的留白后进入稳定的磨砂状态。 */
        const syncHeader = () => {
            const progress = Math.min(1, Math.max(0, list.scrollTop / 28));
            if (progress === previous) return;
            previous = progress;
            header.style.setProperty('--frost', String(progress));
            header.classList.toggle('scrolled', progress > 0);
        };
        syncHeader();
        list.addEventListener('scroll', syncHeader, { passive: true });
        return () => list.removeEventListener('scroll', syncHeader);
    }, []);

    // 拖动时只写合成属性，松手才切换刷新素材。
    React.useEffect(() => {
        const scroller = scrollRef.current;
        const content = contentRef.current;
        const indicator = indicatorRef.current;
        if (!scroller || !content || !indicator) return;

        const threshold = 78;
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
        let startY = 0;
        let startX = 0;
        let identifier = -1;
        let pulling = false;
        let armed = false;
        let currentPull = 0;

        /** 按手势距离移动内容，仅在松手时使用回弹过渡。 */
        const setTransform = (pull: number, animate = false): void => {
            currentPull = pull;
            const easeCurve = 'cubic-bezier(0.18, 0.9, 0.28, 1)';
            const reveal = Math.min(1, pull / threshold);
            indicator.style.setProperty('--star-scale', String(reduceMotion.matches ? 1 : .34 + .66 * reveal + Math.max(0, pull - threshold) / 230));
            indicator.style.setProperty('--star-turn', reduceMotion.matches ? '0deg' : `${(reveal - 1) * 38 + (pull - threshold) * .18}deg`);
            indicator.classList.toggle('settling', animate);
            if (animate && !reduceMotion.matches) {
                content.style.transition = `transform 0.34s ${easeCurve}`;
                indicator.style.transition = 'opacity 0.2s ease';
            } else {
                content.style.transition = 'none';
                indicator.style.transition = 'none';
            }

            content.style.transform = pull > 0 ? `translate3d(0, ${pull}px, 0)` : '';

            indicator.style.opacity = String(Math.min(1, Math.max(0, (pull - 6) / (threshold - 6))));
            const nextArmed = !isRefreshingRef.current && pull >= threshold;
            if (nextArmed !== armed) {
                armed = nextArmed;
                indicator.classList.toggle('armed', armed);
                if (armed) tapFeedback();
            }
        };

        const handleTouchStart = (event: TouchEvent): void => {
            if (event.touches.length !== 1 || isRefreshingRef.current) {
                return;
            }
            if (scroller.scrollTop > 0) {
                return;
            }
            const touch = event.touches[0];
            startY = touch.clientY;
            startX = touch.clientX;
            identifier = touch.identifier;
            pulling = false;
            currentPull = 0;
        };

        const handleTouchMove = (event: TouchEvent): void => {
            if (identifier === -1 || isRefreshingRef.current) {
                return;
            }
            const touch = Array.from(event.changedTouches).find((item) => item.identifier === identifier);
            if (!touch) {
                return;
            }

            const deltaY = touch.clientY - startY;
            const deltaX = touch.clientX - startX;

            if (!pulling) {
                // 向上推或横滑手势（如系统返回手势）不接管，交给系统与浏览器原生处理
                if (deltaY <= 0 || Math.abs(deltaX) > Math.abs(deltaY)) {
                    identifier = -1;
                    return;
                }
                // 仅当下拉且滚动在顶端时接管
                if (deltaY > 6 && scroller.scrollTop <= 0) {
                    pulling = true;
                }
            }

            if (pulling) {
                if (event.cancelable) {
                    event.preventDefault();
                }
                // 越过刷新阈值后逐渐加重阻尼，继续下拉仍能放大星星。
                const distance = Math.max(0, deltaY);
                const pull = distance <= 120 ? distance * .65 : threshold + (distance - 120) * .28;
                setTransform(Math.min(pull, 144));
            }
        };

        /** 松手达到阈值后同步数据，保留短暂的动作反馈。 */
        const finishPull = (event: TouchEvent): void => {
            if (!pulling) {
                identifier = -1;
                return;
            }
            pulling = false;
            identifier = -1;

            if (event.type === 'touchend' && currentPull >= threshold) {
                isRefreshingRef.current = true;
                setRefreshing(true);
                setTransform(96, true);

                const started = performance.now();
                void fetchList(false).finally(() => {
                    const remaining = reduceMotion.matches ? 0 : Math.max(0, 830 - (performance.now() - started));
                    setTimeout(() => {
                        setTransform(0, true);
                        setTimeout(() => {
                            isRefreshingRef.current = false;
                            setRefreshing(false);
                        }, 340);
                    }, remaining);
                });
            } else {
                setTransform(0, true);
            }
        };

        scroller.addEventListener('touchstart', handleTouchStart, { passive: true });
        scroller.addEventListener('touchmove', handleTouchMove, { passive: false });
        scroller.addEventListener('touchend', finishPull, { passive: true });
        scroller.addEventListener('touchcancel', finishPull, { passive: true });

        return () => {
            scroller.removeEventListener('touchstart', handleTouchStart);
            scroller.removeEventListener('touchmove', handleTouchMove);
            scroller.removeEventListener('touchend', finishPull);
            scroller.removeEventListener('touchcancel', finishPull);
        };
    }, [fetchList]);

    return (
        <div className="view home-view">
            <header className="home-head" ref={headerRef}>
                <div className="home-head-left">
                    <button
                        type="button"
                        className="mobile-icon-btn"
                        aria-label={t('打开菜单', 'Open menu')}
                        onClick={openDrawer}
                    >
                        <Menu size={22} strokeWidth={2.1} aria-hidden />
                    </button>
                    <div>
                        <h1 className="home-title">{t('最近学习', 'Recently played')}</h1>
                        {items !== null && items.length > 0 && (
                            <div className="home-sub">
                                {t(`${items.length} 条播放记录`, `${items.length} items`)}
                            </div>
                        )}
                    </div>
                </div>
            </header>

            <div className="home-scroll" ref={scrollRef} aria-busy={refreshing}>
                <div className="home-scroll-inner" ref={contentRef}>
                    <div className="home-pull-shelf" ref={indicatorRef} aria-hidden="true">
                        <BrandStar pose={refreshing ? 'refresh' : 'idle'} size={224} />
                    </div>

                    {error !== null && (
                        <div className="state">
                            <BrandStar pose="error" />
                            <div className="state-title">{t('加载失败', 'Failed to load')}</div>
                            <div className="state-text">{error}</div>
                            <button
                                type="button"
                                className="retry-btn"
                                onClick={handleRetry}
                            >
                                {t('重试', 'Retry')}
                            </button>
                        </div>
                    )}

                    {error === null && isInitialLoading && items === null && (
                        <div className="list">
                            {Array.from({ length: 4 }, (_, index) => (
                                <div className="skeleton" key={index}>
                                    <div className="sk-media" />
                                    <div className="sk-line" />
                                    <div className="sk-line short" />
                                </div>
                            ))}
                        </div>
                    )}

                    {error === null && !isInitialLoading && items !== null && items.length === 0 && (
                        <div className="state">
                            <BrandStar pose="blink" />
                            <div className="state-title">{t('还没有播放记录', 'No recent plays yet')}</div>
                            <div className="state-text">
                                {t(
                                    '先在电脑上的 DashPlayer 里打开一个视频，手机上就能接着看。',
                                    'Open a video in DashPlayer on your computer first, then it will show up here.',
                                )}
                            </div>
                        </div>
                    )}

                    {error === null && items !== null && items.length > 0 && (
                        <div className="list">
                            {items.map((item, index) => (
                                <RecentCard key={item.id} item={item} latest={index === 0} />
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default RecentPage;
