import React from 'react';
import type { MobileSubtitleLine } from '@/common/contracts/mobile-web';
import { t, tokenizeSubtitle } from '../../shared/lib';

/** 主字幕内容、显示选项和短按操作。 */
interface MainSubtitleProps {
    /** 当前播放句；没有字幕时为 null。 */
    line: MobileSubtitleLine | null;
    /** 当前句译文；没有时为空字符串。 */
    translation: string;
    /** 是否显示英文。 */
    showEnglish: boolean;
    /** 是否显示译文。 */
    showTranslation: boolean;
    /** 点击单词查词。 */
    onWord: (word: string, start: number) => void;
    /** 短按单词以外的区域收起词卡。 */
    onDismissDictionary: () => void;
}

/** 按住达到此时长后忽略抬手产生的点击，单位为毫秒。 */
const LONG_PRESS_MS = 550;

/**
 * 主字幕自适应字阶档位（从大到小排列）：
 * - 平板/宽屏（容器宽度 >= 560px）从 22px 起步，舒展清晰；
 * - 手机竖屏（容器宽度 < 560px）从 18.5px 起步，避免窄屏下字号过大显撑。
 */
const WIDE_FONT_TIERS: ReadonlyArray<{ en: number; zh: number; enLine: number; zhLine: number }> = [
    { en: 22, zh: 15, enLine: 1.36, zhLine: 1.42 },
    { en: 20, zh: 14.5, enLine: 1.35, zhLine: 1.4 },
    { en: 18.5, zh: 14, enLine: 1.34, zhLine: 1.38 },
    { en: 17, zh: 13.5, enLine: 1.32, zhLine: 1.36 },
    { en: 15.5, zh: 13, enLine: 1.28, zhLine: 1.34 },
    { en: 14, zh: 12.5, enLine: 1.25, zhLine: 1.3 },
];

const COMPACT_FONT_TIERS: ReadonlyArray<{ en: number; zh: number; enLine: number; zhLine: number }> = [
    { en: 18.5, zh: 13.5, enLine: 1.36, zhLine: 1.4 },
    { en: 17, zh: 13, enLine: 1.34, zhLine: 1.38 },
    { en: 15.5, zh: 12.5, enLine: 1.3, zhLine: 1.34 },
    { en: 14, zh: 12, enLine: 1.26, zhLine: 1.3 },
];

/**
 * 居中显示当前句和译文。短按英文单词查词，长按文字或空白均不执行操作。
 */
const MainSubtitle = React.memo(({
    line,
    translation,
    showEnglish,
    showTranslation,
    onWord,
    onDismissDictionary,
}: MainSubtitleProps) => {
    const tokens = React.useMemo(() => (line ? tokenizeSubtitle(line.en) : []), [line]);
    const english = showEnglish && line ? line.en : '';
    const translated = showTranslation ? translation : '';

    const containerRef = React.useRef<HTMLDivElement>(null);
    const enRef = React.useRef<HTMLDivElement>(null);
    const zhRef = React.useRef<HTMLDivElement>(null);
    const [resizeTick, setResizeTick] = React.useState(0);

    // 监听容器尺寸变化（横竖屏旋转、折叠屏展开/合上），触发重新测量最优字号。
    React.useEffect(() => {
        const el = containerRef.current;
        if (!el) {
            return;
        }
        const observer = new ResizeObserver(() => {
            setResizeTick((prev) => prev + 1);
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    // 绘制前同步测量真实容器溢出情况，从当前屏宽对应最大字号往下探测直至整句完整呈现。
    React.useLayoutEffect(() => {
        const container = containerRef.current;
        if (!container) {
            return;
        }
        const enEl = enRef.current;
        const zhEl = zhRef.current;
        if (!enEl && !zhEl) {
            return;
        }
        const tiers = container.clientWidth >= 560 ? WIDE_FONT_TIERS : COMPACT_FONT_TIERS;
        for (let i = 0; i < tiers.length; i += 1) {
            const tier = tiers[i];
            if (enEl) {
                enEl.style.fontSize = `${tier.en}px`;
                enEl.style.lineHeight = String(tier.enLine);
            }
            if (zhEl) {
                zhEl.style.fontSize = `${tier.zh}px`;
                zhEl.style.lineHeight = String(tier.zhLine);
            }
            if (container.scrollHeight <= container.clientHeight + 1) {
                break;
            }
        }
    }, [english, translated, resizeTick]);

    const pressStartRef = React.useRef<number | null>(null);
    const suppressClickRef = React.useRef(false);

    /** 记录主指针按下的时间，新手势不受上一次长按影响。 */
    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
        if (event.isPrimary) {
            pressStartRef.current = event.timeStamp;
            suppressClickRef.current = false;
        }
    };

    /** 根据抬手时间判断长按，滚动时由浏览器取消指针事件。 */
    const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>): void => {
        if (event.isPrimary && pressStartRef.current !== null) {
            suppressClickRef.current = event.timeStamp - pressStartRef.current >= LONG_PRESS_MS;
            pressStartRef.current = null;
        }
    };

    /** 拦截长按合成的点击，保留键盘激活；短按非单词区域时才收起词卡。 */
    const handleClickCapture = (event: React.MouseEvent<HTMLDivElement>): void => {
        if (event.detail > 0 && suppressClickRef.current) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (event.target instanceof Element && !event.target.closest('.word')) {
            onDismissDictionary();
        }
    };

    return (
        <div
            ref={containerRef}
            className="main-sub"
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onClickCapture={handleClickCapture}
            onContextMenu={(event) => event.preventDefault()}
        >
            {!line ? (
                <div className="main-sub-empty">
                    {t('播放视频即可同步当前句字幕', 'Play video to sync subtitles')}
                </div>
            ) : (
                <>
                    {english !== '' && (
                        <div ref={enRef} className="main-sub-en">
                            {tokens.map((token, tokenIndex) => (
                                token.type === 'word' ? (
                                    <button
                                        // 字幕内容在一次播放里不变，用下标做 key 即可。
                                        key={tokenIndex}
                                        type="button"
                                        className="word"
                                        onClick={() => onWord(token.value, token.start)}
                                    >
                                        {token.value}
                                    </button>
                                ) : (
                                    <React.Fragment key={tokenIndex}>{token.value}</React.Fragment>
                                )
                            ))}
                        </div>
                    )}
                    {translated !== '' && <div ref={zhRef} className="main-sub-zh">{translated}</div>}
                </>
            )}
        </div>
    );
});

MainSubtitle.displayName = 'MainSubtitle';

export default MainSubtitle;
