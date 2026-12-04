import { ipcMain } from 'electron';

import { isSimpleLevel, type SimpleEvent } from '@/common/log/simple-types';
import { getMainLogger, writeEvent } from '@/backend/infrastructure/logger';

const logger = getMainLogger('RendererLogIpc');

/**
 * 接收并校验来自 renderer 进程的日志事件；非法载荷显式记告警，不静默丢弃。
 */
ipcMain.on('dp-log/write', (_event, e: unknown) => {
    if (typeof e !== 'object' || e === null) {
        logger.warn('invalid renderer log event', { received: e });
        return;
    }

    const candidate = e as Partial<SimpleEvent>;
    if (!isSimpleLevel(candidate.level)) {
        logger.warn('invalid renderer log event', { received: candidate });
        return;
    }

    writeEvent({
        ts: typeof candidate.ts === 'string' && candidate.ts ? candidate.ts : new Date().toISOString(),
        level: candidate.level,
        process: 'renderer',
        module: typeof candidate.module === 'string' && candidate.module ? candidate.module : 'unknown',
        msg: typeof candidate.msg === 'string' ? candidate.msg : '',
        data: candidate.data,
        traceId: typeof candidate.traceId === 'string' ? candidate.traceId : undefined,
    });
});
