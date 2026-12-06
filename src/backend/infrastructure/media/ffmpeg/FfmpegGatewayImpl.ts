import { injectable } from 'inversify';
import type FfmpegGateway from '@/backend/services/gateways/media/FfmpegGateway';
import { type ConvertToWavArgs, type CreateThumbnailArgs, type ExtractAudioPcmArgs, type ExtractSubtitleArgs, FfmpegExecutionError, type FfmpegRunOptions, type MixDubbedAudioArgs, type ProcessRecordingArgs, type RepairArgs, type SlicePcmToWavArgs, type SplitVideoByTimesArgs, type SplitVideoRangeArgs, type TrimAudioArgs, type TrimVideoArgs, type VideoSegment } from '@/backend/services/gateways/media/FfmpegGateway';
import type { VideoInfo } from '@/common/types/video-info';
import fs from 'fs';
import path from 'path';
import { getMainLogger } from '@/backend/infrastructure/logger';
import { CancelByUserError } from '@/backend/utils/errors/errors';
import { DefaultFfmpegCommandBuilder, type FfmpegCommandBuilder } from '@/backend/infrastructure/media/ffmpeg/FfmpegCommandBuilder';
import { FfmpegProcessRunner } from '@/backend/infrastructure/media/ffmpeg/FfmpegProcessRunner';
import { HardwareEncoderProbe, type RepairVideoEncoder } from '@/backend/infrastructure/media/ffmpeg/HardwareEncoderProbe';
import { type PcmEnergyProfile, scanPcmRmsEnergies, slicePcmFileToWav } from '@/backend/infrastructure/media/ffmpeg/pcmWav';
import { getRuntimeResourcePath } from '@/backend/utils/runtimeEnv';
import type { AudioTrackInfo } from '@/common/contracts/playback-repair';

/**
 * FFprobe 流元数据。
 */
interface FfprobeStream {
    /** 流在输入媒体中的绝对索引，用于 -map 精确选流。 */
    index?: number;
    /** 流类型，例如 video、audio 或 subtitle。 */
    codec_type?: string;
    /** 编码器名称，例如 h264、subrip、hdmv_pgs_subtitle。 */
    codec_name?: string;
    /** 四字符编码标签（如 avc1、hvc1、hev1）。 */
    codec_tag_string?: string;
    /** 编码 Profile（如 High、High 10、Main 10）。 */
    profile?: string;
    /** 编码 Level（如 40、41、120）。 */
    level?: number;
    /** 像素格式（如 yuv420p、yuv420p10le）。 */
    pix_fmt?: string;
    /** 视频宽度。 */
    width?: number;
    /** 视频高度。 */
    height?: number;
    /** 色彩传输特性（如 smpte2084、arib-std-b67）。 */
    color_transfer?: string;
    /** 色彩原色标准（如 bt2020、bt709）。 */
    color_primaries?: string;
    /** 音频声道数。 */
    channels?: number;
    /** 流标记位：attached_pic=1 表示音频/视频的封面图片而非正片画面。 */
    disposition?: {
        default?: number;
        attached_pic?: number;
    };
    /** 容器标签，语言与轨道标题存在这里。 */
    tags?: { language?: string; title?: string };
}

/**
 * FFprobe 格式元数据。
 */
interface FfprobeFormat {
    /** 容器格式列表（如 `mov,mp4,m4a,3gp,3g2,mj2`、`matroska,webm`）。 */
    format_name?: string;
    /** 媒体总时长，单位秒；ffprobe JSON 中为字符串数字。 */
    duration?: string;
    /** 总码率，字符串数字格式。 */
    bit_rate?: string;
}

/**
 * FFprobe 返回结构。
 */
interface FfprobeData {
    /** 容器级别信息。 */
    format: FfprobeFormat;
    /** 音视频流列表。 */
    streams: FfprobeStream[];
}

/**
 * FFmpeg 网关可替换依赖集合。
 */
interface FfmpegGatewayDeps {
    /** 命令构建器替身。 */
    commandBuilder?: FfmpegCommandBuilder;
    /** 进程执行器替身。 */
    runner?: FfmpegProcessRunner;
    /** 硬件编码器探测器替身。 */
    hardwareEncoderProbe?: HardwareEncoderProbe;
}

/**
 * 转码类命令参数的公共形状：至少有输入路径，输出为单文件或分段模板。
 */
type FfmpegCommandTarget = {
    inputFile: string;
    outputFile?: string;
    outputPattern?: string;
};

/**
 * 可转 srt 的文本字幕编码器白名单。
 *
 * PGS/DVB 等图形字幕无法转文本，命中它们时 ffmpeg 会报“Subtitle codec not supported”；
 * 提取前先按此名单筛掉图形字幕，无文本字幕时直接返回“未提取到”。
 */
const TEXT_SUBTITLE_CODECS = new Set([
    'subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text', 'sami',
    'microdvd', 'subviewer', 'vplayer', 'mpl2', 'realtext', 'stl', 'pjs', 'jacosub',
]);

/** 判断容器标签是否代表英语音轨。 */
const ENGLISH_LANGUAGE_TAGS = new Set(['eng', 'en', 'english']);

/**
 * 判断流是否为英语标签（大小写无关）。
 *
 * @param language 容器标签语言。
 * @returns 命中英语时返回 `true`。
 */
function isEnglishLanguage(language?: string): boolean {
    if (typeof language !== 'string') {
        return false;
    }
    return ENGLISH_LANGUAGE_TAGS.has(language.trim().toLowerCase());
}

/**
 * FFmpeg 基础设施网关实现。
 */
@injectable()
export default class FfmpegGatewayImpl implements FfmpegGateway {
    private readonly logger = getMainLogger('FfmpegGatewayImpl');
    private readonly commandBuilder: FfmpegCommandBuilder;
    private readonly runner: FfmpegProcessRunner;
    private readonly hardwareEncoderProbe: HardwareEncoderProbe;

    /**
     * 构造 FFmpeg 网关。
     */
    constructor(deps: FfmpegGatewayDeps = {}) {
        this.commandBuilder = deps.commandBuilder ?? new DefaultFfmpegCommandBuilder();
        this.runner = deps.runner ?? new FfmpegProcessRunner();
        this.hardwareEncoderProbe = deps.hardwareEncoderProbe ?? new HardwareEncoderProbe(
            this.runner,
            () => getRuntimeResourcePath('lib', 'ffmpeg'),
        );
    }

    /**
     * 获取媒体时长；探测不到有效时长属于数据异常，直接抛错而非返回 0。
     */
    public async duration(filePath: string): Promise<number> {
        this.assertInputFileExists(filePath);
        const rawDuration = Number((await this.probe(filePath)).format.duration);
        if (!Number.isFinite(rawDuration) || rawDuration <= 0) {
            throw new Error(`无法探测媒体时长：${filePath}`);
        }
        return rawDuration;
    }

    /**
     * 获取媒体信息，过滤内嵌封面图并收集多音轨清单（按英语优先选出默认目标音轨）。
     */
    public async getVideoInfo(filePath: string): Promise<VideoInfo> {
        this.assertInputFileExists(filePath);
        const [stats, probeData] = await Promise.all([fs.promises.stat(filePath), this.probe(filePath)]);

        const videoStream = probeData.streams.find(
            (stream) => stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1,
        );
        const rawAudioStreams = probeData.streams.filter((stream) => stream.codec_type === 'audio');
        const audioTracks: AudioTrackInfo[] = rawAudioStreams.map((stream, audioOrdinal) => ({
            streamIndex: typeof stream.index === 'number' ? stream.index : audioOrdinal,
            audioOrdinal,
            codec: stream.codec_name ?? 'unknown',
            language: stream.tags?.language,
            title: stream.tags?.title,
            channels: stream.channels,
            isDefault: stream.disposition?.default === 1,
        }));
        const selectedAudioTrack = this.selectPreferredAudioTrack(audioTracks);

        return {
            filename: path.basename(filePath),
            duration: Number(probeData.format.duration) || 0,
            size: stats.size,
            modifiedTime: stats.mtimeMs,
            createdTime: stats.ctimeMs,
            bitrate: probeData.format.bit_rate ? parseInt(probeData.format.bit_rate, 10) : undefined,
            containerFormat: probeData.format.format_name,
            videoCodec: videoStream?.codec_name,
            videoProfile: videoStream?.profile,
            videoLevel: videoStream?.level,
            videoPixFmt: videoStream?.pix_fmt,
            videoCodecTag: videoStream?.codec_tag_string,
            videoWidth: videoStream?.width,
            videoHeight: videoStream?.height,
            videoColorTransfer: videoStream?.color_transfer,
            videoColorPrimaries: videoStream?.color_primaries,
            audioCodec: selectedAudioTrack?.codec,
            audioChannels: selectedAudioTrack?.channels,
            audioTracks: audioTracks.length > 0 ? audioTracks : undefined,
            selectedAudioStreamIndex: selectedAudioTrack?.streamIndex,
        };
    }

    /**
     * 按语言学习场景挑选默认音轨：优先英语音轨 → 容器默认轨 → 第一条音轨。
     *
     * @param audioTracks 容器内全部音轨。
     * @returns 选中的音轨，无音轨时返回 `undefined`。
     */
    private selectPreferredAudioTrack(audioTracks: AudioTrackInfo[]): AudioTrackInfo | undefined {
        if (audioTracks.length === 0) {
            return undefined;
        }
        return audioTracks.find((track) => isEnglishLanguage(track.language))
            ?? audioTracks.find((track) => track.isDefault)
            ?? audioTracks[0];
    }

    /**
     * 按起止时间分割视频。
     */
    public async splitVideo(args: SplitVideoRangeArgs, options: FfmpegRunOptions = {}): Promise<void> {
        await this.runCommand(args, (a) => this.commandBuilder.buildSplitVideo(a), options);
    }

    /**
     * 按时间点切段视频；落刀点受关键帧影响，切分后逐段实测时长并累加出真实边界。
     */
    public async splitVideoByTimes(args: SplitVideoByTimesArgs, options: FfmpegRunOptions = {}): Promise<VideoSegment[]> {
        await this.runCommand(args, (a) => this.commandBuilder.buildSplitVideoByTimes(a), options);
        return await this.collectSegments(args.outputPattern);
    }

    /**
     * 枚举切分产物文件并实测每段时长，累加得到各段在原视频中的实际起止时间。
     * @param outputPattern 切分输出命名模板，如 /tmp/chunk_%03d.mp4。
     */
    private async collectSegments(outputPattern: string): Promise<VideoSegment[]> {
        const directory = path.dirname(outputPattern);
        const prefix = path.basename(outputPattern).split('%')[0];
        const files = (await fs.promises.readdir(directory))
            .filter(file => file.startsWith(prefix))
            .sort()
            .map(file => path.join(directory, file));

        const segments: VideoSegment[] = [];
        let start = 0;
        for (const file of files) {
            const duration = await this.duration(file);
            segments.push({ file, start, end: start + duration });
            start += duration;
        }
        return segments;
    }

    /**
     * 生成缩略图。
     */
    public async createThumbnail(args: CreateThumbnailArgs, options: FfmpegRunOptions = {}): Promise<void> {
        await this.runCommand(args, (a) => this.commandBuilder.buildThumbnail(a), options);
    }

    /**
     * 提取文本字幕；先用 ffprobe 选定单条文本字幕流，无候选时返回 false。
     */
    public async extractSubtitles(args: ExtractSubtitleArgs, options: FfmpegRunOptions = {}): Promise<boolean> {
        this.assertInputFileExists(args.inputFile);
        const streamIndex = this.selectTextSubtitleStream(
            (await this.probe(args.inputFile)).streams,
            args.preferLanguage,
        );
        if (streamIndex === undefined) {
            return false;
        }

        await this.runCommand(
            { inputFile: args.inputFile, outputFile: args.outputFile, streamIndex },
            (a) => this.commandBuilder.buildExtractSubtitle(a),
            options,
        );
        return true;
    }

    /**
     * 从探测到的流列表中选定唯一文本字幕流：优先匹配偏好语言，否则取第一条。
     * @param streams ffprobe 探测到的流列表。
     * @param preferLanguage 偏好语言标签（如 eng）。
     * @returns 选定流的绝对索引；无文本字幕时返回 undefined。
     */
    private selectTextSubtitleStream(streams: FfprobeStream[], preferLanguage?: string): number | undefined {
        const textSubtitles = streams.filter((stream) =>
            stream.codec_type === 'subtitle'
            && typeof stream.index === 'number'
            && typeof stream.codec_name === 'string'
            && TEXT_SUBTITLE_CODECS.has(stream.codec_name));
        const preferred = preferLanguage
            ? textSubtitles.find(stream => stream.tags?.language === preferLanguage)
            : undefined;
        return (preferred ?? textSubtitles[0])?.index;
    }

    /**
     * 查询当前环境偏好的修复视频编码器（硬编优先，不可用时回退 libx264）。
     */
    public async getPreferredRepairVideoEncoder(): Promise<RepairVideoEncoder> {
        return this.hardwareEncoderProbe.getPreferredEncoder();
    }

    /**
     * 按配方修复媒体文件；整片重编码优先硬件加速，若硬编或 HDR 滤镜链执行失败则无缝回退软件编码重试一次。
     */
    public async repair(args: RepairArgs, options: FfmpegRunOptions = {}): Promise<void> {
        if (args.recipe !== 'full-transcode') {
            await this.runCommand(
                args,
                (a) => this.commandBuilder.buildRepair(a),
                options,
            );
            return;
        }

        const encoder = args.videoEncoder ?? await this.getPreferredRepairVideoEncoder();
        const effectiveArgs: RepairArgs = { ...args, videoEncoder: encoder };
        try {
            await this.runCommand(
                effectiveArgs,
                (a) => this.commandBuilder.buildRepair(a),
                options,
            );
        } catch (error) {
            if (error instanceof CancelByUserError || !(error instanceof FfmpegExecutionError)) {
                throw error;
            }
            const usedHardware = encoder !== 'libx264';
            const usedHdrFilter = Boolean(effectiveArgs.isHdr);
            if (!usedHardware && !usedHdrFilter) {
                throw error;
            }
            if (usedHardware) {
                this.hardwareEncoderProbe.markFailed(encoder);
            }
            this.logger.warn('修复编码执行失败，回退常规软件编码重试', {
                job: options.job,
                failedEncoder: encoder,
                hadHdrFilter: usedHdrFilter,
            });
            const fallbackArgs: RepairArgs = { ...effectiveArgs, videoEncoder: 'libx264', isHdr: false };
            await this.runCommand(
                fallbackArgs,
                (a) => this.commandBuilder.buildRepair(a),
                options,
            );
        }
    }

    /**
     * 裁剪视频。
     */
    public async trimVideo(args: TrimVideoArgs, options: FfmpegRunOptions = {}): Promise<void> {
        await this.runCommand(args, (a) => this.commandBuilder.buildTrimVideo(a), options);
    }

    /**
     * 转 WAV。
     */
    public async convertToWav(args: ConvertToWavArgs, options: FfmpegRunOptions = {}): Promise<void> {
        await this.runCommand(args, (a) => this.commandBuilder.buildConvertToWav(a), options);
    }

    /**
     * 整轨解码为 16-bit 原始 PCM 文件。
     */
    public async extractAudioPcm(args: ExtractAudioPcmArgs, options: FfmpegRunOptions = {}): Promise<void> {
        await this.runCommand(args, (a) => this.commandBuilder.buildExtractAudioPcm(a), options);
    }

    /**
     * 从本地 PCM 文件按时间区间切出 WAV 片段。
     */
    public async slicePcmToWav(args: SlicePcmToWavArgs): Promise<boolean> {
        this.assertInputFileExists(args.pcmPath);
        this.assertOutputDirectoryExists(args.outputWavPath);
        return await slicePcmFileToWav(args);
    }

    /**
     * 流式扫描本地 PCM 文件的分窗均方根能量轮廓。
     * @param pcmPath 原始 PCM 文件路径。
     * @returns 音频实际时长与归一化能量序列。
     */
    public async scanPcmEnergies(pcmPath: string): Promise<PcmEnergyProfile> {
        this.assertInputFileExists(pcmPath);
        return await scanPcmRmsEnergies(pcmPath);
    }

    /**
     * 裁剪音频。
     */
    public async trimAudio(args: TrimAudioArgs, options: FfmpegRunOptions = {}): Promise<void> {
        await this.runCommand(args, (a) => this.commandBuilder.buildTrimAudio(a), options);
    }

    /**
     * 配音录音处理：掐头去尾静音并转 WAV。
     */
    public async processRecording(args: ProcessRecordingArgs, options: FfmpegRunOptions = {}): Promise<void> {
        await this.runCommand(args, (a) => this.commandBuilder.buildProcessRecording(a), options);
    }

    /**
     * 配音混音导出：多输入命令，不能复用单输入的 runCommand，先逐一校验输入后执行。
     */
    public async mixDubbedAudio(args: MixDubbedAudioArgs, options: FfmpegRunOptions = {}): Promise<void> {
        if (args.segments.length === 0) {
            throw new Error('配音混音至少需要一个替换片段');
        }
        this.assertInputFileExists(args.videoFile);
        for (const segment of args.segments) {
            this.assertInputFileExists(segment.takeFile);
        }
        this.assertOutputDirectoryExists(args.outputFile);

        const inputDurationSecond = options.inputDurationSecond
            ?? (options.onProgress ? await this.duration(args.videoFile) : undefined);
        await this.executeCommand(
            this.commandBuilder.buildDubbingMix(args),
            { ...options, inputDurationSecond },
        );
    }

    /**
     * 调用 ffprobe 获取媒体元数据，与 ffmpeg 共用同一条子进程执行路径。
     * @param filePath 媒体文件路径。
     */
    private async probe(filePath: string): Promise<FfprobeData> {
        const outcome = await this.runner.run({
            ffmpegPath: getRuntimeResourcePath('lib', 'ffprobe'),
            args: ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
        });

        try {
            return JSON.parse(outcome.stdoutText) as FfprobeData;
        } catch {
            throw new Error(`ffprobe 输出无法解析：${filePath}\n${outcome.stdoutText.slice(0, 500)}`);
        }
    }

    /**
     * 转码类命令的统一执行入口：校验输入输出、按需探测输入时长、构建并执行命令。
     * @param args 命令参数，含输入与输出路径。
     * @param build 从参数构建 FFmpeg 参数列表的函数。
     * @param options 进度、取消与 job 身份等执行选项。
     */
    private async runCommand<T extends FfmpegCommandTarget>(
        args: T,
        build: (args: T) => string[],
        options: FfmpegRunOptions,
    ): Promise<void> {
        this.assertInputFileExists(args.inputFile);
        this.assertOutputDirectoryExists(args.outputFile ?? args.outputPattern);

        // 上层未显式提供时长时，只要关注进度就自动探测，进度回调不再依赖调用方记得传时长。
        const inputDurationSecond = options.inputDurationSecond
            ?? (options.onProgress ? await this.duration(args.inputFile) : undefined);

        await this.executeCommand(build(args), { ...options, inputDurationSecond });
    }

    /**
     * 校验输入文件存在，路径错误时尽早失败并给出明确路径。
     */
    private assertInputFileExists(inputFile: string): void {
        if (!fs.existsSync(inputFile)) {
            throw new Error(`输入文件不存在：${inputFile}`);
        }
    }

    /**
     * 校验输出路径所在目录存在；目录缺失时 ffmpeg 只会在深处报出模糊错误。
     */
    private assertOutputDirectoryExists(outputPath?: string): void {
        if (!outputPath) return;
        const directory = path.dirname(outputPath);
        if (!fs.existsSync(directory)) {
            throw new Error(`输出目录不存在：${directory}`);
        }
    }

    /**
     * 执行 FFmpeg 命令并透出进度与取消。
     * @param commandArgs 完整参数列表。
     * @param options 进度、取消与 job 身份等执行选项。
     */
    private async executeCommand(commandArgs: string[], options: FfmpegRunOptions): Promise<void> {
        const startedAt = Date.now();
        const runningTask = this.runner.start(
            {
                ffmpegPath: getRuntimeResourcePath('lib', 'ffmpeg'),
                args: commandArgs,
                inputDurationSecond: options.inputDurationSecond,
                job: options.job,
            },
            {
                onStart: (commandLine, pid) => {
                    this.logger.info('spawned ffmpeg', { job: options.job, pid, command: commandLine });
                },
                onStderrLine: (line) => {
                    this.logger.debug('ffmpeg stderr line', { job: options.job, line });
                },
                onProgress: (event) => {
                    if (typeof event.percent !== 'number') return;
                    options.onProgress?.(Math.floor(Math.max(event.percent, 0)));
                },
            },
        );

        options.onCancelable?.(() => {
            runningTask.cancel();
        });

        try {
            const outcome = await runningTask.result;
            // 命令已在 onStart 记录，这里只补退出码与耗时，便于慢环节归因。
            this.logger.info('FFmpeg 执行完成', { job: options.job, exitCode: outcome.exitCode, durationMs: outcome.durationMs });
        } catch (error) {
            const durationMs = Date.now() - startedAt;
            if (error instanceof CancelByUserError) {
                this.logger.info('FFmpeg 已取消', { job: options.job, durationMs });
                throw error;
            }
            // 子进程失败的唯一证据点：退出码、pid 与 stderr 尾部行都在这里落盘，上层不再重复记录。
            this.logger.error('FFmpeg 执行失败', {
                job: options.job,
                durationMs,
                ...(error instanceof FfmpegExecutionError
                    ? { exitCode: error.exitCode, pid: error.pid, stderrTail: error.stderrTail }
                    : {}),
                error,
            });
            throw error;
        }
    }
}
