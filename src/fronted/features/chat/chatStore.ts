/**
 * 管理全屏 Pi 视频学习工作台的会话列表、实时消息流与上下文锚点。
 */
import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { usePlayer } from '@/fronted/features/player/playerStore';
import useFile from '@/fronted/features/file-browser/fileStore';
import useTranslation from '@/fronted/features/player/translationStore';
import { learningApi } from '@/fronted/features/chat/learningApi';
import MediaUtil from '@/common/utils/MediaUtil';
import type { Sentence } from '@/common/types/SentenceC';
import type {
    PiLearningAnchor,
    PiLearningContextVO,
    PiLearningSendMessageRequest,
    PiLearningSessionDetailVO,
    PiLearningSessionStatus,
    PiLearningSessionVO,
    PiLearningStreamEvent,
    PiLearningTimelineItem,
} from '@/common/contracts/pi-learning';
import { getRendererLogger } from '@/fronted/log/simple-logger';

const logger = getRendererLogger('LearningStore');

/** 左侧会话栏筛选模式。 */
export type LearningSessionFilter = 'current' | 'all';

/** 视频学习工作台状态。 */
export type ChatPanelState = {
    /** 学习页是否处于可见状态（为 false 时保持播放器完整可见）。 */
    learningVisible: boolean;
    /** 全部历史与活跃会话摘要列表（按最近更新时间倒序）。 */
    sessions: PiLearningSessionVO[];
    /** 当前选中的会话 ID；为 null 表示处于新建对话草稿态。 */
    activeSessionId: string | null;
    /** 当前选中会话摘要。 */
    activeSession: PiLearningSessionVO | null;
    /** 当前选中会话的时间线条目。 */
    items: PiLearningTimelineItem[];
    /** 当前选中会话最近一次错误。 */
    error: string | null;
    /** Pi 运行环境与云端模型就绪上下文。 */
    context: PiLearningContextVO | null;
    /** 左侧会话栏过滤模式：仅看当前视频或查看全部视频。 */
    sessionFilter: LearningSessionFilter;
    /** 附着在输入框上方的当前位置/台词上下文胶囊（可手动移除）。 */
    attachedAnchor: PiLearningAnchor | null;
    /** 受控输入框文本。 */
    input: string;
    /** 是否正在刷新会话列表。 */
    loadingSessions: boolean;
    /** 是否正在加载某条会话详情。 */
    loadingDetail: boolean;
    /** 当前是否正在提交发送请求。 */
    sending: boolean;
};

/** 视频学习工作台动作集合。 */
export type ChatPanelActions = {
    /** 打开学习页，暂停主播放器，刷新环境与历史列表并附带当前位置锚点。 */
    openLearning: () => Promise<void>;
    /** 切换学习页显隐：已打开时返回播放画面，未打开时进入学习页。 */
    toggleLearning: () => Promise<void>;
    /** 隐藏学习页返回播放画面（不销毁会话，后台继续运行）。 */
    hideLearning: () => void;
    /** 切换播放视频时重置当前草稿选中状态并退出学习页（保留持久化历史）。 */
    onVideoChanged: () => void;
    /** 刷新 Pi 运行环境与模型配置状态。 */
    refreshContext: () => Promise<void>;
    /** 刷新会话列表；必要时自动选中当前视频最近一条会话。 */
    refreshSessions: (options?: { autoSelectLatestForCurrentVideo?: boolean }) => Promise<void>;
    /** 选中并加载某条历史会话详情。 */
    selectSession: (sessionId: string) => Promise<void>;
    /** 切回新建对话空白屏（自动挂上当前播放句子作为上下文胶囊）。 */
    startNewSession: () => void;
    /** 删除指定历史会话。 */
    deleteSession: (sessionId: string) => Promise<void>;
    /** 切换左侧过滤模式（当前视频 / 全部）。 */
    setSessionFilter: (filter: LearningSessionFilter) => void;
    /** 用单条字幕句构建或更新输入框上下文胶囊。 */
    setAnchorFromSentence: (sentence: Sentence) => void;
    /** 清空输入框上方的上下文胶囊。 */
    clearAttachedAnchor: () => void;
    /** 重新把当前播放位置挂回上下文胶囊。 */
    reattachCurrentSentence: () => void;
    /** 更新输入框文本。 */
    setInput: (input: string) => void;
    /** 发送提问或交互选择回复到后端 Pi Agent。 */
    sendMessage: (
        text: string,
        choiceReply?: PiLearningSendMessageRequest['choiceReply'],
    ) => Promise<void>;
    /** 中止当前活跃会话的 Agent 生成。 */
    abortActiveSession: () => Promise<void>;
    /** 处理来自主进程推送的 `learning/pi-event` 流式事件。 */
    applyStreamEvent: (event: PiLearningStreamEvent) => void;
};

let localItemSeq = 0;
const nextLocalItemId = (): string => {
    localItemSeq += 1;
    return `lr-item-${localItemSeq}`;
};

/**
 * 把字幕句转换为学习工作台上下文锚点（优先携带内置中文或当前翻译库译文）。
 */
export function buildAnchorFromSentence(sentence: Sentence): PiLearningAnchor {
    const translated = useTranslation.getState().translations.get(sentence.translationKey || '');
    const translation = (sentence.textZH || translated || '').trim() || undefined;
    return {
        startIndex: sentence.index,
        endIndex: sentence.index,
        startTime: sentence.start,
        endTime: sentence.end,
        text: sentence.text,
        translation,
    };
}

const deriveCurrentVideoTitle = (): string => {
    const videoPath = useFile.getState().videoPath;
    if (!videoPath) {
        return '当前视频';
    }
    return MediaUtil.fileName(videoPath) || videoPath;
};

const initialState = (): ChatPanelState => ({
    learningVisible: false,
    sessions: [],
    activeSessionId: null,
    activeSession: null,
    items: [],
    error: null,
    context: null,
    sessionFilter: 'current',
    attachedAnchor: null,
    input: '',
    loadingSessions: false,
    loadingDetail: false,
    sending: false,
});

const useChatPanel = create(
    subscribeWithSelector<ChatPanelState & ChatPanelActions>((set, get) => ({
        ...initialState(),

        openLearning: async () => {
            usePlayer.getState().pause();
            const currentSentence = usePlayer.getState().currentSentence;
            const currentVideoId = useFile.getState().videoId;
            const currentAnchor = currentSentence ? buildAnchorFromSentence(currentSentence) : null;

            set((state) => ({
                learningVisible: true,
                // 每次打开学习页默认挂上当前看到的这一句，方便立即发问
                attachedAnchor: currentAnchor ?? state.attachedAnchor,
            }));

            const shouldAutoSelect =
                !get().activeSessionId
                || (currentVideoId !== null && get().activeSession?.videoId !== currentVideoId);

            await Promise.allSettled([
                get().refreshContext(),
                get().refreshSessions({ autoSelectLatestForCurrentVideo: shouldAutoSelect }),
            ]);
        },

        toggleLearning: async () => {
            if (get().learningVisible) {
                get().hideLearning();
                return;
            }
            await get().openLearning();
        },

        hideLearning: () => {
            set({ learningVisible: false });
        },

        onVideoChanged: () => {
            set({
                learningVisible: false,
                activeSessionId: null,
                activeSession: null,
                items: [],
                error: null,
                attachedAnchor: null,
                input: '',
                sessionFilter: 'current',
            });
        },

        refreshContext: async () => {
            try {
                const context = await learningApi.getContext();
                set({ context });
            } catch (error) {
                logger.warn('failed to fetch pi learning context', {
                    error: error instanceof Error ? error.message : String(error),
                });
            }
        },

        refreshSessions: async (options) => {
            set({ loadingSessions: true });
            try {
                const sessions = await learningApi.listSessions();
                set({ sessions, loadingSessions: false });

                if (options?.autoSelectLatestForCurrentVideo) {
                    const videoId = useFile.getState().videoId;
                    const latestForCurrent = videoId
                        ? sessions.find((item) => item.videoId === videoId)
                        : undefined;
                    if (latestForCurrent) {
                        await get().selectSession(latestForCurrent.sessionId);
                    }
                }
            } catch (error) {
                logger.warn('failed to list pi learning sessions', {
                    error: error instanceof Error ? error.message : String(error),
                });
                set({ loadingSessions: false });
            }
        },

        selectSession: async (sessionId: string) => {
            set({ loadingDetail: true, error: null });
            try {
                const detail = await learningApi.getSession(sessionId);
                if (!detail) {
                    set({ loadingDetail: false });
                    return;
                }
                set((state) => {
                    const exists = state.sessions.some((item) => item.sessionId === detail.session.sessionId);
                    const nextSessions = exists
                        ? state.sessions.map((item) => (
                            item.sessionId === detail.session.sessionId ? detail.session : item
                        ))
                        : [detail.session, ...state.sessions];
                    return {
                        sessions: nextSessions,
                        activeSessionId: detail.session.sessionId,
                        activeSession: detail.session,
                        items: detail.items,
                        error: detail.error,
                        loadingDetail: false,
                    };
                });
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                logger.error('failed to load learning session detail', { sessionId, error: message });
                set({ loadingDetail: false, error: message });
            }
        },

        startNewSession: () => {
            const currentSentence = usePlayer.getState().currentSentence;
            set({
                activeSessionId: null,
                activeSession: null,
                items: [],
                error: null,
                attachedAnchor: currentSentence ? buildAnchorFromSentence(currentSentence) : null,
            });
        },

        deleteSession: async (sessionId: string) => {
            await learningApi.deleteSession(sessionId);
            set((state) => {
                const nextSessions = state.sessions.filter((item) => item.sessionId !== sessionId);
                if (state.activeSessionId === sessionId) {
                    return {
                        sessions: nextSessions,
                        activeSessionId: null,
                        activeSession: null,
                        items: [],
                        error: null,
                    };
                }
                return { sessions: nextSessions };
            });
        },

        setSessionFilter: (sessionFilter: LearningSessionFilter) => {
            set({ sessionFilter });
        },

        setAnchorFromSentence: (sentence: Sentence) => {
            set({ attachedAnchor: buildAnchorFromSentence(sentence) });
        },

        clearAttachedAnchor: () => {
            set({ attachedAnchor: null });
        },

        reattachCurrentSentence: () => {
            const currentSentence = usePlayer.getState().currentSentence;
            if (currentSentence) {
                set({ attachedAnchor: buildAnchorFromSentence(currentSentence) });
            }
        },

        setInput: (input: string) => {
            set({ input });
        },

        sendMessage: async (text: string, choiceReply) => {
            const trimmed = text.trim();
            if (!trimmed || get().sending) {
                return;
            }
            const fileState = useFile.getState();
            const videoId = fileState.videoId;
            if (!videoId) {
                throw new Error('当前没有打开的视频，无法发送学习消息');
            }
            const playerState = usePlayer.getState();
            const activeSessionId = get().activeSessionId ?? undefined;
            const anchor = choiceReply ? undefined : (get().attachedAnchor ?? undefined);

            set({ sending: true, error: null });
            if (!choiceReply) {
                set({ input: '' });
            }

            try {
                const response = await learningApi.sendMessage({
                    sessionId: activeSessionId,
                    videoId,
                    videoTitle: deriveCurrentVideoTitle(),
                    videoPath: fileState.videoPath ?? undefined,
                    subtitleHash: fileState.srtHash ?? undefined,
                    message: trimmed,
                    anchor,
                    playbackProgress: {
                        currentSentenceIndex: playerState.currentSentence?.index,
                        totalSentences: playerState.sentences.length,
                        currentTime: playerState.getExactPlayTime(),
                    },
                    choiceReply,
                });

                applyDetailIfNewer(set, response.detail);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                set({ error: message });
                throw error;
            } finally {
                set({ sending: false });
            }
        },

        abortActiveSession: async () => {
            const sessionId = get().activeSessionId;
            if (!sessionId) {
                return;
            }
            await learningApi.abort(sessionId);
        },

        applyStreamEvent: (event: PiLearningStreamEvent) => {
            set((state) => {
                const nextSessions = state.sessions.map((item) => {
                    if (item.sessionId !== event.sessionId) {
                        return item;
                    }
                    if (event.kind === 'status') {
                        return { ...item, status: event.status, updatedAt: Date.now() };
                    }
                    return { ...item, updatedAt: Date.now() };
                });

                if (state.activeSessionId !== event.sessionId || !state.activeSession) {
                    return { sessions: nextSessions };
                }

                if (event.kind === 'status') {
                    const nextStatus: PiLearningSessionStatus = event.status;
                    const isTerminated = nextStatus !== 'running' && nextStatus !== 'starting';
                    const nextItems = isTerminated
                        ? state.items.map((item) => (
                            item.kind === 'assistant' && item.streaming
                                ? { ...item, streaming: false }
                                : item
                        ))
                        : state.items;
                    return {
                        sessions: nextSessions,
                        activeSession: { ...state.activeSession, status: nextStatus, updatedAt: Date.now() },
                        items: nextItems,
                        error: event.error ?? (nextStatus === 'running' ? null : state.error),
                    };
                }

                if (event.kind === 'user_message') {
                    // 避免与 sendMessage 返回 detail 后的初始化条目重复追加
                    const lastItem = state.items[state.items.length - 1];
                    if (
                        lastItem?.kind === 'user'
                        && lastItem.text === event.text
                        && Math.abs(lastItem.timestamp - event.timestamp) < 2000
                    ) {
                        return { sessions: nextSessions };
                    }
                    return {
                        sessions: nextSessions,
                        items: [
                            ...state.items,
                            {
                                id: nextLocalItemId(),
                                kind: 'user',
                                text: event.text,
                                anchor: event.anchor,
                                timestamp: event.timestamp,
                            },
                        ],
                    };
                }

                if (event.kind === 'assistant_start') {
                    return {
                        sessions: nextSessions,
                        items: [
                            ...state.items,
                            {
                                id: nextLocalItemId(),
                                kind: 'assistant',
                                text: '',
                                thinking: '',
                                streaming: true,
                            },
                        ],
                    };
                }

                if (event.kind === 'assistant_text_delta' || event.kind === 'assistant_thinking_delta') {
                    const nextItems = [...state.items];
                    let targetIndex = -1;
                    for (let i = nextItems.length - 1; i >= 0; i -= 1) {
                        if (nextItems[i].kind === 'assistant') {
                            targetIndex = i;
                            break;
                        }
                    }
                    if (targetIndex === -1) {
                        nextItems.push({
                            id: nextLocalItemId(),
                            kind: 'assistant',
                            text: event.kind === 'assistant_text_delta' ? event.delta : '',
                            thinking: event.kind === 'assistant_thinking_delta' ? event.delta : '',
                            streaming: true,
                        });
                        return { sessions: nextSessions, items: nextItems };
                    }
                    const target = nextItems[targetIndex];
                    if (target.kind === 'assistant') {
                        nextItems[targetIndex] = {
                            ...target,
                            text: event.kind === 'assistant_text_delta' ? target.text + event.delta : target.text,
                            thinking: event.kind === 'assistant_thinking_delta' ? target.thinking + event.delta : target.thinking,
                        };
                    }
                    return { sessions: nextSessions, items: nextItems };
                }

                if (event.kind === 'assistant_end') {
                    const nextItems = [...state.items];
                    for (let i = nextItems.length - 1; i >= 0; i -= 1) {
                        const item = nextItems[i];
                        if (item.kind === 'assistant' && item.streaming) {
                            nextItems[i] = { ...item, streaming: false };
                            break;
                        }
                    }
                    return { sessions: nextSessions, items: nextItems };
                }

                if (event.kind === 'tool_start') {
                    return {
                        sessions: nextSessions,
                        items: [
                            ...state.items,
                            {
                                id: nextLocalItemId(),
                                kind: 'tool',
                                toolCallId: event.toolCallId,
                                toolName: event.toolName,
                                args: event.args,
                                output: '',
                                status: 'running',
                            },
                        ],
                    };
                }

                if (event.kind === 'tool_update') {
                    const nextItems = state.items.map((item) => {
                        if (item.kind === 'tool' && item.toolCallId === event.toolCallId) {
                            return { ...item, output: event.output };
                        }
                        return item;
                    });
                    return { sessions: nextSessions, items: nextItems };
                }

                if (event.kind === 'tool_end') {
                    const nextItems = state.items.map((item) => {
                        if (item.kind === 'tool' && item.toolCallId === event.toolCallId) {
                            return {
                                ...item,
                                output: event.output || item.output,
                                status: event.isError ? ('error' as const) : ('success' as const),
                            };
                        }
                        return item;
                    });
                    return { sessions: nextSessions, items: nextItems };
                }

                if (event.kind === 'citation_card') {
                    const nextItems = [...state.items];
                    const existingIndex = nextItems.findIndex(
                        (item) => item.kind === 'citation_card' && item.card.citationId === event.card.citationId,
                    );
                    if (existingIndex !== -1) {
                        nextItems[existingIndex] = {
                            ...nextItems[existingIndex],
                            kind: 'citation_card',
                            card: event.card,
                        };
                    } else {
                        nextItems.push({
                            id: nextLocalItemId(),
                            kind: 'citation_card',
                            card: event.card,
                        });
                    }
                    return { sessions: nextSessions, items: nextItems };
                }

                if (event.kind === 'choice_card') {
                    const nextItems = [...state.items];
                    const existingIndex = nextItems.findIndex(
                        (item) => item.kind === 'choice_card' && item.card.choiceId === event.card.choiceId,
                    );
                    if (existingIndex !== -1) {
                        nextItems[existingIndex] = {
                            ...nextItems[existingIndex],
                            kind: 'choice_card',
                            card: event.card,
                        };
                    } else {
                        nextItems.push({
                            id: nextLocalItemId(),
                            kind: 'choice_card',
                            card: event.card,
                        });
                    }
                    return { sessions: nextSessions, items: nextItems };
                }

                if (event.kind === 'stderr') {
                    const last = state.items[state.items.length - 1];
                    if (last && last.kind === 'stderr') {
                        const nextItems = [...state.items];
                        nextItems[nextItems.length - 1] = {
                            ...last,
                            text: last.text + event.text,
                        };
                        return { sessions: nextSessions, items: nextItems };
                    }
                    return {
                        sessions: nextSessions,
                        items: [
                            ...state.items,
                            {
                                id: nextLocalItemId(),
                                kind: 'stderr',
                                text: event.text,
                            },
                        ],
                    };
                }

                return { sessions: nextSessions };
            });
        },
    })),
);

function applyDetailIfNewer(
    set: (fn: (state: ChatPanelState) => Partial<ChatPanelState>) => void,
    detail: PiLearningSessionDetailVO,
): void {
    set((state) => {
        const exists = state.sessions.some((item) => item.sessionId === detail.session.sessionId);
        const nextSessions = exists
            ? state.sessions.map((item) => (item.sessionId === detail.session.sessionId ? detail.session : item))
            : [detail.session, ...state.sessions];
        // 若流式事件已先写入更长的时间线，保留当前更长条目并只补齐会话头部与 ID
        const shouldKeepCurrentItems =
            state.activeSessionId === detail.session.sessionId
            && state.items.length > detail.items.length;

        return {
            sessions: nextSessions.sort((a, b) => b.updatedAt - a.updatedAt),
            activeSessionId: detail.session.sessionId,
            activeSession: detail.session,
            items: shouldKeepCurrentItems ? state.items : detail.items,
            error: detail.error,
        };
    });
}

export default useChatPanel;
