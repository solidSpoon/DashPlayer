import { sanitizeLogData } from '@/common/log/sanitize';
import { normalizeSimpleLevel, SIMPLE_LEVEL_ORDER, type SimpleLevel } from '@/common/log/simple-types';
import { writeRendererLog } from '@/fronted/infrastructure/electron/logWriter';

/** renderer 日志器；跨进程关联由 IPC 边界自动附加的 trace ID 负责。 */
export interface RendererLogger {
    debug: (msg: string, data?: unknown) => void;
    info: (msg: string, data?: unknown) => void;
    warn: (msg: string, data?: unknown) => void;
    error: (msg: string, data?: unknown) => void;
}

/**
 * 获取 renderer 的默认日志级别。
 * @returns Vite 配置值；未配置时返回 info。
 */
function getDefaultLevel(): SimpleLevel {
    return normalizeSimpleLevel(import.meta.env.VITE_DP_LOG_LEVEL) ?? 'info';
}

let CURRENT_LEVEL: SimpleLevel = getDefaultLevel();
const RENDERER_LOGGER_CACHE = new Map<string, RendererLogger>();

/**
 * 动态调整 renderer 进程最低日志级别。
 * @param level 新的最低日志级别。
 */
export function setRendererLogLevel(level: SimpleLevel): void {
    CURRENT_LEVEL = level;
}

/**
 * 输出 renderer 日志到开发控制台并发送给 main 进程落盘。
 *
 * 发送跨进程 IPC 前先经 `sanitizeLogData` 清洗，保证 DOM 元素、函数、Proxy
 * 或不可克隆对象不会触发 `DataCloneError` 而导致关键异常证据丢失。
 * @param moduleName 日志模块名。
 * @param level 日志级别。
 * @param msg 事件描述。
 * @param data 可选结构化上下文。
 */
function write(moduleName: string, level: SimpleLevel, msg: string, data?: unknown): void {
    if (import.meta.env.DEV) {
        const method = level === 'error' ? 'error' : level === 'warn' ? 'warn' : level === 'debug' ? 'debug' : 'log';
        console[method](`[renderer|${moduleName}|${level}]`, msg, data ?? '');
    }

    try {
        writeRendererLog({
            ts: new Date().toISOString(),
            level,
            process: 'renderer',
            module: moduleName,
            msg,
            data: sanitizeLogData(data),
        });
    } catch (error) {
        // 日志通道故障必须显式可见，否则整条证据链会静默断裂；仍不向上抛以免打断用户操作。
        console.error(`[dp-log] renderer log write failed (module=${moduleName}, msg=${msg})`, error);
    }
}

/**
 * 创建 renderer 日志器。
 * @param moduleName 稳定模块名。
 * @returns 可复用日志器。
 */
function createLogger(moduleName: string): RendererLogger {
    const at = (level: SimpleLevel, msg: string, data?: unknown): void => {
        if (SIMPLE_LEVEL_ORDER[level] < SIMPLE_LEVEL_ORDER[CURRENT_LEVEL]) {
            return;
        }
        write(moduleName, level, msg, data);
    };

    return {
        debug: (msg, data) => at('debug', msg, data),
        info: (msg, data) => at('info', msg, data),
        warn: (msg, data) => at('warn', msg, data),
        error: (msg, data) => at('error', msg, data),
    };
}

/**
 * 获取指定模块的 renderer 日志器。
 * @param moduleName 稳定模块名。
 * @returns 可复用日志器。
 */
export function getRendererLogger(moduleName: string): RendererLogger {
    const cached = RENDERER_LOGGER_CACHE.get(moduleName);
    if (cached) return cached;

    const logger = createLogger(moduleName);
    RENDERER_LOGGER_CACHE.set(moduleName, logger);
    return logger;
}
