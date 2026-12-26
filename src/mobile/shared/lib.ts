import { getNativeBridge } from './nativeBridge';

/** 手机页偏好存储键；按浏览器 origin 隔离，换端口后需要重新设置。 */
export const PREF_KEYS = {
    showEnglish: 'dashplayer.mobile.showEnglish',
    showTranslation: 'dashplayer.mobile.showTranslation',
    speed: 'dashplayer.mobile.speed',
    speedSource: 'dashplayer.mobile.speedSource',
} as const;

/** 播放页 hash；列表页是 `#/`。 */
const WATCH_HASH = /^#\/watch\/[^/]+$/;

/**
 * 在播放页前面压一条列表页历史，让浏览器返回 / 右滑能回到主页。
 *
 * 直接打开、刷新时当前这条历史就是播放页，返回键没有主页可回。做法是把
 * 当前历史改写成列表页，再把播放页压回去：返回一次落在「最近播放」，
 * 而不是退出页面或原地不动。
 */
export const seedListHistory = (): void => {
    const hash = window.location.hash;
    if (!WATCH_HASH.test(hash)) {
        return;
    }
    try {
        window.history.replaceState({ idx: 0 }, '', '#/');
        window.history.pushState({ idx: 1 }, '', hash);
    } catch {
        // 浏览器拒绝改写历史时保持直开，不影响播放。
    }
};

/**
 * 页面重新活过来时补历史。
 *
 * 浏览器恢复会话会把标签页历史清空，而且常常不重新执行脚本，这时
 * `navigation.canGoBack` 为 false，需要重新补一次；普通切后台回来
 * canGoBack 仍是 true，跳过，免得每次切回来都多压两条历史。
 *
 * 没有 Navigation API 的浏览器不做这件事：宁可漏补，也不要重复压历史。
 */
export const ensureListHistory = (): void => {
    const navigation = (window as Window & { navigation?: { canGoBack: boolean } }).navigation;
    if (navigation === undefined || navigation.canGoBack) {
        return;
    }
    seedListHistory();
};

/** 手机页语言偏好：跟随系统、强制中文或强制英文。 */
export type MobileLanguage = 'auto' | 'zh' | 'en';

/** 手机页语言偏好存储键。 */
const LANGUAGE_STORAGE_KEY = 'dashplayer.mobile.language';

/** 语言变更订阅集合。 */
const languageListeners = new Set<() => void>();

/**
 * 读取当前保存的手机页语言偏好。
 *
 * @returns 语言偏好（`auto` | `zh` | `en`）。
 */
export const readLanguage = (): MobileLanguage => {
    try {
        const raw = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
        if (raw === 'zh' || raw === 'en' || raw === 'auto') {
            return raw;
        }
    } catch {
        // 隐私模式下 localStorage 不可用时回退跟随系统。
    }
    return 'auto';
};

/**
 * 保存手机页语言偏好并通知所有订阅者立即刷新界面文案。
 *
 * @param lang 目标语言偏好。
 */
export const saveLanguage = (lang: MobileLanguage): void => {
    try {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
    } catch {
        // 忽略隐私模式写入失败。
    }
    languageListeners.forEach((listener) => listener());
};

/**
 * 订阅语言偏好变更事件。
 *
 * @param listener 变更回调。
 * @returns 取消订阅函数。
 */
export const subscribeLanguage = (listener: () => void): (() => void) => {
    languageListeners.add(listener);
    return () => {
        languageListeners.delete(listener);
    };
};

/**
 * 解析当前生效的展示语言是否为中文。
 *
 * @returns 中文环境返回 true，英文环境返回 false。
 */
export const isChineseLanguage = (): boolean => {
    const pref = readLanguage();
    if (pref === 'zh') {
        return true;
    }
    if (pref === 'en') {
        return false;
    }
    const language = (navigator.language || '').toLowerCase();
    return language.startsWith('zh');
};

/**
 * 按当前语言偏好（或系统语言）选择中英文文案。
 *
 * @param zh 中文文案。
 * @param en 英文文案。
 * @returns 当前语言下的文案。
 */
export const t = (zh: string, en: string): string => {
    return isChineseLanguage() ? zh : en;
};

/**
 * 读取布尔偏好。
 *
 * @param key localStorage 键。
 * @param fallback 没有存过时的默认值。
 * @returns 偏好值。
 */
export const loadBoolPref = (key: string, fallback: boolean): boolean => {
    try {
        const value = localStorage.getItem(key);
        if (value === null) {
            return fallback;
        }
        return value === '1';
    } catch {
        return fallback;
    }
};

/**
 * 只恢复相同预设下手动调整的固定倍速。未调整过时沿用共享预设。
 */
export const loadSpeedPref = (presetId: string, presetRate: number): number => {
    const raw = localStorage.getItem(PREF_KEYS.speed);
    if (raw === null) return presetRate;
    const key = localStorage.getItem(PREF_KEYS.speedSource);
    if (key !== `${presetId}:${presetRate}`) return presetRate;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0.25 || value > 4) {
        throw new Error(t('保存的倍速超出范围', 'Saved speed is out of range'));
    }
    return value;
};

/**
 * 写入偏好；localStorage 不可用时静默跳过。
 *
 * @param key 键。
 * @param value 值。
 */
export const savePref = (key: string, value: string): void => {
    try {
        localStorage.setItem(key, value);
    } catch {
        // 隐私模式或存储被禁用时只影响下次打开，不影响当前播放。
    }
};

/**
 * 补零到两位。
 *
 * @param value 数字。
 * @returns 两位字符串。
 */
const pad2 = (value: number): string => (value < 10 ? `0${value}` : String(value));

/**
 * 把秒数格式化为 m:ss 或 h:mm:ss。
 *
 * @param seconds 秒数。
 * @returns 时间文本。
 */
export const formatClock = (seconds: number): string => {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = total % 60;
    if (hours > 0) {
        return `${hours}:${pad2(minutes)}:${pad2(rest)}`;
    }
    return `${minutes}:${pad2(rest)}`;
};

/**
 * 格式化一天内的时间。
 *
 * @param date 日期。
 * @returns HH:mm。
 */
const formatDayTime = (date: Date): string => `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;

/**
 * 把 ISO 时间转成「刚刚 / 今天 / 昨天 / N 天前」。
 *
 * @param iso ISO 8601 时间。
 * @returns 相对时间文案。
 */
export const formatRelative = (iso: string): string => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
        return '';
    }
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    if (diff < 60 * 1000) {
        return t('刚刚', 'just now');
    }
    if (diff < 60 * 60 * 1000) {
        const minutes = Math.floor(diff / (60 * 1000));
        return t(`${minutes} 分钟前`, `${minutes} min ago`);
    }
    if (date.toDateString() === now.toDateString()) {
        return t(`今天 ${formatDayTime(date)}`, `Today ${formatDayTime(date)}`);
    }
    const yesterday = new Date(now.getTime());
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) {
        return t(`昨天 ${formatDayTime(date)}`, `Yesterday ${formatDayTime(date)}`);
    }
    if (diff < 7 * 24 * 60 * 60 * 1000) {
        const days = Math.floor(diff / (24 * 60 * 60 * 1000));
        return t(`${days} 天前`, `${days}d ago`);
    }
    return t(
        `${date.getMonth() + 1} 月 ${date.getDate()} 日`,
        date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    );
};

/** 字幕行里的一个片段：普通文本或可点击单词。 */
export interface SubtitleToken {
    type: 'text' | 'word';
    value: string;
    /** 在原句中的起始位置，区分同一句中多次出现的单词。 */
    start: number;
}

/**
 * 把英文句子拆成可点击的单词和普通文本。
 *
 * @param text 句子原文。
 * @returns 片段数组。
 */
export const tokenizeSubtitle = (text: string): SubtitleToken[] => {
    const pattern = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;
    const tokens: SubtitleToken[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
        if (match.index > lastIndex) {
            tokens.push({ type: 'text', start: lastIndex, value: text.slice(lastIndex, match.index) });
        }
        tokens.push({ type: 'word', start: match.index, value: match[0] });
        lastIndex = match.index + match[0].length;
    }
    if (lastIndex < text.length) {
        tokens.push({ type: 'text', start: lastIndex, value: text.slice(lastIndex) });
    }
    return tokens;
};

/**
 * 安卓应用使用系统轻触反馈，浏览器仅在支持振动时触发短振。
 */
export const tapFeedback = (): void => {
    const bridge = getNativeBridge();
    if (bridge?.tapFeedback) {
        bridge.tapFeedback();
        return;
    }
    if (typeof navigator.vibrate === 'function') {
        try {
            navigator.vibrate(8);
        } catch {
            // 部分浏览器在无用户手势时会拒绝，忽略即可。
        }
    }
};
