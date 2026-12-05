import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import FfmpegGatewayImpl from '@/backend/infrastructure/media/ffmpeg/FfmpegGatewayImpl';
import type { FfmpegCommandBuilder } from '@/backend/infrastructure/media/ffmpeg/FfmpegCommandBuilder';
import type { FfmpegProcessRunner } from '@/backend/infrastructure/media/ffmpeg/FfmpegProcessRunner';
import type { HardwareEncoderProbe } from '@/backend/infrastructure/media/ffmpeg/HardwareEncoderProbe';
import { FfmpegExecutionError } from '@/backend/services/gateways/media/FfmpegGateway';
import fs from 'fs';
import os from 'os';
import path from 'path';

vi.mock('@/backend/infrastructure/logger', () => ({
    getMainLogger: () => ({
        info: vi.fn(),
        debug: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    }),
}));

vi.mock('@/backend/utils/runtimeEnv', () => ({
    getRuntimeResourcePath: (...parts: string[]) => (parts[1] === 'ffprobe' ? '/bin/ffprobe' : '/bin/ffmpeg'),
}));

/** 用真实临时文件承载输入输出路径，网关的入口校验会检查文件是否存在。 */
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-gateway-test-'));
const inputFilePath = path.join(workDir, 'in.mp4');
fs.writeFileSync(inputFilePath, 'fake-media');

afterAll(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
});

/**
 * 测试依赖替身集合。
 */
interface GatewayTestDeps {
    commandBuilder: FfmpegCommandBuilder;
    startMock: ReturnType<typeof vi.fn>;
    runMock: ReturnType<typeof vi.fn>;
    cancelMock: ReturnType<typeof vi.fn>;
}

/**
 * 构建带依赖替身的网关实例。
 * @param probeStdout ffprobe 模拟返回的 stdout 文本。
 */
function createGateway(probeStdout = JSON.stringify({ format: { duration: 66.6 }, streams: [] })): {
    gateway: FfmpegGatewayImpl;
    deps: GatewayTestDeps;
} {
    const commandBuilder = {
        buildSplitVideo: vi.fn(() => ['-split']),
        buildSplitVideoByTimes: vi.fn(() => ['-split-times']),
        buildTrimVideo: vi.fn(() => ['-trim-video']),
        buildThumbnail: vi.fn(() => ['-thumbnail']),
        buildExtractSubtitle: vi.fn(() => ['-extract-sub']),
        buildRepair: vi.fn(() => ['-repair']),
        buildConvertToWav: vi.fn(() => ['-to-wav']),
        buildExtractAudioPcm: vi.fn(() => ['-to-pcm']),
        buildTrimAudio: vi.fn(() => ['-trim-audio']),
    } as unknown as FfmpegCommandBuilder;

    const cancelMock = vi.fn();
    const startMock = vi.fn((_request, hooks) => {
        hooks?.onProgress?.({ timeSecond: 1.2, percent: 10.8, rawLine: 'time=00:00:01.20' });
        return {
            cancel: cancelMock,
            result: Promise.resolve({
                exitCode: 0,
                stderrTail: [],
                stdoutText: '',
                durationMs: 12,
            }),
        };
    });
    const runMock = vi.fn(async () => ({
        exitCode: 0,
        stderrTail: [],
        stdoutText: probeStdout,
        durationMs: 5,
    }));

    const runner = {
        start: startMock,
        run: runMock,
    } as unknown as FfmpegProcessRunner;

    const hardwareEncoderProbe = {
        getPreferredEncoder: vi.fn(async () => 'libx264'),
        markFailed: vi.fn(),
    } as unknown as HardwareEncoderProbe;

    const gateway = new FfmpegGatewayImpl({
        commandBuilder,
        runner,
        hardwareEncoderProbe,
    });

    return {
        gateway,
        deps: {
            commandBuilder,
            startMock,
            runMock,
            cancelMock,
        },
    };
}

describe('FfmpegGatewayImpl', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('duration 应通过 ffprobe JSON 输出返回时长', async () => {
        const { gateway, deps } = createGateway();

        const duration = await gateway.duration(inputFilePath);

        expect(duration).toBe(66.6);
        expect(deps.runMock).toHaveBeenCalledTimes(1);
        expect(deps.runMock.mock.calls[0][0]).toMatchObject({
            ffmpegPath: '/bin/ffprobe',
        });
        expect(deps.runMock.mock.calls[0][0].args).toContain('-print_format');
    });

    it('duration 探测不到有效时长时应抛错而非返回 0', async () => {
        const { gateway } = createGateway(JSON.stringify({ format: {}, streams: [] }));

        await expect(gateway.duration(inputFilePath)).rejects.toThrow('无法探测媒体时长');
    });

    it('duration 输入文件不存在时应尽早抛错', async () => {
        const { gateway, deps } = createGateway();

        await expect(gateway.duration(path.join(workDir, 'missing.mp4'))).rejects.toThrow('输入文件不存在');

        expect(deps.runMock).not.toHaveBeenCalled();
    });

    it('getVideoInfo 应过滤封面图流并按英语优先挑选默认音轨', async () => {
        const { gateway } = createGateway(JSON.stringify({
            format: { duration: 10, bit_rate: '3200', format_name: 'matroska,webm' },
            streams: [
                { index: 0, codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 } },
                { index: 1, codec_type: 'video', codec_name: 'h264', profile: 'High', level: 40, pix_fmt: 'yuv420p', width: 1920, height: 1080 },
                { index: 2, codec_type: 'audio', codec_name: 'ac3', channels: 6, tags: { language: 'chi' }, disposition: { default: 1 } },
                { index: 3, codec_type: 'audio', codec_name: 'aac', channels: 2, tags: { language: 'eng', title: 'English' } },
            ],
        }));

        const info = await gateway.getVideoInfo(inputFilePath);

        expect(info.filename).toBe('in.mp4');
        expect(info.duration).toBe(10);
        expect(info.videoCodec).toBe('h264');
        expect(info.videoProfile).toBe('High');
        expect(info.videoPixFmt).toBe('yuv420p');
        expect(info.audioCodec).toBe('aac');
        expect(info.selectedAudioStreamIndex).toBe(3);
        expect(info.audioTracks).toHaveLength(2);
    });

    it('硬件编码执行失败时应自动标记失效并无缝回退到 libx264 重试', async () => {
        const { deps } = createGateway();
        const hardwareEncoderProbe = {
            getPreferredEncoder: vi.fn(async () => 'h264_videotoolbox'),
            markFailed: vi.fn(),
        } as unknown as HardwareEncoderProbe;
        deps.startMock
            .mockImplementationOnce(() => ({
                cancel: vi.fn(),
                result: Promise.reject(new FfmpegExecutionError({ exitCode: 1, stderrTail: ['hw fail'], durationMs: 10 })),
            }))
            .mockImplementationOnce(() => ({
                cancel: vi.fn(),
                result: Promise.resolve({ exitCode: 0, stderrTail: [], stdoutText: '', durationMs: 20 }),
            }));

        const hwGateway = new FfmpegGatewayImpl({
            commandBuilder: deps.commandBuilder,
            runner: { start: deps.startMock, run: deps.runMock } as unknown as FfmpegProcessRunner,
            hardwareEncoderProbe,
        });

        await hwGateway.repair(
            { inputFile: inputFilePath, outputFile: path.join(workDir, 'out.mp4'), recipe: 'full-transcode', isHdr: true },
            { inputDurationSecond: 50 },
        );

        expect(hardwareEncoderProbe.markFailed).toHaveBeenCalledWith('h264_videotoolbox');
        expect(deps.startMock).toHaveBeenCalledTimes(2);
        expect(deps.commandBuilder.buildRepair).toHaveBeenLastCalledWith(
            expect.objectContaining({ videoEncoder: 'libx264', isHdr: false }),
        );
    });

    it('转码命令输入文件不存在时应尽早抛错且不启动 ffmpeg', async () => {
        const { gateway, deps } = createGateway();

        await expect(gateway.splitVideo({
            inputFile: path.join(workDir, 'missing.mp4'),
            outputFile: path.join(workDir, 'out.mp4'),
            startSecond: 1,
            endSecond: 5,
        })).rejects.toThrow('输入文件不存在');

        expect(deps.startMock).not.toHaveBeenCalled();
    });

    it('转码命令输出目录不存在时应尽早抛错', async () => {
        const { gateway, deps } = createGateway();

        await expect(gateway.splitVideo({
            inputFile: inputFilePath,
            outputFile: path.join(workDir, 'missing-dir', 'out.mp4'),
            startSecond: 1,
            endSecond: 5,
        })).rejects.toThrow('输出目录不存在');

        expect(deps.startMock).not.toHaveBeenCalled();
    });

    it('splitVideo 应透传构建参数并触发 runner', async () => {
        const { gateway, deps } = createGateway();

        await gateway.splitVideo({
            inputFile: inputFilePath,
            outputFile: path.join(workDir, 'out.mp4'),
            startSecond: 1,
            endSecond: 5,
        });

        expect(deps.commandBuilder.buildSplitVideo).toHaveBeenCalledWith({
            inputFile: inputFilePath,
            outputFile: path.join(workDir, 'out.mp4'),
            startSecond: 1,
            endSecond: 5,
        });
        expect(deps.startMock).toHaveBeenCalledTimes(1);
        expect(deps.startMock.mock.calls[0][0]).toMatchObject({
            ffmpegPath: '/bin/ffmpeg',
            args: ['-split'],
        });
    });

    it('上层只传进度回调时应自动探测输入时长', async () => {
        const { gateway, deps } = createGateway();
        const onProgress = vi.fn();

        await gateway.repair(
            { inputFile: inputFilePath, outputFile: path.join(workDir, 'out.mp4'), recipe: 'full-transcode' },
            { onProgress },
        );

        expect(deps.runMock).toHaveBeenCalledTimes(1);
        expect(deps.startMock.mock.calls[0][0].inputDurationSecond).toBe(66.6);
    });

    it('上层显式传入时长时应跳过探测并透传给 runner', async () => {
        const { gateway, deps } = createGateway();

        await gateway.repair(
            { inputFile: inputFilePath, outputFile: path.join(workDir, 'out.mp4'), recipe: 'remux-copy' },
            { inputDurationSecond: 99 },
        );

        expect(deps.runMock).not.toHaveBeenCalled();
        expect(deps.startMock.mock.calls[0][0].inputDurationSecond).toBe(99);
    });

    it('extractSubtitles 有偏好语言的文本字幕时应优先选它并返回 true', async () => {
        const { gateway, deps } = createGateway(JSON.stringify({
            format: { duration: 66.6 },
            streams: [
                { index: 0, codec_type: 'video', codec_name: 'h264' },
                { index: 1, codec_type: 'audio', codec_name: 'aac' },
                { index: 2, codec_type: 'subtitle', codec_name: 'subrip', tags: { language: 'chi' } },
                { index: 3, codec_type: 'subtitle', codec_name: 'subrip', tags: { language: 'eng' } },
            ],
        }));

        const extracted = await gateway.extractSubtitles({
            inputFile: inputFilePath,
            outputFile: path.join(workDir, 'out.srt'),
            preferLanguage: 'eng',
        });

        expect(extracted).toBe(true);
        expect(deps.commandBuilder.buildExtractSubtitle).toHaveBeenCalledWith({
            inputFile: inputFilePath,
            outputFile: path.join(workDir, 'out.srt'),
            streamIndex: 3,
        });
        expect(deps.startMock).toHaveBeenCalledTimes(1);
    });

    it('extractSubtitles 只有图形字幕时应返回 false 且不启动 ffmpeg', async () => {
        const { gateway, deps } = createGateway(JSON.stringify({
            format: { duration: 66.6 },
            streams: [
                { index: 0, codec_type: 'video', codec_name: 'h264' },
                { index: 1, codec_type: 'subtitle', codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng' } },
            ],
        }));

        const extracted = await gateway.extractSubtitles({
            inputFile: inputFilePath,
            outputFile: path.join(workDir, 'out.srt'),
        });

        expect(extracted).toBe(false);
        expect(deps.startMock).not.toHaveBeenCalled();
    });

    it('extractSubtitles 无偏好语言匹配时应回退第一条文本字幕', async () => {
        const { gateway, deps } = createGateway(JSON.stringify({
            format: { duration: 66.6 },
            streams: [
                { index: 2, codec_type: 'subtitle', codec_name: 'subrip' },
                { index: 3, codec_type: 'subtitle', codec_name: 'ass', tags: { language: 'eng' } },
            ],
        }));

        const extracted = await gateway.extractSubtitles({
            inputFile: inputFilePath,
            outputFile: path.join(workDir, 'out.srt'),
            preferLanguage: 'jpn',
        });

        expect(extracted).toBe(true);
        expect(deps.commandBuilder.buildExtractSubtitle).toHaveBeenCalledWith(
            expect.objectContaining({ streamIndex: 2 }),
        );
    });

    it('应把 runner 进度回调映射为向下取整的百分比', async () => {
        const { gateway } = createGateway();
        const onProgress = vi.fn();

        await gateway.repair(
            { inputFile: inputFilePath, outputFile: path.join(workDir, 'out.mp4'), recipe: 'full-transcode' },
            {
                onProgress,
                inputDurationSecond: 100,
            },
        );

        expect(onProgress).toHaveBeenCalledWith(10);
    });

    it('应把取消函数透传给上层并触发 runner.cancel', async () => {
        const { gateway, deps } = createGateway();
        const onCancelable = vi.fn();

        await gateway.trimAudio(
            {
                inputFile: inputFilePath,
                outputFile: path.join(workDir, 'out.mp3'),
                startSecond: 1,
                endSecond: 2,
            },
            { onCancelable },
        );

        expect(onCancelable).toHaveBeenCalledTimes(1);
        const cancel = onCancelable.mock.calls[0][0] as () => void;
        cancel();
        expect(deps.cancelMock).toHaveBeenCalledTimes(1);
    });
});
