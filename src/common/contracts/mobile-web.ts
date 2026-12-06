import type { OpenAIDictionaryResult } from '@/common/types/DictionaryResult';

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
