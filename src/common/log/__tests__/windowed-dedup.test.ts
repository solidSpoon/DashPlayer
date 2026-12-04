import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createWindowedDeduper, type DedupReport } from '@/common/log/windowed-dedup';

describe('窗口去重日志合并器', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('窗口内首次立刻落盘，重复事件在窗口结束时用同名消息补记累计次数', () => {
        const emitted: DedupReport[] = [];
        const deduper = createWindowedDeduper({
            windowMs: 5000,
            emit: (report) => emitted.push(report),
        });

        deduper.report({
            key: 'err-1',
            module: 'GlobalError',
            level: 'error',
            msg: 'uncaught exception',
            data: { detail: 'boom' },
        });
        deduper.report({
            key: 'err-1',
            module: 'GlobalError',
            level: 'error',
            msg: 'uncaught exception',
            data: { detail: 'boom' },
        });
        deduper.report({
            key: 'err-1',
            module: 'GlobalError',
            level: 'error',
            msg: 'uncaught exception',
            data: { detail: 'boom' },
        });

        expect(emitted).toHaveLength(1);
        expect(emitted[0].msg).toBe('uncaught exception');

        vi.advanceTimersByTime(5000);

        expect(emitted).toHaveLength(2);
        expect(emitted[1].msg).toBe('uncaught exception');
        expect(emitted[1].data).toEqual({
            detail: 'boom',
            suppressedCount: 2,
            windowMs: 5000,
        });
    });

    it('窗口内没有重复时结束不额外补记，调用 clear 后取消待补记定时器', () => {
        const emitted: DedupReport[] = [];
        const deduper = createWindowedDeduper({
            windowMs: 5000,
            emit: (report) => emitted.push(report),
        });

        deduper.report({ key: 'single', module: 'RendererEvents', level: 'warn', msg: 'renderer event dropped' });
        vi.advanceTimersByTime(5000);
        expect(emitted).toHaveLength(1);

        deduper.report({ key: 'cleared', module: 'RendererEvents', level: 'warn', msg: 'renderer event dropped' });
        deduper.report({ key: 'cleared', module: 'RendererEvents', level: 'warn', msg: 'renderer event dropped' });
        deduper.clear();
        vi.advanceTimersByTime(5000);

        expect(emitted).toHaveLength(2);
    });
});
