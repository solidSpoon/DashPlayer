/**
 * Pi 视频学习会话状态。
 */
export type PiLearningSessionStatus = 'starting' | 'running' | 'idle' | 'aborted' | 'error' | 'closed';

/**
 * 附加到提问上的视频位置/台词上下文锚点。
 */
export interface PiLearningAnchor {
    /** 起始字幕索引。 */
    startIndex: number;
    /** 结束字幕索引（单句时与 startIndex 相同）。 */
    endIndex: number;
    /** 片段开始时间（秒）。 */
    startTime: number;
    /** 片段结束时间（秒）。 */
    endTime: number;
    /** 英文原文。 */
    text: string;
    /** 可选中文译文。 */
    translation?: string;
}

/**
 * 交互提问卡片选项。
 */
export interface PiLearningChoiceOption {
    /** 选项唯一标识值（回传给 Agent）。 */
    value: string;
    /** 面向用户展示的主文案。 */
    label: string;
    /** 可选的补充说明。 */
    description?: string;
}

/**
 * 对话流中的交互提问卡片（由 `ask_user` 工具生成）。
 */
export interface PiLearningChoiceCardInfo {
    /** 本次提问的唯一标识（与 toolCallId 对应）。 */
    choiceId: string;
    /** 提问标题。 */
    question: string;
    /** 可选的补充说明。 */
    description?: string;
    /** 选择模式：single（单选）或 multiple（多选）。 */
    selectionMode: 'single' | 'multiple';
    /** 可选项列表。 */
    options: PiLearningChoiceOption[];
    /** 确认按钮文案（可选）。 */
    confirmLabel?: string;
    /** 用户已提交的选择值列表；非空表示该卡片已作答并进入只读态。 */
    selectedValues?: string[];
}

/**
 * AI 引用的单条字幕依据。
 */
export interface PiLearningCitationLine {
    /** 字幕索引。 */
    index: number;
    /** 字幕原文。 */
    text: string;
    /** 可选中文译文。 */
    translation?: string;
    /** 可选说明或标注。 */
    note?: string;
    /** 从字幕缓存补全的开始时间（秒）。 */
    startTime?: number;
    /** 从字幕缓存补全的结束时间（秒）。 */
    endTime?: number;
}

/**
 * 对话流中的台词引用卡片（由 `cite_subtitles` 工具生成）。
 */
export interface PiLearningCitationCardInfo {
    /** 本次引用卡片标识（与 toolCallId 对应）。 */
    citationId: string;
    /** 卡片标题（可选）。 */
    title?: string;
    /** 引用的字幕条目列表。 */
    lines: PiLearningCitationLine[];
}

/**
 * 对话流中的消息条目（前后端持久化共用结构）。
 */
export type PiLearningTimelineItem =
    | {
        id: string;
        kind: 'user';
        text: string;
        anchor?: PiLearningAnchor;
        timestamp: number;
    }
    | {
        id: string;
        kind: 'assistant';
        text: string;
        thinking: string;
        streaming: boolean;
    }
    | {
        id: string;
        kind: 'tool';
        toolCallId: string;
        toolName: string;
        args?: unknown;
        output: string;
        status: 'running' | 'success' | 'error';
    }
    | {
        id: string;
        kind: 'citation_card';
        card: PiLearningCitationCardInfo;
    }
    | {
        id: string;
        kind: 'choice_card';
        card: PiLearningChoiceCardInfo;
    }
    | {
        id: string;
        kind: 'stderr';
        text: string;
    };

/**
 * Pi 视频学习会话摘要信息。
 */
export interface PiLearningSessionVO {
    /** 会话唯一标识。 */
    sessionId: string;
    /** 所属视频 ID（watch_history.id）。 */
    videoId: string;
    /** 所属视频标题（文件名或展示名）。 */
    videoTitle: string;
    /** 所属视频路径（可选）。 */
    videoPath?: string;
    /** 会话标题（首条消息自动提炼）。 */
    title: string;
    /** 最近一次同步到工作区的字幕哈希（可选）。 */
    subtitleHash?: string;
    /** 当前会话状态。 */
    status: PiLearningSessionStatus;
    /** 创建时间戳（毫秒）。 */
    createdAt: number;
    /** 最近更新时间戳（毫秒）。 */
    updatedAt: number;
}

/**
 * Pi 视频学习会话完整详情（含持久化对话时间线）。
 */
export interface PiLearningSessionDetailVO {
    /** 会话摘要。 */
    session: PiLearningSessionVO;
    /** 持久化的对话与工具执行时间线。 */
    items: PiLearningTimelineItem[];
    /** 最近一次错误信息（无错误时为 null）。 */
    error: string | null;
}

/**
 * 视频学习工作台基础上下文（含 Pi 运行环境与云端 AI 就绪状态）。
 */
export interface PiLearningContextVO {
    /** 受管 Pi 运行环境是否已安装。 */
    piInstalled: boolean;
    /** 视频学习所需的云端 AI 凭据与模型是否已就绪。 */
    aiReady: boolean;
    /** 未就绪时的明确提示信息（含缺失 Pi 或云端模型说明）。 */
    aiIssue?: string;
    /** 当前选中的模型 ID（就绪时提供）。 */
    modelId?: string;
}

/**
 * 当前观看进度快照（用于防剧透与语境定位）。
 */
export interface PiLearningPlaybackProgress {
    /** 当前观看的字幕索引（可选）。 */
    currentSentenceIndex?: number;
    /** 全片字幕总句数（可选）。 */
    totalSentences?: number;
    /** 当前播放时间戳（秒，可选）。 */
    currentTime?: number;
}

/**
 * 向视频学习会话发送消息请求（sessionId 为空时自动创建新会话）。
 */
export interface PiLearningSendMessageRequest {
    /** 现有会话 ID；不传则新建会话。 */
    sessionId?: string;
    /** 所属视频 ID。 */
    videoId: string;
    /** 所属视频标题。 */
    videoTitle: string;
    /** 所属视频路径（可选）。 */
    videoPath?: string;
    /** 当前挂载的字幕缓存键（可选）。 */
    subtitleHash?: string;
    /** 用户提问文本。 */
    message: string;
    /** 附带的当前位置/台词上下文（可选）。 */
    anchor?: PiLearningAnchor;
    /** 当前观看进度（可选）。 */
    playbackProgress?: PiLearningPlaybackProgress;
    /** 若本次消息来自交互选择卡片，附带卡片 ID 与已选值以持久化锁定卡片状态。 */
    choiceReply?: {
        choiceId: string;
        selectedValues: string[];
    };
}

/**
 * 发送消息后的即时返回（便于新建会话立即同步本地视图）。
 */
export interface PiLearningSendMessageResponse {
    /** 创建或复用的会话 ID。 */
    sessionId: string;
    /** 当前会话完整详情。 */
    detail: PiLearningSessionDetailVO;
}

/**
 * 针对指定 Pi 视频学习会话的操作请求。
 */
export interface PiLearningSessionActionRequest {
    /** 会话唯一标识。 */
    sessionId: string;
}

/**
 * 从 Pi RPC 进程转发到前端的视频学习实时事件。
 */
export type PiLearningStreamEvent =
    | {
        sessionId: string;
        kind: 'status';
        status: PiLearningSessionStatus;
        error?: string;
    }
    | {
        sessionId: string;
        kind: 'user_message';
        text: string;
        anchor?: PiLearningAnchor;
        timestamp: number;
    }
    | {
        sessionId: string;
        kind: 'assistant_start';
    }
    | {
        sessionId: string;
        kind: 'assistant_text_delta';
        delta: string;
    }
    | {
        sessionId: string;
        kind: 'assistant_thinking_delta';
        delta: string;
    }
    | {
        sessionId: string;
        kind: 'assistant_end';
    }
    | {
        sessionId: string;
        kind: 'tool_start';
        toolCallId: string;
        toolName: string;
        args?: unknown;
    }
    | {
        sessionId: string;
        kind: 'tool_update';
        toolCallId: string;
        toolName: string;
        output: string;
    }
    | {
        sessionId: string;
        kind: 'tool_end';
        toolCallId: string;
        toolName: string;
        output: string;
        isError: boolean;
    }
    | {
        sessionId: string;
        kind: 'citation_card';
        card: PiLearningCitationCardInfo;
    }
    | {
        sessionId: string;
        kind: 'choice_card';
        card: PiLearningChoiceCardInfo;
    }
    | {
        sessionId: string;
        kind: 'stderr';
        text: string;
    };
