import type { Readable } from 'node:stream';
import axios, { isAxiosError } from 'axios';
import { createParser } from 'eventsource-parser';
import { parsePartialJson } from 'ai';
import { z } from 'zod';

const MAX_COMPLETION_TOKENS = 2048;
const usageSchema = z.object({ prompt_tokens: z.number(), completion_tokens: z.number() });
const responseSchema = z.object({
    choices: z.array(z.object({
        finish_reason: z.string(),
        message: z.object({ content: z.string() }),
    })).length(1),
    usage: usageSchema.nullish(),
});
const chunkSchema = z.object({
    choices: z.array(z.object({
        finish_reason: z.string().nullish(),
        delta: z.object({ content: z.string().nullish() }),
    })).max(1),
    usage: usageSchema.nullish(),
});

/** 单次本地推理参数。词典按结构生成并可推送预览，字幕可使用语法约束。 */
export interface LocalChatRequest {
    model: string;
    prompt: string;
    temperature?: number;
    grammar?: string;
    schema?: Record<string, unknown>;
    onProgress?: (partial: unknown) => void;
}

/** 只有明确正常结束的回复才能交给业务层。 */
export interface LocalChatResult {
    content: string;
    usage?: z.infer<typeof usageSchema> | null;
}

/** 检查结束原因，避免将截断或意外断开的内容当成完整回复。 */
function checkFinish(reason: string | undefined): void {
    if (reason === 'stop') return;
    if (reason === 'length') throw new Error(`本地模型输出超过单次 ${MAX_COMPLETION_TOKENS} token 上限被截断，请重试`);
    throw new Error(`本地模型输出未正常结束（finish_reason=${reason ?? '缺失'}）`);
}

/** 按事件边界拼接回复。补全的临时对象仅作预览，最终始终返回未经修补的原文。 */
async function readStream(stream: Readable, onProgress: (partial: unknown) => void): Promise<LocalChatResult> {
    let reason: string | undefined;
    let done = false;
    const result: LocalChatResult = { content: '' };
    const parser = createParser({
        /** 只拼接正文，忽略角色帧并保留末尾用量。 */
        onEvent({ data }) {
            if (data === '[DONE]') {
                done = true;
                return;
            }
            const frame = chunkSchema.parse(JSON.parse(data));
            if (frame.usage) result.usage = frame.usage;
            const choice = frame.choices[0];
            if (choice?.delta.content) result.content += choice.delta.content;
            if (choice?.finish_reason) reason = choice.finish_reason;
        },
        /** 协议异常立即终止本次解析。 */
        onError(error) { throw error; },
    });
    for await (const chunk of stream.setEncoding('utf8')) {
        const length = result.content.length;
        parser.feed(chunk);
        if (length !== result.content.length) {
            const { value } = await parsePartialJson(result.content);
            if (value !== undefined) onProgress(value);
        }
        if (done) break;
    }
    checkFinish(reason);
    return result;
}

/** 仅连接异常、服务端故障和流中断需要检查进程，请求参数及输出校验错误直接交还调用方。 */
export function needsHealthCheck(error: unknown): boolean {
    if (isAxiosError(error)) return !error.response || error.response.status >= 500;
    return error instanceof Error && 'code' in error &&
        ['ECONNRESET', 'ETIMEDOUT', 'ERR_STREAM_PREMATURE_CLOSE'].includes(String(error.code));
}

/** 向应用私有进程发起一次推理，统一采样参数、鉴权、超时和结束条件。 */
export async function requestLocalChat(
    endpoint: string, apiKey: string, request: LocalChatRequest, signal: AbortSignal,
): Promise<LocalChatResult> {
    const { model, prompt, temperature, schema, grammar, onProgress } = request;
    const body = {
        model, messages: [{ role: 'user', content: prompt }],
        stream: !!onProgress,
        ...(onProgress ? { stream_options: { include_usage: true } } : {}),
        temperature: temperature ?? 0.6, top_p: 0.95, top_k: 20,
        max_tokens: MAX_COMPLETION_TOKENS,
        ...(schema ? { response_format: { type: 'json_object', schema } } : {}),
        ...(grammar ? { grammar } : {}),
        chat_template_kwargs: { enable_thinking: false },
    };
    const url = `${endpoint}/v1/chat/completions`;
    const config = { proxy: false as const, signal, timeout: 180_000, headers: { Authorization: `Bearer ${apiKey}` } };
    if (onProgress) {
        const response = await axios.post<Readable>(url, body, { ...config, responseType: 'stream' }).catch(error => {
            // 非成功响应同样是流，释放它以免占用本地连接。
            if (isAxiosError(error)) error.response?.data?.destroy?.();
            throw error;
        });
        return readStream(response.data, onProgress);
    }
    const response = responseSchema.parse((await axios.post(url, body, config)).data);
    const choice = response.choices[0];
    checkFinish(choice.finish_reason);
    return { content: choice.message.content, usage: response.usage };
}
