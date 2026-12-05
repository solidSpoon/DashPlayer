/**
 * 信号量配置。
 */
export interface SemaphoreProfile {
    /**
     * 并发容量。
     */
    capacity: number;
}

/**
 * 速率限制配置。
 */
export interface RateLimiterProfile {
    /**
     * 单窗口最大请求数。
     */
    maxRequests: number;
    /**
     * 窗口大小（毫秒）。
     */
    windowMs: number;
}

/**
 * 调度器配置。
 */
export interface SchedulerProfile {
    /**
     * 时间片预算（毫秒）。
     */
    timeSliceMs: number;
    /**
     * 每次让步时长（毫秒）。
     */
    yieldDelayMs: number;
}

/**
 * 并发内核配置集合。
 */
export interface ConcurrencyProfiles {
    /**
     * 所有信号量配置。
     */
    semaphore: Record<string, SemaphoreProfile>;
    /**
     * 所有速率限制器配置。
     */
    rateLimiter: Record<string, RateLimiterProfile>;
    /**
     * 所有调度器配置。
     */
    scheduler: Record<string, SchedulerProfile>;
}

/**
 * DashPlayer 默认并发配置。
 */
export const defaultConcurrencyProfiles: ConcurrencyProfiles = {
    semaphore: {
        // 与 LocalAiRuntime 的 llama-server 并行 slot 数一致：
        // 多组字幕翻译请求可并发发出，多 slot 走连续批处理。
        localAi: { capacity: 4 },
        // 轻量翻译模型在本进程内推理（onnxruntime），会话级并发安全但内存/算力
        // 收益有限，按串行配额，与安装/删除任务互斥。
        localMt: { capacity: 1 },
        transcription: { capacity: 1 },
        ffmpeg: { capacity: 5 },
        // 重度视频修复转码独立串行队列，避免批量修复抢光 CPU 并饿死缩略图/转录/片段裁剪。
        ffmpegRepair: { capacity: 1 },
        ffprobe: { capacity: 5 },
        whisper: { capacity: 10 },
        tts: { capacity: 1 },
    },
    rateLimiter: {
        whisper: { maxRequests: 5, windowMs: 1000 },
        gpt: { maxRequests: 10, windowMs: 1000 },
        tencent: { maxRequests: 4, windowMs: 1000 },
        tts: { maxRequests: 10, windowMs: 1000 },
    },
    scheduler: {
        default: { timeSliceMs: 8, yieldDelayMs: 0 },
    },
};
