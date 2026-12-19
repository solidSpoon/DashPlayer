/** 字幕结果来源，本地推理与云端分别缓存。 */
export const SUBTITLE_TRANSLATION_ENGINES = ['openai', 'local', 'local-mt', 'none'] as const;

/** 实际可执行翻译的引擎。 */
export type TranslationProvider = Exclude<typeof SUBTITLE_TRANSLATION_ENGINES[number], 'none'>;

export type TranslationMode = 'zh' | 'simple_en' | 'custom';

/**
 * 渲染层使用的字幕翻译条目。
 * 说明：`key` 固定为 renderer 定位键（`fileHash:index`），用于前后端按句对齐结果；
 * 翻译缓存按句子内容派生键，与该键无关。
 */
export type RendererTranslationItem = {
    /** renderer 定位键，格式为 `fileHash:index`。 */
    key: string;
    /** 当前字幕文件哈希，用于过滤跨文件的过期结果。 */
    fileHash: string;
    /** 翻译文本。 */
    translation: string;
    /** 发起本批请求时选中的引擎，用于过滤过期结果。临时回退不改变播放会话。 */
    provider: TranslationProvider;
    /** 用户请求的翻译模式，供播放器过滤过期结果。 */
    mode?: TranslationMode;
};
