import { describe, expect, it } from 'vitest';

import { isSensitiveKey, maskSensitiveValues } from '@/common/log/mask';

describe('日志字段与凭据脱敏', () => {
    it('明确密钥类字段与凭据命名空间下的 key 会被判定为敏感字段', () => {
        expect(isSensitiveKey('apiKey')).toBe(true);
        expect(isSensitiveKey('secretKey')).toBe(true);
        expect(isSensitiveKey('accessToken')).toBe(true);
        expect(isSensitiveKey('password')).toBe(true);
        expect(isSensitiveKey('apiKeys.openAi.key')).toBe(true);
        expect(isSensitiveKey('key', 'openai')).toBe(true);
        expect(isSensitiveKey('key', 'apiKeys.tencent')).toBe(true);
    });

    it('普通业务字段中的 key 不会被误判为敏感字段', () => {
        expect(isSensitiveKey('key')).toBe(false);
        expect(isSensitiveKey('key', 'storeUpdate')).toBe(false);
        expect(isSensitiveKey('videoKey')).toBe(false);
        expect(isSensitiveKey('clipKey')).toBe(false);
        expect(isSensitiveKey('swrKey')).toBe(false);
    });

    it('字符串中的密钥、Bearer 令牌、URL 账号密码与敏感查询参数会被掩码', () => {
        expect(maskSensitiveValues('key=sk-1234567890abcdef1234')).toBe('key=sk-***');
        expect(maskSensitiveValues('Authorization: Bearer my-secret-jwt-token')).toBe('Authorization: Bearer ***');
        expect(maskSensitiveValues('http://alice:supersecret@127.0.0.1:7890')).toBe('http://***:***@127.0.0.1:7890');
        expect(maskSensitiveValues('https://api.example.com/v1?api_key=abc123&lang=zh&token=xyz789'))
            .toBe('https://api.example.com/v1?api_key=***&lang=zh&token=***');
    });
});
