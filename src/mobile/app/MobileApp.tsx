import React from 'react';
import { HashRouter, Route, Routes, useLocation } from 'react-router-dom';
import RecentPage from '../features/recent/RecentPage';
import WatchPage from '../features/watch/WatchPage';
import DownloadPage from '../features/download/DownloadPage';
import VocabularyWanderPage from '../features/wander/VocabularyWanderPage';
import VocabularyListPage from '../features/vocabulary/VocabularyListPage';
import { MobileDrawerProvider } from '../shared/DrawerContext';
import { readLanguage, subscribeLanguage } from '../shared/lib';
import MobileDrawer from '../shared/MobileDrawer';
import { setPageChrome } from '../shared/theme';

/**
 * 按当前路由切换顶部媒体栏配色。
 *
 * 播放页的视频、圆钮和状态栏都压在黑底上，列表页跟主题；用 layout effect
 * 让属性在首帧前就位，免得一瞬奶油色再变黑。
 */
const PageChrome = () => {
    const { pathname } = useLocation();
    React.useLayoutEffect(() => {
        const isDarkStage = pathname.startsWith('/watch/') || pathname.startsWith('/wander');
        setPageChrome(isDarkStage ? 'watch' : 'list');
    }, [pathname]);
    return null;
};

/**
 * 手机版应用根容器与路由。
 *
 * 统一挂载全局侧边导航抽屉，各一级页面通过 `useMobileDrawer` 打开菜单，避免每页重复维护抽屉状态。
 */
const MobileApp = () => {
    const [drawerOpen, setDrawerOpen] = React.useState(false);
    const [lang, setLang] = React.useState(() => readLanguage());

    React.useEffect(() => {
        return subscribeLanguage(() => {
            setLang(readLanguage());
        });
    }, []);

    const drawerValue = React.useMemo(() => ({
        openDrawer: () => setDrawerOpen(true),
        closeDrawer: () => setDrawerOpen(false),
    }), []);

    React.useEffect(() => {
        // 手机页不需要选中文字：长按主字幕区只用来开设置，避免弹出系统全选/复制菜单；
        // 输入框内保持可选择与粘贴。
        const preventSelection = (event: Event): void => {
            const target = event.target as HTMLElement | null;
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
                return;
            }
            event.preventDefault();
        };
        document.addEventListener('selectstart', preventSelection);
        document.addEventListener('contextmenu', preventSelection);
        return () => {
            document.removeEventListener('selectstart', preventSelection);
            document.removeEventListener('contextmenu', preventSelection);
        };
    }, []);

    return (
        <HashRouter>
            <MobileDrawerProvider value={drawerValue}>
                <PageChrome />
                <div className="mobile-lang-root" data-lang={lang}>
                    <Routes>
                        <Route path="/" element={<RecentPage />} />
                        <Route path="/download" element={<DownloadPage />} />
                        <Route path="/wander" element={<VocabularyWanderPage />} />
                        <Route path="/wander/:word" element={<VocabularyWanderPage />} />
                        <Route path="/vocabulary" element={<VocabularyListPage />} />
                        <Route path="/watch/:id" element={<WatchPage />} />
                        <Route path="*" element={<RecentPage />} />
                    </Routes>
                    <MobileDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
                </div>
            </MobileDrawerProvider>
        </HashRouter>
    );
};

export default MobileApp;
