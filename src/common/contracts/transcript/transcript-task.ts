/**
 * 转录任务共享契约：后端渲染事件与前端队列共用，避免前后端各自定义导致漂移。
 */

/**
 * 转录任务的字幕分句长度风格合法取值：
 * - `standard`：标准模式，兼顾单行阅读舒适度，长句按停顿与逗号适度拆行；
 * - `sentence`：完整句模式，尽量保持完整句子，适合精听与整句复读。
 */
export const TRANSCRIPTION_SEGMENTATION_MODES = ['standard', 'sentence'] as const;

/**
 * 字幕生成分句长度风格。
 */
export type TranscriptionSegmentationMode = (typeof TRANSCRIPTION_SEGMENTATION_MODES)[number];

/** 转录任务状态，取值与 db 的 DpTaskState 保持一致（兼容已持久化的队列数据）。 */
export enum TranscriptTaskState {
    INIT = 'init',
    IN_PROGRESS = 'in_progress',
    DONE = 'done',
    CANCELLED = 'cancelled',
    FAILED = 'failed',
}

/**
 * 判断任务是否还没跑完（已入队未开始、或执行中）。
 *
 * 入队的任务不会自动开始，需要显式启动；但对用户而言「已经在等这份字幕」已经成立，
 * 不应再引导他生成一次。
 *
 * @param status 任务状态；缺省表示已入队未开始。
 * @returns 是否尚未得出终态。
 */
export function isTaskPendingOrRunning(status?: TranscriptTaskState): boolean {
    return status !== TranscriptTaskState.DONE
        && status !== TranscriptTaskState.CANCELLED
        && status !== TranscriptTaskState.FAILED;
}

/**
 * 单批识别调度与播放位置需求上报的目标时间窗口（秒）。
 *
 * 后端据此把静音切分出的短片打包为每批约该时长的推理批次，前端据此推导播放位置的
 * 上报去重粒度；两侧必须共用同一来源，否则前端会按错误的边界判断"批优先级是否可能变化"。
 */
export const TRANSCRIPTION_CHUNK_SECONDS = 120;

/** 转录阶段枚举 */
export type TranscriptPhase = 'preparing' | 'generating' | 'finishing';

/** 转录任务的展示结果，各字段按状态可选出现。 */
export interface TranscriptTaskResult {
    /** 当前阶段：'preparing' 预处理中, 'generating' 字幕生成中, 'finishing' 正在整理字幕 */
    phase?: TranscriptPhase;
    /** 生成阶段的当前完成分块数/总数或生成进度 */
    currentChunk?: number;
    totalChunks?: number;
    /** 面向用户的状态说明，如进度百分比与累计秒数。 */
    message?: string;
    /** 失败时的错误信息。 */
    error?: string;
    /** 完成后的字幕文件路径。 */
    srtPath?: string;
}

/** 转录增量块结果，仅在当前 Electron 进程内流转。 */
export interface TranscriptChunkResult {
    /** 转录任务所属媒体。 */
    filePath: string;
    /** 稳定块序号，从零开始。 */
    chunkIndex: number;
    /** 块在原视频中的起始秒数。 */
    start: number;
    /** 块在原视频中的结束秒数。 */
    end: number;
    /** 当前块已经生成的字幕句子。 */
    sentences: import('@/common/utils/subtitle').SrtLine[];
}

/** 后端向渲染进程推送的单条转录状态更新。 */
export interface TranscriptTaskUpdate {
    /** 被转录的媒体文件绝对路径。 */
    filePath: string;
    /** 任务标识；当前本地转录固定为 0。 */
    taskId: number | null;
    /** 任务状态。 */
    status?: TranscriptTaskState;
    /** 整体进度百分比。 */
    progress?: number;
    /** 状态对应的展示结果。 */
    result?: TranscriptTaskResult;
}

/** 前端转录队列中的任务条目。 */
export interface TranscriptTask {
    /** 被转录的媒体文件绝对路径。 */
    file: string;
    /** 任务状态；缺省表示尚未开始。 */
    status?: TranscriptTaskState;
    /** 最近一次状态对应的展示结果。 */
    result?: TranscriptTaskResult;
    /** 入队时间（UTC 数据库时间字符串）。 */
    created_at: string;
    /** 最近更新时间（UTC 数据库时间字符串）。 */
    updated_at: string;
}
