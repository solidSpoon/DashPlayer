import type { DictionaryCard, OpenAIDictionaryResult } from '@/common/types/DictionaryResult';
import type {
    PiDownloadChoiceCardInfo,
    PiDownloadProgressInfo,
    PiDownloadSessionStatus,
} from '@/common/contracts/pi-download';
import type { TranscriptPhase } from '@/common/contracts/transcript/transcript-task';

/** 移动词卡沿用桌面端结果，是否还需生成由电脑端的语境设置决定。 */
export interface MobileDictionaryCard extends DictionaryCard {
    needsGeneration: boolean;
}

/**
 * 手机版页面使用的最近播放条目。
 *
 * 只包含列表展示需要的字段，不暴露本机绝对路径。
 */
export interface MobileRecentItem {
    /** 观看记录 ID，手机页用它拉取播放详情。 */
    id: string;
    /** 主标题：普通视频取文件名，目录记录取目录名。 */
    title: string;
    /** 副标题：普通视频取所在目录名，目录记录取最近播放的文件名。 */
    subtitle: string;
    /** 是否为目录集合记录。 */
    isFolder: boolean;
    /** 是否为纯音频。 */
    isAudio: boolean;
    /** 最近播放时间，ISO 8601 字符串。 */
    updatedAt: string;
    /** 上次播放到的位置，单位秒。 */
    position: number;
    /** 列表大图地址；纯音频不使用该地址。 */
    thumbnailUrl: string;
}

/**
 * 手机版字幕行。
 */
export interface MobileSubtitleLine {
    /** 开始时间，已应用用户在桌面端做过的字幕时间轴调整，单位秒。 */
    start: number;
    /** 结束时间，已应用时间轴调整，单位秒。 */
    end: number;
    /** 英文字幕原文。 */
    en: string;
    /** 字幕文件自带的中文原文；没有时为空字符串。 */
    zh: string;
}

/**
 * 手机版播放详情。
 */
export interface MobileWatchDetail {
    /** 观看记录 ID。 */
    id: string;
    /** 主标题。 */
    title: string;
    /** 副标题。 */
    subtitle: string;
    /** 是否为纯音频。 */
    isAudio: boolean;
    /** 视频流地址，支持 Range 请求。 */
    streamUrl: string;
    /** 视频首帧就绪前展示的进度封面，与最近播放列表共用缓存。 */
    thumbnailUrl: string;
    /** 上次播放位置，单位秒。 */
    currentPosition: number;
    /** 字幕行；没有匹配到字幕时为空数组。 */
    subtitles: MobileSubtitleLine[];
    /** 字幕与视频疑似不匹配，用于页面提示。 */
    subtitleMismatchSuspected: boolean;
}

/**
 * 手机端词汇随机浏览的候选单词条目。
 */
export interface MobileWanderWordItem {
    /** 词表中的基础单词。 */
    word: string;
    /** 该单词下可用的有效学习片段数量（不含不喜欢）。 */
    clipCount: number;
}

/**
 * 手机端词汇学习片段中的上下文字幕行。
 */
export interface MobileVocabularyClipLine {
    /** 字幕行索引。 */
    index: number;
    /** 片段内相对开始时间，单位秒。 */
    start: number;
    /** 片段内相对结束时间，单位秒。 */
    end: number;
    /** 英文字幕原文。 */
    en: string;
    /** 中文翻译原文；没有时为空字符串。 */
    zh: string;
    /** 是否为命中目标单词的核心字幕句。 */
    isClip: boolean;
}

/**
 * 手机端词汇学习片段条目。
 */
export interface MobileVocabularyClipItem {
    /** 片段唯一键。 */
    key: string;
    /** 所属源视频名称。 */
    videoName: string;
    /** 片段视频流地址，支持 Range 请求。 */
    streamUrl: string;
    /** 片段首帧封面图地址（JPG，用于翻页过渡与开播前垫图）。 */
    thumbnailUrl: string;
    /** 片段上下文双语字幕行。 */
    clipContent: MobileVocabularyClipLine[];
    /** 片段关联的生词及命中的词形列表。 */
    vocabulary: Array<{
        /** 词表中的基础单词。 */
        word: string;
        /** 片段中命中的具体词形。 */
        matchedForms: string[];
    }>;
}

/**
 * 手机端指定单词的词汇随机浏览详情。
 */
export interface MobileWordClipsDetail {
    /** 查询的基础单词。 */
    word: string;
    /** 词典释义；暂无释义时为 null。 */
    definition: OpenAIDictionaryResult | null;
    /** 该单词关联的有效学习片段列表。 */
    clips: MobileVocabularyClipItem[];
}

/**
 * 手机端切换单词“已熟悉”状态的响应结果。
 */
export interface MobileWordMasteredResult {
    /** 被更新的基础单词。 */
    word: string;
    /** 更新后的“已熟悉”状态。 */
    mastered: boolean;
}

/**
 * 手机端完整词汇表条目（含学习中与已掌握状态及片段数）。
 */
export interface MobileVocabularyWordItem {
    /** 基础单词。 */
    word: string;
    /** 简明中文释义。 */
    translate: string;
    /** 是否已标记为已掌握。 */
    mastered: boolean;
    /** 该单词当前可用的有效视频片段数量。 */
    clipCount: number;
    /** 最近更新时间，ISO 8601 字符串。 */
    updatedAt: string;
}

/**
 * 手机端下载工作台基础上下文（不包含电脑端本地目录路径）。
 */
export interface MobileDownloadContext {
    /** 下载所需的云端模型配置是否已就绪。 */
    aiReady: boolean;
    /** 云端模型未就绪时的提示信息。 */
    aiIssue?: string;
}

/**
 * 手机端下载会话摘要。
 */
export interface MobileDownloadSessionSummary {
    /** 会话唯一标识。 */
    sessionId: string;
    /** 展示标题（视频就绪后自动填充）。 */
    title?: string;
    /** 用户输入的目标链接。 */
    url: string;
    /** 当前会话状态。 */
    status: PiDownloadSessionStatus;
    /** 当前阶段与下载进度。 */
    progress: PiDownloadProgressInfo | null;
    /** 创建时间戳（毫秒）。 */
    createdAt: number;
    /** 最近更新时间戳（毫秒）。 */
    updatedAt: number;
}

/**
 * 手机端下载对话中的脱敏媒体卡片（不暴露本机绝对路径）。
 */
export interface MobileDownloadMediaCard {
    /** 卡片状态：downloading（下载中）或 ready（已完成可播放）。 */
    state: 'downloading' | 'ready';
    /** 视频标题或文件名。 */
    title: string;
    /** 是否已关联到电脑端可播放的视频文件。 */
    hasVideo: boolean;
    /** 是否已附带字幕文件。 */
    hasSubtitle: boolean;
    /** 分辨率标签（如 1080p）。 */
    resolution?: string;
    /** 时长文本（如 04:26）。 */
    durationText?: string;
    /** 下载百分比（0-100）。 */
    percent?: number | null;
    /** 速率、大小或剩余时间说明。 */
    detail?: string;
}

/**
 * 手机端下载对话时间线条目（已脱敏，适合移动端聊天页展示）。
 */
export type MobileDownloadTimelineItem =
    | {
        id: string;
        kind: 'system';
        text: string;
    }
    | {
        id: string;
        kind: 'user';
        text: string;
        isInitialPrompt: boolean;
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
        output: string;
        status: 'running' | 'success' | 'error';
    }
    | {
        id: string;
        kind: 'media_card';
        card: MobileDownloadMediaCard;
    }
    | {
        id: string;
        kind: 'choice_card';
        card: PiDownloadChoiceCardInfo;
    }
    | {
        id: string;
        kind: 'stderr';
        text: string;
    };

/**
 * 手机端下载会话完整详情。
 */
export interface MobileDownloadSessionDetail {
    /** 会话摘要。 */
    session: MobileDownloadSessionSummary;
    /** 对话与卡片时间线。 */
    items: MobileDownloadTimelineItem[];
    /** 最近一次错误信息；无错误时为 null。 */
    error: string | null;
}

/**
 * 手机端打开下载视频的结果。
 */
export interface MobileOpenDownloadedVideoResult {
    /** 关联或新建的观看记录 ID，可直接用于进入播放页或生成字幕。 */
    watchId: string;
}

/**
 * 手机端视频字幕生成状态。
 */
export type MobileTranscriptionState = 'idle' | 'init' | 'in_progress' | 'done' | 'cancelled' | 'failed';

/**
 * 手机端指定观看记录的字幕生成进度与状态。
 */
export interface MobileVideoTranscriptionStatus {
    /** 当前转录状态；未发起过转录时为 idle。 */
    status: MobileTranscriptionState;
    /** 当前阶段（预处理、生成中、收尾整理）。 */
    phase?: TranscriptPhase;
    /** 已完成分块数。 */
    currentChunk?: number;
    /** 总分块数。 */
    totalChunks?: number;
    /** 估算进度百分比（0-100）；无法估算时为 null。 */
    progress: number | null;
    /** 面向用户的状态提示文案。 */
    message?: string;
    /** 失败原因说明。 */
    error?: string;
    /** 转录进行中已产生的增量字幕行（如有）。 */
    incrementalSubtitles: MobileSubtitleLine[];
}

/**
 * 手机端触发字幕生成的响应结果。
 */
export interface MobileStartTranscriptionResult {
    /** 是否已成功入队并启动。 */
    started: boolean;
    /** 是否因电脑端尚未下载字幕模型而无法启动。 */
    modelMissing: boolean;
    /** 补充提示文案。 */
    message?: string;
}
