import type { FileModelStatus } from '@/common/contracts/file-model';

/** 离线发音模型安装、生命周期与推理的业务边界。 */
export default interface LocalTtsService {
    /** 查询模型安装状态与下载进度，不加载推理会话。 */
    getStatus(): Promise<FileModelStatus>;
    /** 下载模型全部依赖文件（可续传）；同一时间只允许一个安装任务。 */
    download(): Promise<void>;
    /** 取消当前下载并等待写入结束，保留已下载的部分。 */
    cancelDownload(): Promise<void>;
    /** 删除模型及未完成下载；推理进行中时拒绝删除。 */
    deleteModel(): Promise<void>;
    /** 按设置中的音色合成英文，返回临时音频路径。 */
    synthesize(text: string): Promise<string>;
    /** 释放当前空闲的发音推理会话，保留模型下载任务。 */
    unload(): Promise<void>;
    /** 应用退出时中止下载并释放发音推理会话。 */
    shutdown(): Promise<void>;
}
