/** 日志级别。 */
export type SimpleLevel = 'debug' | 'info' | 'warn' | 'error';

/** 日志级别严重度排序，供 main 与 renderer 共用阈值比较。 */
export const SIMPLE_LEVEL_ORDER: Record<SimpleLevel, number> = {
    debug: 20,
    info: 30,
    warn: 40,
    error: 50,
};

/**
 * 判断任意值是否为受支持的日志级别。
 * @param value 待校验值。
 * @returns 合法级别返回 true。
 */
export function isSimpleLevel(value: unknown): value is SimpleLevel {
    return value === 'debug' || value === 'info' || value === 'warn' || value === 'error';
}

/**
 * 将环境变量或外部配置解析为受支持的日志级别。
 * @param level 候选日志级别。
 * @returns 合法级别；无法识别时返回 null。
 */
export function normalizeSimpleLevel(level: string | undefined): SimpleLevel | null {
    return isSimpleLevel(level) ? level : null;
}

/**
 * 跨进程传递的日志事件。
 *
 * `traceId` 使用 32 位小写十六进制字符串；没有请求上下文的启动或后台日志可以不携带。
 */
export interface SimpleEvent {
    /** 事件发生时间，ISO 8601 格式。 */
    ts: string;
    /** 日志级别。 */
    level: SimpleLevel;
    /** 产生日志的 Electron 进程。 */
    process: 'main' | 'renderer';
    /** 组件、类或文件的稳定名称。 */
    module: string;
    /** 简短、可检索的事件描述。 */
    msg: string;
    /** 可选的结构化上下文。 */
    data?: unknown;
    /** 可选的跨异步调用链追踪标识。 */
    traceId?: string;
}

/**
 * renderer 调用 main IPC 时附带的追踪信息。
 */
export interface TraceCarrier {
    /** 32 位小写十六进制 trace ID。 */
    traceId: string;
}
