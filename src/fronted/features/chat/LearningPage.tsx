'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
    AlertTriangle,
    MonitorPlay,
    ArrowUp,
    Film,
    Loader2,
    MapPin,
    Settings,
    BookOpen,
    MessagesSquare,
    ListVideo,
    CircleHelp,
    Square,
    SquarePen,
    Trash2,
    Volume2,
    X,
} from 'lucide-react';
import useChatPanel from '@/fronted/features/chat/chatStore';
import { useOriginalAudioPreview } from '@/fronted/features/chat/useOriginalAudioPreview';
import {
    AgentActivityTrace,
    AssistantMessageBubble,
    buildLearningRenderBlocks,
    ChoicePromptCard,
    CitationCard,
    UserMessageBubble,
} from '@/fronted/features/chat/components/LearningMessageBlocks';
import TranscriptSidebar from '@/fronted/features/chat/components/TranscriptSidebar';
import { usePlayerState } from '@/fronted/features/player/playerState';
import { playerActions } from '@/fronted/features/player/components/PlayerActions';
import useFile from '@/fronted/features/file-browser/fileStore';
import LearningStar from './components/LearningStar';
import LearningShortcut from './components/LearningShortcut';
import useSetting from '@/fronted/features/settings/settingsStore';
import { Button } from '@/fronted/components/ui/button';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/fronted/components/ui/resizable';
import { cn } from '@/fronted/lib/utils';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import TimeUtil from '@/common/utils/TimeUtil';
import type { Sentence } from '@/common/types/SentenceC';
import type { PiLearningChoiceCardInfo } from '@/common/contracts/pi-learning';

const formatSessionTime = (timestamp: number): string => {
    const date = new Date(timestamp);
    const now = new Date();
    if (date.toDateString() === now.toDateString()) {
        return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
    }
    return date.toLocaleDateString(undefined, { month: '2-digit', day: '2-digit' });
};

/** 鼠标移动时短暂显示返回入口，悬停、键盘聚焦或触屏操作时保持可见。 */
function ReturnToPlayer({ onReturn }: { onReturn: () => void }) {
    const [active, setActive] = useState(false);

    useEffect(() => {
        let timer: number;
        /** 鼠标停止移动后淡出按钮，不触发整个对话列表重绘。 */
        const reveal = () => {
            setActive(true);
            window.clearTimeout(timer);
            timer = window.setTimeout(() => setActive(false), 1800);
        };
        window.addEventListener('mousemove', reveal);
        return () => {
            window.removeEventListener('mousemove', reveal);
            window.clearTimeout(timer);
        };
    }, []);

    return (
        <TooltipProvider delayDuration={250}>
            <Tooltip>
                <TooltipTrigger asChild>
                    <button
                        type="button"
                        aria-label="返回播放器"
                        aria-keyshortcuts="Escape"
                        onClick={onReturn}
                        className={cn(
                            'pointer-events-auto mt-9 grid size-8 place-items-center justify-self-end rounded-full bg-background/90 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary motion-safe:transition-opacity',
                            !active && '[@media(hover:hover)]:not-hover:not-focus-visible:opacity-0',
                        )}
                    >
                        <MonitorPlay className="size-[18px]" />
                    </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">返回播放器 Esc</TooltipContent>
            </Tooltip>
        </TooltipProvider>
    );
}

/** 三栏学习页保留视频上下文，玩偶固定在中栏顶部，消息从其下方滚过。 */
export default function LearningPage() {
    const navigate = useNavigate();
    const composer = useRef<HTMLTextAreaElement>(null);
    const captureInInputs = useSetting((s) => s.setting('player.aiChatInInputs') === 'true');
    const videoId = useFile((state) => state.videoId);
    const sentences = usePlayerState((state) => state.sentences);

    const {
        learningVisible,
        sessions,
        activeSessionId,
        activeSession,
        items,
        error,
        context,
        attachedAnchor,
        input,
        loadingSessions,
        loadingDetail,
        sending,
        hideLearning,
        selectSession,
        startNewSession,
        deleteSession,
        setAnchorFromSentence,
        reattachCurrentSentence,
        clearAttachedAnchor,
        setInput,
        sendMessage,
        abortActiveSession,
    } = useChatPanel();

    const currentSentence = usePlayerState((state) => state.currentSentence);
    const { playingKey, playRange, stop: stopPreview, canPreview } = useOriginalAudioPreview();

    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const followBottomRef = useRef(true);
    const [deletingId, setDeletingId] = useState<string | null>(null);

    // 按来源分组，保持各组内原有的最近更新顺序。
    const { current, others } = useMemo(() => {
        const current: typeof sessions = [];
        const others: typeof sessions = [];
        for (const item of sessions) {
            if (videoId && item.videoId !== videoId) others.push(item);
            else current.push(item);
        }
        return { current, others };
    }, [sessions, videoId]);

    const isRunning = activeSession?.status === 'running' || activeSession?.status === 'starting';
    const isCrossVideoSession = Boolean(activeSession && videoId && activeSession.videoId !== videoId);
    const canSend = Boolean(context?.piInstalled && context?.aiReady);
    const renderBlocks = useMemo(() => buildLearningRenderBlocks(items), [items]);

    const lastBlock = renderBlocks.at(-1);
    const replying = isRunning && lastBlock?.kind === 'item' && lastBlock.item.kind === 'assistant';
    const showIssue = context && (!context.piInstalled || !context.aiReady) && context.aiIssue;
    const welcome = !loadingDetail && !renderBlocks.length && !sending && !isRunning;

    // 仅在进入和离开时同步选区，避免移动光标触发整个聊天页重绘。
    useLayoutEffect(() => {
        const field = composer.current;
        if (!field) return;
        const selection = useChatPanel.getState().inputSelection;
        if (selection) {
            field.setSelectionRange(selection.start, selection.end, selection.direction);
        }
        return () => {
            // 换视频或发送时草稿可能已先清空，不能写回过期选区。
            if (!field.value || field.value !== useChatPanel.getState().input) return;
            useChatPanel.setState({
                inputSelection: {
                    start: field.selectionStart,
                    end: field.selectionEnd,
                    direction: field.selectionDirection,
                },
            });
        };
    }, []);

    // 只有输入时仍可用快捷键返回才自动聚焦，避免再次按键时意外输入字符。
    useEffect(() => {
        if (canSend && captureInInputs && document.activeElement === document.body) {
            composer.current?.focus({ preventScroll: true });
        }
    }, [canSend, captureInInputs]);

    const handleScroll = useCallback(() => {
        const el = scrollContainerRef.current;
        if (el) {
            followBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 72;
        }
    }, []);

    useEffect(() => {
        if (!learningVisible) {
            return;
        }
        const el = scrollContainerRef.current;
        if (el && !welcome && followBottomRef.current) {
            el.scrollTop = el.scrollHeight;
        }
    }, [items, isRunning, learningVisible, welcome]);

    const handleSend = useCallback(async (textToSend?: string) => {
        const content = (textToSend ?? input).trim();
        if (!content || sending) {
            return;
        }
        followBottomRef.current = true;
        try {
            await sendMessage(content);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
        }
    }, [input, sendMessage, sending]);

    const handleChoiceSubmit = useCallback(async (card: PiLearningChoiceCardInfo, selectedValues: string[]) => {
        const selectedLabels = card.options
            .filter((opt) => selectedValues.includes(opt.value))
            .map((opt) => `${opt.label} (${opt.value})`);
        const replyText = selectedLabels.length > 0
            ? `我的选择是：${selectedLabels.join('、')}`
            : `我的选择是：${selectedValues.join(', ')}`;
        try {
            await sendMessage(replyText, {
                choiceId: card.choiceId,
                selectedValues,
            });
        } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
        }
    }, [sendMessage]);

    const handleJumpToSentenceIndex = useCallback((index: number) => {
        const target = sentences.find((item) => item.index === index);
        if (!target) {
            toast.error(`当前字幕中未找到第 #${index} 句`);
            return;
        }
        stopPreview();
        hideLearning();
        playerActions.gotoSentence(target);
    }, [hideLearning, sentences, stopPreview]);

    const handleJumpToSentence = useCallback((sentence: Sentence) => {
        stopPreview();
        hideLearning();
        playerActions.gotoSentence(sentence);
    }, [hideLearning, stopPreview]);

    const handleDeleteSession = useCallback(async (e: React.MouseEvent, sessionId: string) => {
        e.stopPropagation();
        if (deletingId) {
            return;
        }
        setDeletingId(sessionId);
        try {
            await deleteSession(sessionId);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
        } finally {
            setDeletingId(null);
        }
    }, [deleteSession, deletingId]);

    const handleOpenSettings = useCallback(() => {
        stopPreview();
        hideLearning();
        navigate('/settings/resources');
    }, [hideLearning, navigate, stopPreview]);

    const quickStarters = useMemo(() => {
        if (attachedAnchor) {
            return [
                {
                    label: '解释这句话', icon: MessagesSquare,
                    prompt: '结合前后剧情与语气，帮我讲讲当前附带的这句台词是什么意思，有哪些地道表达或连读点？',
                },
                {
                    label: '地道表达', icon: BookOpen,
                    prompt: '挑出这句和附近台词里最值得学的地道搭配或口语用法，并给出自然例句。',
                },
                {
                    label: '梳理剧情', icon: ListVideo,
                    prompt: '帮我梳理一下到当前观看进度为止的剧情脉络和人物关系（不要剧透后面的内容）。',
                },
                {
                    label: '考考我', icon: CircleHelp,
                    prompt: '根据刚才看过的片段和当前台词，用互动选择题考考我的理解。',
                },
            ];
        }
        return [
            {
                label: '梳理剧情', icon: ListVideo,
                prompt: '帮我梳理一下到当前观看进度为止的剧情脉络和主要人物关系（不要剧透后面的内容）。',
            },
            {
                label: '实用口语', icon: MessagesSquare,
                prompt: '结合当前进度之前的台词，帮我总结 5~8 个最地道的口语表达和实用例句。',
            },
            {
                label: '连读和文化梗', icon: BookOpen,
                prompt: '结合已看过的台词，看看有没有值得注意的文化背景梗、双关或常见口语省略？',
            },
            {
                label: '考考我', icon: CircleHelp,
                prompt: '围绕我刚才看过的台词片段，出 2 道互动选择题考考我。',
            },
        ];
    }, [attachedAnchor]);

    /** 两组对话共用选中、打开与删除操作，仅在需要区分来源时显示视频名。 */
    const renderSession = (item: (typeof sessions)[number]) => {
        const isSelected = activeSessionId === item.sessionId;
        const itemRunning = item.status === 'running' || item.status === 'starting';
        const isOtherVideo = Boolean(videoId && item.videoId !== videoId);
        return (
            <div
                key={item.sessionId}
                role="button"
                tabIndex={0}
                onClick={() => { void selectSession(item.sessionId); }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void selectSession(item.sessionId);
                    }
                }}
                className={cn(
                    'group relative flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors',
                    isSelected
                        ? 'bg-foreground/[0.065] text-foreground dark:bg-foreground/[0.11]'
                        : 'text-foreground/75 hover:bg-foreground/[0.035] hover:text-foreground dark:hover:bg-foreground/[0.05]',
                )}
            >
                <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                        {itemRunning && (
                            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-muted-foreground" />
                        )}
                        <span className={cn('truncate ui-body', isSelected ? 'text-foreground' : 'text-foreground/85')}>
                            {item.title}
                        </span>
                    </div>
                    <div className={cn('flex items-center gap-1.5 ui-meta', isSelected ? 'text-muted-foreground' : 'text-muted-foreground/70')}>
                        {(isOtherVideo || !videoId) && (
                            <span title={item.videoTitle} className="inline-flex min-w-0 items-center gap-1 text-muted-foreground">
                                <Film className="h-2.5 w-2.5 shrink-0" />
                                <span className="truncate">{item.videoTitle}</span>
                            </span>
                        )}
                        <span className="shrink-0 tabular-nums">
                            {formatSessionTime(item.updatedAt)}
                        </span>
                    </div>
                </div>

                <button
                    type="button"
                    title="删除对话"
                    disabled={deletingId === item.sessionId}
                    onClick={(e) => { void handleDeleteSession(e, item.sessionId); }}
                    className="shrink-0 rounded-md p-1 text-muted-foreground/70 opacity-0 transition-opacity hover:bg-muted hover:text-destructive group-hover:opacity-100"
                >
                    {deletingId === item.sessionId
                        ? <Loader2 className="h-3 w-3 animate-spin" />
                        : <Trash2 className="h-3 w-3" />}
                </button>
            </div>
        );
    };

    const attachedAudioKey = attachedAnchor
        ? `attached-${attachedAnchor.startIndex}-${attachedAnchor.endIndex}`
        : '';

    return (
        <div className="h-full w-full overflow-hidden bg-background text-foreground select-text">
            <ResizablePanelGroup
                direction="horizontal"
                autoSaveId="learning-workspace-layout-v2"
                className="h-full w-full"
            >
                {/* 当前视频的对话置顶，其他视频的记录紧随其后。 */}
                <ResizablePanel defaultSize={19} minSize={14} maxSize={30}>
                    <aside className="flex h-full w-full flex-col bg-muted/30 select-none dark:bg-muted/20">
                        <button
                            type="button"
                            onClick={() => startNewSession()}
                            className="ui-control mx-2 mb-2 mt-11 flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-foreground/5"
                        >
                            <SquarePen className="size-4 shrink-0" />
                            新对话
                        </button>

                        <div className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3 scrollbar-thin">
                            {loadingSessions && sessions.length === 0 ? (
                                <div className="flex items-center justify-center py-10 ui-caption">
                                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                    加载中...
                                </div>
                            ) : sessions.length === 0 ? (
                                <p className="ui-caption px-3 py-12 text-center">暂无学习记录</p>
                            ) : (
                                <>
                                    {videoId && current.length > 0 && (
                                        <h2 className="ui-meta px-2.5 pb-1 pt-2">当前视频</h2>
                                    )}
                                    {current.map(renderSession)}
                                    {others.length > 0 && (
                                        <h2 className="ui-meta px-2.5 pb-1 pt-2 not-first:pt-5">其他视频</h2>
                                    )}
                                    {others.map(renderSession)}
                                </>
                            )}
                        </div>
                    </aside>
                </ResizablePanel>

                <ResizableHandle className="w-px bg-border/50 hover:bg-foreground/25 active:bg-foreground/35 after:w-2 cursor-col-resize dark:bg-border/60" />

                {/* 顶部浮层只让返回按钮接收点击，消息可在玩偶下方滚动。 */}
                <ResizablePanel defaultSize={59} minSize={38}>
                    <main className="relative flex h-full min-w-0 flex-col">
                <header className={cn(
                    'pointer-events-none z-10 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-4 select-none',
                    !showIssue && 'absolute inset-x-0 top-0',
                )}>
                    <div className="mt-7 min-w-0 justify-self-start">
                        {isCrossVideoSession && activeSession && (
                            <span className="flex max-w-full items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                                <Film className="size-3 shrink-0" />
                                <span className="truncate">跨视频：{activeSession.videoTitle}</span>
                            </span>
                        )}
                    </div>
                    <LearningStar
                        motion={replying ? 'reply' : sending || isRunning ? 'think' : input.trim() ? 'read' : welcome ? 'hello' : 'idle'}
                    />
                    <ReturnToPlayer onReturn={() => {
                        stopPreview();
                        hideLearning();
                    }} />
                </header>

                {/* 环境或模型未就绪横幅 */}
                {showIssue && (
                    <div className="mx-6 mt-2 flex shrink-0 items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-700 dark:text-amber-300">
                        <div className="flex min-w-0 items-center gap-2">
                            <AlertTriangle className="h-4 w-4 shrink-0" />
                            <span className="truncate">{context.aiIssue}</span>
                        </div>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 shrink-0 text-xs"
                            onClick={handleOpenSettings}
                        >
                            <Settings className="mr-1.5 h-3.5 w-3.5" />
                            去设置
                        </Button>
                    </div>
                )}

                {/* 对话内容流 */}
                <div
                    ref={scrollContainerRef}
                    onScroll={handleScroll}
                    className={cn('min-h-0 flex-1 overflow-y-auto px-6 pb-4 scrollbar-none', showIssue ? 'pt-4' : 'learning-messages')}
                >
                    <div className="mx-auto flex min-h-full w-full max-w-[740px] flex-col gap-5 pb-4">
                        {loadingDetail ? (
                            <div className="flex items-center justify-center py-24 text-xs text-muted-foreground">
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                加载中...
                            </div>
                        ) : welcome ? (
                            <div className="my-auto flex flex-col items-center py-3 text-center">
                                <h2 className="mt-1 text-[clamp(20px,2vw,27px)] font-medium tracking-tight">
                                    想了解视频里的什么？
                                </h2>
                                <div className="mt-6 flex flex-wrap justify-center gap-2">
                                    {quickStarters.map(({ label, prompt, icon: Icon }) => (
                                        <button
                                            key={label}
                                            type="button"
                                            title={prompt}
                                            disabled={!canSend}
                                            onClick={() => { void handleSend(prompt); }}
                                            className="ui-control inline-flex items-center gap-1.5 rounded-full border border-foreground/10 px-3 py-2 text-foreground/80 transition-colors enabled:hover:bg-muted disabled:opacity-50"
                                        >
                                            <Icon size={15} className="text-muted-foreground" />
                                            {label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        ) : (
                            renderBlocks.map((block, index) => {
                                const isLastBlock = index === renderBlocks.length - 1;
                                if (block.kind === 'activity') {
                                    return (
                                        <AgentActivityTrace
                                            key={block.key}
                                            tools={block.tools}
                                            thoughts={block.thoughts}
                                            isLastBlock={isLastBlock}
                                            sessionRunning={Boolean(isRunning)}
                                            sessionFailed={activeSession?.status === 'error'}
                                        />
                                    );
                                }

                                const item = block.item;
                                if (item.kind === 'user') {
                                    return (
                                        <UserMessageBubble
                                            key={block.key}
                                            itemKey={block.key}
                                            text={item.text}
                                            anchor={item.anchor}
                                            playingKey={playingKey}
                                            onJumpToIndex={handleJumpToSentenceIndex}
                                            onPlayAnchor={!canPreview || isCrossVideoSession ? undefined : (anchor) => {
                                                void playRange(
                                                    `user-anchor-${block.key}`,
                                                    anchor.startTime,
                                                    anchor.endTime,
                                                );
                                            }}
                                        />
                                    );
                                }

                                if (item.kind === 'assistant') {
                                    return (
                                        <AssistantMessageBubble
                                            key={block.key}
                                            text={item.text}
                                        />
                                    );
                                }

                                if (item.kind === 'citation_card') {
                                    return (
                                        <CitationCard
                                            key={block.key}
                                            card={item.card}
                                            canPreviewOriginal={!isCrossVideoSession && canPreview}
                                            playingKey={playingKey}
                                            onPlayOriginal={(key, startTime, endTime) => {
                                                void playRange(key, startTime, endTime);
                                            }}
                                            onJumpToLine={handleJumpToSentenceIndex}
                                        />
                                    );
                                }

                                if (item.kind === 'choice_card') {
                                    return (
                                        <ChoicePromptCard
                                            key={block.key}
                                            card={item.card}
                                            disabled={!canSend || Boolean(isRunning) || sending}
                                            onSubmit={handleChoiceSubmit}
                                        />
                                    );
                                }

                                if (item.kind === 'stderr') {
                                    return (
                                        <pre
                                            key={block.key}
                                            className="overflow-x-auto rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 font-mono text-[11px] text-destructive"
                                        >
                                            {item.text}
                                        </pre>
                                    );
                                }

                                return null;
                            })
                        )}

                        {(sending || isRunning) && (
                            <div role="status" className="flex items-center gap-1.5 ui-caption">
                                <span>{isRunning ? '正在生成…' : '正在发送…'}</span>
                            </div>
                        )}

                        {error && (
                            <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-2.5 text-[13px] text-destructive">
                                {error}
                            </div>
                        )}
                    </div>
                </div>

                {/* 底部一体化悬浮输入卡片（无通栏横线分割） */}
                <div className="shrink-0 px-6 pb-4 pt-1">
                    <div className="mx-auto w-full max-w-[740px] overflow-hidden rounded-[22px] border border-border/65 bg-background shadow-[0_2px_12px_rgba(0,0,0,0.04)] transition-all focus-within:border-foreground/25 focus-within:shadow-[0_4px_18px_rgba(0,0,0,0.07)] dark:bg-card dark:shadow-none">
                        {attachedAnchor && (
                            <div className="flex items-center justify-between gap-2 border-b border-border/45 bg-muted/35 px-3.5 py-2 text-[13px] dark:bg-muted/25">
                                <div className="flex min-w-0 flex-1 items-center gap-2">
                                    <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                                        {TimeUtil.secondToTimeStrCompact(attachedAnchor.startTime)}
                                    </span>
                                    <span className="truncate text-foreground/90">
                                        {attachedAnchor.text}
                                    </span>
                                </div>
                                <div className="flex shrink-0 items-center gap-0.5">
                                    {canPreview && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                void playRange(
                                                    attachedAudioKey,
                                                    attachedAnchor.startTime,
                                                    attachedAnchor.endTime,
                                                );
                                            }}
                                            title={playingKey === attachedAudioKey ? '停止原声' : '播放视频原声'}
                                            className={cn(
                                                'inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-background hover:text-foreground',
                                                playingKey === attachedAudioKey && 'bg-background text-foreground shadow-xs',
                                            )}
                                        >
                                            {playingKey === attachedAudioKey
                                                ? <Square className="h-2.5 w-2.5 fill-current" />
                                                : <Volume2 className="h-3.5 w-3.5" />}
                                            <span>原声</span>
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => clearAttachedAnchor()}
                                        title="取消附带"
                                        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground/75 transition-colors hover:bg-background hover:text-foreground"
                                    >
                                        <X className="h-3.5 w-3.5" />
                                    </button>
                                </div>
                            </div>
                        )}

                        <div className="px-4 pt-3 pb-2.5">
                            <textarea
                                ref={composer}
                                aria-label="向 AI 提问"
                                value={input}
                                onChange={(e) => setInput(e.currentTarget.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                                        e.preventDefault();
                                        void handleSend();
                                    }
                                }}
                                rows={1}
                                disabled={!canSend}
                                placeholder={
                                    canSend
                                        ? (attachedAnchor
                                            ? '针对这句台词或当前剧情提问...'
                                            : '问任何关于这部视频或英语表达的问题...')
                                        : (context?.aiIssue ?? '请先完成 Pi 与云端模型配置')
                                }
                                className="field-sizing-content max-h-32 min-h-8 w-full resize-none bg-transparent text-[15px] leading-6 text-foreground outline-none placeholder:text-muted-foreground/65 disabled:cursor-not-allowed"
                            />

                            <div className="mt-1.5 flex items-center justify-between gap-2">
                                <div className="flex min-w-0 flex-wrap items-center gap-1">
                                    <LearningShortcut onEdit={() => {
                                        stopPreview();
                                        hideLearning();
                                        navigate('/settings/shortcut');
                                    }} />
                                    {!attachedAnchor && currentSentence && (
                                        <button
                                            type="button"
                                            onClick={reattachCurrentSentence}
                                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground/80 transition-colors hover:bg-muted/60 hover:text-foreground"
                                        >
                                            <MapPin className="h-3 w-3" />
                                            <span>附带当前句 ({TimeUtil.secondToTimeStrCompact(currentSentence.start)})</span>
                                        </button>
                                    )}
                                </div>

                                {isRunning ? (
                                    <button
                                        type="button"
                                        onClick={() => { void abortActiveSession(); }}
                                        title="停止生成"
                                        aria-label="停止生成"
                                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-destructive text-destructive-foreground transition-opacity hover:opacity-90"
                                    >
                                        <Square className="h-3 w-3 fill-current" />
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => { void handleSend(); }}
                                        disabled={!canSend || sending || input.trim().length === 0}
                                        title="发送"
                                        aria-label="发送"
                                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#ffcf51] text-[#30230d] transition-all hover:opacity-90 disabled:bg-muted disabled:text-muted-foreground/60"
                                    >
                                        {sending
                                            ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                            : <ArrowUp className="size-4" />}
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
                    </main>
                </ResizablePanel>

                <ResizableHandle className="w-px bg-border/50 hover:bg-foreground/25 active:bg-foreground/35 after:w-2 cursor-col-resize dark:bg-border/60" />

                <ResizablePanel defaultSize={22} minSize={16} maxSize={38}>
                    <TranscriptSidebar
                        attachedAnchor={attachedAnchor}
                        playingKey={playingKey}
                        onSelectSentence={setAnchorFromSentence}
                        onPlaySentence={(key, startTime, endTime) => {
                            void playRange(key, startTime, endTime);
                        }}
                        onJumpToSentence={handleJumpToSentence}
                    />
                </ResizablePanel>
            </ResizablePanelGroup>
        </div>
    );
}
