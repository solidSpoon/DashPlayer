import { getNativeBridge } from './nativeBridge';

/** 手机页主题。 */
export type AppTheme = 'light' | 'dark';

/** localStorage 主题键；index.html 里的首屏脚本也硬编码了这个值，必须保持一致。 */
export const THEME_STORAGE_KEY = 'dashplayer.mobile.theme';

/** 浏览器地址栏 / 状态栏颜色。 */
const THEME_COLORS: Record<AppTheme, string> = {
    light: '#f7f6f2',
    dark: '#111216',
};

/** 播放页顶端的媒体栏颜色：黑色，视频和圆钮都压在它下面。 */
export const WATCH_CHROME_COLOR = '#000000';

/**
 * 读取已保存的主题；没存过时保持当前的深色默认。
 *
 * @returns 主题。
 */
export const readTheme = (): AppTheme => {
    try {
        return localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
    } catch {
        return 'dark';
    }
};

/**
 * 同步网页顶栏底色与安卓状态栏图标，只有黑色视频舞台强制使用白色图标。
 *
 * 视频模式顶端是黑色媒体栏（见 mobile.css 里 html[data-page='watch'] 那几条），
 * 状态栏就该跟着变黑，否则浅色主题下会是一条奶油色的栏压在黑视频上面。
 *
 * @param theme 主题。
 */
const syncChromeColor = (theme: AppTheme): void => {
    const onWatch = document.documentElement.dataset.page === 'watch';
    const nextColor = onWatch ? WATCH_CHROME_COLOR : THEME_COLORS[theme];
    getNativeBridge()?.setLightStatusBar?.(!onWatch && theme === 'light');
    const existing = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (existing && existing.content === nextColor) {
        return;
    }
    // 部分移动/平板浏览器（如 iPadOS Safari 与部分 Chromium）仅改写 meta.content 不会立即重绘顶栏，
    // 重新插入 meta[name="theme-color"] 可稳定触发标题栏/状态栏变色。
    if (existing) {
        existing.remove();
    }
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = nextColor;
    document.head.appendChild(meta);
};

/**
 * 把主题应用到根节点和浏览器状态栏。
 *
 * @param theme 主题。
 */
export const applyTheme = (theme: AppTheme): void => {
    document.documentElement.dataset.theme = theme;
    syncChromeColor(theme);
};

/**
 * 切换页面配色。视频舞台使用黑底，播客和列表使用当前主题的背景。
 *
 * @param page 页面标识。
 */
export const setPageChrome = (page: 'list' | 'watch' | 'reader'): void => {
    document.documentElement.dataset.page = page;
    syncChromeColor(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
};

/**
 * 保存主题偏好。
 *
 * @param theme 主题。
 */
export const saveTheme = (theme: AppTheme): void => {
    try {
        localStorage.setItem(THEME_STORAGE_KEY, theme);
        window.dispatchEvent(new Event('dash-theme-change'));
    } catch {
        // 隐私模式下只影响下次打开，不影响当前页面。
    }
};

/** 订阅同一页面其他入口保存的外观偏好，返回取消订阅函数。 */
export const subscribeTheme = (notify: () => void): (() => void) => {
    window.addEventListener('dash-theme-change', notify);
    return () => window.removeEventListener('dash-theme-change', notify);
};
