import { generateText, Output } from 'ai';
import { z } from 'zod';
import type AiProviderService from '@/backend/services/AiProviderService';
import { concurrency } from '@/backend/utils/concurrency';

/** 释义生成请求超时时间（毫秒）。 */
const DEFINITION_REQUEST_TIMEOUT_MS = 30_000;

const DEFINITION_SCHEMA = z.object({
    translate: z.string().describe('单词的简明中文释义'),
});

/**
 * 构建单词本释义生成提示词。
 *
 * @param word 查询单词。
 * @returns 提示词文本。
 */
function buildDefinitionPrompt(word: string): string {
    return [
        '你是一位专业的英汉词典助手。',
        `请为英文单词 "${word}" 写一条适合记入单词本的简明中文释义。`,
        '',
        '要求：',
        '1. 覆盖该词最常用的 1-3 个含义；',
        '2. 每个义项以词性缩写开头（如 n.、v.、adj. 等），义项之间用中文分号分隔；',
        '3. 总长度不超过 60 个字，语言精炼，不要例句，不要额外解释；',
        // 提示词必须出现 "JSON" 字样：json_object 模式下部分兼容端点（如 uniapi 的
        // deepseek-v4-flash）会校验这一点，缺失时直接 400，收藏单词整体失败。
        '4. 以 JSON 格式输出，结果放入 translate 字段。',
    ].join('\n');
}

/**
 * 调用词典 AI 为单词生成简明中文释义。
 */
export default class VocabularyDefinitionGenerator {
    public constructor(private readonly aiProviderService: AiProviderService) {}

    /**
     * 调用 AI 生成单词释义文本；模型未配置、请求失败或返回空内容时抛错。
     *
     * @param word 目标单词。
     * @returns 生成的中文释义文本。
     */
    public async generate(word: string): Promise<string> {
        const model = this.aiProviderService.getModel('dictionary');
        if (!model) {
            throw new Error('词典 AI 模型未配置，请先在设置中配置词典模型');
        }

        const result = await concurrency.withRateLimit('gpt', () =>
            generateText({
                model,
                output: Output.object({ schema: DEFINITION_SCHEMA }),
                prompt: buildDefinitionPrompt(word),
                maxRetries: 0,
                timeout: DEFINITION_REQUEST_TIMEOUT_MS,
            }));

        const translate = result.output?.translate?.trim();
        if (!translate) {
            throw new Error('AI 未返回有效释义');
        }
        return translate;
    }
}
