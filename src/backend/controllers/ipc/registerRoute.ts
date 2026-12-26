import { ipcMain } from 'electron';

import type { ApiMap } from '@/common/api/api-def';
import { summarizeIpcValue } from '@/common/log/sanitize';
import type { TraceCarrier } from '@/common/log/simple-types';
import { isUserCancellation } from '@/common/utils/cancellation';
import { getMainLogger, resolveTraceId, runWithTrace } from '@/backend/infrastructure/logger';
import container from '@/backend/ioc/inversify.config';
import TYPES from '@/backend/ioc/types';
import type RendererEvents from '@/backend/services/gateways/renderer/RendererEvents';

const logger = getMainLogger('ipc');

/** 单条 IPC 路由的日志策略。 */
interface IpcLogPolicy {
    /** 正常开始/完成事件的日志级别。 */
    level: 'debug' | 'info';
    /** 是否记录入参摘要。 */
    logParam: boolean;
    /** 是否记录返回值摘要。 */
    logResult: boolean;
}

const DEFAULT_IPC_LOG_POLICY: IpcLogPolicy = {
    level: 'info',
    logParam: true,
    logResult: true,
};

/**
 * 特定路径的日志策略：
 * - 凭据路由纵深防御，不落入参/出参；
 * - 高频轮询与二进制写入路由降为 `debug`，避免挤占生产 `info` 时间线与轮转预算；
 * - 即使设为 `debug` 的路由，只要 `logParam: true`，在调用失败或取消时仍会回填入参摘要。
 */
const IPC_LOG_POLICIES: Partial<Record<keyof ApiMap, IpcLogPolicy>> = {
    // 凭据管理路由：纵深防御，仅保留调用痕迹与耗时，不记录任何凭据结构。
    'settings/service-credentials/detail': { level: 'info', logParam: false, logResult: false },
    'settings/service-credentials/save': { level: 'info', logParam: false, logResult: false },
    // 录音二进制走 IPC，param 里是整段音频字节，落日志只有噪音。
    'dubbing/save-take': { level: 'debug', logParam: false, logResult: true },
    // 高频播放进度与字幕需求心跳：降为 debug，避免淹没核心业务时间线。
    'watch-history/progress/update': { level: 'debug', logParam: false, logResult: false },
    'ai-trans/update-subtitle-demand': { level: 'debug', logParam: true, logResult: false },
    // 高频轮询查询与缩略图读取：降为 debug，出错时仍按 error 上报。
    'favorite-clips/task-info': { level: 'debug', logParam: false, logResult: true },
    'watch-history/preview': { level: 'debug', logParam: true, logResult: false },
    'media/thumbnail': { level: 'debug', logParam: true, logResult: true },
    'transcript/list': { level: 'debug', logParam: false, logResult: true },
};

/**
 * 注册 IPC 路由并统一记录调用日志。
 *
 * 行为说明：
 * - renderer 提供合法 trace ID 时沿用，否则在 main 边界生成；
 * - 入参与返回值经 `summarizeIpcValue` 处理：小载荷原样落盘，大载荷与二进制折叠为结构摘要；
 * - 命中 `IPC_LOG_POLICIES` 的高频/凭据路径按策略控制级别与字段；
 * - 异常统一记 `error`（用户取消记 `warn`），且保留允许记录的入参摘要便于复现，并转发给渲染端事件总线。
 * @param path API 路径。
 * @param func 与路径匹配的处理函数。
 */
export default function registerRoute<K extends keyof ApiMap>(path: K, func: ApiMap[K]) {
    ipcMain.handle(path, async (_event, param, traceCarrier?: TraceCarrier) => {
        const traceId = resolveTraceId(traceCarrier?.traceId);
        return runWithTrace(traceId, async () => {
            const start = Date.now();
            const policy = IPC_LOG_POLICIES[path] ?? DEFAULT_IPC_LOG_POLICY;
            const pathText = String(path);
            const summarizedParam = policy.logParam && param !== undefined
                ? summarizeIpcValue(param)
                : undefined;

            const requestData = summarizedParam !== undefined
                ? { path: pathText, param: summarizedParam }
                : { path: pathText };
            logger[policy.level]('ipc request started', requestData);

            try {
                // eslint-disable-next-line @typescript-eslint/ban-ts-comment
                // @ts-ignore
                const result = await func(param);
                const summarizedResult = policy.logResult && result !== undefined
                    ? summarizeIpcValue(result)
                    : undefined;
                const responseData = summarizedResult !== undefined
                    ? { path: pathText, durationMs: Date.now() - start, result: summarizedResult }
                    : { path: pathText, durationMs: Date.now() - start };
                logger[policy.level]('ipc request completed', responseData);
                return result;
            } catch (error) {
                const errorData = {
                    path: pathText,
                    durationMs: Date.now() - start,
                    ...(summarizedParam !== undefined ? { param: summarizedParam } : {}),
                    error,
                };
                if (isUserCancellation(error)) {
                    logger.warn('ipc request cancelled', errorData);
                } else {
                    logger.error('ipc request failed', errorData);
                }
                container
                    .get<RendererEvents>(TYPES.RendererEvents)
                    .error(error instanceof Error ? error : new Error(String(error)));
                throw error;
            }
        });
    });
}
