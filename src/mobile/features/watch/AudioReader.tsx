import React from 'react';
import { ArrowLeft, AudioLines, SlidersHorizontal } from 'lucide-react';
import type { MobileSubtitleLine, MobileWatchDetail } from '@/common/contracts/mobile-web';
import { t, tokenizeSubtitle } from '../../shared/lib';
import VideoBar from './VideoBar';
import '../../styles/audio-reader.css';

/** 阅读页只管理阅读位置与手势，媒体状态由原播放器提供。 */
interface AudioReaderProps {
    detail: MobileWatchDetail;
    /** 没有可显示的字幕时在正文位置显示的提示。 */
    emptySubtitleHint: string;
    /** 在工具栏原有提示位置展示生成进度，不挤动正文。 */
    transcriptionBadge: string | null;
    currentIndex: number;
    translations: ReadonlyMap<string, string>;
    requestTranslationWindow: (index: number, readingEnd?: number) => void;
    showEnglish: boolean;
    showTranslation: boolean;
    paused: boolean;
    position: number;
    duration: number;
    onBack: () => void;
    onSettings: () => void;
    onPlay: () => void;
    onSeek: (seconds: number) => void;
    onSentence: (index: number) => void;
    onDismissDictionary: () => void;
    onWord: (word: string, start: number, index: number) => void;
}

/** 根据停顿与句末标点分段，保留每条字幕原有的跳转下标。 */
function paragraphs(lines: MobileSubtitleLine[]) {
    const groups: number[][] = [];
    let length = 0;
    lines.forEach((line, index) => {
        const previous = lines[index - 1];
        if (!previous || line.start - previous.end >= 1.5 || length >= 540
            || (length >= 240 && /[.!?。！？]["'”’]?$/u.test(previous.en.trim()))) {
            groups.push([]);
            length = 0;
        }
        groups[groups.length - 1].push(index);
        length += line.en.length;
    });
    return groups;
}

/** 在同一英文段落中按换行后的文字片段测距，覆盖行间和句间空白。 */
function nearestSentence(paragraph: HTMLElement, x: number, y: number): number {
    let nearest = -1;
    let distance = Infinity;
    for (const sentence of paragraph.querySelectorAll<HTMLElement>('[data-line]')) {
        for (const rect of sentence.getClientRects()) {
            const dx = Math.max(rect.left - x, x - rect.right, 0);
            const dy = Math.max(rect.top - y, y - rect.bottom, 0);
            const score = dx * dx + dy * dy;
            if (score < distance) {
                distance = score;
                nearest = Number(sentence.dataset.line);
            }
        }
    }
    return nearest;
}

/** 译文异步更新时复用英文节点，保留用户正在触摸的单词。 */
const Original = React.memo(function Original({ group, lines }: { group: number[]; lines: MobileSubtitleLine[] }) {
    return (
        <p lang="en">
            {group.map(index => (
                <React.Fragment key={index}>
                    {index !== group[0] && ' '}
                    <span data-line={index}>
                        {tokenizeSubtitle(lines[index].en).map((token, i) =>
                            token.type === 'word' ? <span key={i} data-word={token.start}>{token.value}</span> : token.value)}
                    </span>
                </React.Fragment>
            ))}
        </p>
    );
});

/** 相邻译文缺少分隔标点时留空，不改原文，也不强制换行。 */
function needsGap(before: string | undefined, after: string | undefined): boolean {
    if (!before || !after) return false;
    return !/[。！？、，；：…—,.!?;:]["'”’」』）)]*$/u.test(before)
        && !/^[。！？、，；：…—,.!?;:]/u.test(after);
}

/** 译文按段连续排版，异步翻译按每个句间空隙最多一字预留宽度。 */
function Translation({ group, lines, translations }: {
    group: number[];
    lines: MobileSubtitleLine[];
    translations: ReadonlyMap<string, string>;
}) {
    const texts = group.map(i => (lines[i].zh || translations.get(lines[i].en))?.trim());
    const available = texts.some(Boolean);
    const pending = group.some(i => !lines[i].zh && lines[i].en.trim() && !translations.has(lines[i].en));
    const reserve = group.some(i => !lines[i].zh)
        ? group.reduce((sum, i) => sum + (lines[i].zh.length || Math.ceil(lines[i].en.length * 0.46)), group.length - 1)
        : 0;
    return (
        <div className="reader-zh" lang="zh">
            {reserve > 0 && <span className="reader-space" aria-hidden>{'字'.repeat(reserve)}</span>}
            <p>
                {!available && (pending ? t('翻译中…', 'Translating…') : t('暂无译文', 'Translation unavailable'))}
                {available && group.map((index, i) => (
                    <React.Fragment key={index}>
                        {needsGap(texts[i - 1], texts[i]) && <span className="reader-gap"> </span>}
                        <span data-line={index}>
                            {texts[i] === undefined ? '…' : texts[i] || t('（暂无译文）', ' (Unavailable) ')}
                        </span>
                    </React.Fragment>
                ))}
            </p>
        </div>
    );
}

/** 没有字幕时保留文章标题并显示提示。字幕到达后按段显示双语，停留后仅补译可见段落。 */
const Article = React.memo(function Article({
    detail, emptySubtitleHint, translations, showTranslation, showEnglish, requestTranslationWindow,
}: Pick<AudioReaderProps, 'detail' | 'emptySubtitleHint' | 'translations' | 'showTranslation' | 'showEnglish' | 'requestTranslationWindow'>) {
    const article = React.useRef<HTMLElement>(null);
    const lines = detail.subtitles;
    const groups = React.useMemo(() => paragraphs(lines), [lines]);
    React.useEffect(() => {
        const root = article.current;
        const viewport = root?.parentElement;
        if (!root || !viewport || !showTranslation) return;
        const visible = new Set<number>();
        let timer: number | undefined;
        /** 即使仍在同一长段内滑动，也要等最后一次滚动结束后才补译。 */
        const schedule = () => {
            window.clearTimeout(timer);
            timer = window.setTimeout(() => {
                if (!visible.size) return;
                const first = groups[Math.min(...visible)][0];
                const last = groups[Math.max(...visible)];
                const end = last[last.length - 1] + 1;
                // 翻译接口每次最多接收五十条字幕。
                for (let start = first; start < end; start += 50) {
                    requestTranslationWindow(start, Math.min(start + 50, end));
                }
            }, 450);
        };
        const observer = new IntersectionObserver(entries => {
            for (const entry of entries) {
                const index = Number((entry.target as HTMLElement).dataset.group);
                if (entry.isIntersecting) visible.add(index);
                else visible.delete(index);
            }
            schedule();
        }, { root: viewport });
        viewport.addEventListener('scroll', schedule, { passive: true });
        root.querySelectorAll('[data-group]').forEach(node => observer.observe(node));
        return () => {
            viewport.removeEventListener('scroll', schedule);
            observer.disconnect();
            window.clearTimeout(timer);
        };
    }, [groups, showTranslation, requestTranslationWindow]);
    return (
        <article ref={article}>
            <header><AudioLines size={22} aria-hidden />{t('播客', 'Podcast')}</header>
            <h1>{detail.title}</h1>
            {!lines.length ? (
                <p className="state-text" role="status">{emptySubtitleHint}</p>
            ) : !showEnglish && !showTranslation && (
                <p className="state-text">{t('请在播放设置中开启英文或翻译', 'Enable English or translations in playback settings')}</p>
            )}
            {(showEnglish || showTranslation) && groups.map((group, i) => (
                <div key={group[0]} className="reader-pair" data-group={i}>
                    {showEnglish && <Original group={group} lines={lines} />}
                    {showTranslation && <Translation group={group} lines={lines} translations={translations} />}
                </div>
            ))}
        </article>
    );
});

/** 双击原文跳播，译文只用于阅读和滚动。生成进度复用工具栏的提示区域。 */
export default function AudioReader({
    detail, emptySubtitleHint, transcriptionBadge, currentIndex, translations, requestTranslationWindow, showEnglish, showTranslation,
    paused, position, duration,
    onBack, onSettings, onPlay, onSeek, onSentence, onWord, onDismissDictionary,
}: AudioReaderProps) {
    const page = React.useRef<HTMLDivElement>(null);
    const [controls, setControls] = React.useState(true);
    const [interacting, setInteracting] = React.useState(false);
    const press = React.useRef<{ id: number; x: number; y: number; index: number; twice: boolean; timer?: number } | null>(null);
    const tap = React.useRef<{ index: number; x: number; y: number; time: number; timer: number } | null>(null);
    const lastScroll = React.useRef(-Infinity);
    const restored = React.useRef(false);

    React.useLayoutEffect(() => {
        const active = page.current?.querySelectorAll<HTMLElement>(`[data-line="${currentIndex}"]`);
        if (!active?.length) return;
        active.forEach(node => node.setAttribute('aria-current', 'true'));
        if (!restored.current) {
            restored.current = true;
            if (currentIndex > 0) active[0].scrollIntoView({ block: 'nearest' });
        }
        return () => active.forEach(node => node.removeAttribute('aria-current'));
    }, [currentIndex, detail, showEnglish, showTranslation, translations]);

    React.useEffect(() => {
        if (!controls || paused || interacting) return;
        const timer = window.setTimeout(() => setControls(false), 3000);
        return () => window.clearTimeout(timer);
    }, [controls, paused, interacting]);

    /** 清理尚未确认的点按，防止松手后触发第二种操作。 */
    const cancel = React.useCallback(() => {
        window.clearTimeout(press.current?.timer);
        window.clearTimeout(tap.current?.timer);
        press.current = null;
        tap.current = null;
    }, []);
    React.useEffect(() => cancel, [cancel]);

    /** 同段双击跨过句界时，按两次落点的中心校正。快速连点放宽容差，滑动和长按仍可取消。 */
    const down = (e: React.PointerEvent<HTMLDivElement>) => {
        const target = e.target as HTMLElement;
        if (target.closest('.reader-zh') || !e.isPrimary || e.button !== 0 || performance.now() - lastScroll.current < 140) {
            cancel();
            return;
        }
        const word = target.closest<HTMLElement>('[data-word]');
        const paragraph = target.closest<HTMLElement>('p[lang="en"]');
        const line = target.closest<HTMLElement>('[data-line]');
        const { clientX: x, clientY: y } = e;
        let index = paragraph ? (line ? Number(line.dataset.line) : nearestSentence(paragraph, x, y)) : -1;
        const first = tap.current;
        let twice = index >= 0 && first?.index === index;
        if (!twice && first && first.index >= 0 && paragraph) {
            const interval = performance.now() - first.time;
            const radius = interval <= 180 ? 26 : 16;
            if (Math.hypot(x - first.x, y - first.y) <= radius
                && paragraph.querySelector(`[data-line="${first.index}"]`)) {
                const candidate = nearestSentence(paragraph, (x + first.x) / 2, (y + first.y) / 2);
                if (candidate === first.index || candidate === index) {
                    index = candidate;
                    twice = true;
                }
            }
        }
        cancel();
        press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, index, twice };
        if (word || twice) {
            press.current.timer = window.setTimeout(() => {
                cancel();
                setControls(false);
                if (word?.textContent && line) onWord(word.textContent, Number(word.dataset.word), Number(line.dataset.line));
            }, 480);
        }
    };

    /** 短按收起词卡，长按查词已清除按下记录。延后确认单击，避免双击播放时先闪出工具栏。 */
    const up = (e: React.PointerEvent<HTMLDivElement>) => {
        const start = press.current;
        if (!start || start.id !== e.pointerId) return;
        const { index, twice } = start;
        cancel();
        if (twice) {
            setControls(false);
            onSentence(index);
            return;
        }
        onDismissDictionary();
        tap.current = { index, x: start.x, y: start.y, time: performance.now(), timer: window.setTimeout(() => {
            tap.current = null;
            setControls(value => !value);
        }, 320) };
    };

    return (
        <section className="audio-reader" aria-label={t('播客', 'Podcast')}>
            <div className="reader-page" ref={page}
                onContextMenu={e => e.preventDefault()}
                onPointerDown={down}
                onPointerMove={e => {
                    const start = press.current;
                    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel();
                }}
                onPointerCancel={cancel}
                onPointerUp={up}
                onScroll={() => {
                    lastScroll.current = performance.now();
                    cancel();
                }}
            >
                <Article detail={detail} emptySubtitleHint={emptySubtitleHint} translations={translations} requestTranslationWindow={requestTranslationWindow}
                    showEnglish={showEnglish} showTranslation={showTranslation} />
            </div>
            <div className="reader-progress" style={{ transform: `scaleX(${duration > 0 ? position / duration : 0})` }} />
            <div className="reader-tools" data-visible={controls}
                onPointerDownCapture={() => setInteracting(true)}
                onPointerUp={() => setInteracting(false)}
                onPointerCancel={() => setInteracting(false)}>
                <nav>
                    <button onClick={onBack} aria-label={t('返回', 'Back')}><ArrowLeft size={21} /></button>
                    <span>{transcriptionBadge
                        ? t(`字幕 · ${transcriptionBadge}`, `Subtitles · ${transcriptionBadge}`)
                        : detail.subtitles.length
                            ? t('双击句子播放 · 长按单词查词', 'Double-tap to play · Hold a word to look up')
                            : t('播客模式', 'Podcast mode')}</span>
                    <button onClick={onSettings} aria-label={t('播放设置', 'Playback settings')}><SlidersHorizontal size={20} /></button>
                </nav>
                <VideoBar paused={paused} position={position} duration={duration} disabled={false} forceVisible
                    onTogglePlay={onPlay} onSeek={onSeek}
                    onLocate={() => page.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' })} />
            </div>
        </section>
    );
}
