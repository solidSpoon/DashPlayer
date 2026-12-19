import type { LocalAiSpeedTestResult, LocalAiStatus } from '@/common/contracts/local-ai';

/**
 * 纯文本生成的可选约束。
 */
export interface LocalGenerateTextOptions {
    /** GBNF 语法文本；传入后 llama-server 在解码层约束输出形状（如恰好 N 行）。 */
    grammar?: string;
    /**
     * 采样温度覆盖；缺省用通用对话参数（0.6，与词典讲解等链路共享）。
     * 翻译属近确定性任务，传入低值（如 0.3）减少元话发挥与填充凑行。
     */
    temperature?: number;
    /**
     * 排队取消信号；仅在信号量等待或冷启动等待期间中止，
     * 已发出推理请求后不打断当前生成。
     */
    queueSignal?: AbortSignal;
}

/** 结构化生成的控制项，预览值可能缺少字段，不能直接存储。 */
export interface LocalGenerateOptions {
    /** 仅用户主动触发的请求优先于后台任务。 */
    priority?: 'normal' | 'interactive';
    signal?: AbortSignal;
    onProgress?: (partial: unknown) => void;
}

/** 本地模型安装、生命周期和结构化推理的业务边界。 */
export default interface LocalAiService {
    /** 查询全部目录模型的安装状态、下载进度、当前使用模型和运行时就绪情况，不加载模型。 */
    getStatus(): Promise<LocalAiStatus>;
    /** 读取全部本地功能共用的模型 id，并校验属于目录。 */
    getActiveModelId(): Promise<string>;
    /** 将全部功能切换到指定模型；下次推理时自动切换加载。 */
    setActiveModelId(modelId: string): Promise<void>;
    /** 下载指定模型（可续传）；同一时间只允许一个安装任务。 */
    download(modelId: string): Promise<void>;
    /** 取消当前下载并等待写入结束，保留已下载的部分。 */
    cancelDownload(): Promise<void>;
    /** 删除指定模型及未完成下载；使用中或下载中时拒绝删除。 */
    deleteModel(modelId: string): Promise<void>;
    /** 对指定模型执行稳态速度测试：不释放已加载模型，两轮固定批量生成取热身轮耗时与吞吐。 */
    speedTest(modelId: string): Promise<LocalAiSpeedTestResult>;
    /**
     * 按当前设置同步本地引擎的常驻策略。
     *
     * 字幕翻译或词典任一引擎配置为本地模型时，后台预加载使用中模型，并在连续
     * 空闲 15 分钟后自动释放以降低常驻内存与能耗；均未使用本地模型时缩短为空闲
     * 30 秒卸载。预加载失败只记日志，由首次推理显式报错，不阻塞调用方。
     */
    syncEngineResidency(): void;
    /**
     * 释放当前已加载的模型推理子进程，保留模型下载任务。
     *
     * 适用于所有应用窗口关闭但进程仍驻留（如 macOS Dock）时回收内存与 GPU 上下文。
     */
    unload(): Promise<void>;
    /**
     * 使用指定模型按约束生成完整 JSON；取消、截断、非法输出时抛错。
     *
     * @param prompt 完整提示词。
     * @param schema 期望输出的 JSON Schema。
     * @param modelId 目录内的模型标识，必须显式指定，不做默认回退。
     * @param options 外部取消信号和增量预览回调。
     */
    generate(prompt: string, schema: Record<string, unknown>, modelId: string, options?: LocalGenerateOptions): Promise<unknown>;
    /**
     * 使用指定模型生成纯文本（可选 GBNF 语法约束输出形状）；取消、截断时抛错。
     *
     * 供紧凑行式输出等非 JSON 场景使用，省去 JSON 结构 token 开销；
     * 需要在解码层硬约束行数等形状时传入 options.grammar。
     *
     * @param prompt 完整提示词。
     * @param modelId 目录内的模型标识，必须显式指定，不做默认回退。
     * @param signal 外部取消信号。
     * @param options 可选生成约束（GBNF 语法等）。
     */
    generateText(prompt: string, modelId: string, signal?: AbortSignal, options?: LocalGenerateTextOptions): Promise<string>;
    /** 中止下载、推理并等待子进程退出。 */
    shutdown(): Promise<void>;
}
