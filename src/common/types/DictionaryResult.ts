/**
 * OpenAI 字典中的例句项。
 */
export interface OpenAIDictionaryExample {
    /** 英文例句原文。 */
    sentence: string;
    /** 例句中文翻译。 */
    translation: string;
}

/**
 * OpenAI 字典中的释义项。
 */
export interface OpenAIDictionaryDefinition {
    /** 词性（如 noun/verb/adj），未知时为空字符串。 */
    partOfSpeech: string;
    /** 中文释义。 */
    meaning: string;
    /** 与该释义对应的例句列表。 */
    examples: OpenAIDictionaryExample[];
}

/**
 * OpenAI 单词卡返回结构（简化版）。
 *
 * 说明：
 * - 该结构同时承载 AI 生成与预置词典两种数据来源的单词卡；
 * - 词库元信息字段（collins/oxford/bnc/frq/tags）只有预置词典命中的结果才会填充，
 *   AI 生成结果不携带这些字段。
 */
export interface OpenAIDictionaryResult {
    /** 查询词。 */
    word: string;
    /** 音标（IPA），未知时为空字符串。 */
    phonetic: string;
    /** 释义列表，至少可能为空数组。 */
    definitions: OpenAIDictionaryDefinition[];
    /** Collins 词典星级（1-5，数值越大越常用），仅预置词典数据提供。 */
    collins?: number;
    /** Oxford 词典收录标记（0-3，>0 表示收录），仅预置词典数据提供。 */
    oxford?: number;
    /** BNC 语料库词频排名（1 起，越小越常用），仅预置词典数据提供。 */
    bnc?: number;
    /** COCA 语料库词频排名（1 起，越小越常用），仅预置词典数据提供。 */
    frq?: number;
    /** 考试大纲标签（zk/gk/cet4/cet6/ky/toefl/ielts/gre），仅预置词典数据提供。 */
    tags?: string[];
}

/** 只包含当前目标和相邻英文字幕，不携带视频路径、译文或用户词表。 */
export interface DictionaryContext {
    sentence: string;
    /** 当前字幕之前最多三条，按播放顺序换行分隔。 */
    previous?: string;
    /** 当前字幕之后最多三条，按播放顺序换行分隔。 */
    next?: string;
    surface: string;
    /** 目标词在原句中的起始位置，按字符串编码单元计数。 */
    start: number;
}

/** 一次出现所特有的解释，不写入通用词条。 */
export interface ContextDefinition {
    /** 由模型根据字幕独立判断的单词原形。 */
    lemma: string;
    /** 从相邻字幕连续摘录的原句，以【】标出本次选中的词。 */
    sentence: string;
    /** 需要整体理解的固定搭配或短语，单词独立使用时为空。 */
    expression: string | null;
    /** 只给出该词或搭配在本句中的一个确切含义。 */
    meaning: string;
    /** 结合原句与相邻对白讲解词义、搭配或语气。 */
    explanation: string;
    translation: string;
}

/** 预览只读本地；请求语境时同时生成通用释义；手动刷新忽略已有结果。 */
export interface DictionaryRequest {
    requestId: string;
    word: string;
    mode: 'preview' | 'generate' | 'refresh';
    context?: DictionaryContext;
}

/** 两段词卡可独立命中；失败时保留已读到的内容。 */
export interface DictionaryCard {
    entry: OpenAIDictionaryResult | null;
    context: ContextDefinition | null;
    provider: 'openai' | 'local' | null;
    /** 仅原形被修正时返回，补足字幕加载时未命中的生词状态。 */
    correctedWordInVocabulary?: boolean;
    failed?: boolean;
}

/** 增量展示只属于发起请求的弹窗。 */
export interface DictionaryProgress {
    requestId: string;
    entry?: OpenAIDictionaryResult;
    context?: Partial<ContextDefinition>;
}
