import React from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { applyLanguageSetting } from '@/fronted/i18n';
import AboutSetting from '../AboutSetting';
import { settingsApi } from '../settingsApi';

// 用假 store 顶替 zustand 选择器：只提供这条用例读到的 values
vi.mock('../settingsStore', () => ({
    default: <T,>(selector: (state: { values: Map<string, string> }) => T): T =>
        selector({ values: new Map([['appearance.theme', 'dark']]) }),
}));

vi.mock('../settingsApi', () => ({
    settingsApi: {
        getAppVersion: vi.fn(),
        checkUpdate: vi.fn(),
        openUrl: vi.fn(),
    },
}));

/** 使用隔离 SWR 缓存渲染组件，避免跨用例复用旧请求结果。 */
const renderWithFreshSWR = (ui: React.ReactElement) => {
    return render(
        <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
            {ui}
        </SWRConfig>,
    );
};

describe('关于与更新设置页', () => {
    beforeAll(async () => {
        await applyLanguageSetting('zh-CN');
    });

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('无新版本时展示应用名称、最新版本提示与检查更新按钮', async () => {
        vi.mocked(settingsApi.getAppVersion).mockResolvedValue('0.15.2');
        vi.mocked(settingsApi.checkUpdate).mockResolvedValue({
            status: 'ok',
            releases: [],
        });

        renderWithFreshSWR(<AboutSetting />);

        expect(screen.getByText('DashPlayer')).toBeInTheDocument();
        expect(await screen.findByText('当前已是最新版本')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /检查更新/ })).toBeInTheDocument();
    });

    it('检测到新版本时展示下载按钮与更新日志', async () => {
        vi.mocked(settingsApi.getAppVersion).mockResolvedValue('0.15.2');
        vi.mocked(settingsApi.checkUpdate).mockResolvedValue({
            status: 'ok',
            releases: [
                {
                    version: 'v0.16.0',
                    content: 'Added new features and bug fixes',
                    url: 'https://github.com/solidSpoon/DashPlayer/releases/tag/v0.16.0',
                },
            ],
        });

        renderWithFreshSWR(<AboutSetting />);

        expect(await screen.findByText('前往下载新版本')).toBeInTheDocument();
        expect(screen.getAllByText(/v0\.16\.0/).length).toBeGreaterThan(0);
        expect(screen.getByText('Added new features and bug fixes')).toBeInTheDocument();
    });
});
