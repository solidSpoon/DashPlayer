import { isSensitiveKey, maskSensitiveValues } from './mask';

/** 单条日志允许的最大递归深度。 */
export const MAX_DATA_DEPTH = 5;
/** 单层对象允许保留的最大键数。 */
export const MAX_OBJECT_KEYS = 50;
/** 单个数组/集合允许保留的最大元素数。 */
export const MAX_ARRAY_ITEMS = 50;
/** 单个字符串允许的最大字符数。 */
export const MAX_STRING_LENGTH = 4000;
/** 单条日志 `data` 序列化后的硬字节上限（16 KiB）。 */
export const MAX_DATA_JSON_BYTES = 16 * 1024;
/** IPC 入参/返回值原样落盘的最大字节阈值（1 KiB）。 */
export const DEFAULT_IPC_SUMMARY_MAX_BYTES = 1024;
/** IPC 顶层字符串直接原样落盘的最大字符数。 */
export const IPC_STRING_SUMMARY_THRESHOLD = 512;

const IPC_PREVIEW_STRING_LENGTH = 160;
const IPC_SUMMARY_MAX_KEYS = 20;

const PRESERVED_DIAGNOSTIC_KEYS = [
    'job',
    'path',
    'durationMs',
    'exitCode',
    'pid',
    'channel',
    'reason',
    'error',
    'stderrTail',
] as const;

const IPC_SUMMARY_SCALAR_KEYS = [
    'success',
    'status',
    'code',
    'id',
    'count',
    'total',
    'length',
    'file',
    'fileHash',
    'videoKey',
    'videoId',
    'clipKey',
    'path',
    'mode',
    'reason',
    'message',
] as const;

const textEncoder = new TextEncoder();

/**
 * 计算字符串的 UTF-8 字节长度（不依赖 Node Buffer，兼容浏览器与 Electron）。
 * @param text 待测量字符串。
 * @returns UTF-8 字节数。
 */
export function utf8ByteLength(text: string): number {
    return textEncoder.encode(text).length;
}

/**
 * 安全识别浏览器或渲染端宿主对象，避免跨 IPC 结构化克隆或递归展开时报错。
 * @param value 候选对象。
 * @returns 命中宿主类型时返回可读占位文本，否则返回 null。
 */
function describeHostObject(value: object): string | null {
    if (typeof Element !== 'undefined' && value instanceof Element) {
        return `[Element <${value.tagName}>]`;
    }
    if (typeof Event !== 'undefined' && value instanceof Event) {
        return `[Event ${value.type}]`;
    }
    if (typeof Window !== 'undefined' && value instanceof Window) {
        return '[Window]';
    }
    return null;
}

/**
 * 生成二进制缓冲区或 TypedArray 的摘要描述，避免原始字节流刷爆日志。
 * @param value 二进制缓冲或视图。
 * @returns 仅含类型与字节数的结构化摘要。
 */
function summarizeBinary(value: ArrayBuffer | ArrayBufferView): { __summary: 'Binary'; type: string; bytes: number } {
    return {
        __summary: 'Binary',
        type: value.constructor?.name || 'Binary',
        bytes: value.byteLength,
    };
}

/**
 * 将任意值递归转换为可安全 JSON 序列化、已脱敏且深度/元素受控的值。
 *
 * 使用调用栈局部 `seen`（离开节点时删除）区分真实循环引用与合法的共享对象引用（DAG）。
 * @param value 原始值。
 * @param depth 当前递归深度。
 * @param parentPath 当前键的祖先点分路径。
 * @param seen 当前递归路径上的已访问对象集合。
 * @returns 清洗后的安全值。
 */
function sanitizeNode(
    value: unknown,
    depth: number,
    parentPath: string,
    seen: WeakSet<object>,
): unknown {
    if (value === null || value === undefined || typeof value === 'boolean') {
        return value;
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : String(value);
    }
    if (typeof value === 'string') {
        const masked = maskSensitiveValues(value);
        return masked.length > MAX_STRING_LENGTH ? `${masked.slice(0, MAX_STRING_LENGTH)}…` : masked;
    }
    if (typeof value === 'bigint') {
        return value.toString();
    }
    if (typeof value === 'function' || typeof value === 'symbol') {
        return String(value);
    }
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? '[Invalid Date]' : value.toISOString();
    }
    if (value instanceof RegExp) {
        return value.toString();
    }
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
        return summarizeBinary(value);
    }
    if (depth >= MAX_DATA_DEPTH) {
        return '[MaxDepth]';
    }
    if (typeof value !== 'object') {
        return String(value);
    }

    const hostDescription = describeHostObject(value);
    if (hostDescription !== null) {
        return hostDescription;
    }

    if (value instanceof Error) {
        if (seen.has(value)) {
            return '[Circular Error]';
        }
        seen.add(value);
        try {
            // Node 系统错误带 code，AI SDK 等第三方错误带 statusCode/responseBody，保留作故障归因证据。
            const enriched = value as Error & { code?: unknown; statusCode?: unknown; responseBody?: unknown };
            return {
                name: value.name,
                message: sanitizeNode(value.message, depth + 1, parentPath, seen),
                stack: sanitizeNode(value.stack, depth + 1, parentPath, seen),
                cause: sanitizeNode(value.cause, depth + 1, parentPath, seen),
                ...(enriched.code !== undefined && {
                    code: sanitizeNode(enriched.code, depth + 1, parentPath, seen),
                }),
                ...(enriched.statusCode !== undefined && {
                    statusCode: sanitizeNode(enriched.statusCode, depth + 1, parentPath, seen),
                }),
                ...(enriched.responseBody !== undefined && {
                    responseBody: sanitizeNode(enriched.responseBody, depth + 1, parentPath, seen),
                }),
            };
        } finally {
            seen.delete(value);
        }
    }

    if (seen.has(value)) {
        return '[Circular]';
    }
    seen.add(value);

    try {
        if (value instanceof Map) {
            const entries: Array<[unknown, unknown]> = [];
            let index = 0;
            for (const [k, v] of value.entries()) {
                if (index >= MAX_ARRAY_ITEMS) {
                    break;
                }
                entries.push([
                    sanitizeNode(k, depth + 1, parentPath, seen),
                    sanitizeNode(v, depth + 1, parentPath, seen),
                ]);
                index += 1;
            }
            return {
                __type: 'Map',
                size: value.size,
                entries,
                ...(value.size > MAX_ARRAY_ITEMS ? { truncated: value.size - MAX_ARRAY_ITEMS } : {}),
            };
        }

        if (value instanceof Set) {
            const values: unknown[] = [];
            let index = 0;
            for (const item of value.values()) {
                if (index >= MAX_ARRAY_ITEMS) {
                    break;
                }
                values.push(sanitizeNode(item, depth + 1, parentPath, seen));
                index += 1;
            }
            return {
                __type: 'Set',
                size: value.size,
                values,
                ...(value.size > MAX_ARRAY_ITEMS ? { truncated: value.size - MAX_ARRAY_ITEMS } : {}),
            };
        }

        if (Array.isArray(value)) {
            const items = value.slice(0, MAX_ARRAY_ITEMS).map((item) => sanitizeNode(item, depth + 1, parentPath, seen));
            if (value.length > MAX_ARRAY_ITEMS) {
                items.push(`[Truncated ${value.length - MAX_ARRAY_ITEMS} items]`);
            }
            return items;
        }

        const entries = Object.entries(value as Record<string, unknown>);
        const output: Record<string, unknown> = {};
        for (const [key, item] of entries.slice(0, MAX_OBJECT_KEYS)) {
            const nextPath = parentPath ? `${parentPath}.${key}` : key;
            output[key] = isSensitiveKey(key, parentPath) ? '***' : sanitizeNode(item, depth + 1, nextPath, seen);
        }
        if (entries.length > MAX_OBJECT_KEYS) {
            output.__truncatedKeys = entries.length - MAX_OBJECT_KEYS;
        }
        return output;
    } catch {
        return '[Unserializable]';
    } finally {
        seen.delete(value);
    }
}

/**
 * 安全序列化为 JSON 字符串，避免自定义 `toJSON` 抛错导致日志写入中断。
 * @param value 待序列化值。
 * @returns JSON 字符串；失败时返回 null。
 */
function safeJsonStringify(value: unknown): string | null {
    try {
        return JSON.stringify(value) ?? null;
    } catch {
        return null;
    }
}

/**
 * 按字节预算把过大的清洗结果压缩为仍保留关键排障字段的紧凑对象。
 * @param sanitized 已完成脱敏与深度限制的值。
 * @param serialized 对应 JSON 字符串。
 * @param originalBytes 序列化后总字节数。
 * @param maxBytes 允许的最大字节上限。
 * @returns 严格满足字节预算的有界结构。
 */
function compactOversizedData(
    sanitized: unknown,
    serialized: string,
    originalBytes: number,
    maxBytes: number,
): Record<string, unknown> {
    const compacted: Record<string, unknown> = {
        __truncated: true,
        originalBytes,
    };

    if (sanitized !== null && typeof sanitized === 'object' && !Array.isArray(sanitized)) {
        const record = sanitized as Record<string, unknown>;
        for (const key of PRESERVED_DIAGNOSTIC_KEYS) {
            if (!(key in record)) {
                continue;
            }
            const candidate = { ...compacted, [key]: record[key] };
            const candidateJson = safeJsonStringify(candidate);
            if (candidateJson !== null && utf8ByteLength(candidateJson) < maxBytes) {
                compacted[key] = record[key];
            }
        }
    }

    const baseJson = safeJsonStringify(compacted) ?? '{}';
    const baseBytes = utf8ByteLength(baseJson);
    const remainingBytes = maxBytes - baseBytes - 64;
    if (remainingBytes > 64) {
        let sliceLen = Math.min(serialized.length, Math.floor(remainingBytes / 3));
        if (sliceLen < 32) {
            sliceLen = Math.min(serialized.length, 32);
        }
        const previewCandidate = `${serialized.slice(0, sliceLen)}…`;
        const withPreview = { ...compacted, preview: previewCandidate };
        const withPreviewJson = safeJsonStringify(withPreview);
        if (withPreviewJson !== null && utf8ByteLength(withPreviewJson) <= maxBytes) {
            return withPreview;
        }
    }

    const finalJson = safeJsonStringify(compacted);
    if (finalJson !== null && utf8ByteLength(finalJson) <= maxBytes) {
        return compacted;
    }

    return { __truncated: true, originalBytes };
}

/**
 * 清洗日志上下文数据：脱敏、限制深度/键值数量、处理不可克隆对象并强制满足单条字节上限。
 * @param value 原始上下文值。
 * @param options 可选字节上限配置（默认 16 KiB）。
 * @returns 可安全落盘及跨进程传输的结构化数据。
 */
export function sanitizeLogData(value: unknown, options?: { maxBytes?: number }): unknown {
    if (value === undefined) {
        return undefined;
    }

    const maxBytes = options?.maxBytes ?? MAX_DATA_JSON_BYTES;
    const sanitized = sanitizeNode(value, 0, '', new WeakSet<object>());
    const serialized = safeJsonStringify(sanitized);
    if (serialized === null) {
        return '[Unserializable]';
    }

    const bytes = utf8ByteLength(serialized);
    if (bytes <= maxBytes) {
        return sanitized;
    }

    return compactOversizedData(sanitized, serialized, bytes, maxBytes);
}

/**
 * 将 IPC 入参或返回值压缩为低噪高信的日志载荷：
 * - 小体积（≤ `maxBytes`）且短字符串原样保留，保证定位精度；
 * - 超出阈值的字符串、二进制、数组与大对象折叠为结构摘要，杜绝日志爆盘。
 * @param value 原始 IPC 入参或返回值。
 * @param maxBytes 原样保留的最大 JSON 字节阈值，默认 1 KiB。
 * @returns 适合写入 IPC 日志的脱敏值或摘要。
 */
export function summarizeIpcValue(value: unknown, maxBytes = DEFAULT_IPC_SUMMARY_MAX_BYTES): unknown {
    if (value === undefined || value === null || typeof value === 'boolean') {
        return value;
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : String(value);
    }
    if (typeof value === 'string') {
        const masked = maskSensitiveValues(value);
        if (masked.length <= IPC_STRING_SUMMARY_THRESHOLD) {
            return masked;
        }
        return {
            __summary: 'String',
            length: masked.length,
            preview: `${masked.slice(0, IPC_PREVIEW_STRING_LENGTH)}…`,
        };
    }
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
        return summarizeBinary(value);
    }

    const sanitized = sanitizeNode(value, 0, '', new WeakSet<object>());
    const serialized = safeJsonStringify(sanitized);
    if (serialized === null) {
        return '[Unserializable]';
    }

    const bytes = utf8ByteLength(serialized);
    if (bytes <= maxBytes) {
        return sanitized;
    }

    if (Array.isArray(value)) {
        return {
            __summary: 'Array',
            length: value.length,
            bytes,
        };
    }

    if (sanitized !== null && typeof sanitized === 'object' && !Array.isArray(sanitized)) {
        const record = sanitized as Record<string, unknown>;
        const allKeys = Object.keys(record);
        const pickedScalars: Record<string, unknown> = {};

        for (const key of IPC_SUMMARY_SCALAR_KEYS) {
            if (!(key in record)) {
                continue;
            }
            const field = record[key];
            if (field === null || typeof field === 'boolean' || typeof field === 'number') {
                pickedScalars[key] = field;
            } else if (typeof field === 'string' && field.length <= IPC_PREVIEW_STRING_LENGTH) {
                pickedScalars[key] = field;
            }
        }

        return {
            __summary: 'Object',
            ...pickedScalars,
            keys: allKeys.slice(0, IPC_SUMMARY_MAX_KEYS),
            totalKeys: allKeys.length,
            bytes,
        };
    }

    return {
        __summary: typeof sanitized,
        bytes,
    };
}
