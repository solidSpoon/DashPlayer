'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
    AlertTriangle,
    ArrowLeft,
    ArrowUp,
    Film,
    Loader2,
    MapPin,
    Settings,
    Sparkles,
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
import useSystem from '@/fronted/hooks/useSystem';
import { Button } from '@/fronted/components/ui/button';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/fronted/components/ui/resizable';
import { cn } from '@/fronted/lib/utils';
import MediaUtil from '@/common/utils/MediaUtil';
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

/**
 * 全屏 Pi Agent 视频学习工作台。
 *
 * 布局结构：
 * - 三栏从窗口顶部满高铺开（macOS 下各栏顶部自动让出 44px 安全区，避开 `TitleBarMac` 拖拽层）；
 * - 左栏：会话列表（「当前视频 / 全部」中性切换 + 唯一的新对话入口）；
 * - 中栏：极简顶栏 + 对话流 + 一体化悬浮输入卡片（上下文锚点直接内嵌卡片顶部）；
 * - 右栏：轻量化「台词脚本」面板（支持搜索、点选引用、原声试听与跳回播放）。
 */
export default function LearningPage() {
    const navigate = useNavigate();
    const isMac = useSystem((state) => state.isMac);
    const videoId = useFile((state) => state.videoId);
    const videoPath = useFile((state) => state.videoPath);
    const currentSentence = usePlayerState((state) => state.currentSentence);
    const sentences = usePlayerState((state) => state.sentences);

    const {
        learningVisible,
        sessions,
        activeSessionId,
        activeSession,
        items,
        error,
        context,
        sessionFilter,
        attachedAnchor,
        input,
        loadingSessions,
        loadingDetail,
        sending,
        hideLearning,
        selectSession,
        startNewSession,
        deleteSession,
        setSessionFilter,
        setAnchorFromSentence,
        clearAttachedAnchor,
        reattachCurrentSentence,
        setInput,
        sendMessage,
        abortActiveSession,
    } = useChatPanel();

    const {
        canPreview,
        playingKey,
        playRange,
        stop: stopAudioPreview,
    } = useOriginalAudioPreview();

    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const followBottomRef = useRef(true);
    const [deletingId, setDeletingId] = useState<string | null>(null);

    const currentVideoTitle = useMemo(() => {
        if (!videoPath) {
            return '当前视频';
        }
        return MediaUtil.fileName(videoPath) || videoPath;
    }, [videoPath]);

    const filteredSessions = useMemo(() => {
        if (sessionFilter === 'all' || !videoId) {
            return sessions;
        }
        return sessions.filter((item) => item.videoId === videoId);
    }, [sessionFilter, sessions, videoId]);

    const isRunning = activeSession?.status === 'running' || activeSession?.status === 'starting';
    const isCrossVideoSession = Boolean(activeSession && videoId && activeSession.videoId !== videoId);
    const canSend = Boolean(context?.piInstalled && context?.aiReady);
    const renderBlocks = useMemo(() => buildLearningRenderBlocks(items), [items]);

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
        if (el && followBottomRef.current) {
            el.scrollTop = el.scrollHeight;
        }
    }, [items, isRunning, learningVisible]);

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
        stopAudioPreview();
        hideLearning();
        playerActions.gotoSentence(target);
    }, [hideLearning, sentences, stopAudioPreview]);

    const handleJumpToSentence = useCallback((sentence: Sentence) => {
        stopAudioPreview();
        hideLearning();
        playerActions.gotoSentence(sentence);
    }, [hideLearning, stopAudioPreview]);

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
        stopAudioPreview();
        hideLearning();
        navigate('/settings/resources');
    }, [hideLearning, navigate, stopAudioPreview]);

    const quickStarters = useMemo(() => {
        if (attachedAnchor) {
            return [
                {
                    label: '结合上下文讲讲这句',
                    prompt: '结合前后剧情与语气，帮我讲讲当前附带的这句台词是什么意思，有哪些地道表达或连读点？',
                },
                {
                    label: '拆解地道表达与用法',
                    prompt: '挑出这句和附近台词里最值得学的地道搭配或口语用法，并给出自然例句。',
                },
                {
                    label: '梳理到目前的剧情',
                    prompt: '帮我梳理一下到当前观看进度为止的剧情脉络和人物关系（不要剧透后面的内容）。',
                },
                {
                    label: '出 2 道题考考我',
                    prompt: '根据刚才看过的片段和当前台词，用互动选择题考考我的理解。',
                },
            ];
        }
        return [
            {
                label: '梳理到目前的剧情',
                prompt: '帮我梳理一下到当前观看进度为止的剧情脉络和主要人物关系（不要剧透后面的内容）。',
            },
            {
                label: '盘点本片实用口语',
                prompt: '结合当前进度之前的台词，帮我总结 5~8 个最地道的口语表达和实用例句。',
            },
            {
                label: '总结高频连读/文化梗',
                prompt: '结合已看过的台词，看看有没有值得注意的文化背景梗、双关或常见口语省略？',
            },
            {
                label: '出几道理解测验题',
                prompt: '围绕我刚才看过的台词片段，出 2 道互动选择题考考我。',
            },
        ];
    }, [attachedAnchor]);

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
                {/* 左栏：会话历史与「当前视频 / 全部」筛选 */}
                <ResizablePanel defaultSize={19} minSize={14} maxSize={30}>
                    <aside className="flex h-full w-full flex-col bg-muted/30 select-none dark:bg-muted/20">
                        <div className={cn('flex items-center justify-between gap-2 px-3 pb-2.5', isMac ? 'pt-11' : 'pt-3.5')}>
                            <div className="inline-flex rounded-lg bg-foreground/[0.045] p-0.5 text-xs dark:bg-foreground/[0.07]">
                                <button
                                    type="button"
                                    onClick={() => setSessionFilter('current')}
                                    className={cn(
                                        'rounded-md px-2.5 py-1 font-medium transition-colors',
                                        sessionFilter === 'current'
                                            ? 'bg-background text-foreground shadow-2xs'
                                            : 'text-muted-foreground hover:text-foreground',
                                    )}
                                >
                                    当前视频
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setSessionFilter('all')}
                                    className={cn(
                                        'rounded-md px-2.5 py-1 font-medium transition-colors',
                                        sessionFilter === 'all'
                                            ? 'bg-background text-foreground shadow-2xs'
                                            : 'text-muted-foreground hover:text-foreground',
                                    )}
                                >
                                    全部
                                </button>
                            </div>

                            <button
                                type="button"
                                onClick={() => startNewSession()}
                                title="新对话"
                                aria-label="新对话"
                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground"
                            >
                                <SquarePen className="h-4 w-4" />
                            </button>
                        </div>

                        <div className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3 scrollbar-thin">
                            {loadingSessions && sessions.length === 0 ? (
                                <div className="flex items-center justify-center py-10 text-[13px] text-muted-foreground">
                                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                    加载中...
                                </div>
                            ) : filteredSessions.length === 0 ? (
                                <div className="space-y-2 px-3 py-12 text-center text-[13px] text-muted-foreground/75">
                                    <p>
                                        {sessionFilter === 'current'
                                            ? '当前视频暂无对话'
                                            : '暂无学习记录'}
                                    </p>
                                    {sessionFilter === 'current' && sessions.length > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => setSessionFilter('all')}
                                            className="text-foreground/80 underline underline-offset-4 hover:text-foreground"
                                        >
                                            查看全部 {sessions.length} 条记录
                                        </button>
                                    )}
                                </div>
                            ) : (
                                filteredSessions.map((item) => {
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
                                                    <span className={cn('truncate text-[13px]', isSelected ? 'font-medium text-foreground' : 'text-foreground/85')}>
                                                        {item.title}
                                                    </span>
                                                </div>
                                                <div className={cn('flex items-center gap-1.5 text-[11px]', isSelected ? 'text-muted-foreground' : 'text-muted-foreground/70')}>
                                                    {sessionFilter === 'all' && (
                                                        <span className={cn('inline-flex items-center gap-0.5 truncate max-w-[120px]', isOtherVideo && 'text-foreground/75')}>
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
                                })
                            )}
                        </div>
                    </aside>
                </ResizablePanel>

                <ResizableHandle className="w-px bg-border/50 hover:bg-foreground/25 active:bg-foreground/35 after:w-2 cursor-col-resize dark:bg-border/60" />

                {/* 中栏：极简顶栏 + 对话流 + 悬浮一体化输入卡片 */}
                <ResizablePanel defaultSize={59} minSize={38}>
                    <main className="flex h-full min-w-0 flex-col">
                <header className={cn('flex shrink-0 items-center justify-between gap-4 px-6 pb-2 select-none', isMac ? 'pt-11' : 'pt-3.5')}>
                    <div className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">
                        <span className="truncate font-medium text-foreground/80">{currentVideoTitle}</span>
                        {isCrossVideoSession && activeSession && (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                                <Film className="h-3 w-3" />
                                跨视频：{activeSession.videoTitle}
                            </span>
                        )}
                    </div>

                    <button
                        type="button"
                        onClick={() => {
                            stopAudioPreview();
                            hideLearning();
                        }}
                        className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-muted-foreground transition-colors hover:bg-muted/65 hover:text-foreground"
                    >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        <span>返回播放</span>
                        <kbd className="rounded border border-border/60 bg-muted/40 px-1 py-px font-mono text-[10px] text-muted-foreground/80">
                            Esc
                        </kbd>
                    </button>
                </header>

                {/* 环境或模型未就绪横幅 */}
                {context && (!context.piInstalled || !context.aiReady) && context.aiIssue && (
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
                    className="min-h-0 flex-1 overflow-y-auto px-6 py-4 scrollbar-none"
                >
                    <div className="mx-auto flex w-full max-w-[740px] flex-col gap-5 pb-4">
                        {loadingDetail ? (
                            <div className="flex items-center justify-center py-24 text-xs text-muted-foreground">
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                加载中...
                            </div>
                        ) : renderBlocks.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-16 text-center">
                                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-muted/60 text-foreground/75">
                                    <Sparkles className="h-4 w-4" />
                                </div>
                                <h2 className="text-base font-medium tracking-tight text-foreground">
                                    围绕视频内容随时提问
                                </h2>
                                <p className="mt-1 max-w-md text-[13px] leading-relaxed text-muted-foreground/80">
                                    已同步全片字幕与当前观看进度。点选右侧任意台词可切换上下文。
                                </p>

                                <div className="mt-7 grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
                                    {quickStarters.map((starter) => (
                                        <button
                                            key={starter.label}
                                            type="button"
                                            disabled={!canSend || sending}
                                            onClick={() => { void handleSend(starter.prompt); }}
                                            className={cn(
                                                'flex flex-col items-start gap-1 rounded-xl border border-border/60 bg-background px-3.5 py-2.5 text-left transition-colors',
                                                canSend
                                                    ? 'hover:border-border hover:bg-muted/35'
                                                    : 'cursor-not-allowed opacity-50',
                                            )}
                                        >
                                            <span className="text-[13px] font-medium text-foreground">
                                                {starter.label}
                                            </span>
                                            <span className="line-clamp-1 text-xs text-muted-foreground/80">
                                                {starter.prompt}
                                            </span>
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
                                            onPlayAnchor={(anchor) => {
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

                        {isRunning && (
                            <div className="flex items-center gap-2 text-[13px] text-muted-foreground/80">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                <span>正在生成...</span>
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
                    <div className="mx-auto w-full max-w-[740px] overflow-hidden rounded-2xl border border-border/65 bg-background shadow-[0_2px_12px_rgba(0,0,0,0.04)] transition-all focus-within:border-foreground/25 focus-within:shadow-[0_4px_18px_rgba(0,0,0,0.07)] dark:bg-card dark:shadow-none">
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
                                className="max-h-32 min-h-6 w-full resize-none bg-transparent text-[15px] leading-6 text-foreground outline-none placeholder:text-muted-foreground/65 disabled:cursor-not-allowed"
                            />

                            <div className="mt-1.5 flex items-center justify-between gap-2">
                                <div className="flex items-center">
                                    {!attachedAnchor && currentSentence && (
                                        <button
                                            type="button"
                                            onClick={() => reattachCurrentSentence()}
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
                                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-all hover:opacity-90 disabled:bg-muted disabled:text-muted-foreground/60"
                                    >
                                        {sending
                                            ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                            : <ArrowUp className="h-3.5 w-3.5" />}
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
                    </main>
                </ResizablePanel>

                <ResizableHandle className="w-px bg-border/50 hover:bg-foreground/25 active:bg-foreground/35 after:w-2 cursor-col-resize dark:bg-border/60" />

                {/* 右栏：轻量化台词脚本面板 */}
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
