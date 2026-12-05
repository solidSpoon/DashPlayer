import { getMainLogger } from '@/backend/infrastructure/logger';
import { FfmpegProcessRunner } from '@/backend/infrastructure/media/ffmpeg/FfmpegProcessRunner';

/**
 * 播放修复重编码可用的 H.264 视频编码器。
 *
 * - `h264_videotoolbox`：macOS Apple Silicon / Intel 硬件加速；
 * - `h264_nvenc` / `h264_qsv` / `h264_amf` / `h264_mf`：Windows 硬件加速；
 * - `libx264`：跨平台软件编码兜底。
 */
export type RepairVideoEncoder =
    | 'h264_videotoolbox'
    | 'h264_nvenc'
    | 'h264_qsv'
    | 'h264_amf'
    | 'h264_mf'
    | 'libx264';

/** 单个候选编码器试跑探测的超时时间（毫秒）。 */
const PROBE_TIMEOUT_MS = 3000;

/**
 * 判断运行平台对应的硬件视频编码器候选顺序。
 *
 * Linux 因发行版驱动与 `/dev/dri` 权限差异大，直接保持软编零风险；
 * 仅 macOS 和 Windows 启用硬编探测，并在任何失败时无缝回退 `libx264`。
 *
 * @param platform 运行时平台标识（默认取 `process.platform`）。
 * @returns 待探测的硬件编码器优先级列表。
 */
export function getHardwareEncoderCandidates(platform: NodeJS.Platform = process.platform): RepairVideoEncoder[] {
    if (platform === 'darwin') {
        return ['h264_videotoolbox'];
    }
    if (platform === 'win32') {
        return ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_mf'];
    }
    return [];
}

/**
 * 负责探测当前机器可用的 FFmpeg 硬件编码器并缓存结论。
 */
export class HardwareEncoderProbe {
    private readonly logger = getMainLogger('HardwareEncoderProbe');
    private preferredPromise: Promise<RepairVideoEncoder> | null = null;
    private readonly failedEncoders = new Set<RepairVideoEncoder>();

    /**
     * 创建硬件编码器探测器。
     *
     * @param runner FFmpeg 子进程执行器。
     * @param resolveFfmpegPath 解析 ffmpeg 可执行文件路径的函数。
     */
    constructor(
        private readonly runner: FfmpegProcessRunner,
        private readonly resolveFfmpegPath: () => string,
    ) {}

    /**
     * 获取当前推荐的修复视频编码器（惰性探测一次并缓存结果）。
     *
     * 若选中的硬编器后续在真实转码时被标记失败，立即回退到 `libx264`。
     *
     * @returns 可用的视频编码器名称。
     */
    public async getPreferredEncoder(): Promise<RepairVideoEncoder> {
        if (!this.preferredPromise) {
            this.preferredPromise = this.detectEncoder();
        }
        const selected = await this.preferredPromise;
        if (selected !== 'libx264' && this.failedEncoders.has(selected)) {
            return 'libx264';
        }
        return selected;
    }

    /**
     * 标记某个硬件编码器在真实转码中失效，当前会话后续直接回退 `libx264`。
     *
     * @param encoder 失败的编码器名称。
     */
    public markFailed(encoder: RepairVideoEncoder): void {
        if (encoder === 'libx264') {
            return;
        }
        this.failedEncoders.add(encoder);
        this.logger.warn('硬件编码器真实转码失败，当前会话回退软编', { encoder });
    }

    /**
     * 依次对平台候选编码器跑极短 1 帧空载编码，返回第一个成功退出的硬编器。
     */
    private async detectEncoder(): Promise<RepairVideoEncoder> {
        const candidates = getHardwareEncoderCandidates();
        if (candidates.length === 0) {
            return 'libx264';
        }

        const ffmpegPath = this.resolveFfmpegPath();
        for (const candidate of candidates) {
            if (this.failedEncoders.has(candidate)) {
                continue;
            }
            const ok = await this.probeSingleEncoder(ffmpegPath, candidate);
            if (ok) {
                this.logger.info('探测到可用的硬件视频编码器', { encoder: candidate, platform: process.platform });
                return candidate;
            }
        }

        this.logger.info('未探测到可用硬件视频编码器，使用软件编码', { platform: process.platform });
        return 'libx264';
    }

    /**
     * 对单个编码器做 1 帧纯黑图极短编码验证（带超时终止）。
     */
    private async probeSingleEncoder(ffmpegPath: string, encoder: RepairVideoEncoder): Promise<boolean> {
        const task = this.runner.start({
            ffmpegPath,
            args: [
                '-hide_banner',
                '-loglevel', 'error',
                '-f', 'lavfi',
                '-i', 'color=c=black:s=256x256:d=0.1',
                '-frames:v', '1',
                '-pix_fmt', 'yuv420p',
                '-c:v', encoder,
                '-f', 'null',
                '-',
            ],
        });

        let timer: NodeJS.Timeout | undefined;
        try {
            const timeoutPromise = new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                    task.cancel();
                    reject(new Error(`硬件编码器探测超时（${PROBE_TIMEOUT_MS}ms）`));
                }, PROBE_TIMEOUT_MS);
            });
            await Promise.race([task.result, timeoutPromise]);
            return true;
        } catch (error) {
            this.logger.debug('硬件编码器探测不可用', {
                encoder,
                error: error instanceof Error ? error.message : String(error),
            });
            return false;
        } finally {
            if (timer) {
                clearTimeout(timer);
            }
        }
    }
}
