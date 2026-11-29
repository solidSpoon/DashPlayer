import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { LanguageModel } from 'ai';
import { convertArrayToReadableStream, MockLanguageModelV4 } from 'ai/test';
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider';
import { ChatServiceImpl } from '@/backend/services/ChatService';
import type AiProviderService from '@/backend/services/AiProviderService';
import type DpTaskService from '@/backend/services/DpTaskService';

/**
 * 构造一个返回固定文本流、不发真实请求的 mock 模型。
 *
 * @param text 模型固定返回的文本内容。
 * @returns 可直接传给 streamText 的 LanguageModel。
 */
const buildMockTextModel = (text: string): LanguageModel => {
    const streamParts: LanguageModelV4StreamPart[] = [
        { type: 'text-start', id: 'mock-text' },
        { type: 'text-delta', id: 'mock-text', delta: text },
        { type: 'text-end', id: 'mock-text' },
        {
            type: 'finish',
            finishReason: { unified: 'stop', raw: 'stop' },
            usage: {
                inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
                outputTokens: { total: 5, text: 5, reasoning: 0 },
            },
        },
    ];
    return new MockLanguageModelV4({
        doStream: async () => ({
            stream: convertArrayToReadableStream(streamParts),
        }),
    }) as unknown as LanguageModel;
};

/**
 * 构造一个建立流时直接抛错的 mock 模型，用于验证任务失败路径。
 *
 * @param error 建流时要抛出的错误。
 * @returns 可直接传给 streamText 的 LanguageModel。
 */
const buildErrorModel = (error: Error): LanguageModel => {
    return new MockLanguageModelV4({
        doStream: async () => {
            throw error;
        },
    }) as unknown as LanguageModel;
};

/**
 * 构造一个记录进度、完成与失败状态的任务服务替身。
 */
const createRecordingDpTask = () => {
    const calls: Array<{ type: 'process' | 'finish' | 'fail'; id: number; info: Record<string, unknown> }> = [];
    const dpTask: DpTaskService = {
        create: vi.fn().mockResolvedValue(1),
        detail: vi.fn(),
        details: vi.fn(),
        update: vi.fn(),
        process: vi.fn((id, info) => calls.push({ type: 'process', id, info: info as Record<string, unknown> })),
        finish: vi.fn((id, info) => calls.push({ type: 'finish', id, info: info as Record<string, unknown> })),
        fail: vi.fn((id, info) => calls.push({ type: 'fail', id, info: info as Record<string, unknown> })),
        cancel: vi.fn(),
        checkCancel: vi.fn(),
        registerTask: vi.fn(),
    };
    return { dpTask, calls };
};

describe('整句结构化任务服务', () => {
    it('流式产出结构化对象，并在 finish 时写入 schema 校验后的完整结果', async () => {
        const { dpTask, calls } = createRecordingDpTask();
        const provider: AiProviderService = {
            getModel: vi.fn(() => buildMockTextModel('{"answer": "yes"}')),
            createModelById: vi.fn(() => buildMockTextModel('{"answer": "yes"}')),
        };
        const chatService = new ChatServiceImpl(dpTask, provider);
        const schema = z.object({ answer: z.string() });

        await chatService.run(1, schema, 'Reply with JSON matching the schema.');

        const processes = calls.filter((c) => c.type === 'process');
        expect(processes.length).toBeGreaterThan(0);
        expect(calls.find((c) => c.type === 'fail')).toBeUndefined();
        const finish = calls.find((c) => c.type === 'finish');
        expect(finish).toBeDefined();
        // 最终结果必须在 finish 里完整写入，且符合 schema（防止旧实现 finish 不带结果）。
        const finalResult = JSON.parse(String(finish!.info.result)) as { answer?: string };
        expect(schema.safeParse(finalResult).success).toBe(true);
        expect(finalResult.answer).toBe('yes');
    });

    it('模型流中断时任务被标记失败，而不是停留在执行中', async () => {
        const { dpTask, calls } = createRecordingDpTask();
        const provider: AiProviderService = {
            getModel: vi.fn(() => buildErrorModel(new Error('模型流中断'))),
            createModelById: vi.fn(() => buildErrorModel(new Error('模型流中断'))),
        };
        const chatService = new ChatServiceImpl(dpTask, provider);
        const schema = z.object({ answer: z.string() });

        await chatService.run(1, schema, 'Reply with JSON matching the schema.');

        expect(calls.find((c) => c.type === 'finish')).toBeUndefined();
        const failed = calls.find((c) => c.type === 'fail');
        expect(failed).toBeDefined();
        expect(String(failed!.info.progress)).toContain('AI 请求失败');
    });

    it('未配置云端模型时直接把任务标记为失败', async () => {
        const { dpTask, calls } = createRecordingDpTask();
        const provider: AiProviderService = {
            getModel: vi.fn(() => null),
            createModelById: vi.fn(),
        };
        const chatService = new ChatServiceImpl(dpTask, provider);

        await chatService.run(1, z.object({ answer: z.string() }), 'Reply with JSON.');

        expect(calls.find((c) => c.type === 'finish')).toBeUndefined();
        expect(calls.find((c) => c.type === 'fail')?.info.progress).toContain('empty');
    });
});
