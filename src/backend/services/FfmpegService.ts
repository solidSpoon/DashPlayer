import { inject, injectable } from 'inversify';
import { WithSemaphore } from '@/backend/utils/concurrency/decorators';
import { randomUUID } from 'crypto';
import path from 'path';
import TYPES from '@/backend/ioc/types';
import { getMainLogger } from '@/backend/infrastructure/logger';
import type { VideoInfo } from '@/common/types/video-info';
import { CancelByUserError } from '@/backend/utils/errors/errors';
import type { RepairRecipe } from '@/common/contracts/playback-repair';
import type FfmpegGateway from '@/backend/services/gateways/media/FfmpegGateway';
import { FfmpegExecutionError, type SlicePcmToWavArgs, type TrimVideoArgs, type VideoSegment } from '@/backend/services/gateways/media/FfmpegGateway';
import type { PcmEnergyProfile } from '@/backend/infrastructure/media/ffmpeg/pcmWav';

/**
 * 视频裁剪编码档位：
 * - `standard`：收藏片段默认档位（640px 宽、crf 28、64k 音频、24fps 上限）；
 * - `compact`：词汇工坊紧凑档位（480px 宽、crf 30、40k/24kHz 音频、24fps 上限）。
 */
export type TrimVideoProfile = 'standard' | 'compact';

const TRIM_VIDEO_PRESETS: Record<
    TrimVideoProfile,
    Pick<
        TrimVideoArgs,
        'videoCodec' | 'videoPreset' | 'audioCodec' | 'outputWidth' | 'preventUpscale' | 'maxFps' | 'crf' | 'audioChannels' | 'audioSampleRate' | 'audioBitrate'
    >
> = {
    standard: {
        videoCodec: 'libx264',
        // 统一使用 8bit H.264（yuv420p）+ AAC，确保 iOS Safari / Android / 桌面端 100% 兼容不黑屏。
        videoPreset: 'veryfast',
        audioCodec: 'aac',
        outputWidth: 640,
        preventUpscale: true,
        maxFps: 24,
        crf: 26,
        audioChannels: 1,
        audioBitrate: '64k',
    },
    compact: {
        videoCodec: 'libx264',
        videoPreset: 'veryfast',
        audioCodec: 'aac',
        outputWidth: 480,
        preventUpscale: true,
        maxFps: 24,
        crf: 28,
        audioChannels: 1,
        audioSampleRate: 24000,
        audioBitrate: '40k',
    },
};
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';

export default interface FfmpegService {
    splitVideo({
                   inputFile,
                   startSecond,
                   endSecond,
                   outputFile
               }: {
        inputFile: string,
        startSecond: number,
        endSecond: number,
        outputFile: string
    }): Promise<void>;

    /**
     * 按建议时间点切段视频；落刀点受关键帧影响，返回每段文件与切分后实测的真实起止时间。
     */
    splitVideoByTimes({
        inputFile,
        times,
        outputFolder
    }: {
        inputFile: string,
        times: number[],
        outputFolder: string
    }): Promise<VideoSegment[]>;

    duration(filePath: string): Promise<number>;

    /**
     * 生成缩略图；截图点超出视频长度时自动钳制到结尾前，时长由方法自行探测。
     */
    thumbnail({
                  inputFile,
                  outputFileName,
                  outputFolder,
                  time,
                  options
              }: {
        inputFile: string,
        outputFileName: string,
        outputFolder: string,
        time: number,
        options?: {
            quality?: 'low' | 'medium' | 'high' | 'ultra';
            width?: number;
            format?: 'jpg' | 'png';
        }
    }): Promise<void>;

    /**
     * 按配方修复媒体文件，返回修复产物路径。
     *
     * @param args.job 日志检索键，把一次修复的子进程日志串起来。
     * @param args.inputFile 输入媒体绝对路径。
     * @param args.outputFile 修复产物绝对路径。
     * @param args.recipe 修复配方。
     * @param args.videoCodec 源文件视频编码名，用于判断是否补写 hvc1 标签。
     * @param args.audioStreamIndex 显式指定的音频流索引；未传时按默认策略选流。
     * @param args.isHdr 是否为 HDR 视频，开启时执行色调映射。
     * @param args.onProgress ffmpeg 进度回调，单位为百分比。
     * @param args.registerCancel 取消句柄注册回调；调用方收到 cancel 后可终止本次执行。
     * @returns 修复产物路径。
     */
    repair({
               job,
               inputFile,
               outputFile,
               recipe,
               videoCodec,
               audioStreamIndex,
               isHdr,
               onProgress,
               registerCancel
           }: {
        job: string,
        inputFile: string,
        outputFile: string,
        recipe: RepairRecipe,
        videoCodec?: string,
        audioStreamIndex?: number,
        isHdr?: boolean,
        onProgress?: (progress: number) => void,
        registerCancel?: (cancel: () => void) => void
    }): Promise<string>;

    /**
     * 查询当前环境是否具备可用硬件加速视频修复编码器。
     */
    isHardwareRepairAvailable(): Promise<boolean>;

    /**
     * 提取文本字幕；英语学习场景优先英文字幕轨，无匹配时回退第一条文本字幕。
     *
     * @param args.job 日志检索键，与所属修复任务共用。
     * @param args.registerCancel 取消句柄注册回调；调用方收到 cancel 后可终止本次执行。
     * @returns 成功提取时返回 true；源媒体没有可转 srt 的文本字幕时返回 false。
     */
    extractSubtitles({
                         job,
                         inputFile,
                         outputFile,
                         onProgress,
                         registerCancel
                     }: {
        job: string,
        inputFile: string,
        outputFile?: string,
        onProgress?: (progress: number) => void,
        registerCancel?: (cancel: () => void) => void
    }): Promise<boolean>;

    trimVideo(
        inputPath: string,
        startTime: number,
        endTime: number,
        outputPath: string,
        job?: string,
        registerCancel?: (cancel: () => void) => void,
        profile?: TrimVideoProfile,
    ): Promise<void>;

    /**
     * 获取视频信息。
     */
    getVideoInfo(filePath: string): Promise<VideoInfo>;

    /**
     * 转换音频文件为 WAV 格式。
     */
    convertToWav(inputPath: string, outputPath: string): Promise<void>;

    /**
     * 将媒体音轨一次性解码为 16kHz 单声道 PCM 文件，供后续按字节精确切片。
     */
    extractRecognitionPcm(args: {
        inputFile: string;
        outputFile: string;
        job: string;
        registerCancel?: (cancel: () => void) => void;
    }): Promise<void>;

    /**
     * 从本地 PCM 文件切出单段 16kHz 单声道 WAV；区间无可用音频数据时返回 false。
     */
    slicePcmToWav(args: SlicePcmToWavArgs): Promise<boolean>;

    /**
     * 流式扫描本地 PCM 文件，返回每 100ms 窗口的均方根能量轮廓与实际总时长。
     */
    scanPcmEnergies(pcmPath: string): Promise<PcmEnergyProfile>;

    /**
     * 按时间范围裁剪音频并转码为 MP3。
     */
    trimAudio(
        inputPath: string,
        startTime: number,
        endTime: number,
        outputPath: string,
        job?: string,
        registerCancel?: (cancel: () => void) => void,
    ): Promise<void>;

    /**
     * 配音录音处理：掐头去尾静音后转 48kHz 单声道 PCM WAV。
     *
     * @param args.job 日志检索键，把一次录音处理的子进程日志串起来。
     */
    processRecording(args: { inputFile: string; outputFile: string; job?: string }): Promise<void>;

    /**
     * 配音混音导出：视频流直拷，原声在已配音区间静音，用户录音变速对齐后混入。
     *
     * @param args.onProgress ffmpeg 进度回调，单位为百分比（以视频总时长为分母）。
     */
    mixDubbedAudio(args: {
        videoFile: string;
        outputFile: string;
        segments: Array<{ startSecond: number; endSecond: number; takeFile: string; takeDurationSecond: number }>;
        job?: string;
        onProgress?: (progress: number) => void;
    }): Promise<void>;
}


/**
 * FFmpeg 业务服务实现。
 */
@injectable()
export class FfmpegServiceImpl implements FfmpegService {
    @inject(TYPES.FfmpegGateway)
    private ffmpegGateway!: FfmpegGateway;

    @inject(TYPES.StorageDirectoryProvider)
    private storageDirectoryProvider!: StorageDirectoryProvider;

    @inject(TYPES.FileSystemGateway)
    private fileSystemGateway!: FileSystemGateway;

    private readonly logger = getMainLogger('FfmpegServiceImpl');

    /**
     * 分割视频。
     */
    @WithSemaphore('ffmpeg')
    public async splitVideo({
                                inputFile,
                                startSecond,
                                endSecond,
                                outputFile,
                            }: {
        inputFile: string,
        startSecond: number,
        endSecond: number,
        outputFile: string,
    }): Promise<void> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(inputFile);
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(outputFile);
        await this.ffmpegGateway.splitVideo({
            inputFile,
            startSecond,
            endSecond,
            outputFile,
        });
    }

    /**
     * 按建议时间点切段视频；临时分段名用随机前缀避免与历史残留混淆，返回实测起止边界。
     */
    @WithSemaphore('ffmpeg')
    public async splitVideoByTimes({
                                       inputFile,
                                       times,
                                       outputFolder,
                                   }: {
        inputFile: string,
        times: number[],
        outputFolder: string,
    }): Promise<VideoSegment[]> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(inputFile);
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(outputFolder);
        // 每次使用独立前缀，避免失败任务留下的旧分段混入本次结果。
        const outputPattern = path.join(outputFolder, `split-${randomUUID()}_%03d${path.extname(inputFile)}`);

        return await this.ffmpegGateway.splitVideoByTimes({
            inputFile,
            times,
            outputPattern,
        }, {
            job: `split:${outputFolder}`,
        });
    }

    /**
     * 获取视频时长。
     */
    @WithSemaphore('ffprobe')
    public async duration(filePath: string): Promise<number> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(filePath);
        return await this.ffmpegGateway.duration(filePath);
    }

    /**
     * 获取视频信息。
     */
    @WithSemaphore('ffprobe')
    public async getVideoInfo(filePath: string): Promise<VideoInfo> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(filePath);
        return await this.ffmpegGateway.getVideoInfo(filePath);
    }

    /**
     * 生成缩略图；截图点超出视频长度时自动钳制到结尾前。
     */
    @WithSemaphore('ffmpeg')
    public async thumbnail({
                               inputFile,
                               outputFileName,
                               outputFolder,
                               time,
                               options = {},
                           }: {
        inputFile: string,
        outputFileName: string,
        outputFolder: string,
        time: number,
        options?: {
            quality?: 'low' | 'medium' | 'high' | 'ultra';
            width?: number;
            format?: 'jpg' | 'png';
        },
    }): Promise<void> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(inputFile);
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(outputFolder);
        await this.fileSystemGateway.ensureDirectory(outputFolder);

        // 时长由方法自行探测，截图点钳制到视频结尾前，避免超出时长后 ffmpeg 静默产出空图。
        const totalDuration = await this.duration(inputFile);
        const actualTime = Math.min(time, totalDuration);

        const outputFile = path.join(outputFolder, outputFileName);
        const qualitySettings: Record<'low' | 'medium' | 'high' | 'ultra', { width: number; jpgQScale: number }> = {
            low: { width: 320, jpgQScale: 6 },
            medium: { width: 640, jpgQScale: 4 },
            high: { width: 1280, jpgQScale: 3 },
            ultra: { width: 1920, jpgQScale: 2 },
        };
        const quality = options.quality ?? 'medium';
        const preset = qualitySettings[quality];

        await this.ffmpegGateway.createThumbnail(
            {
                inputFile,
                outputFile,
                timeSecond: actualTime,
                width: options.width ?? preset.width,
                format: options.format ?? 'jpg',
                jpgQScale: preset.jpgQScale,
            },
        );
    }

    /**
     * 按配方修复媒体文件（使用独立串行信号量，防止批量修复打满 CPU 饿死常规缩略图/转录）。
     *
     * @param args.job 日志检索键，把一次修复的子进程日志串起来。
     * @param args.inputFile 输入媒体绝对路径。
     * @param args.outputFile 修复产物绝对路径。
     * @param args.recipe 修复配方。
     * @param args.videoCodec 源文件视频编码名。
     * @param args.audioStreamIndex 显式指定的音频流索引。
     * @param args.isHdr 是否为 HDR 视频。
     * @param args.onProgress ffmpeg 进度回调，单位为百分比。
     * @param args.registerCancel 取消句柄注册回调；调用方收到 cancel 后可终止本次执行。
     * @returns 修复产物路径。
     */
    @WithSemaphore('ffmpegRepair')
    public async repair({
                            job,
                            inputFile,
                            outputFile,
                            recipe,
                            videoCodec,
                            audioStreamIndex,
                            isHdr,
                            onProgress,
                            registerCancel,
                        }: {
        job: string,
        inputFile: string,
        outputFile: string,
        recipe: RepairRecipe,
        videoCodec?: string,
        audioStreamIndex?: number,
        isHdr?: boolean,
        onProgress?: (progress: number) => void,
        registerCancel?: (cancel: () => void) => void,
    }): Promise<string> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(inputFile);
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(outputFile);

        await this.runCancelableTask(job, registerCancel, async (onCancelable) => {
            await this.ffmpegGateway.repair(
                { inputFile, outputFile, recipe, videoCodec, audioStreamIndex, isHdr },
                {
                    onProgress,
                    onCancelable,
                    job,
                },
            );
        });

        return outputFile;
    }

    /**
     * 查询当前环境是否具备可用的硬件加速视频修复编码器。
     */
    public async isHardwareRepairAvailable(): Promise<boolean> {
        const encoder = await this.ffmpegGateway.getPreferredRepairVideoEncoder();
        return encoder !== 'libx264';
    }

    /**
     * 提取文本字幕；优先英文字幕轨，无匹配时由网关回退第一条文本字幕，返回是否提取到。
     */
    @WithSemaphore('ffmpeg')
    public async extractSubtitles({
                                      job,
                                      inputFile,
                                      outputFile,
                                      onProgress,
                                      registerCancel,
                                  }: {
        job: string,
        inputFile: string,
        outputFile?: string,
        onProgress?: (progress: number) => void,
        registerCancel?: (cancel: () => void) => void,
    }): Promise<boolean> {
        const finalOutputFile = outputFile ?? inputFile.replace(path.extname(inputFile), '.srt');
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(inputFile);
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(finalOutputFile);

        let extracted = false;
        await this.runCancelableTask(job, registerCancel, async (onCancelable) => {
            extracted = await this.ffmpegGateway.extractSubtitles(
                {
                    inputFile,
                    outputFile: finalOutputFile,
                    // 英语学习场景优先英文字幕，无匹配时回退第一条文本字幕。
                    preferLanguage: 'eng',
                },
                {
                    onProgress,
                    onCancelable,
                    job,
                },
            );
        });
        return extracted;
    }

    /**
     * 裁剪视频。
     * @param inputPath 源视频绝对路径。
     * @param startTime 起始时间（秒）。
     * @param endTime 结束时间（秒）。
     * @param outputPath 输出视频绝对路径。
     * @param job 所属后台任务身份标识，如 `clip:<clipKey>`。
     * @param registerCancel 取消句柄注册回调。
     * @param profile 编码档位，默认 `standard`。
     */
    @WithSemaphore('ffmpeg')
    public async trimVideo(
        inputPath: string,
        startTime: number,
        endTime: number,
        outputPath: string,
        job?: string,
        registerCancel?: (cancel: () => void) => void,
        profile: TrimVideoProfile = 'standard',
    ): Promise<void> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(inputPath);
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(outputPath);
        const taskJob = job ?? `trim:${outputPath}`;
        const preset = TRIM_VIDEO_PRESETS[profile];
        await this.runCancelableTask(taskJob, registerCancel, async (onCancelable) => {
            await this.ffmpegGateway.trimVideo({
                inputFile: inputPath,
                outputFile: outputPath,
                startSecond: startTime,
                endSecond: endTime,
                ...preset,
            }, { job: taskJob, onCancelable });
        });
    }

    /**
     * 转换音频文件为 WAV 格式（强制 16kHz、单声道、16-bit PCM）。
     */
    @WithSemaphore('ffmpeg')
    public async convertToWav(inputPath: string, outputPath: string): Promise<void> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(inputPath);
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(outputPath);
        await this.ffmpegGateway.convertToWav({
            inputFile: inputPath,
            outputFile: outputPath,
            sampleRate: 16000,
            channels: 1,
        });
    }

    /**
     * 裁剪音频（按时间，转码为 MP3 以保证兼容）；非法时间区间直接抛错，不静默产出空结果。
     */
    @WithSemaphore('ffmpeg')
    public async trimAudio(
        inputPath: string,
        startTime: number,
        endTime: number,
        outputPath: string,
        job?: string,
        registerCancel?: (cancel: () => void) => void,
    ): Promise<void> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(inputPath);
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(outputPath);
        const taskJob = job ?? `trim-audio:${outputPath}`;
        await this.runCancelableTask(taskJob, registerCancel, async (onCancelable) => {
            await this.ffmpegGateway.trimAudio({
                inputFile: inputPath,
                outputFile: outputPath,
                startSecond: startTime,
                endSecond: endTime,
                audioCodec: 'libmp3lame',
                audioBitrate: '192k',
            }, { job: taskJob, onCancelable });
        });
    }

    /**
     * 配音录音处理：掐头去尾静音后转 WAV。
     */
    @WithSemaphore('ffmpeg')
    public async processRecording(args: { inputFile: string; outputFile: string; job?: string }): Promise<void> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(args.inputFile);
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(args.outputFile);
        await this.ffmpegGateway.processRecording({
            inputFile: args.inputFile,
            outputFile: args.outputFile,
        }, { job: args.job });
    }

    /**
     * 配音混音导出。
     */
    @WithSemaphore('ffmpeg')
    public async mixDubbedAudio(args: {
        videoFile: string;
        outputFile: string;
        segments: Array<{ startSecond: number; endSecond: number; takeFile: string; takeDurationSecond: number }>;
        job?: string;
        onProgress?: (progress: number) => void;
    }): Promise<void> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(args.videoFile);
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(args.outputFile);
        await this.ffmpegGateway.mixDubbedAudio({
            videoFile: args.videoFile,
            outputFile: args.outputFile,
            segments: args.segments,
        }, {
            job: args.job,
            onProgress: args.onProgress,
        });
    }

    /**
     * 将媒体音轨一次性解码为 16kHz 单声道 PCM 文件，避免多次 seek 导致的切片失败。
     * @param args 输入媒体、输出 PCM 路径、任务检索键与取消注册回调。
     */
    @WithSemaphore('ffmpeg')
    public async extractRecognitionPcm(args: {
        inputFile: string;
        outputFile: string;
        job: string;
        registerCancel?: (cancel: () => void) => void;
    }): Promise<void> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(args.inputFile);
        await this.fileSystemGateway.ensureDirectory(path.dirname(args.outputFile));
        await this.runCancelableTask(args.job, args.registerCancel, async (onCancelable) => {
            await this.ffmpegGateway.extractAudioPcm({
                inputFile: args.inputFile,
                outputFile: args.outputFile,
                sampleRate: 16000,
                channels: 1,
            }, {
                job: args.job,
                onCancelable,
            });
        });
    }

    /**
     * 从本地 PCM 文件切出单段 16kHz 单声道 WAV（纯本地文件 I/O，不占用 ffmpeg 并发槽位）。
     * @param args PCM 源路径、WAV 输出路径与时间区间。
     * @returns 实际写出有效音频切片时返回 true；区间无可用音频数据时返回 false。
     */
    public async slicePcmToWav(args: SlicePcmToWavArgs): Promise<boolean> {
        return await this.ffmpegGateway.slicePcmToWav(args);
    }

    /**
     * 流式扫描本地 PCM 文件的分窗能量轮廓（纯本地文件 I/O，不占用 ffmpeg 并发槽位）。
     * @param pcmPath 原始 PCM 文件路径。
     * @returns 音频实际时长与归一化能量序列。
     */
    public async scanPcmEnergies(pcmPath: string): Promise<PcmEnergyProfile> {
        return await this.ffmpegGateway.scanPcmEnergies(pcmPath);
    }

    /**
     * 执行支持取消的任务，并统一处理取消异常。
     * @param job 日志检索键，用于异常日志归因。
     * @param registerCancel 调用方的取消句柄注册回调；收到 cancel 即代表用户请求取消。
     * @param runner 接收取消注册回调的任务体。
     */
    private async runCancelableTask(
        job: string,
        registerCancel: ((cancel: () => void) => void) | undefined,
        runner: (onCancelable: (cancel: () => void) => void) => Promise<void>,
    ): Promise<void> {
        let cancelledByUser = false;
        let hasCancelable = false;

        const onCancelable = (cancel: () => void): void => {
            hasCancelable = true;
            registerCancel?.(() => {
                cancelledByUser = true;
                cancel();
            });
        };

        try {
            await runner(onCancelable);
            return;
        } catch (error) {
            const normalized = error instanceof Error ? error : new Error(String(error));
            // 子进程退出与取消已由网关作为唯一证据点记录，这里只补记网关看不到的任务体异常。
            const alreadyReported = error instanceof FfmpegExecutionError
                || error instanceof CancelByUserError
                || cancelledByUser;
            if (!alreadyReported) {
                this.logger.error('ffmpeg task failed', { job, error: normalized });
            }
            throw this.processError(normalized, cancelledByUser);
        } finally {
            if (!hasCancelable) {
                this.logger.debug('ffmpeg task finished without cancel handle', { job });
            }
        }
    }

    /**
     * 统一错误处理。
     * @param error 任务体抛出的异常。
     * @param cancelledByUser 任务是否已被用户标记取消。
     * @returns 取消场景归一为 CancelByUserError，其余原样透出。
     */
    private processError(error: Error, cancelledByUser = false): Error {
        if (cancelledByUser) {
            return new CancelByUserError();
        }

        return error;
    }
}
