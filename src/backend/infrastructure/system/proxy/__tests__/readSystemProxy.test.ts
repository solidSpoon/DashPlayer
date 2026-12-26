import { afterEach, describe, expect, it, vi } from 'vitest';
import * as system from '../readSystemProxy';
import { disposeProxy, initProxy, onProxySettingChange, refreshProxy } from '../ProxyService';
import { parseMacScutil, parseWindowsReg } from '@/backend/infrastructure/system/proxy/readSystemProxy';

describe('macOS scutil 输出解析', () => {
    it('解析 HTTP-only 配置', () => {
        const output = `
<dictionary> {
    HTTPEnable : 1
    HTTPPort : 7890
    HTTPProxy : 127.0.0.1
    HTTPSEnable : 0
}`;
        expect(parseMacScutil(output)).toEqual({
            proxyUrl: 'http://127.0.0.1:7890',
            noProxy: [],
        });
    });

    it('解析 HTTPS-only 配置，不使用未启用的 HTTP 字段', () => {
        const output = `
<dictionary> {
    HTTPEnable : 0
    HTTPSEnable : 1
    HTTPSPort : 8443
    HTTPSProxy : 10.0.0.5
}`;
        expect(parseMacScutil(output)).toEqual({
            proxyUrl: 'http://10.0.0.5:8443',
            noProxy: [],
        });
    });

    it('HTTPS 与 HTTP 同时启用时优先取 HTTPS 条目', () => {
        const output = `
<dictionary> {
    HTTPEnable : 1
    HTTPPort : 7890
    HTTPProxy : 127.0.0.1
    HTTPSEnable : 1
    HTTPSPort : 8443
    HTTPSProxy : 10.0.0.5
}`;
        expect(parseMacScutil(output)).toEqual({
            proxyUrl: 'http://10.0.0.5:8443',
            noProxy: [],
        });
    });

    it('解析 ExceptionsList 嵌套数组为 noProxy 列表', () => {
        const output = `
<dictionary> {
    ExceptionsList : <array> {
        0 : localhost
        1 : 127.0.0.1
        2 : *.local
    }
    HTTPEnable : 1
    HTTPPort : 7890
    HTTPProxy : 127.0.0.1
}`;
        expect(parseMacScutil(output)).toEqual({
            proxyUrl: 'http://127.0.0.1:7890',
            noProxy: ['localhost', '127.0.0.1', '*.local'],
        });
    });

    it('全部未启用时返回 null', () => {
        const output = `
<dictionary> {
    HTTPEnable : 0
    HTTPSEnable : 0
}`;
        expect(parseMacScutil(output)).toBeNull();
    });

    it('启用但缺少地址字段时返回 null，而不是拼出无效 URL', () => {
        const output = `
<dictionary> {
    HTTPEnable : 1
    HTTPSEnable : 0
}`;
        expect(parseMacScutil(output)).toBeNull();
    });
});

describe('Windows reg query 输出解析', () => {
    it('解析启用的代理配置', () => {
        const output = `
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    http://127.0.0.1:7890
    ProxyOverride    REG_SZ    localhost;<local>
`;
        expect(parseWindowsReg(output)).toEqual({
            proxyUrl: 'http://127.0.0.1:7890',
            noProxy: ['localhost', '<local>'],
        });
    });

    it('ProxyServer 不带协议时补全 http://', () => {
        const output = `
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    127.0.0.1:7890
`;
        expect(parseWindowsReg(output)).toEqual({
            proxyUrl: 'http://127.0.0.1:7890',
            noProxy: [],
        });
    });

    it('ProxyServer 带分号多协议时取第一个', () => {
        const output = `
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    http=127.0.0.1:8080;https=127.0.0.1:8443
`;
        expect(parseWindowsReg(output)).toEqual({
            proxyUrl: 'http://127.0.0.1:8080',
            noProxy: [],
        });
    });

    it('未启用时返回 null', () => {
        const output = `
    ProxyEnable    REG_DWORD    0x0
    ProxyServer    REG_SZ    http://127.0.0.1:7890
`;
        expect(parseWindowsReg(output)).toBeNull();
    });
});


const boundary = vi.hoisted(() => ({
    mode: 'system',
    browser: undefined as Electron.ProxyConfig | undefined,
}));

vi.mock('electron', () => ({
    app: { setProxy: async () => undefined },
    session: { defaultSession: { setProxy: async (config: Electron.ProxyConfig) => { boundary.browser = config; } } },
}));

vi.mock('@/backend/infrastructure/settings/store', () => ({
    storeGet: (key: string) => ({
        'proxy.mode': boundary.mode,
        'proxy.url': 'http://127.0.0.1:8900',
        'proxy.bypass_rules': 'localhost; *.local',
    })[key],
}));

describe('跟随系统代理', () => {
    const initialEnv = { ...process.env };

    afterEach(() => {
        disposeProxy();
        Object.assign(process.env, initialEnv);
        vi.restoreAllMocks();
        vi.useRealTimers();
        boundary.mode = 'system';
    });

    it('启动时已有代理，系统关闭再开启代理后，网页和新进程都能跟上', async () => {
        vi.useFakeTimers();
        const read = vi.spyOn(system, 'readSystemProxy').mockResolvedValue({
            proxyUrl: 'http://127.0.0.1:6152', noProxy: ['localhost'],
        });
        await initProxy();
        expect(process.env.HTTPS_PROXY).toBe('http://127.0.0.1:6152');
        read.mockResolvedValue(null);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(boundary.browser).toEqual({ mode: 'system' });
        expect(process.env.HTTPS_PROXY).toBeUndefined();
        expect(process.env.no_proxy).toBeUndefined();
        read.mockResolvedValue({ proxyUrl: 'http://127.0.0.1:8080', noProxy: [] });
        await vi.advanceTimersByTimeAsync(60_000);
        expect(boundary.browser?.proxyRules).toBe('http://127.0.0.1:8080');
        expect(process.env.http_proxy).toBe('http://127.0.0.1:8080');
    });

    it('切换到自定义代理后统一直连规则，关闭代理后不残留旧地址', async () => {
        vi.useFakeTimers();
        vi.spyOn(system, 'readSystemProxy').mockResolvedValue(null);
        await initProxy();
        boundary.mode = 'custom';
        onProxySettingChange();
        await refreshProxy();
        expect(process.env.ALL_PROXY).toBe('http://127.0.0.1:8900');
        expect(process.env.NO_PROXY).toBe('localhost,*.local');
        boundary.mode = 'none';
        onProxySettingChange();
        await refreshProxy();
        expect(boundary.browser).toEqual({ mode: 'direct' });
        expect(process.env.all_proxy).toBeUndefined();
        expect(process.env.NO_PROXY).toBeUndefined();
    });
});
