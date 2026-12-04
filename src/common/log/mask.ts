/**
 * 日志脱敏工具：按字段路径与字符串值模式对敏感信息统一掩码。
 * 供 IPC 日志（registerRoute）与主进程/渲染端日志（simple-logger / sanitize）共用。
 */

/**
 * 无论处于任何嵌套层级都必须整体掩码的敏感字段名。
 * 包含 `apiKeys.openAi.key` 这类点号扁平配置键，以及各类密钥/令牌/密码字段。
 */
const ALWAYS_SENSITIVE_KEY_RE = /(apiKey|accessKey|secret|token|password|passwd|authorization|cookie|credential|privateKey)/i;

/**
 * 当字段名为通用 `key` 时，只有其祖先路径命中凭据命名空间才视为敏感密钥，
 * 避免误杀 `store-update.key`、`swr-util.key` 等正常业务键名。
 */
const SENSITIVE_KEY_NAMESPACE_RE = /(openai|apiKeys|credential|auth|secret|tencent|youdao|provider)/i;

/** 敏感值模式：字符串中命中即替换为掩码占位。 */
const SENSITIVE_VALUE_PATTERNS: Array<{ pattern: RegExp; replacer: string | ((match: string) => string) }> = [
    { pattern: /sk-[A-Za-z0-9_-]{16,}/g, replacer: 'sk-***' },
    { pattern: /Bearer\s+\S+/g, replacer: 'Bearer ***' },
    // 掩码代理或接口 URL 中携带的 user:pass@ 凭据。
    { pattern: /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/g, replacer: '$1***:***@' },
    // 掩码 URL 查询参数里的显式密钥或令牌。
    { pattern: /([?&](?:api_?key|access_?token|token|secret|password)=)([^&#\s]+)/gi, replacer: '$1***' },
];

/**
 * 判断字段名是否为敏感字段。
 *
 * 除明确的密钥类字段名外，当字段名为通用 `key` 且所在路径包含凭据命名空间
 * （例如 `{ openai: { key } }` 或 `apiKeys.openAi.key`）时也会判定为敏感字段。
 * @param key 当前字段名。
 * @param parentPath 从根对象到父级对象的点分路径，根层为空。
 * @returns 命中敏感规则返回 true。
 */
export function isSensitiveKey(key: string, parentPath?: string): boolean {
    if (ALWAYS_SENSITIVE_KEY_RE.test(key)) {
        return true;
    }
    if (key.toLowerCase() === 'key' && parentPath) {
        return SENSITIVE_KEY_NAMESPACE_RE.test(parentPath);
    }
    return false;
}

/**
 * 对字符串中的敏感值模式做掩码替换。
 * @param text 原始字符串。
 * @returns 掩码后的字符串；无敏感模式时原样返回。
 */
export function maskSensitiveValues(text: string): string {
    let masked = text;
    for (const { pattern, replacer } of SENSITIVE_VALUE_PATTERNS) {
        masked = typeof replacer === 'string'
            ? masked.replace(pattern, replacer)
            : masked.replace(pattern, replacer);
    }
    return masked;
}
