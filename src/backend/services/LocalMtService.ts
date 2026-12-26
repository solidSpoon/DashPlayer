import type { FileModelStatus } from '@/common/contracts/file-model';

/** 轻量翻译模型（专用 MT 引擎）安装、生命周期与推理的业务边界。 */
export default interface LocalMtService {
    /** 查询模型安装状态与下载进度，不加载推理会话。 */
    getStatus(): Promise<FileModelStatus>;
    /** 下载模型全部依赖文件（可续传）；同一时间只允许一个安装任务。 */
    download(): Promise<void>;
    /** 取消当前下载并等待写入结束，保留已下载的部分。 */
    cancelDownload(): Promise<void>;
    /** 删除模型及未完成下载；推理进行中时拒绝删除。 */
    deleteModel(): Promise<void>;
    /**
     * 批量翻译英文字幕为简体中文；结果顺序与输入一致。
     *
     * @param texts 待翻译的英文字幕行。
     * @param signal 强取消信号；关窗或退出时立即停止后续句子。
     * @param queueSignal 排队取消信号；仅在排队或模型加载期间中止，进入逐句翻译后放行收尾。
     */
    translateLines(texts: string[], signal?: AbortSignal, queueSignal?: AbortSignal): Promise<string[]>;
    /** 释放当前空闲的轻量翻译推理会话，保留模型下载任务。 */
    unload(): Promise<void>;
    /** 应用退出时中止下载并释放轻量翻译推理会话。 */
    shutdown(): Promise<void>;
}
