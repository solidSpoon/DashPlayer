import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { SWRConfig } from 'swr';
import { fireEvent, render, screen } from '@testing-library/react';
import { App } from '../app';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string) => key,
    }),
}));

vi.mock('@/fronted/i18n', () => ({
    default: { t: (key: string) => key },
    applyLanguageSetting: vi.fn().mockResolvedValue(undefined),
}));

/** 后端 IPC 调用替身；测试按路径指定启动门槛的返回值。 */
const electronCall = window.electron.call as unknown as ReturnType<typeof vi.fn<(path: string) => Promise<unknown>>>;

/** 按路径给启动门槛用到的 IPC 调用配置返回值。 */
function stubStartupState(options: {
    /** system/config/get 的返回值，代表引导完成版本。 */
    onboardingCompletedVersion: string | null;
    /** 迁移是否失败。 */
    migrationFailed: boolean;
    voiceReady?: boolean;
}): void {
    electronCall.mockImplementation((path: string) => {
        if (path === 'system/config/get') {
            return Promise.resolve(options.onboardingCompletedVersion);
        }
        if (path === 'tts/models/status') {
            return Promise.resolve({ ready: options.voiceReady, modelPath: '/voices', downloadUrls: [] });
        }
        if (path === 'migration-failure/detail') {
            return Promise.resolve(
                options.migrationFailed
                    ? {
                          failed: true,
                          phase: 'custom',
                          migrationId: 'store-schema-dictionary-youdao-v2',
                          description: '清理有道词典链路存量数据',
                          errorMessage: 'SQLITE_BUSY: database is locked',
                      }
                    : { failed: false, phase: null, migrationId: null, description: null, errorMessage: null }
            );
        }
        if (path === 'watch-history/list') {
            return Promise.resolve([]);
        }
        return Promise.resolve({});
    });
}

describe('应用启动门槛', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('从未完成过引导时，启动进入首次使用引导页', async () => {
        stubStartupState({ onboardingCompletedVersion: null, migrationFailed: false });

        render(<App />);

        expect(await screen.findByText('steps.storage.heroTitle')).toBeDefined();
    });

    it('升级缺少发音资源时直接进入下载页，跳过后进入首页', async () => {
        stubStartupState({ onboardingCompletedVersion: '1', migrationFailed: false, voiceReady: false });
        render(<App />);
        expect(await screen.findByText('steps.download.heroTitle')).toBeDefined();
        expect(screen.queryByText('steps.storage.heroTitle')).toBeNull();
        fireEvent.click(screen.getByText('steps.download.skip'));
        expect(await screen.findByRole('heading', { name: 'emptyWatchTitle' })).toBeDefined();
        expect(electronCall).toHaveBeenCalledWith('system/config/set', { key: 'onboarding.completedVersion', value: '2' });
    });

    it('升级前已经安装新版发音资源时直接进入首页', async () => {
        stubStartupState({ onboardingCompletedVersion: '1', migrationFailed: false, voiceReady: true });
        render(<App />);
        expect(await screen.findByRole('heading', { name: 'emptyWatchTitle' })).toBeDefined();
        expect(screen.queryByText('steps.download.heroTitle')).toBeNull();
    });

    it('已完成过引导时，启动直接进入主界面', async () => {
        stubStartupState({ onboardingCompletedVersion: '2', migrationFailed: false });

        render(<App />);

        expect(await screen.findByRole('heading', { name: 'emptyWatchTitle' })).toBeDefined();
        expect(screen.getByRole('button', { name: 'openFile' })).toBeDefined();
        expect(screen.getByRole('button', { name: 'joinStar' })).toBeDefined();
        expect(screen.queryByText('DashPlayer')).toBeNull();
        expect(screen.queryByText('steps.storage.heroTitle')).toBeNull();
    });

    it('目录同步期间先显示已有记录，完成后自动展示新增视频', async () => {
        stubStartupState({ onboardingCompletedVersion: '2', migrationFailed: false });
        const startup = electronCall.getMockImplementation()!;
        const refresh = Promise.withResolvers<void>();
        const item = {
            basePath: '/media', fileName: '第一集.mp4', id: 'one', isFolder: false,
            updatedAt: new Date(), duration: 90, current_position: 0, srtFile: '',
            playing: false, podcastModeUserSet: null, podcastModeManual: null,
        };
        const rows = [item];
        electronCall.mockImplementation((path: string) => {
            if (path === 'watch-history/list') {
                return Promise.resolve([...rows]);
            }
            if (path === 'watch-history/refresh') {
                return refresh.promise;
            }
            return startup(path);
        });
        render(<SWRConfig value={{ provider: () => new Map() }}><App /></SWRConfig>);
        expect(await screen.findByText('第一集')).toBeDefined();
        expect(screen.queryByText('第二集')).toBeNull();
        rows.push({ ...item, id: 'two', fileName: '第二集.mp4' });
        refresh.resolve();
        expect(await screen.findByText('第二集')).toBeDefined();
        expect(screen.getByText('第一集')).toBeDefined();
    });

    it('迁移失败时优先进入启动恢复页，不再进入引导页', async () => {
        stubStartupState({ onboardingCompletedVersion: null, migrationFailed: true });

        render(<App />);

        expect(await screen.findByText(/SQLITE_BUSY/)).toBeDefined();
        expect(screen.queryByText('steps.storage.heroTitle')).toBeNull();
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('启动门槛尚未判定完成时展示加载指示，不留白屏', () => {
        // 两个门槛都挂着不返回，模拟判定尚未完成
        electronCall.mockImplementation(() => new Promise(() => undefined));

        render(<App />);

        expect(screen.getByRole('status')).toBeDefined();
        expect(screen.getByText('loading')).toBeDefined();
    });
});
