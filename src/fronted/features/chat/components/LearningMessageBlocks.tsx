import React, { useState } from 'react';
import {
    Check,
    CheckCircle2,
    ChevronDown,
    ChevronRight,
    ListChecks,
    Loader2,
    Play,
    Quote,
    Sparkles,
    Square,
    Terminal,
    Volume2,
    XCircle,
} from 'lucide-react';
import Md from '@/fronted/components/shared/markdown/Markdown';
import { Button } from '@/fronted/components/ui/button';
import { cn } from '@/fronted/lib/utils';
import TimeUtil from '@/common/utils/TimeUtil';
import type {
    PiLearningAnchor,
    PiLearningChoiceCardInfo,
    PiLearningCitationCardInfo,
    PiLearningTimelineItem,
} from '@/common/contracts/pi-learning';

/** 对话流归并后的渲染块。 */
export type LearningRenderBlock =
    | { key: string; kind: 'item'; item: Exclude<PiLearningTimelineItem, { kind: 'tool' }> }
    | {
        key: string;
        kind: 'activity';
        tools: Array<Extract<PiLearningTimelineItem, { kind: 'tool' }>>;
        thoughts: string[];
    };

/**
 * 将原始时间线条目归并为渲染块：
 * - 连续的工具调用与中间“仅思考、无正文”的助理片段全部收拢为单个 `activity` 轨迹块；
 * - 最终正文回答若附带 `thinking`，一并归入紧邻的 `activity` 块，保持回答正文纯粹干净。
 *
 * @param items 会话时间线条目。
 * @returns 归并后的渲染块列表。
 */
export function buildLearningRenderBlocks(items: PiLearningTimelineItem[]): LearningRenderBlock[] {
    const blocks: LearningRenderBlock[] = [];

    const ensureActivityBlock = (seedKey: string): Extract<LearningRenderBlock, { kind: 'activity' }> => {
        const prev = blocks[blocks.length - 1];
        if (prev && prev.kind === 'activity') {
            return prev;
        }
        const created: Extract<LearningRenderBlock, { kind: 'activity' }> = {
            key: `act-${seedKey}`,
            kind: 'activity',
            tools: [],
            thoughts: [],
        };
        blocks.push(created);
        return created;
    };

    for (const item of items) {
        if (item.kind === 'tool') {
            ensureActivityBlock(item.id).tools.push(item);
            continue;
        }
        if (item.kind === 'assistant') {
            const hasText = item.text.trim().length > 0;
            const trimmedThinking = item.thinking.trim();
            if (!hasText) {
                if (trimmedThinking.length > 0) {
                    ensureActivityBlock(item.id).thoughts.push(trimmedThinking);
                }
                continue;
            }
            if (trimmedThinking.length > 0) {
                ensureActivityBlock(item.id).thoughts.push(trimmedThinking);
                blocks.push({
                    key: item.id,
                    kind: 'item',
                    item: { ...item, thinking: '' },
                });
                continue;
            }
            blocks.push({ key: item.id, kind: 'item', item });
            continue;
        }
        blocks.push({ key: item.id, kind: 'item', item });
    }
    return blocks;
}

const describeToolStep = (tool: Extract<PiLearningTimelineItem, { kind: 'tool' }>): string => {
    const args = (tool.args && typeof tool.args === 'object') ? (tool.args as Record<string, unknown>) : null;
    if (tool.toolName === 'read') {
        const target = typeof args?.path === 'string' ? args.path : '';
        return target ? `读取 ${target}` : '读取工作区文件';
    }
    if (tool.toolName === 'grep') {
        const pattern = typeof args?.pattern === 'string' ? args.pattern : '';
        return pattern ? `检索台词「${pattern}」` : '检索字幕内容';
    }
    if (tool.toolName === 'write' || tool.toolName === 'edit') {
        const target = typeof args?.path === 'string' ? args.path : '';
        return target ? `整理笔记 ${target}` : '写入学习笔记';
    }
    if (tool.toolName === 'bash' && typeof args?.command === 'string') {
        return args.command;
    }
    return tool.toolName;
};

/**
 * Agent 单轮思考与工具执行折叠轨迹：默认收起为克制的单行提示。
 */
export const AgentActivityTrace: React.FC<{
    tools: Array<Extract<PiLearningTimelineItem, { kind: 'tool' }>>;
    thoughts: string[];
    isLastBlock: boolean;
    sessionRunning: boolean;
    sessionFailed: boolean;
}> = ({ tools, thoughts, isLastBlock, sessionRunning, sessionFailed }) => {
    const [expanded, setExpanded] = useState(false);
    const hasRunningTool = tools.some((t) => t.status === 'running');
    const isRunning = hasRunningTool || (isLastBlock && sessionRunning);
    const showError = !isRunning && isLastBlock && sessionFailed;

    const latestTool = tools[tools.length - 1];
    const summaryText = isRunning
        ? (latestTool ? `${describeToolStep(latestTool)}...` : '正在思考并检索台词...')
        : showError
            ? `处理中断（${tools.length} 个步骤）`
            : tools.length > 0
                ? `已查阅 ${tools.length} 个步骤`
                : '已思考';

    return (
        <div className="text-[12.5px]">
            <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
            >
                {isRunning ? (
                    <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
                ) : showError ? (
                    <XCircle className="h-3 w-3 text-destructive/80" />
                ) : (
                    <Sparkles className="h-3 w-3 text-muted-foreground/65" />
                )}
                <span className="max-w-md truncate">{summaryText}</span>
                {expanded
                    ? <ChevronDown className="h-3 w-3 opacity-60" />
                    : <ChevronRight className="h-3 w-3 opacity-60" />}
            </button>

            {expanded && (
                <div className="mt-2 ml-1.5 space-y-2 border-l border-border/60 pl-3">
                    {thoughts.map((thought, idx) => (
                        <div
                            key={`thought-${idx}`}
                            className="whitespace-pre-wrap text-[11px] leading-relaxed text-muted-foreground/85"
                        >
                            {thought}
                        </div>
                    ))}
                    {tools.map((tool) => (
                        <div key={tool.id} className="rounded-lg border border-border/55 bg-muted/30 px-2.5 py-2">
                            <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                                <span className="flex min-w-0 items-center gap-1.5 truncate text-foreground/80">
                                    <Terminal className="h-3 w-3 shrink-0 text-muted-foreground" />
                                    <span className="truncate">{describeToolStep(tool)}</span>
                                </span>
                                <span className="shrink-0">
                                    {tool.status === 'running' && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
                                    {tool.status === 'success' && <CheckCircle2 className="h-3 w-3 text-emerald-500/80" />}
                                    {tool.status === 'error' && <XCircle className="h-3 w-3 text-destructive" />}
                                </span>
                            </div>
                            {tool.output && (
                                <pre className="mt-1.5 max-h-40 overflow-auto scrollbar-thin whitespace-pre-wrap break-all font-mono text-[11px] text-muted-foreground">
                                    {tool.output}
                                </pre>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

/**
 * 用户消息气泡：采用柔和中性气泡与轻量上下文引用行。
 */
export const UserMessageBubble: React.FC<{
    text: string;
    anchor?: PiLearningAnchor;
    onJumpToIndex?: (index: number) => void;
    onPlayAnchor?: (anchor: PiLearningAnchor) => void;
    playingKey: string | null;
    itemKey: string;
}> = ({ text, anchor, onJumpToIndex, onPlayAnchor, playingKey, itemKey }) => {
    const anchorAudioKey = `user-anchor-${itemKey}`;
    const isPlaying = playingKey === anchorAudioKey;

    return (
        <div className="flex flex-col items-end gap-1.5">
            {anchor && (
                <div className="group flex max-w-[82%] items-center gap-1.5 px-1 text-xs text-muted-foreground/75">
                    <button
                        type="button"
                        onClick={() => onJumpToIndex?.(anchor.startIndex)}
                        title="跳回视频对应位置"
                        className="shrink-0 font-mono tabular-nums transition-colors hover:text-foreground"
                    >
                        {TimeUtil.secondToTimeStrCompact(anchor.startTime)}
                    </button>
                    <span className="text-muted-foreground/40">·</span>
                    <span className="truncate">“{anchor.text}”</span>
                    {onPlayAnchor && (
                        <button
                            type="button"
                            onClick={() => onPlayAnchor(anchor)}
                            title={isPlaying ? '停止试听' : '播放原声'}
                            className={cn(
                                'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded transition-opacity hover:bg-muted hover:text-foreground',
                                isPlaying ? 'opacity-100 text-foreground' : 'opacity-40 group-hover:opacity-100',
                            )}
                        >
                            {isPlaying ? <Square className="h-2.5 w-2.5 fill-current" /> : <Volume2 className="h-3 w-3" />}
                        </button>
                    )}
                </div>
            )}
            <div className="max-w-[82%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-muted/80 px-4 py-2.5 text-[15px] leading-relaxed text-foreground dark:bg-muted/70">
                {text}
            </div>
        </div>
    );
};

/**
 * 助理回答气泡：流式正文排版舒适，弱化内联朗读图标避免干扰阅读。
 */
export const AssistantMessageBubble: React.FC<{
    text: string;
}> = ({ text }) => {
    if (text.trim().length === 0) {
        return null;
    }
    return (
        <div
            className={cn(
                'text-[15.5px] leading-[1.75] text-foreground/95',
                '[&_.prose]:max-w-none [&_.prose]:text-[15.5px] [&_.prose]:leading-[1.75]',
                '[&_.prose_p]:my-2.5 [&_.prose_ul]:my-2.5 [&_.prose_ol]:my-2.5 [&_.prose_li]:my-1',
                '[&_.group\\/playable_button]:opacity-45 [&_.group\\/playable:hover_button]:opacity-100',
            )}
        >
            <Md>{text}</Md>
        </div>
    );
};

/**
 * AI 引用的剧集台词卡片：每条支持直接播视频原声或跳回视频播放位置。
 */
export const CitationCard: React.FC<{
    card: PiLearningCitationCardInfo;
    canPreviewOriginal: boolean;
    playingKey: string | null;
    onPlayOriginal: (key: string, startTime: number, endTime: number) => void;
    onJumpToLine: (index: number) => void;
}> = ({ card, canPreviewOriginal, playingKey, onPlayOriginal, onJumpToLine }) => {
    return (
        <div className="space-y-2 rounded-xl border border-border/55 bg-muted/25 p-3.5 dark:bg-muted/20">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Quote className="h-3 w-3" />
                <span>{card.title || '引用台词'}</span>
            </div>
            <div className="space-y-1.5">
                {card.lines.map((line, idx) => {
                    const audioKey = `citation-${card.citationId}-${line.index}-${idx}`;
                    const isPlaying = playingKey === audioKey;
                    const hasTiming =
                        canPreviewOriginal
                        && typeof line.startTime === 'number'
                        && typeof line.endTime === 'number';

                    return (
                        <div
                            key={`${line.index}-${idx}`}
                            className="group flex items-start justify-between gap-3 rounded-lg border border-border/40 bg-background/80 px-3 py-2 transition-colors hover:border-border/80 hover:bg-background"
                        >
                            <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex items-center gap-2 text-xs text-muted-foreground/80">
                                    {typeof line.startTime === 'number' ? (
                                        <span className="font-mono tabular-nums">
                                            {TimeUtil.secondToTimeStrCompact(line.startTime)}
                                        </span>
                                    ) : (
                                        <span className="font-mono tabular-nums">#{line.index}</span>
                                    )}
                                    {line.note && <span className="truncate">· {line.note}</span>}
                                </div>
                                <div className="font-reading text-[14.5px] leading-snug text-foreground">{line.text}</div>
                                {line.translation && (
                                    <div className="font-reading text-[13px] leading-snug text-muted-foreground">{line.translation}</div>
                                )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1 pt-0.5">
                                {hasTiming && (
                                    <button
                                        type="button"
                                        onClick={() => onPlayOriginal(audioKey, line.startTime!, line.endTime!)}
                                        title={isPlaying ? '停止原声' : '播放视频原声'}
                                        className={cn(
                                            'inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground',
                                            isPlaying && 'bg-background text-foreground shadow-xs',
                                        )}
                                    >
                                        {isPlaying ? <Square className="h-2.5 w-2.5 fill-current" /> : <Volume2 className="h-3.5 w-3.5" />}
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => onJumpToLine(line.index)}
                                    title="关闭学习页并跳到这句"
                                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                                >
                                    <Play className="h-3 w-3 fill-current" />
                                </button>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

/**
 * 对话流内嵌交互提问卡片（由 `ask_user` 生成）：支持单选/多选提交并锁定。
 */
export const ChoicePromptCard: React.FC<{
    card: PiLearningChoiceCardInfo;
    disabled: boolean;
    onSubmit: (card: PiLearningChoiceCardInfo, selectedValues: string[]) => Promise<void> | void;
}> = ({ card, disabled, onSubmit }) => {
    const [draftValues, setDraftValues] = useState<string[]>(() => card.selectedValues ?? []);
    const [submitting, setSubmitting] = useState(false);

    const isAnswered = Boolean(card.selectedValues && card.selectedValues.length > 0);
    const isReadOnly = isAnswered || disabled || submitting;
    const displayValues = isAnswered ? card.selectedValues! : draftValues;
    const isMultiple = card.selectionMode === 'multiple';

    const toggleValue = (value: string) => {
        if (isReadOnly) {
            return;
        }
        if (!isMultiple) {
            setDraftValues([value]);
            return;
        }
        setDraftValues((prev) => (
            prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value]
        ));
    };

    const handleConfirm = async () => {
        if (isReadOnly || draftValues.length === 0) {
            return;
        }
        setSubmitting(true);
        try {
            await onSubmit(card, draftValues);
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="space-y-3 rounded-xl border border-border/60 bg-background p-4 shadow-[0_1px_4px_rgba(0,0,0,0.03)]">
            <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                    <div className="flex items-center gap-2 text-[14.5px] font-medium text-foreground">
                        <ListChecks className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <span>{card.question}</span>
                    </div>
                    {card.description && (
                        <p className="text-[13px] text-muted-foreground">{card.description}</p>
                    )}
                </div>
                {isAnswered && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                        <CheckCircle2 className="h-3 w-3" />
                        已提交
                    </span>
                )}
            </div>

            <div className="space-y-1.5">
                {card.options.map((option) => {
                    const checked = displayValues.includes(option.value);
                    return (
                        <button
                            key={option.value}
                            type="button"
                            disabled={isReadOnly}
                            onClick={() => toggleValue(option.value)}
                            className={cn(
                                'flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors',
                                checked
                                    ? 'border-foreground/25 bg-foreground/[0.05] text-foreground'
                                    : 'border-border/55 bg-muted/20 text-foreground/90',
                                !isReadOnly && 'hover:border-foreground/25 hover:bg-muted/50',
                                isReadOnly && 'cursor-default',
                            )}
                        >
                            <span
                                className={cn(
                                    'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border transition-colors',
                                    isMultiple ? 'rounded-[4px]' : 'rounded-full',
                                    checked
                                        ? 'border-foreground bg-foreground text-background'
                                        : 'border-muted-foreground/40 bg-background',
                                )}
                            >
                                {checked && (
                                    isMultiple
                                        ? <Check className="h-2.5 w-2.5 stroke-[3]" />
                                        : <span className="h-1.5 w-1.5 rounded-full bg-current" />
                                )}
                            </span>
                            <div className="min-w-0 flex-1">
                                <div className="text-[13px] font-medium leading-snug">{option.label}</div>
                                {option.description && (
                                    <div className="mt-0.5 text-xs text-muted-foreground">{option.description}</div>
                                )}
                            </div>
                        </button>
                    );
                })}
            </div>

            {!isAnswered && (
                <div className="flex justify-end">
                    <Button
                        type="button"
                        size="sm"
                        disabled={isReadOnly || draftValues.length === 0}
                        onClick={() => { void handleConfirm(); }}
                    >
                        {submitting && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                        {card.confirmLabel || '确认提交'}
                    </Button>
                </div>
            )}
        </div>
    );
};
