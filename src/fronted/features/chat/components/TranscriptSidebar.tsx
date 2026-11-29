import React, { useCallback, useMemo, useRef, useState } from 'react';
import { type IndexLocationWithAlign, Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import { Crosshair, Play, Search, Square, Volume2, X } from 'lucide-react';
import { usePlayerState } from '@/fronted/features/player/playerState';
import useTranslation from '@/fronted/features/player/translationStore';
import useSystem from '@/fronted/hooks/useSystem';
import { cn } from '@/fronted/lib/utils';
import type { Sentence } from '@/common/types/SentenceC';
import type { PiLearningAnchor } from '@/common/contracts/pi-learning';

interface TranscriptSidebarProps {
    /** 当前已附加到输入框的上下文锚点，用于在列表中温和标出。 */
    attachedAnchor: PiLearningAnchor | null;
    /** 正在试听原声的音频键。 */
    playingKey: string | null;
    /** 点击某句将其设为输入框上下文胶囊。 */
    onSelectSentence: (sentence: Sentence) => void;
    /** 点击原声按钮试听或停止该句视频原声。 */
    onPlaySentence: (key: string, startTime: number, endTime: number) => void;
    /** 跳回主播放器并关闭学习页。 */
    onJumpToSentence: (sentence: Sentence) => void;
}

/**
 * 视频学习工作台右侧「台词脚本」面板（支持自适应宽度与三档视觉焦点）。
 *
 * 设计特点：
 * - 无冗余标题、网格线与时间戳噪音，顶部直接提供搜索框与定位按钮（macOS 自动避开 40px 拖拽区）；
 * - 按观看进度区分三档对比度：当前句/引用句高对比突出、已看过的前文退后一档、未看过的后文再轻一档；
 * - 单击任意一句即可切换左下角输入上下文，悬停浮现原声试听与跳回播放按钮。
 */
export default function TranscriptSidebar({
    attachedAnchor,
    playingKey,
    onSelectSentence,
    onPlaySentence,
    onJumpToSentence,
}: TranscriptSidebarProps) {
    const isMac = useSystem((state) => state.isMac);
    const sentences = usePlayerState((state) => state.sentences);
    const currentSentence = usePlayerState((state) => state.currentSentence);
    const translations = useTranslation((state) => state.translations);
    const [query, setQuery] = useState('');
    const virtuosoRef = useRef<VirtuosoHandle | null>(null);

    const getTranslation = useCallback(
        (sentence: Sentence): string => {
            const builtIn = sentence.textZH?.trim();
            if (builtIn) {
                return builtIn;
            }
            return (translations.get(sentence.translationKey || '') || '').trim();
        },
        [translations],
    );

    const filteredSentences = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        if (!keyword) {
            return sentences;
        }
        return sentences.filter((item) => {
            if (item.text.toLowerCase().includes(keyword)) {
                return true;
            }
            const zh = getTranslation(item);
            return zh.toLowerCase().includes(keyword);
        });
    }, [getTranslation, query, sentences]);

    const currentFilteredPos = useMemo(() => {
        if (!currentSentence) {
            return -1;
        }
        return filteredSentences.findIndex(
            (item) => item.index === currentSentence.index && item.fileHash === currentSentence.fileHash,
        );
    }, [currentSentence, filteredSentences]);

    const scrollToCurrent = useCallback((behavior: 'auto' | 'smooth' = 'smooth') => {
        if (currentFilteredPos < 0) {
            return;
        }
        virtuosoRef.current?.scrollToIndex({
            index: currentFilteredPos,
            align: 'center',
            behavior,
        });
    }, [currentFilteredPos]);

    const initialTopMostItemIndex = useMemo<IndexLocationWithAlign | undefined>(() => {
        if (currentFilteredPos < 0) {
            return undefined;
        }
        return {
            index: currentFilteredPos,
            align: 'center',
        };
    }, [currentFilteredPos]);

    return (
        <aside className="flex h-full w-full flex-col bg-background">
            {/* 顶部工具行：macOS 下预留 40px 窗口拖拽安全区，非 macOS 保留轻量上边距 */}
            {sentences.length > 0 && (
                <div className={cn('flex shrink-0 items-center gap-1.5 px-3 pb-2.5', isMac ? 'pt-11' : 'pt-3.5')}>
                    <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg bg-muted/55 px-2.5 py-1.5 transition-colors focus-within:bg-muted/80 focus-within:ring-1 focus-within:ring-border/80 dark:bg-muted/40">
                        <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
                        <input
                            type="text"
                            value={query}
                            onChange={(e) => setQuery(e.currentTarget.value)}
                            placeholder="搜索台词..."
                            className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground/60"
                        />
                        {query && (
                            <button
                                type="button"
                                onClick={() => setQuery('')}
                                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                                aria-label="清空搜索"
                            >
                                <X className="h-3 w-3" />
                            </button>
                        )}
                    </div>
                    {currentFilteredPos >= 0 && (
                        <button
                            type="button"
                            onClick={() => scrollToCurrent('smooth')}
                            title="滚动到当前观看位置"
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted/55 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground dark:bg-muted/40"
                        >
                            <Crosshair className="h-3.5 w-3.5" />
                        </button>
                    )}
                </div>
            )}

            <div className={cn('min-h-0 flex-1', sentences.length === 0 && (isMac ? 'pt-11' : 'pt-3.5'))}>
                {sentences.length === 0 ? (
                    <div className="flex h-full items-center justify-center px-6 text-center text-[13px] text-muted-foreground/80">
                        当前视频尚未挂载字幕
                    </div>
                ) : filteredSentences.length === 0 ? (
                    <div className="flex h-full items-center justify-center px-6 text-center text-[13px] text-muted-foreground/80">
                        没有匹配「{query.trim()}」的台词
                    </div>
                ) : (
                    <Virtuoso
                        ref={virtuosoRef}
                        data={filteredSentences}
                        defaultItemHeight={68}
                        initialTopMostItemIndex={initialTopMostItemIndex}
                        computeItemKey={(_pos, item) => `${item.fileHash}-${item.index}`}
                        className="h-full w-full scrollbar-thin"
                        itemContent={(_pos, sentence) => {
                            const isCurrent =
                                !!currentSentence
                                && sentence.index === currentSentence.index
                                && sentence.fileHash === currentSentence.fileHash;
                            const isAttached =
                                !!attachedAnchor
                                && sentence.index >= attachedAnchor.startIndex
                                && sentence.index <= attachedAnchor.endIndex;
                            const isPast = !!currentSentence && sentence.index < currentSentence.index;
                            const isFuture = !!currentSentence && sentence.index > currentSentence.index;
                            const zh = getTranslation(sentence);
                            const audioKey = `sidebar-${sentence.fileHash}-${sentence.index}`;
                            const isPlaying = playingKey === audioKey;

                            return (
                                <div className="px-3 py-0.5">
                                    <div
                                        role="button"
                                        tabIndex={0}
                                        onClick={() => onSelectSentence(sentence)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault();
                                                onSelectSentence(sentence);
                                            }
                                        }}
                                        className={cn(
                                            'group relative cursor-pointer rounded-xl px-3.5 py-2.5 text-center transition-all',
                                            isCurrent && 'bg-muted/75 dark:bg-muted/55',
                                            !isCurrent && isAttached && 'bg-muted/35 ring-1 ring-border/50',
                                            !isCurrent && !isAttached && 'hover:bg-muted/40 dark:hover:bg-muted/30',
                                        )}
                                    >
                                        <div className="min-w-0">
                                            <div
                                                className={cn(
                                                    'text-[14px] leading-snug transition-colors',
                                                    isCurrent
                                                        ? 'font-medium text-foreground'
                                                        : isAttached
                                                            ? 'text-foreground'
                                                            : isPast
                                                                ? 'text-foreground/80 group-hover:text-foreground'
                                                                : isFuture
                                                                    ? 'text-foreground/65 group-hover:text-foreground'
                                                                    : 'text-foreground/85',
                                                )}
                                            >
                                                {sentence.text}
                                            </div>
                                            {zh && (
                                                <div
                                                    className={cn(
                                                        'mt-1 text-[12.5px] leading-snug transition-colors',
                                                        isCurrent || isAttached
                                                            ? 'text-muted-foreground'
                                                            : isPast
                                                                ? 'text-muted-foreground/85 group-hover:text-muted-foreground'
                                                                : isFuture
                                                                    ? 'text-muted-foreground/70 group-hover:text-muted-foreground'
                                                                    : 'text-muted-foreground/85',
                                                    )}
                                                >
                                                    {zh}
                                                </div>
                                            )}
                                        </div>

                                        {/* 已引用微标：非悬停时显示在右上角，悬停时让位给操作按钮 */}
                                        {isAttached && !isCurrent && !isPlaying && (
                                            <span className="pointer-events-none absolute right-2 top-2 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground transition-opacity group-hover:opacity-0">
                                                已引用
                                            </span>
                                        )}

                                        {/* 悬停浮现的紧凑操作组 */}
                                        <div
                                            className={cn(
                                                'absolute right-1.5 top-1.5 flex items-center gap-0.5 rounded-md border border-border/50 bg-background/95 p-0.5 shadow-xs backdrop-blur-xs transition-opacity',
                                                isPlaying ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
                                            )}
                                        >
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    onPlaySentence(audioKey, sentence.start, sentence.end);
                                                }}
                                                title={isPlaying ? '停止原声' : '播放原声'}
                                                className={cn(
                                                    'inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
                                                    isPlaying && 'text-foreground',
                                                )}
                                            >
                                                {isPlaying
                                                    ? <Square className="h-2.5 w-2.5 fill-current" />
                                                    : <Volume2 className="h-3 w-3" />}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    onJumpToSentence(sentence);
                                                }}
                                                title="跳回视频播放这句"
                                                className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                                            >
                                                <Play className="h-2.5 w-2.5 fill-current" />
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            );
                        }}
                    />
                )}
            </div>
        </aside>
    );
}
