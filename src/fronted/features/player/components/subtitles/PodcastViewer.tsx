import { useLayoutEffect, useRef, useState } from 'react';
import type { Sentence } from '@/common/types/SentenceC';
import { useReducedMotion } from 'framer-motion';
import { cn } from '@/fronted/lib/utils';
import { usePlayer } from '../../playerStore';
import { playerActions } from '../PlayerActions';
import { usePlayerUi } from '../../playerUiStore';
import TranslatableLineWrapper from './TranslatableLineWrapper';
import PodcastControlBar from './PodcastControlBar';
import StrUtil from '@/common/utils/str-util';
import useTranslation from '../../translationStore';

const radius = 8;
// 位移与可见高度共用单调曲线，避免长句切换时越过相邻字幕。
const spring = 'linear(0, .13, .38, .62, .79, .9, .965, .995, .998, .999, 1)';

/** 记录上次定位，区分连续播放、主动切句和拖动预览。 */
interface FocusPosition {
    index: number;
    file: string | undefined;
    seek: ReturnType<typeof usePlayer.getState>['seekTime'];
    preview: boolean;
}

/** 以原文中心为锚点排布可见句子。译文增高只向下推后续句，整句超高时允许内部滚动。 */
function usePodcastMotion({ index, file, seek, preview }: FocusPosition, sentences: Sentence[]) {
    const stage = useRef<HTMLDivElement>(null);
    const previous = useRef<FocusPosition | null>(null);
    const reduced = useReducedMotion();

    useLayoutEffect(() => {
        const viewport = stage.current;
        const last = previous.current;
        previous.current = { index, file, seek, preview };
        if (!viewport || index < 0) return;

        const rows = Array.from(viewport.children) as HTMLElement[];
        const focus = Math.min(index, radius);
        const active = rows[focus];
        const originals = rows.map((row) => row.firstElementChild as HTMLElement);
        const translation = active.children[1] as HTMLElement;
        const english = originals[focus];
        const distance = last && last.index >= 0 && last.file === file ? Math.abs(index - last.index) : 0;
        const animate = !reduced && !preview && !last?.preview;
        const step = animate && distance === 1 && last && last.index < sentences.length;
        const direction = last && index < last.index ? -1 : 1;
        const manual = last?.seek !== seek;
        const duration = manual ? 250 : 440;

        /** 只在切句时错峰。译文迟到或窗口变化时同步调整所有行，避免二次错峰。 */
        const position = (switching: boolean) => {
            const height = viewport.clientHeight;
            const heights = originals.map((line, i) => Math.min(
                height, line.offsetHeight + (i === focus ? translation.offsetHeight : 0)
            ));
            const gap = Math.min(32, height * 0.05);
            // 长句移动距离大，缩短错峰间隔，避免句间空隙被过度拉开。
            let stagger = 0;
            if (switching && step && height > 0) {
                const stride = (heights[focus] + heights[focus - direction]) / 2 + gap;
                stagger = Math.round(duration * Math.min(0.085, 0.48 * gap / stride));
            }
            const anchor = height * 0.46 - english.offsetHeight / 2;
            viewport.style.maskImage = heights[focus] > height * 0.7
                ? 'none'
                : 'linear-gradient(transparent, black 14%, black 86%, transparent)';
            const top = Math.max(0, Math.min(anchor, height - heights[focus] - gap));
            let y = top - heights.slice(0, focus).reduce((sum, h) => sum + h + gap, 0);
            rows.forEach((row, i) => {
                row.inert = y + heights[i] <= 0 || y >= height;
                // 新挂载的行还没有起点，首次定位若启用过渡，会从舞台顶部穿过画面。
                const hasPosition = row.style.translate !== '';
                // 沿滚动方向让前方的句子先腾出空间，回切时反转顺序。行高与位移必须同步。
                const phase = Math.max(0, Math.min(4, 1 + (i - focus) * direction));
                const timing = `${duration}ms ${spring} ${phase * stagger}ms`;
                row.style.transition = step && hasPosition
                    ? `translate ${timing}, height ${timing}`
                    : 'none';
                row.style.height = `${heights[i]}px`;
                row.style.translate = `0 ${Math.round(y)}px`;
                y += heights[i] + gap;
            });
        };

        position(true);
        const fade = animate && distance > 1
            ? viewport.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 190, easing: 'ease-out' })
            : null;
        const observer = new ResizeObserver(() => position(false));
        observer.observe(viewport);
        observer.observe(translation);
        originals.forEach((line) => observer.observe(line));
        return () => {
            observer.disconnect();
            fade?.cancel();
        };
    }, [index, file, seek, preview, reduced, sentences]);

    return stage;
}

/** 播客舞台只对正在播放的焦点句开放查词，前后句保留整句跳转，拖动预览不触发查词。 */
export default function PodcastViewer({ className }: { className?: string }) {
    const playing = usePlayer((s) => s.playing);
    const current = usePlayer((s) => s.currentSentence);
    const sentences = usePlayer((s) => s.sentences);
    const seek = usePlayer((s) => s.seekTime);
    const tender = usePlayer((s) => s.srtTender);
    const showCn = usePlayerUi((s) => s.showCn);
    const showSourceZh = usePlayerUi((s) => s.showSourceZh);
    const [previewSentence, setPreviewSentence] = useState<Sentence | null>(null);
    const preview = previewSentence !== null;
    const target = previewSentence ?? current;

    /** 仅在拖动事件中查询时间轴，同一句内拖动无需反复渲染舞台。 */
    const previewAt = (time: number | null) => {
        setPreviewSentence(time !== null && tender ? tender.getByTime(time) : null);
    };
    const translation = useTranslation((s) => target && s.translations.get(target.translationKey));
    const index = target && tender ? sentences.findIndex((s) => s.key === target.key) : -1;
    const stage = usePodcastMotion({ index, file: target?.fileHash, seek, preview }, sentences);
    const start = Math.max(0, index - radius);
    const visible = index < 0 ? [] : sentences.slice(start, index + radius + 1);

    return (
        <div className={cn(
            '@container/stage flex h-full w-full flex-col overflow-hidden select-none bg-[#f8f9fa] dark:bg-[#121316]',
            className
        )}>
            <div ref={stage} className="relative min-h-0 flex-1 overflow-hidden">
                {visible.map((sentence, i) => {
                    const distance = Math.abs(start + i - index);
                    const active = distance === 0;
                    return (
                        <div
                            key={sentence.key}
                            className={cn(
                                'absolute inset-x-0 top-0 mx-auto w-[94cqw] max-w-[1220px] text-center',
                                active ? 'z-10 max-h-full overflow-y-auto scrollbar-none' : 'overflow-hidden'
                            )}
                        >
                            <div
                                role={active ? undefined : 'button'}
                                tabIndex={active ? undefined : 0}
                                onKeyDown={(event) => {
                                    if (!active && event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) {
                                        event.preventDefault();
                                        void playerActions.gotoSentence(sentence);
                                    }
                                }}
                                onClick={() => { if (!active) void playerActions.gotoSentence(sentence); }}
                                className={cn(
                                    'motion-safe:transition-[scale,opacity,filter] duration-300 ease-out',
                                    !active && 'cursor-pointer hover:opacity-55 hover:blur-none focus-visible:opacity-55',
                                    distance === 1 && (playing ? 'scale-[.82] opacity-35' : 'scale-[.82] opacity-45'),
                                    distance > 1 && (playing ? 'scale-[.76] opacity-15 blur-[1px]' : 'scale-[.76] opacity-25')
                                )}
                            >
                                <TranslatableLineWrapper
                                    sentence={sentence}
                                    variant="plain"
                                    wordLookup={active && !preview ? 'move' : 'disabled'}
                                    wordClassName="px-0.5"
                                    className="w-full px-8 tracking-tight font-medium"
                                    coreClassName="px-0 py-1 text-[clamp(min(1em,1.25rem),3.6cqw,calc(1em+2px))] leading-[1.45] text-balance [overflow-wrap:anywhere]"
                                />
                            </div>
                            {active && (
                                <div className="flow-root mx-auto w-[90%] max-w-[960px] text-balance leading-relaxed">
                                    {showCn && translation && !StrUtil.isBlank(translation) && (
                                        <div className="mt-3 motion-safe:animate-in motion-safe:fade-in duration-300 text-[clamp(1rem,3cqw,1.4rem)] text-zinc-600 dark:text-zinc-400">
                                            {translation}
                                        </div>
                                    )}
                                    {showSourceZh && !StrUtil.isBlank(sentence.textZH) && (
                                        <div className="mt-2 motion-safe:animate-in motion-safe:fade-in duration-300 text-[clamp(.94rem,2.6cqw,1.2rem)] text-zinc-500">
                                            {sentence.textZH}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
            <PodcastControlBar onPreview={previewAt} />
        </div>
    );
}
