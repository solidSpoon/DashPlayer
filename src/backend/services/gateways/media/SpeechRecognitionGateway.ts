/**
 * 语音识别产生的带时间戳子词。
 */
export interface SpeechRecognitionToken {
    /** 子词文本，可能以空格开头表示新单词。 */
    text: string;
    /** 子词开始时间，单位为秒。 */
    start: number;
    /** 子词结束时间，单位为秒；引擎只提供开始时间时缺省。 */
    end?: number;
}

/**
 * 本地语音识别请求。
 */
export interface SpeechRecognitionRequest {
    /** 单声道 PCM WAV 文件路径。 */
    audioPath: string;
    /** 模型根目录。 */
    modelsRoot: string;
    /** 所属后台任务身份标识，如 `transcription:<filePath>`。 */
    job?: string;
    /** 任务是否已取消。 */
    isCancelled?: () => boolean;
    /** 无原生百分比时用于刷新界面的心跳回调。 */
    onHeartbeat?: () => void;
}

/**
 * 本地语音识别结果。
 */
export interface SpeechRecognitionResult {
    /** 完整识别文本。 */
    text: string;
    /** 按模型输出顺序排列的子词时间轴。 */
    tokens: SpeechRecognitionToken[];
}

/**
 * 批量本地语音识别请求；按输入文件顺序逐一产出结果。
 */
export interface SpeechRecognitionBatchRequest {
    /** 单声道 PCM WAV 文件路径列表。 */
    audioPaths: string[];
    /** 模型根目录。 */
    modelsRoot: string;
    /** 所属后台任务身份标识，如 `transcription:<filePath>`。 */
    job?: string;
    /** 任务是否已取消。 */
    isCancelled?: () => boolean;
    /** 识别进程存活期间的心跳回调。 */
    onHeartbeat?: () => void;
    /** 单个音频文件识别完成时的流式回调，index 对应 `audioPaths` 下标。 */
    onItemResult?: (index: number, result: SpeechRecognitionResult) => void;
}

/**
 * 本地语音识别基础设施端口。
 */
export default interface SpeechRecognitionGateway {
    /**
     * 识别一个音频文件并返回结构化时间轴。
     * @param request 音频、模型与取消参数。
     */
    transcribe(request: SpeechRecognitionRequest): Promise<SpeechRecognitionResult>;

    /**
     * 批量识别多个音频文件并支持单文件完成时立即回调。
     * @param request 音频路径列表、模型、回调与取消参数。
     */
    transcribeBatch(request: SpeechRecognitionBatchRequest): Promise<SpeechRecognitionResult[]>;

    /** 终止当前活跃的底层识别进程。 */
    cancelActive(): void;
}
