/** 内置英译中引擎的推理和生命周期。 */
export default interface LocalMtService {
    /**
     * 批量翻译英文字幕为简体中文，结果顺序与输入一致，无译文的句子保留空字符串。
     *
     * @param texts 待翻译的英文字幕行。
     * @param signal 强取消信号；关窗或退出时立即停止后续句子。
     * @param queueSignal 排队取消信号；仅在排队或模型加载期间中止，进入逐句翻译后放行收尾。
     */
    translateLines(texts: string[], signal?: AbortSignal, queueSignal?: AbortSignal): Promise<string[]>;
    /** 释放当前空闲的轻量翻译推理会话。 */
    unload(): Promise<void>;
    /** 应用退出时中止翻译并释放轻量翻译推理会话。 */
    shutdown(): Promise<void>;
}
