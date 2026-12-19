import type { VideoInfo } from '@/common/types/video-info';
import type { RepairRecipe } from '@/common/contracts/playback-repair';
import type { RepairVideoEncoder } from '@/backend/infrastructure/media/ffmpeg/HardwareEncoderProbe';

/**
 * 整轨 PCM 的分窗均方根能量轮廓。
 */
export interface PcmEnergyProfile {
    /** 对齐采样帧后的音频实际总时长（秒）。 */
    durationSeconds: number;
    /** 按固定时间窗顺序排列的归一化均方根能量（取值 0～1）。 */
    energies: Float32Array;
    /** 单个能量窗口对应的时长（秒）。 */
    windowSeconds: number;
}

/**
 * FFmpeg 进程非零退出错误。
 *
 * 定义在网关契约中，保证业务服务只需依赖端口即可读取结构化失败信息。
 */
export class FfmpegExecutionError extends Error {
    /** 进程退出码。 */
    public readonly exitCode: number;
    /** 退出前保留的 stderr 尾部行；以数组入日志可绕开单字段长度截断。 */
    public readonly stderrTail: string[];
    /** 执行耗时，单位毫秒。 */
    public readonly durationMs: number;
    /** 关联的子进程身份标识。 */
    public readonly job?: string;
    /** 操作系统进程号；spawn 立即失败时可能为空。 */
    public readonly pid?: number;

    /**
     * 构造非零退出错误。
     * @param params 退出码、stderr 尾部行、耗时、身份与进程号。
     */
    public constructor(params: {
        exitCode: number;
        stderrTail: string[];
        durationMs: number;
        job?: string;
        pid?: number;
    }) {
        super(`FFmpeg 退出码 ${params.exitCode}\n${params.stderrTail.join('\n')}`);
        this.name = 'FfmpegExecutionError';
        this.exitCode = params.exitCode;
        this.stderrTail = params.stderrTail;
        this.durationMs = params.durationMs;
        this.job = params.job;
        this.pid = params.pid;
    }
}

/**
 * FFmpeg 任务可选执行参数。
 */
export interface FfmpegRunOptions {
    /** 进度回调，范围 0~100。 */
    onProgress?: (progress: number) => void;
    /** 输入媒体时长，单位秒；用于估算进度。 */
    inputDurationSecond?: number;
    /** 任务启动后回调取消函数。 */
    onCancelable?: (cancel: () => void) => void;
    /**
     * 子进程身份标识，用于把同一次后台任务的日志串起来。
     * 约定取值：`transcription:<filePath>` / `clip:<clipKey>` / `split:<folder>` / `repair:<filePath>`。
     */
    job?: string;
}

/**
 * 按起止时间分割视频参数。
 */
export interface SplitVideoRangeArgs {
    /** 输入视频文件路径。 */
    inputFile: string;
    /** 起始时间（秒）。 */
    startSecond: number;
    /** 结束时间（秒）。 */
    endSecond: number;
    /** 输出视频文件路径。 */
    outputFile: string;
}

/**
 * 按时间点切段视频参数。
 */
export interface SplitVideoByTimesArgs {
    /** 输入视频文件路径。 */
    inputFile: string;
    /** 切段时间点（秒，严格递增）；实际落刀点受关键帧位置影响。 */
    times: number[];
    /** 输出路径模板，如 /tmp/chunk_%03d.mp4。 */
    outputPattern: string;
}

/**
 * 切分产物段信息。
 */
export interface VideoSegment {
    /** 分段文件绝对路径。 */
    file: string;
    /** 该段在原视频中的实际起始时间（秒），由切分后实测得出。 */
    start: number;
    /** 该段在原视频中的实际结束时间（秒），由切分后实测得出。 */
    end: number;
}

/**
 * 生成缩略图参数。
 */
export interface CreateThumbnailArgs {
    /** 输入媒体文件路径。 */
    inputFile: string;
    /** 输出图片文件路径。 */
    outputFile: string;
    /** 截图时间点（秒）。 */
    timeSecond: number;
    /** 目标宽度。 */
    width?: number;
    /** 图片格式。 */
    format?: 'jpg' | 'png';
    /** jpg 质量参数（1~31，越小越清晰）。 */
    jpgQScale?: number;
}

/**
 * 提取字幕参数。
 */
export interface ExtractSubtitleArgs {
    /** 输入媒体文件路径。 */
    inputFile: string;
    /** 输出字幕文件路径。 */
    outputFile: string;
    /** 优先选择的字幕语言标签（如 eng）；无匹配时回退第一条文本字幕。 */
    preferLanguage?: string;
}

/**
 * 字幕提取命令参数：字幕流由网关 ffprobe 探测选定，调用方不得凭猜测拼 map 规则。
 */
export interface ExtractSubtitleCommandArgs {
    /** 输入媒体文件路径。 */
    inputFile: string;
    /** 输出字幕文件路径。 */
    outputFile: string;
    /** 选定字幕流在输入媒体中的绝对流索引。 */
    streamIndex: number;
}

/**
 * 裁剪视频参数。
 */
export interface TrimVideoArgs {
    /** 输入视频文件路径。 */
    inputFile: string;
    /** 输出视频文件路径。 */
    outputFile: string;
    /** 起始时间（秒）。 */
    startSecond: number;
    /** 结束时间（秒）。 */
    endSecond: number;
    /** 视频编码器。 */
    videoCodec?: string;
    /** 编码器速度预设（如 veryfast）；x265 默认 medium 过慢，按场景显式指定。 */
    videoPreset?: string;
    /** 音频编码器。 */
    audioCodec?: string;
    /** 输出宽度。 */
    outputWidth?: number;
    /** 为 true 时使用 min(width,iw) 限制只降不升，防止低清源被放大浪费体积。 */
    preventUpscale?: boolean;
    /** 视频帧率上限（fps），对应 -fpsmax。 */
    maxFps?: number;
    /** 视频 crf 参数。 */
    crf?: number;
    /** 音频声道。 */
    audioChannels?: number;
    /** 音频采样率（Hz），对应 -ar。 */
    audioSampleRate?: number;
    /** 音频码率。 */
    audioBitrate?: string;
}

/**
 * 音频裁剪参数。
 */
export interface TrimAudioArgs {
    /** 输入音频文件路径。 */
    inputFile: string;
    /** 输出音频文件路径。 */
    outputFile: string;
    /** 起始时间（秒）。 */
    startSecond: number;
    /** 结束时间（秒）。 */
    endSecond: number;
    /** 音频编码器。 */
    audioCodec?: string;
    /** 音频码率。 */
    audioBitrate?: string;
}

/**
 * 转 WAV 参数。
 */
export interface ConvertToWavArgs {
    /** 输入音频文件路径。 */
    inputFile: string;
    /** 输出 WAV 文件路径。 */
    outputFile: string;
    /** 采样率，默认 16000。 */
    sampleRate?: number;
    /** 声道数，默认 1。 */
    channels?: number;
    /** 可选裁剪起点，单位为秒。 */
    startSecond?: number;
    /** 可选裁剪终点，单位为秒；必须与起点同时提供。 */
    endSecond?: number;
}

/**
 * 抽取整轨原始 PCM 参数。
 */
export interface ExtractAudioPcmArgs {
    /** 输入音视频文件路径。 */
    inputFile: string;
    /** 输出原始 PCM（s16le）文件路径。 */
    outputFile: string;
    /** 采样率，默认 16000。 */
    sampleRate?: number;
    /** 声道数，默认 1。 */
    channels?: number;
}

/**
 * 从本地 PCM 文件切出单段 WAV 参数。
 */
export interface SlicePcmToWavArgs {
    /** 原始 16kHz 单声道 PCM 文件路径。 */
    pcmPath: string;
    /** 输出 WAV 文件路径。 */
    outputWavPath: string;
    /** 切片起始时间（秒）。 */
    startSecond: number;
    /** 切片结束时间（秒）。 */
    endSecond: number;
}

/**
 * 播放修复参数。
 */
export interface RepairArgs {
    /** 输入媒体文件路径。 */
    inputFile: string;
    /** 修复产物输出路径；文件名与容器后缀由业务层决定。 */
    outputFile: string;
    /** 修复配方。 */
    recipe: RepairRecipe;
    /** 源文件视频编码名，用于判断是否需要补写 `hvc1` 标签。 */
    videoCodec?: string;
    /** 显式映射的音轨绝对流索引；缺省时使用默认音轨策略。 */
    audioStreamIndex?: number;
    /** 整片重编码时采用的视频编码器；未传时由网关自动选择（硬编优先）。 */
    videoEncoder?: RepairVideoEncoder;
    /** 源视频是否属于 HDR（PQ/HLG），开启时执行色调映射避免画面发灰。 */
    isHdr?: boolean;
}

/**
 * 配音录音处理参数：掐头去尾静音后转单声道 WAV。
 */
export interface ProcessRecordingArgs {
    /** 输入录音文件路径（renderer MediaRecorder 产出的 webm/opus）。 */
    inputFile: string;
    /** 输出 WAV 文件路径。 */
    outputFile: string;
}

/**
 * 配音混音的单句替换片段。
 */
export interface DubbingMixSegment {
    /** 该句在原视频中的起始时间（秒）。 */
    startSecond: number;
    /** 该句在原视频中的结束时间（秒）。 */
    endSecond: number;
    /** 生效录音的 WAV 文件路径。 */
    takeFile: string;
    /** 录音掐头去尾后的实测时长（秒），用于计算变速倍率。 */
    takeDurationSecond: number;
}

/**
 * 配音混音导出参数：原声在已配音区间静音，用户录音经变速对齐后混入，视频流直拷。
 */
export interface MixDubbedAudioArgs {
    /** 源视频文件路径。 */
    videoFile: string;
    /** 导出产物输出路径。 */
    outputFile: string;
    /** 需要替换为用户录音的句子片段列表。 */
    segments: DubbingMixSegment[];
}

/**
 * FFmpeg 基础设施网关。
 */
export default interface FfmpegGateway {
    /** 获取媒体时长。 */
    duration(filePath: string): Promise<number>;

    /** 获取媒体信息。 */
    getVideoInfo(filePath: string): Promise<VideoInfo>;

    /** 按起止时间分割视频。 */
    splitVideo(args: SplitVideoRangeArgs, options?: FfmpegRunOptions): Promise<void>;

    /**
     * 按时间点切段视频；落刀点受关键帧影响，返回的每段起止时间为切分后实测值。
     */
    splitVideoByTimes(args: SplitVideoByTimesArgs, options?: FfmpegRunOptions): Promise<VideoSegment[]>;

    /** 生成缩略图。 */
    createThumbnail(args: CreateThumbnailArgs, options?: FfmpegRunOptions): Promise<void>;

    /**
     * 按配方修复媒体文件，使其在当前播放器上可正常播放。
     */
    repair(args: RepairArgs, options?: FfmpegRunOptions): Promise<void>;

    /**
     * 查询当前环境偏好的修复视频编码器（硬编优先，不可用时回退 libx264）。
     */
    getPreferredRepairVideoEncoder(): Promise<RepairVideoEncoder>;

    /**
     * 提取文本字幕；优先匹配 preferLanguage 的文本字幕轨，无匹配时取第一条。
     * 源媒体没有可转 srt 的文本字幕（如只有 PGS 图形字幕）时返回 false。
     */
    extractSubtitles(args: ExtractSubtitleArgs, options?: FfmpegRunOptions): Promise<boolean>;

    /** 裁剪视频。 */
    trimVideo(args: TrimVideoArgs, options?: FfmpegRunOptions): Promise<void>;

    /** 转 WAV。 */
    convertToWav(args: ConvertToWavArgs, options?: FfmpegRunOptions): Promise<void>;

    /** 将媒体音轨一次性解码为无头部的 16-bit PCM 流，供本地按字节精确切片。 */
    extractAudioPcm(args: ExtractAudioPcmArgs, options?: FfmpegRunOptions): Promise<void>;

    /** 从本地 PCM 文件按时间区间切出 WAV 片段；区间无可用音频数据时返回 false。 */
    slicePcmToWav(args: SlicePcmToWavArgs): Promise<boolean>;

    /** 流式扫描本地 PCM 文件，返回每 100ms 窗口的均方根能量轮廓与对齐后时长。 */
    scanPcmEnergies(pcmPath: string): Promise<PcmEnergyProfile>;

    /** 裁剪音频。 */
    trimAudio(args: TrimAudioArgs, options?: FfmpegRunOptions): Promise<void>;

    /**
     * 配音录音处理：掐头去尾静音并转为 48kHz 单声道 PCM WAV。
     */
    processRecording(args: ProcessRecordingArgs, options?: FfmpegRunOptions): Promise<void>;

    /**
     * 配音混音导出：视频流直拷，原声在已配音区间静音，用户录音变速对齐后混入其余区间。
     */
    mixDubbedAudio(args: MixDubbedAudioArgs, options?: FfmpegRunOptions): Promise<void>;
}
