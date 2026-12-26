import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { OnboardingView, CURRENT_ONBOARDING_VERSION } from '../OnboardingView';
import { markOnboardingCompleted } from '../onboardingApi';
import { settingsApi } from '@/fronted/features/settings/settingsApi';
import type { FileModelStatus } from '@/common/contracts/file-model';

vi.mock('@/fronted/features/onboarding/onboardingApi', () => ({
    markOnboardingCompleted: vi.fn(),
}));

vi.mock('@/fronted/features/settings/settingsApi', () => ({
    settingsApi: {
        getStorageStatus: vi.fn(),
        selectStorageFolder: vi.fn(),
        saveStorage: vi.fn(),
        openUrl: vi.fn(),
        openFolderForFile: vi.fn(),
        getTtsModelStatus: vi.fn(),
        getWhisperCppModelStatus: vi.fn(),
        downloadTtsModel: vi.fn(),
        downloadWhisperCppModel: vi.fn(),
        cancelTtsModelDownload: vi.fn(),
        cancelWhisperCppModelDownload: vi.fn(),
        getLocalMtStatus: vi.fn(),
        downloadLocalMt: vi.fn(),
        cancelLocalMtDownload: vi.fn(),
        getEngineSelection: vi.fn(),
        saveEngineSelection: vi.fn(),
    },
}));

vi.mock('@/fronted/components/layout/TitleBar/TitleBar', () => ({
    default: () => <div data-testid="title-bar" />,
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string) => key,
    }),
}));

/** 未下载完成的模型状态。 */
const NOT_READY = {
    ready: false,
    downloading: false,
    phase: null,
    percent: 0,
    downloadUrls: ['https://example.com/model.tar.bz2'],
    archivePath: '/path/model.tar.bz2',
    modelPath: '/path/model',
    missingFiles: [],
};

/** 已下载就绪的模型状态。 */
const READY = { ...NOT_READY, ready: true };

/** 构造多文件资源的安装状态，区分发音与翻译目录。 */
function fileStatus(ready: boolean, directory = 'opus-mt-en-zh'): FileModelStatus {
    return {
        ready,
        phase: 'idle',
        downloaded: ready ? 1 : 0,
        total: 1,
        modelPath: '/path/' + directory,
        downloadUrls: ['https://example.com/' + directory],
        error: null,
    };
}

describe('OnboardingView Component', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(markOnboardingCompleted).mockResolvedValue();
        vi.mocked(settingsApi.getStorageStatus).mockResolvedValue({
            configuredPath: '',
            resolvedPath: '/Users/test/DashPlayer',
            exists: true,
            isDirectory: true,
            readable: true,
            writable: true,
            available: true,
            code: 'ok',
            message: '',
        });
        vi.mocked(settingsApi.getTtsModelStatus).mockResolvedValue(fileStatus(false, 'voices'));
        vi.mocked(settingsApi.getWhisperCppModelStatus).mockResolvedValue(NOT_READY);
        vi.mocked(settingsApi.getLocalMtStatus).mockResolvedValue(fileStatus(false));
        vi.mocked(settingsApi.getEngineSelection).mockResolvedValue({
            openai: {
                enableSentenceLearning: false,
                subtitleTranslationMode: 'zh',
                subtitleCustomStyle: '',
                featureModels: {
                    sentenceLearning: 'gpt-4o-mini',
                    subtitleTranslation: 'gpt-4o-mini',
                    dictionary: 'gpt-4o-mini',
                    downloadAgent: '',
                },
            },
            providers: {
                subtitleTranslationEngine: 'openai',
                dictionaryEngine: 'openai',
            },
            transcription: {
                segmentationMode: 'standard',
            },
            invalidValues: {},
        });
    });

    it('升级时只补发音资源，下载完成直接回首页并保留原有引擎设置', async () => {
        vi.mocked(settingsApi.getWhisperCppModelStatus).mockResolvedValue(READY);
        vi.mocked(settingsApi.getLocalMtStatus).mockResolvedValue(fileStatus(true));
        const View = () => {
            const [done, setDone] = React.useState(false);
            return done ? <h1>首页</h1> : <OnboardingView upgrade onCompleted={() => setDone(true)} />;
        };
        render(<View />);
        expect(screen.getByText('steps.download.heroTitle')).toBeDefined();
        expect(screen.getByText('steps.download.itemMt')).toBeDefined();
        expect(screen.getByText('steps.models.transcriptionTitle')).toBeDefined();
        expect(await screen.findAllByText('steps.download.ready')).toHaveLength(2);
        expect(screen.getByText('steps.models.ttsSize')).toBeDefined();
        const action = screen.getByText('steps.download.action');
        await waitFor(() => expect(action.closest('button')?.disabled).toBe(false));
        fireEvent.click(action);
        expect(await screen.findByText('首页')).toBeDefined();
        expect(settingsApi.downloadTtsModel).toHaveBeenCalled();
        expect(settingsApi.saveEngineSelection).not.toHaveBeenCalled();
        expect(markOnboardingCompleted).toHaveBeenCalledWith('2');
    });

    it('第一页选择保存位置，继续后进入下载页并加载各项资源状态', async () => {
        render(<OnboardingView />);

        expect(screen.getByText('steps.storage.heroTitle')).toBeDefined();
        await waitFor(() => expect(screen.getByText('nextStep').closest('button')?.disabled).toBe(false));
        fireEvent.click(screen.getByText('nextStep'));
        expect(screen.getByText('steps.download.heroTitle')).toBeDefined();
        expect(screen.getByText('steps.download.action')).toBeDefined();
        await waitFor(() => {
            expect(settingsApi.getTtsModelStatus).toHaveBeenCalled();
            expect(settingsApi.getWhisperCppModelStatus).toHaveBeenCalled();
            expect(settingsApi.getLocalMtStatus).toHaveBeenCalled();
        });
    });

    it('下载会依次处理三项资源，全部完成后保存配置并切到核显引擎', async () => {
        // 模拟真实时序：下载完成后对应模型状态变为就绪
        let mtReady = false;
        let whisperReady = false;
        vi.mocked(settingsApi.getLocalMtStatus).mockImplementation(async () => fileStatus(mtReady));
        vi.mocked(settingsApi.downloadLocalMt).mockImplementation(async () => { mtReady = true; });
        vi.mocked(settingsApi.getWhisperCppModelStatus).mockImplementation(async () => (whisperReady ? READY : NOT_READY));
        vi.mocked(settingsApi.downloadWhisperCppModel).mockImplementation(async () => {
            whisperReady = true;
            return { success: true, message: '' };
        });

        render(<OnboardingView />);

        await waitFor(() => expect(screen.getByText('nextStep').closest('button')?.disabled).toBe(false));
        fireEvent.click(screen.getByText('nextStep'));
        fireEvent.click(screen.getByText('steps.download.action'));

        await waitFor(() => {
            expect(settingsApi.downloadTtsModel).toHaveBeenCalled();
            expect(settingsApi.downloadWhisperCppModel).toHaveBeenCalled();
            expect(settingsApi.downloadLocalMt).toHaveBeenCalled();
            expect(settingsApi.saveEngineSelection).toHaveBeenCalledWith(
                expect.objectContaining({
                    providers: expect.objectContaining({
                        subtitleTranslationEngine: 'local-mt',
                        dictionaryEngine: 'none',
                    }),
                })
            );
            expect(markOnboardingCompleted).toHaveBeenCalledWith(CURRENT_ONBOARDING_VERSION);
        });
        // 进入完成页
        expect(await screen.findByText('steps.done.title')).toBeDefined();
    });

    it('任一项下载失败即停下，并把失败原因显示在下载按钮下方', async () => {
        vi.mocked(settingsApi.downloadWhisperCppModel).mockRejectedValue(new Error('网络中断'));

        render(<OnboardingView />);
        await waitFor(() => expect(screen.getByText('nextStep').closest('button')?.disabled).toBe(false));
        fireEvent.click(screen.getByText('nextStep'));
        fireEvent.click(screen.getByText('steps.download.action'));

        await waitFor(() => {
            expect(screen.getByText('网络中断')).toBeDefined();
        });
        // 失败后不再继续后面的项，也不进入完成页
        expect(settingsApi.downloadLocalMt).not.toHaveBeenCalled();
        expect(markOnboardingCompleted).not.toHaveBeenCalled();
    });

    it('跳过下载时保存保守配置', async () => {
        render(<OnboardingView />);
        await waitFor(() => expect(screen.getByText('nextStep').closest('button')?.disabled).toBe(false));
        fireEvent.click(screen.getByText('nextStep'));
        fireEvent.click(screen.getByText('steps.download.skip'));

        await waitFor(() => {
            expect(settingsApi.downloadTtsModel).not.toHaveBeenCalled();
            expect(settingsApi.saveEngineSelection).toHaveBeenCalledWith(
                expect.objectContaining({
                    providers: expect.objectContaining({
                        subtitleTranslationEngine: 'none',
                        dictionaryEngine: 'none',
                    }),
                })
            );
            expect(markOnboardingCompleted).toHaveBeenCalledWith(CURRENT_ONBOARDING_VERSION);
        });
    });

    it('下载中点手动下载会先中断下载，再进入手动下载页', async () => {
        // 下载挂住不返回，模拟下载中
        vi.mocked(settingsApi.downloadTtsModel).mockImplementation(() => new Promise(() => {}));

        render(<OnboardingView />);
        await waitFor(() => expect(screen.getByText('nextStep').closest('button')?.disabled).toBe(false));
        fireEvent.click(screen.getByText('nextStep'));
        fireEvent.click(screen.getByText('steps.download.action'));

        fireEvent.click(screen.getByText('steps.models.manualGuideTitle'));

        await waitFor(() => {
            expect(settingsApi.cancelTtsModelDownload).toHaveBeenCalled();
            expect(screen.getByText('steps.manual.title')).toBeDefined();
            expect(screen.getByText('/path/voices')).toBeDefined();
            expect(screen.getByText('kitten_tts_2_mini.onnx, voices_en.npz, vocab.json')).toBeDefined();
        });
    });

    it('资源都已就绪时显示完成按钮，开始使用会关闭引导', async () => {
        const readyStatus = { ...NOT_READY, ready: true };
        vi.mocked(settingsApi.getTtsModelStatus).mockResolvedValue(fileStatus(true, 'voices'));
        vi.mocked(settingsApi.getWhisperCppModelStatus).mockResolvedValue(readyStatus);
        vi.mocked(settingsApi.getLocalMtStatus).mockResolvedValue(fileStatus(true));
        const onCompleted = vi.fn();
        render(<OnboardingView onCompleted={onCompleted} />);

        await waitFor(() => expect(screen.getByText('nextStep').closest('button')?.disabled).toBe(false));
        fireEvent.click(screen.getByText('nextStep'));
        // 等状态加载完，按钮才会从「下载」变成「完成」
        fireEvent.click(await screen.findByText('steps.download.finish'));

        expect(await screen.findByText('startUsing')).toBeDefined();
        fireEvent.click(screen.getByText('startUsing'));
        expect(onCompleted).toHaveBeenCalled();
    });
});
