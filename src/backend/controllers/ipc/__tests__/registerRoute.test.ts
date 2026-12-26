import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
    logs: [] as Array<{ level: string; msg: string; data?: Record<string, unknown> }>,
    rendererError: vi.fn(),
}));

vi.mock('electron', () => ({
    ipcMain: {
        handle: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => {
            mocks.handlers.set(channel, handler);
        },
    },
}));

vi.mock('@/backend/infrastructure/logger', async () => {
    const trace = await vi.importActual<typeof import('@/backend/infrastructure/logger/trace-context')>(
        '@/backend/infrastructure/logger/trace-context',
    );
    return {
        ...trace,
        getMainLogger: () => ({
            debug: (msg: string, data?: Record<string, unknown>) => mocks.logs.push({ level: 'debug', msg, data }),
            info: (msg: string, data?: Record<string, unknown>) => mocks.logs.push({ level: 'info', msg, data }),
            warn: (msg: string, data?: Record<string, unknown>) => mocks.logs.push({ level: 'warn', msg, data }),
            error: (msg: string, data?: Record<string, unknown>) => mocks.logs.push({ level: 'error', msg, data }),
        }),
    };
});

vi.mock('@/backend/ioc/inversify.config', () => ({
    default: {
        get: () => ({
            error: mocks.rendererError,
        }),
    },
}));

import registerRoute from '@/backend/controllers/ipc/registerRoute';

describe('IPC 路由统一日志策略', () => {
    beforeEach(() => {
        mocks.handlers.clear();
        mocks.logs.length = 0;
        mocks.rendererError.mockClear();
    });

    it('普通路径小载荷原样记录，大返回数组自动折叠为摘要', async () => {
        registerRoute('watch-history/list', (async () => Array.from({ length: 60 }, (_, idx) => ({
            id: `video-${idx}`,
            title: `很长的视频标题-${'a'.repeat(40)}`,
        }))) as never);

        const handler = mocks.handlers.get('watch-history/list');
        expect(handler).toBeDefined();
        await handler!({}, undefined);

        expect(mocks.logs).toHaveLength(2);
        expect(mocks.logs[0]).toMatchObject({ level: 'info', msg: 'ipc request started' });
        expect(mocks.logs[1].level).toBe('info');
        expect(mocks.logs[1].data?.result).toMatchObject({
            __summary: 'Array',
            length: 60,
        });
    });

    it('凭据路径不落入参和返回值，只保留调用痕迹与耗时', async () => {
        registerRoute('settings/service-credentials/save', (async () => undefined) as never);
        const handler = mocks.handlers.get('settings/service-credentials/save');

        await handler!({}, { openai: { key: 'sk-1234567890abcdef1234' } });

        expect(mocks.logs[0]).toMatchObject({
            level: 'info',
            msg: 'ipc request started',
            data: { path: 'settings/service-credentials/save' },
        });
        expect(mocks.logs[0].data).not.toHaveProperty('param');
        expect(mocks.logs[1].data).not.toHaveProperty('result');
    });

    it('高频路径成功走 debug，失败走 error 并附带允许记录的入参摘要', async () => {
        registerRoute('ai-trans/update-subtitle-demand', (async () => {
            throw new Error('需求状态异常');
        }) as never);
        const handler = mocks.handlers.get('ai-trans/update-subtitle-demand');

        await expect(handler!({}, { fileHash: 'hash-1', currentIndex: 12 })).rejects.toThrow('需求状态异常');

        expect(mocks.logs[0].level).toBe('debug');
        expect(mocks.logs[1]).toMatchObject({
            level: 'error',
            msg: 'ipc request failed',
            data: {
                path: 'ai-trans/update-subtitle-demand',
                param: { fileHash: 'hash-1', currentIndex: 12 },
            },
        });
        expect(mocks.rendererError).toHaveBeenCalledTimes(1);
    });

    it('用户主动取消时按 warn 记录 ipc request cancelled', async () => {
        registerRoute('transcript/start', (async () => {
            const err = new Error('用户取消');
            err.name = 'CancelByUserError';
            throw err;
        }) as never);
        const handler = mocks.handlers.get('transcript/start');

        await expect(handler!({}, { filePath: '/tmp/a.mp4' })).rejects.toThrow('用户取消');

        expect(mocks.logs[1].level).toBe('warn');
        expect(mocks.logs[1].msg).toBe('ipc request cancelled');
        expect(mocks.rendererError).not.toHaveBeenCalled();
    });
});
