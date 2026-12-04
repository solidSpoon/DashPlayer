import { app } from 'electron';

import { maskSensitiveValues } from '@/common/log/mask';
import { sanitizeLogData } from '@/common/log/sanitize';
import { isSimpleLevel, normalizeSimpleLevel, SIMPLE_LEVEL_ORDER, type SimpleEvent, type SimpleLevel } from '@/common/log/simple-types';
import { AppStateDirectoryType, getAppStatePath } from '@/backend/infrastructure/system/AppStatePath';
import { isDevelopmentMode } from '@/backend/utils/runtimeEnv';
import { createLogFileSink, DEFAULT_LOG_DIR_BUDGET_BYTES, DEFAULT_LOG_RETENTION_DAYS, type LogFileSink } from './file-sink';
import { createTraceId, getCurrentTraceId, isTraceId } from './trace-context';

/** 写入 JSON Lines 文件的稳定日志结构。 */
interface JsonLogRecord {
    /** 日志结构版本，便于分析脚本处理未来演进。 */
    schemaVersion: 1;
    /** 产生日志时运行的软件版本。 */
    appVersion: string;
    /**
     * 一次应用生命周期的标识。
     * 崩溃循环会把多次启动写进同一天的同一个文件，只靠时间戳无法切分"哪一段属于本次故障"。
     * renderer 日志统一由 main 落盘，因此 renderer 记录的 runId 与 pid 都表示主进程侧的会话。
     */
    runId: string;
    /** 主进程号，用于把日志与系统层进程事件（崩溃、被 kill）对齐。 */
    pid: number;
    /** 事件发生时间，ISO 8601 格式。 */
    timestamp: string;
    /** 日志级别。 */
    level: SimpleLevel;
    /** 产生日志的 Electron 进程。 */
    process: 'main' | 'renderer';
    /** 组件、类或文件的稳定名称。 */
    module: string;
    /** 简短、可检索的事件描述。 */
    message: string;
    /** 可选的跨异步调用链追踪标识。 */
    traceId?: string;
    /** 已脱敏和裁剪的结构化上下文。 */
    data?: unknown;
}

/** 日志器公开能力；trace ID 由异步上下文自动附带，无需显式传入。 */
export interface MainLogger {
    debug: (msg: string, data?: unknown) => void;
    info: (msg: string, data?: unknown) => void;
    warn: (msg: string, data?: unknown) => void;
    error: (msg: string, data?: unknown) => void;
}

/**
 * 本次应用生命周期的标识。
 * 与 trace ID 同构，便于分析脚本用同一套 32 位十六进制规则处理。
 */
const RUN_ID = createTraceId();

let fileSink: LogFileSink | null = null;

/**
 * 获取（并按需延迟初始化）主进程 JSONL 文件落盘引擎。
 * @returns 文件落盘引擎实例。
 */
function getFileSink(): LogFileSink {
    if (!fileSink) {
        fileSink = createLogFileSink({
            logDir: getAppStatePath(AppStateDirectoryType.LOGS),
            formatSelfRecord: (level, msg, data) => JSON.stringify(createRecord({
                ts: new Date().toISOString(),
                level,
                process: 'main',
                module: 'logger-rotate',
                msg,
                data,
            })),
            onPruneError: (error) => {
                getMainLogger('logger-prune').error('prune old logs failed', { error });
            },
        });
    }
    return fileSink;
}

// 终端管道关闭后不再发起新的输出写入。
let isDevelopmentConsoleAvailable = true;

/**
 * 判断终端输出管道是否已被开发服务器关闭。
 * @param error 写入 stdout 或 stderr 时抛出的错误。
 * @returns 管道关闭导致的 EIO、EPIPE 或已销毁流错误时返回 true。
 */
function isBrokenConsolePipeError(error: unknown): boolean {
    if (!(error instanceof Error)) {
        return false;
    }

    return error.name === 'Error'
        && ('code' in error)
        && (error.code === 'EIO' || error.code === 'EPIPE' || error.code === 'ERR_STREAM_DESTROYED');
}

/**
 * 处理开发终端输出流错误。
 * @param error stdout 或 stderr 发出的异步错误。
 * @throws 非终端断开导致的错误，避免掩盖真正的运行时问题。
 */
function handleDevelopmentConsoleStreamError(error: Error): void {
    if (isBrokenConsolePipeError(error)) {
        isDevelopmentConsoleAvailable = false;
        return;
    }

    throw error;
}

/**
 * 将结构化日志压缩为适合开发控制台阅读的单行文本。
 * @param record 已规范化的日志记录。
 * @returns 控制台输出用的单行文本。
 */
function formatConsoleLine(record: JsonLogRecord): string {
    const date = new Date(record.timestamp);
    const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`;
    const levelText = record.level.toUpperCase().padEnd(5, ' ');
    const context = record.data === undefined ? '' : ` ${JSON.stringify(record.data)}`;
    const line = `${time} ${levelText} [${record.process}/${record.module}] ${record.message}${context}`;
    return `${line.slice(0, 1200)}${line.length > 1200 ? '…' : ''}`;
}

/**
 * 将日志记录写入开发终端。
 *
 * 开发服务器终止时，Electron 主进程可能仍在处理任务取消日志，而 Forge 已关闭
 * stdout/stderr 对应的管道，因此管道断开后停止控制台输出；文件落盘不受影响。
 * @param record 已规范化的日志记录。
 */
function writeToDevelopmentConsole(record: JsonLogRecord): void {
    if (!isDevelopmentConsoleAvailable) {
        return;
    }

    const stream = record.level === 'error' || record.level === 'warn' ? process.stderr : process.stdout;
    stream.write(`${formatConsoleLine(record)}\n`, () => undefined);
}

if (isDevelopmentMode()) {
    process.stdout.on('error', handleDevelopmentConsoleStreamError);
    process.stderr.on('error', handleDevelopmentConsoleStreamError);
}

/**
 * 输出一条日志记录：文件落盘是主证据面，先写文件；控制台仅作开发辅助。
 * @param record 已规范化的日志记录。
 */
function emitRecord(record: JsonLogRecord): void {
    getFileSink().writeLine(JSON.stringify(record));

    const shouldPrint = isDevelopmentMode() || record.level === 'warn' || record.level === 'error';
    if (shouldPrint) {
        try {
            writeToDevelopmentConsole(record);
        } catch {
            // 控制台输出异常不影响文件证据，已在落盘失败路径中另行处理。
        }
    }
}

/**
 * 获取当前运行模式对应的默认日志级别。
 * @returns 配置值，或开发环境 debug、生产环境 info。
 */
function defaultLevel(): SimpleLevel {
    const envLevel = normalizeSimpleLevel(process.env.DP_LOG_LEVEL);
    if (envLevel) {
        return envLevel;
    }
    return isDevelopmentMode() ? 'debug' : 'info';
}

let CURRENT_LEVEL: SimpleLevel = defaultLevel();

/**
 * 动态调整 main 进程日志级别。
 * @param level 新的最低日志级别。
 */
export function setLogLevel(level: SimpleLevel): void {
    CURRENT_LEVEL = level;
}

/**
 * 判断指定级别是否达到当前输出阈值。
 * @param level 待判断日志级别。
 * @returns 应输出时返回 true。
 */
function shouldLog(level: SimpleLevel): boolean {
    return SIMPLE_LEVEL_ORDER[level] >= SIMPLE_LEVEL_ORDER[CURRENT_LEVEL];
}

/**
 * 将跨进程事件转换为稳定的 JSON 日志结构。
 * @param event 原始日志事件。
 * @returns 已规范化的日志记录。
 */
function createRecord(event: SimpleEvent): JsonLogRecord {
    const record: JsonLogRecord = {
        schemaVersion: 1,
        appVersion: app.getVersion(),
        runId: RUN_ID,
        pid: process.pid,
        timestamp: event.ts || new Date().toISOString(),
        level: event.level,
        process: event.process,
        module: event.module,
        message: maskSensitiveValues(event.msg),
    };
    if (isTraceId(event.traceId)) {
        record.traceId = event.traceId;
    }
    if (event.data !== undefined) {
        record.data = sanitizeLogData(event.data);
    }
    return record;
}

/**
 * 将日志事件落盘；若级别非法则显式降级为 `logger-invalid` 告警记录，不静默丢弃。
 * @param event 原始日志事件；调用方需提供明确的进程、模块和级别。
 */
export function writeEvent(event: SimpleEvent): void {
    if (!isSimpleLevel(event.level)) {
        if (!shouldLog('warn')) {
            return;
        }
        emitRecord(createRecord({
            ts: new Date().toISOString(),
            level: 'warn',
            process: 'main',
            module: 'logger-invalid',
            msg: 'invalid log level rejected',
            data: { receivedEvent: event },
        }));
        return;
    }

    if (!shouldLog(event.level)) {
        return;
    }

    emitRecord(createRecord(event));
}

/**
 * 在 main 进程创建并写入日志事件。
 * @param moduleName 日志模块名。
 * @param level 日志级别。
 * @param msg 事件描述。
 * @param data 可选结构化上下文。
 */
function logAt(moduleName: string, level: SimpleLevel, msg: string, data?: unknown): void {
    writeEvent({
        ts: new Date().toISOString(),
        level,
        process: 'main',
        module: moduleName,
        msg,
        data,
        traceId: getCurrentTraceId(),
    });
}

/**
 * 创建指定模块的 main 进程日志器。
 * @param moduleName 稳定模块名。
 * @returns 可复用日志器；trace ID 由当前异步上下文自动附带。
 */
function createLogger(moduleName: string): MainLogger {
    return {
        debug: (msg, data) => logAt(moduleName, 'debug', msg, data),
        info: (msg, data) => logAt(moduleName, 'info', msg, data),
        warn: (msg, data) => logAt(moduleName, 'warn', msg, data),
        error: (msg, data) => logAt(moduleName, 'error', msg, data),
    };
}

/**
 * 获取指定模块的 main 进程日志器。
 * @param moduleName 稳定模块名。
 * @returns 可复用日志器；默认自动读取当前 trace 上下文。
 */
export function getMainLogger(moduleName: string): MainLogger {
    return createLogger(moduleName);
}

let uncaughtLoggingStarted = false;

/**
 * 注册 main 进程未捕获异常与未处理拒绝的落盘兜底。
 *
 * 这些异常不经过任何业务日志点，不接住就永远消失；与 electron 进程事件看门狗互补：
 * 看门狗管"进程级死亡"，这里管"JS 层未处理异常"。只记录、不改变进程行为。
 * 幂等：重复调用不会重复注册监听。
 */
export function startUncaughtErrorLogging(): void {
    if (uncaughtLoggingStarted) {
        return;
    }
    uncaughtLoggingStarted = true;

    process.on('uncaughtException', (error) => {
        getMainLogger('MainUncaught').error('main uncaught exception', { error });
    });
    process.on('unhandledRejection', (reason) => {
        getMainLogger('MainUncaught').error('main unhandled rejection', { reason });
    });
}

/**
 * 删除超过保留期或超出目录容量预算的日志文件。
 * @param days 保留天数，默认 14 天。
 * @param budgetBytes 日志目录总容量预算（字节），默认 128 MiB。
 */
export function pruneOldLogs(
    days = DEFAULT_LOG_RETENTION_DAYS,
    budgetBytes = DEFAULT_LOG_DIR_BUDGET_BYTES,
): void {
    getFileSink().pruneOldLogs(days, budgetBytes);
}
