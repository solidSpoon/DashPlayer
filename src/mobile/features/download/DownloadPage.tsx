import { BrandStar } from '../../shared/BrandStar';
import React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
    ArrowLeft,
    CheckCircle2,
    ChevronDown,
    ChevronRight,
    Download,
    Loader2,
    Menu,
    Play,
    Plus,
    Send,
    Square,
    Trash2,
    XCircle,
} from 'lucide-react';
import type {
    MobileDownloadContext,
    MobileDownloadMediaCard,
    MobileDownloadSessionDetail,
    MobileDownloadSessionSummary,
    MobileDownloadTimelineItem,
} from '@/common/contracts/mobile-web';
import type { PiDownloadChoiceCardInfo } from '@/common/contracts/pi-download';
import { mobileApi } from '../../shared/api';
import { useMobileDrawer } from '../../shared/DrawerContext';
import { t, tapFeedback } from '../../shared/lib';

type RenderBlock =
    | { key: string; kind: 'item'; item: Exclude<MobileDownloadTimelineItem, { kind: 'tool' }> }
    | { key: string; kind: 'tool_group'; tools: Array<Extract<MobileDownloadTimelineItem, { kind: 'tool' }>> };

/**
 * 合并连续工具调用、过滤空助手消息与过期下载占位卡片，与桌面端和 Android 端保持一致。
 *
 * @param items 原始时间线条目。
 * @param isRunning 当前会话是否处于运行中。
 * @returns 整理后的渲染块列表。
 */
const buildRenderBlocks = (
    items: MobileDownloadTimelineItem[],
    isRunning: boolean,
): RenderBlock[] => {
    const blocks: RenderBlock[] = [];
    for (const item of items) {
        if (item.kind === 'tool') {
            const prev = blocks[blocks.length - 1];
            if (prev && prev.kind === 'tool_group') {
                prev.tools.push(item);
            } else {
                blocks.push({ key: `tg-${item.id}`, kind: 'tool_group', tools: [item] });
            }
            continue;
        }
        if (item.kind === 'assistant' && item.text.trim() === '') {
            continue;
        }
        if (item.kind === 'media_card' && !isRunning && item.card.state === 'downloading') {
            continue;
        }
        blocks.push({ key: item.id, kind: 'item', item });
    }
    return blocks;
};

/** 阶段文案映射。 */
const phaseLabel = (phase?: string, status?: string): string => {
    switch (phase) {
        case 'checking_env':
            return t('检查下载环境', 'Checking environment');
        case 'analyzing':
            return t('解析视频信息', 'Analyzing link');
        case 'downloading':
            return t('正在下载媒体', 'Downloading media');
        case 'postprocessing':
            return t('正在封装处理', 'Postprocessing');
        case 'completed':
            return t('下载完成', 'Completed');
        case 'error':
            return t('下载出错', 'Error');
        default:
            break;
    }
    switch (status) {
        case 'starting':
            return t('正在启动', 'Starting');
        case 'running':
            return t('下载处理中', 'Running');
        case 'idle':
            return t('已完成 / 待继续', 'Idle');
        case 'aborted':
            return t('已中止', 'Aborted');
        case 'error':
            return t('发生错误', 'Error');
        default:
            return status ?? '';
    }
};

/**
 * 折叠展示连续工具调用步骤组。
 */
const ToolGroupBlock = ({
    tools,
    stageText,
    isLastBlock,
    sessionRunning,
    sessionFailed,
}: {
    tools: Array<Extract<MobileDownloadTimelineItem, { kind: 'tool' }>>;
    stageText: string;
    isLastBlock: boolean;
    sessionRunning: boolean;
    sessionFailed: boolean;
}) => {
    const [expanded, setExpanded] = React.useState(false);
    const hasRunning = tools.some((tool) => tool.status === 'running') || (isLastBlock && sessionRunning);
    const hasError = tools.some((tool) => tool.status === 'error') || (isLastBlock && sessionFailed);
    const title = hasRunning
        ? `${stageText || t('正在执行', 'Running')}...`
        : hasError
            ? t(`执行失败（${tools.length} 步）`, `Failed (${tools.length} steps)`)
            : t(`已完成 ${tools.length} 个执行步骤`, `Completed ${tools.length} steps`);

    return (
        <div className="dl-fold">
            <button
                type="button"
                className="dl-fold-btn"
                onClick={() => setExpanded((prev) => !prev)}
            >
                {hasRunning ? (
                    <Loader2 size={14} className="dl-spin" />
                ) : hasError ? (
                    <XCircle size={14} className="dl-err-icon" />
                ) : (
                    <CheckCircle2 size={14} className="dl-ok-icon" />
                )}
                <span>{title}</span>
                {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
            {expanded && (
                <div className="dl-tool-list">
                    {tools.map((tool) => (
                        <div key={tool.id} className="dl-tool-item">
                            <div className="dl-tool-name">{tool.toolName}</div>
                            {tool.output && (
                                <pre className="dl-tool-out">{tool.output.slice(-800)}</pre>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

/**
 * 交互选择卡片（单选 / 多选）。
 */
const ChoiceCardBlock = ({
    card,
    disabled,
    onSubmit,
}: {
    card: PiDownloadChoiceCardInfo;
    disabled: boolean;
    onSubmit: (choiceId: string, values: string[], summaryText: string) => void;
}) => {
    const answered = Boolean(card.selectedValues && card.selectedValues.length > 0);
    const [selected, setSelected] = React.useState<string[]>(card.selectedValues ?? []);
    const isMulti = card.selectionMode === 'multiple';

    const toggleOption = (value: string): void => {
        if (answered || disabled) {
            return;
        }
        if (isMulti) {
            setSelected((prev) => (prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value]));
        } else {
            setSelected([value]);
        }
    };

    const handleConfirm = (): void => {
        if (selected.length === 0 || answered || disabled) {
            return;
        }
        const labels = card.options
            .filter((opt) => selected.includes(opt.value))
            .map((opt) => opt.label)
            .join('、');
        onSubmit(card.choiceId, selected, `我选择：${labels}`);
    };

    return (
        <div className="dl-card dl-choice-card">
            <div className="dl-card-title">{card.question}</div>
            {card.description && <div className="dl-card-sub">{card.description}</div>}
            <div className="dl-choice-list">
                {card.options.map((opt) => {
                    const checked = selected.includes(opt.value);
                    return (
                        <button
                            key={opt.value}
                            type="button"
                            className={`dl-choice-opt${checked ? ' checked' : ''}`}
                            disabled={answered || disabled}
                            onClick={() => toggleOption(opt.value)}
                        >
                            <span className="dl-choice-label">{opt.label}</span>
                            {opt.description && <span className="dl-choice-desc">{opt.description}</span>}
                        </button>
                    );
                })}
            </div>
            {answered ? (
                <div className="dl-card-sub">{t('已提交选择', 'Selection submitted')}</div>
            ) : (
                <button
                    type="button"
                    className="dl-primary-btn"
                    disabled={selected.length === 0 || disabled}
                    onClick={handleConfirm}
                >
                    {card.confirmLabel || t('确认选择', 'Confirm')}
                </button>
            )}
        </div>
    );
};

/** 下载端未上报百分比时使用不定进度，真实零进度保留空轨道。 */
const DownloadProgress = ({ percent }: { percent?: number | null }) => (
    <div className="dl-progress-track" role="progressbar" aria-label={t('下载进度', 'Download progress')} aria-valuenow={percent ?? undefined}>
        {percent == null
            ? <div className="dl-progress-fill pending" />
            : <div className="dl-progress-fill" style={{ width: `${percent}%` }} />}
    </div>
);

/**
 * 媒体下载进度 / 完成卡片。
 */
const MediaCardBlock = ({
    card,
    opening,
    onWatch,
}: {
    card: MobileDownloadMediaCard;
    opening: boolean;
    onWatch: () => void;
}) => {
    const isReady = card.state === 'ready';
    const meta = [
        card.resolution,
        card.durationText,
        isReady && card.hasSubtitle ? t('下载时已带字幕', 'Downloaded with subtitles') : null,
    ].filter(Boolean).join(' · ');

    return (
        <div className={`dl-card dl-media-card${isReady ? ' ready' : ''}`}>
            <div className="dl-card-title">{card.title || t('视频文件', 'Video')}</div>
            {meta && <div className="dl-card-sub">{meta}</div>}
            {!isReady ? (
                <>
                    <DownloadProgress percent={card.percent} />
                    {card.detail && <div className="dl-card-sub">{card.detail}</div>}
                </>
            ) : card.hasVideo ? (
                <button
                    type="button"
                    className="dl-primary-btn"
                    disabled={opening}
                    onClick={onWatch}
                >
                    <Play size={15} />
                    <span>{t('立即观看', 'Watch now')}</span>
                </button>
            ) : null}
        </div>
    );
};

/**
 * 手机网页版远程下载聊天页。模型最终错误随对话展示，轮询成功不会清除会话失败原因。
 */
const DownloadPage = () => {
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();
    const sharedUrl = params.get('url')?.trim();
    const [context, setContext] = React.useState<MobileDownloadContext | null>(null);
    const [sessions, setSessions] = React.useState<MobileDownloadSessionSummary[]>([]);
    const [activeSessionId, setActiveSessionId] = React.useState<string | null>(null);
    const [activeDetail, setActiveDetail] = React.useState<MobileDownloadSessionDetail | null>(null);
    const [urlInput, setUrlInput] = React.useState('');
    const [messageInput, setMessageInput] = React.useState('');
    const [loading, setLoading] = React.useState(true);
    const [submitting, setSubmitting] = React.useState(false);
    const [openingItemId, setOpeningItemId] = React.useState<string | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const [expandedPrompts, setExpandedPrompts] = React.useState<Record<string, boolean>>({});
    const { openDrawer } = useMobileDrawer();
    const listEndRef = React.useRef<HTMLDivElement>(null);

    const refreshOverview = React.useCallback(async () => {
        try {
            const [ctx, list] = await Promise.all([
                mobileApi.getDownloadContext(),
                mobileApi.listDownloadSessions(),
            ]);
            setContext(ctx);
            setSessions(list);
            setError(null);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setLoading(false);
        }
    }, []);

    const loadSession = React.useCallback(async (sessionId: string) => {
        try {
            const detail = await mobileApi.getDownloadSession(sessionId);
            setActiveDetail(detail);
            setError(null);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err));
        }
    }, []);

    React.useEffect(() => {
        if (!activeSessionId) {
            return;
        }
        let cancelled = false;
        mobileApi.getDownloadSession(activeSessionId)
            .then((detail) => {
                if (!cancelled) {
                    setActiveDetail(detail);
                    setError(null);
                }
            })
            .catch((err: unknown) => {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : String(err));
                }
            });
        return () => {
            cancelled = true;
        };
    }, [activeSessionId]);

    const isRunning = activeDetail?.session.status === 'starting' || activeDetail?.session.status === 'running';

    React.useEffect(() => {
        if (!activeSessionId || !isRunning) {
            return;
        }
        const timer = window.setInterval(() => {
            void loadSession(activeSessionId);
        }, 1400);
        return () => window.clearInterval(timer);
    }, [activeSessionId, isRunning, loadSession]);

    // 仅在任务列表有活动下载时更新进度，页面切换或删除后丢弃旧响应。
    React.useEffect(() => {
        if (activeSessionId || !sessions.some(({ status }) => status === 'starting' || status === 'running')) {
            return;
        }
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            try {
                const list = await mobileApi.listDownloadSessions();
                if (!cancelled) setSessions(list);
            } catch (err: unknown) {
                if (!cancelled) setError(err instanceof Error ? err.message : String(err));
            }
        }, 1800);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [activeSessionId, sessions]);

    const renderBlocks = React.useMemo(
        () => (activeDetail ? buildRenderBlocks(activeDetail.items, isRunning) : []),
        [activeDetail, isRunning],
    );

    React.useEffect(() => {
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        listEndRef.current?.scrollIntoView({ behavior: reduced ? 'instant' : 'smooth' });
    }, [renderBlocks.length]);

    /** 手动输入和安卓分享共用同一个下载入口，失败时保留原链接供重试。 */
    const startDownload = React.useCallback(async (cleaned: string): Promise<void> => {
        setSubmitting(true);
        setError(null);
        try {
            const detail = await mobileApi.startDownload(cleaned);
            setUrlInput('');
            setActiveSessionId(detail.session.sessionId);
            setActiveDetail(detail);
            void refreshOverview();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setSubmitting(false);
        }
    }, [refreshOverview]);

    React.useEffect(() => {
        document.title = `${t('远程下载', 'Download')} · DashPlayer`;
        if (context && (!sharedUrl || submitting)) {
            return;
        }
        let cancelled = false;
        Promise.all([
            mobileApi.getDownloadContext(),
            mobileApi.listDownloadSessions(),
        ]).then(([ctx, list]) => {
            if (cancelled) {
                return;
            }
            setContext(ctx);
            setSessions(list);
            setError(null);
            setLoading(false);
            if (sharedUrl) {
                // 安卓分享只消费一次，普通网页链接仅填入输入框。
                setParams({}, { replace: true });
                setActiveSessionId(null);
                setActiveDetail(null);
                setUrlInput(sharedUrl);
                if (ctx.aiReady && 'DashPlayerNative' in window && /^https?:\/\/\S+$/i.test(sharedUrl)) {
                    void startDownload(sharedUrl);
                }
            }
        }).catch((err: unknown) => {
            if (!cancelled) {
                setError(err instanceof Error ? err.message : String(err));
                setLoading(false);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [context, sharedUrl, setParams, startDownload, submitting]);

    /** 提交用户手动输入的下载链接。 */
    const handleStartDownload = (event: React.FormEvent): void => {
        event.preventDefault();
        if (context?.aiReady && urlInput.trim() && !submitting) {
            void startDownload(urlInput.trim());
        }
    };

    const handleSendMessage = async (
        message: string,
        choiceReply?: { choiceId: string; selectedValues: string[] },
    ): Promise<void> => {
        if (!activeSessionId || !message.trim() || submitting) {
            return;
        }
        setSubmitting(true);
        setError(null);
        try {
            await mobileApi.sendDownloadMessage(activeSessionId, message.trim(), choiceReply);
            if (!choiceReply) {
                setMessageInput('');
            }
            await loadSession(activeSessionId);
            void refreshOverview();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setSubmitting(false);
        }
    };

    const handleAbort = async (): Promise<void> => {
        if (!activeSessionId) {
            return;
        }
        try {
            await mobileApi.abortDownloadSession(activeSessionId);
            await loadSession(activeSessionId);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err));
        }
    };

    /** 删除成功后收拢目标行，失败保留原任务供重试。 */
    const handleDeleteSession = async (sessionId: string, row: HTMLElement): Promise<void> => {
        try {
            await mobileApi.deleteDownloadSession(sessionId);
            tapFeedback();
            if (row.isConnected && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                const collapse = row.animate([
                    { height: `${row.offsetHeight}px`, opacity: 1 },
                    { height: '0px', paddingBlock: '0px', marginBottom: '-8px', opacity: 0 },
                ], { duration: 200, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'forwards' });
                await collapse.finished.catch(() => undefined);
            }
            setSessions((current) => current.filter((item) => item.sessionId !== sessionId));
            if (activeSessionId === sessionId) {
                setActiveSessionId(null);
                setActiveDetail(null);
            }
            void refreshOverview();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err));
        }
    };

    /** 打开下载记录，进入播放页后再检查当前实际匹配的字幕。 */
    const handleOpenVideo = async (itemId: string): Promise<void> => {
        if (!activeSessionId || openingItemId) {
            return;
        }
        setOpeningItemId(itemId);
        try {
            const { watchId } = await mobileApi.openDownloadedVideo(activeSessionId, itemId);
            // 从下载页进入播放页后，返回时固定回到最近播放列表
            navigate(`/watch/${encodeURIComponent(watchId)}`, { replace: true });
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setOpeningItemId(null);
        }
    };

    const aiReady = context?.aiReady;

    return (
        <div className="view dl-view">
            <header className={activeSessionId ? 'dl-head detail' : 'dl-head'}>
                {activeSessionId ? (
                    <button
                        type="button"
                        className="mobile-icon-btn"
                        aria-label={t('返回下载列表', 'Back to downloads')}
                        onClick={() => {
                            setActiveSessionId(null);
                            setActiveDetail(null);
                            void refreshOverview();
                        }}
                    >
                        <ArrowLeft size={20} />
                    </button>
                ) : (
                    <button
                        type="button"
                        className="mobile-icon-btn"
                        aria-label={t('打开菜单', 'Open menu')}
                        onClick={openDrawer}
                    >
                        <Menu size={21} />
                    </button>
                )}
                <div className="dl-head-text">
                    <div className="dl-head-title">
                        {activeDetail?.session.title || t('远程下载', 'Remote download')}
                    </div>
                    <div className="dl-head-sub">
                        {activeDetail
                            ? phaseLabel(activeDetail.session.progress?.phase, activeDetail.session.status)
                            : t('控制电脑端下载视频', 'Download videos on your computer')}
                    </div>
                </div>
                {activeSessionId && (
                    <button
                        type="button"
                        className="mobile-icon-btn"
                        aria-label={t('新建下载', 'New download')}
                        onClick={() => {
                            setActiveSessionId(null);
                            setActiveDetail(null);
                        }}
                    >
                        <Plus size={20} />
                    </button>
                )}
            </header>

            {error && <div className="dl-error-bar"><BrandStar pose="error" size={36} />{error}</div>}

            {loading ? (
                <div className="state">
                    <Loader2 size={24} className="dl-spin" />
                </div>
            ) : !activeSessionId || !activeDetail ? (
                <div className="dl-scroll">
                    {!aiReady && (
                        <div className="dl-warn-card">
                            <strong>{t('电脑端下载助手尚未就绪', 'Download agent not ready')}</strong>
                            <div>{context?.aiIssue || t('请先在电脑端 DashPlayer 配置云端模型', 'Configure cloud AI in desktop DashPlayer first')}</div>
                        </div>
                    )}

                    <form className="dl-form" onSubmit={(e) => void handleStartDownload(e)}>
                        <textarea
                            className="dl-textarea"
                            rows={2}
                            placeholder={t('粘贴视频链接（如 YouTube / B站 等）', 'Paste a video URL')}
                            value={urlInput}
                            onChange={(e) => setUrlInput(e.target.value)}
                        />
                        <button
                            type="submit"
                            className="dl-primary-btn"
                            disabled={!aiReady || !urlInput.trim() || submitting}
                        >
                            {submitting ? <Loader2 size={16} className="dl-spin" /> : <Download size={16} />}
                            <span>{submitting ? t('正在启动...', 'Starting...') : t('开始在电脑端下载', 'Download on computer')}</span>
                        </button>
                    </form>

                    {!error && aiReady && sessions.length === 0 && (
                        <div className="state">
                            <BrandStar pose="blink" />
                            <div className="state-text">{t('还没有下载任务', 'No downloads yet')}</div>
                        </div>
                    )}
                    {sessions.length > 0 && (
                        <div className="dl-sessions">
                            <div className="dl-section-label">{t('最近下载任务', 'Recent downloads')}</div>
                            {sessions.map((session) => (
                                <div key={session.sessionId} className="dl-session-row">
                                    <span className="dl-status-icon" aria-hidden>
                                        {session.status === 'error' || session.progress?.phase === 'error'
                                            ? <XCircle size={19} className="dl-err-icon" />
                                            : session.progress?.phase === 'completed'
                                                ? <CheckCircle2 size={19} className="dl-ok-icon" />
                                                : <Download size={18} />}
                                    </span>
                                    <button
                                        type="button"
                                        className="dl-session-main"
                                        onClick={() => setActiveSessionId(session.sessionId)}
                                    >
                                        <div className="dl-session-title">{session.title || session.url}</div>
                                        <div className="dl-session-meta">
                                            {phaseLabel(session.progress?.phase, session.status)}
                                            {session.progress?.percent != null && (session.status === 'running' || session.status === 'starting')
                                                ? ` · ${Math.round(session.progress.percent)}%`
                                                : ''}
                                        </div>
                                        {(session.status === 'running' || session.status === 'starting') && (
                                            <DownloadProgress percent={session.progress?.percent} />
                                        )}
                                    </button>
                                    <button
                                        type="button"
                                        className="dl-del-btn"
                                        aria-label={t('删除会话', 'Delete session')}
                                        onClick={(event) => void handleDeleteSession(session.sessionId, event.currentTarget.parentElement!)}
                                    >
                                        <Trash2 size={16} />
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            ) : (
                <>
                    <div className="dl-chat-scroll">
                        {renderBlocks.map((block, index) => {
                            const isLast = index === renderBlocks.length - 1;
                            if (block.kind === 'tool_group') {
                                return (
                                    <ToolGroupBlock
                                        key={block.key}
                                        tools={block.tools}
                                        stageText={phaseLabel(activeDetail.session.progress?.phase, activeDetail.session.status)}
                                        isLastBlock={isLast}
                                        sessionRunning={isRunning}
                                        sessionFailed={activeDetail.session.status === 'error'}
                                    />
                                );
                            }
                            const item = block.item;
                            if (item.kind === 'system' || (item.kind === 'user' && item.isInitialPrompt)) {
                                const opened = Boolean(expandedPrompts[item.id]);
                                return (
                                    <div key={item.id} className="dl-fold">
                                        <button
                                            type="button"
                                            className="dl-fold-btn"
                                            onClick={() => setExpandedPrompts((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                                        >
                                            {opened ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                            <span>{t('系统提示词', 'System prompt')}</span>
                                        </button>
                                        {opened && <pre className="dl-tool-out">{item.text}</pre>}
                                    </div>
                                );
                            }
                            if (item.kind === 'user') {
                                return (
                                    <div key={item.id} className="dl-user-row">
                                        <div className="dl-user-bubble">{item.text}</div>
                                    </div>
                                );
                            }
                            if (item.kind === 'assistant') {
                                return (
                                    <div key={item.id} className="dl-assistant-text">
                                        {item.text.trim()}
                                    </div>
                                );
                            }
                            if (item.kind === 'choice_card') {
                                return (
                                    <ChoiceCardBlock
                                        key={item.id}
                                        card={item.card}
                                        disabled={isRunning || submitting}
                                        onSubmit={(choiceId, values, summary) => {
                                            void handleSendMessage(summary, { choiceId, selectedValues: values });
                                        }}
                                    />
                                );
                            }
                            if (item.kind === 'media_card') {
                                return (
                                    <MediaCardBlock
                                        key={item.id}
                                        card={item.card}
                                        opening={openingItemId === item.id}
                                        onWatch={() => void handleOpenVideo(item.id)}
                                    />
                                );
                            }
                            if (item.kind === 'stderr' && item.text.trim()) {
                                const opened = Boolean(expandedPrompts[item.id]);
                                return (
                                    <div key={item.id} className="dl-fold">
                                        <button
                                            type="button"
                                            className="dl-fold-btn"
                                            onClick={() => setExpandedPrompts((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                                        >
                                            {opened ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                            <span>{t('诊断输出', 'Diagnostic output')}</span>
                                        </button>
                                        {opened && <pre className="dl-tool-out">{item.text}</pre>}
                                    </div>
                                );
                            }
                            return null;
                        })}
                        {activeDetail.error && (
                            <div className="dl-error-bar" role="alert">
                                <BrandStar pose="error" size={36} />
                                {activeDetail.error}
                            </div>
                        )}
                        <div ref={listEndRef} />
                    </div>

                    <form
                        className="dl-composer"
                        onSubmit={(e) => {
                            e.preventDefault();
                            void handleSendMessage(messageInput);
                        }}
                    >
                        <input
                            type="text"
                            className="dl-input"
                            placeholder={isRunning ? t('下载助手执行中...', 'Running...') : t('输入补充要求...', 'Send follow-up...')}
                            disabled={isRunning || submitting}
                            value={messageInput}
                            onChange={(e) => setMessageInput(e.target.value)}
                        />
                        {isRunning ? (
                            <button
                                type="button"
                                className="dl-stop-btn"
                                aria-label={t('中止', 'Abort')}
                                onClick={() => void handleAbort()}
                            >
                                <Square size={16} />
                            </button>
                        ) : (
                            <button
                                type="submit"
                                className="dl-send-btn"
                                aria-label={t('发送', 'Send')}
                                disabled={!messageInput.trim() || submitting}
                            >
                                <Send size={16} />
                            </button>
                        )}
                    </form>
                </>
            )}
        </div>
    );
};

export default DownloadPage;
