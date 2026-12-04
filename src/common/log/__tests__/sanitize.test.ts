import { describe, expect, it } from 'vitest';

import { sanitizeLogData, summarizeIpcValue, utf8ByteLength } from '@/common/log/sanitize';

describe('日志数据清洗与 IPC 载荷摘要', () => {
    it('不同分支共享同一对象引用时不误判为循环引用，真实成环才标为 Circular', () => {
        const shared = { label: '共用节点' };
        const dag = { left: shared, right: shared };
        expect(sanitizeLogData(dag)).toEqual({
            left: { label: '共用节点' },
            right: { label: '共用节点' },
        });

        const cyclic: Record<string, unknown> = { name: 'root' };
        cyclic.self = cyclic;
        expect(sanitizeLogData(cyclic)).toEqual({
            name: 'root',
            self: '[Circular]',
        });
    });

    it('对嵌套凭据脱敏但保留普通业务 key，并支持 Map、Set、Binary 与 Error 元数据', () => {
        const err = Object.assign(new Error('请求失败'), {
            code: 'ECONNRESET',
            statusCode: 502,
            responseBody: 'Bearer secret-token-value',
        });
        const input = {
            channel: 'store-update',
            key: 'appearance.theme',
            openai: { key: 'sk-1234567890abcdef1234' },
            map: new Map([['a', 1]]),
            set: new Set(['x', 'y']),
            bytes: new Uint8Array([1, 2, 3, 4]),
            error: err,
        };

        const output = sanitizeLogData(input) as Record<string, unknown>;
        expect(output.key).toBe('appearance.theme');
        expect(output.openai).toEqual({ key: '***' });
        expect(output.map).toEqual({ __type: 'Map', size: 1, entries: [['a', 1]] });
        expect(output.set).toEqual({ __type: 'Set', size: 2, values: ['x', 'y'] });
        expect(output.bytes).toEqual({ __summary: 'Binary', type: 'Uint8Array', bytes: 4 });
        expect(output.error).toMatchObject({
            name: 'Error',
            message: '请求失败',
            code: 'ECONNRESET',
            statusCode: 502,
            responseBody: 'Bearer ***',
        });
    });

    it('限制对象键数、数组长度、递归深度与单条字节上限，超限时保留关键排障字段', () => {
        const oversized = {
            job: 'transcription:/tmp/demo.mp4',
            path: 'transcript/list',
            durationMs: 42,
            blob: 'x'.repeat(3000),
            extra: Array.from({ length: 60 }, (_, idx) => `item-${idx}-${'a'.repeat(120)}`),
        };

        const output = sanitizeLogData(oversized, { maxBytes: 1024 }) as Record<string, unknown>;
        expect(utf8ByteLength(JSON.stringify(output))).toBeLessThanOrEqual(1024);
        expect(output.__truncated).toBe(true);
        expect(output.job).toBe('transcription:/tmp/demo.mp4');
        expect(output.path).toBe('transcript/list');
        expect(output.durationMs).toBe(42);
    });

    it('IPC 小载荷原样保留，大数组和大对象折叠为摘要并保留关键规模与状态信息', () => {
        expect(summarizeIpcValue(null)).toBeNull();
        expect(summarizeIpcValue({ id: 'abc', count: 3 })).toEqual({ id: 'abc', count: 3 });

        const bigArray = Array.from({ length: 80 }, (_, index) => ({
            id: index,
            title: `条目-${index}-${'z'.repeat(40)}`,
        }));
        const arraySummary = summarizeIpcValue(bigArray, 512) as Record<string, unknown>;
        expect(arraySummary.__summary).toBe('Array');
        expect(arraySummary.length).toBe(80);
        expect(typeof arraySummary.bytes).toBe('number');

        const bigObject = {
            success: true,
            videoKey: 'vk-01',
            sentences: Array.from({ length: 40 }, (_, index) => ({ index, text: 'hello world '.repeat(5) })),
        };
        const objectSummary = summarizeIpcValue(bigObject, 512) as Record<string, unknown>;
        expect(objectSummary.__summary).toBe('Object');
        expect(objectSummary.success).toBe(true);
        expect(objectSummary.videoKey).toBe('vk-01');
        expect(objectSummary.totalKeys).toBe(3);

        const longString = summarizeIpcValue('a'.repeat(600)) as Record<string, unknown>;
        expect(longString.__summary).toBe('String');
        expect(longString.length).toBe(600);
    });
});
