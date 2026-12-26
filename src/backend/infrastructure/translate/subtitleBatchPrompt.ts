import { z } from 'zod';
import type { TranslationMode } from '@/common/types/TranslationResult';

/** 云端批量翻译中的单条字幕。 */
type BatchPromptItem = {
    key: string;
    text: string;
};

/** 待翻译的字幕、只读上下文及当前翻译模式。 */
type SubtitleBatchPromptInput = {
    targets: BatchPromptItem[];
    contextBefore: BatchPromptItem[];
    contextAfter: BatchPromptItem[];
    mode: TranslationMode;
};

const OPENAI_SUBTITLE_BATCH_PROMPT = `You are a professional subtitle translation assistant.

Follow these style guidelines closely:
{{style}}

You will receive target subtitle lines and optional surrounding context in JSON format.
Context lines (contextBefore and contextAfter) are READ-ONLY references to help understand tone, intent, and terminology.

Rules:
1. Return exactly one translation for every item in targets.
2. Copy every target key exactly; never change, omit, duplicate, or invent keys.
3. NEVER translate, include, or return contextBefore or contextAfter items.
4. Do not merge or split target lines.
5. Every translation must be a non-empty string. If a target should remain unchanged, return its original text.
6. Respond with valid JSON only in the following shape:
{"items":[{"key":"target_key","translation":"translated_text"}]}

Subtitle request:
{{request}}`;

/**
 * 生成字幕窗口批量翻译提示词。
 *
 * @param input 当前批次的目标字幕与只读上下文。
 * @param style 风格约束文本；由业务层解析保证非空，这里不做兜底替换。
 * @returns 可直接发送给模型的批量翻译 prompt。
 */
export const buildSubtitleBatchPrompt = (
    input: SubtitleBatchPromptInput,
    style: string,
): string => {
    return OPENAI_SUBTITLE_BATCH_PROMPT
        .replace(/{{\s*style\s*}}/gi, style)
        .replace(/{{\s*request\s*}}/gi, JSON.stringify(input, null, 2));
};

/**
 * 返回当前模式下 translation 字段的结构说明。
 *
 * @param mode 当前字幕模式。
 * @returns 英文结构字段说明。
 */
export const getSubtitleTranslationDescription = (mode: TranslationMode): string => {
    if (mode === 'zh') {
        return 'The translated sentence in Simplified Chinese.';
    }
    if (mode === 'simple_en') {
        return 'The simplified English sentence that preserves the original meaning and subtitle readability.';
    }
    return 'The generated subtitle sentence that follows the custom style.';
};

/**
 * 构建批量字幕结果的结构化输出 schema。
 *
 * @param mode 当前字幕模式。
 * @returns 校验云端译文的结构定义。
 */
export const createSubtitleBatchResultSchema = (mode: TranslationMode) =>
    z.object({
        items: z.array(z.object({
            key: z.string().describe('Original subtitle key.'),
            translation: z.string().describe(getSubtitleTranslationDescription(mode)),
        })),
    });
