/** 模型单个依赖文件的定义；path 相对模型安装目录。 */
export interface ModelFile {
    /** 相对模型安装目录的文件路径。 */
    path: string;
    /** 精确字节数，用于续传范围与完整性校验。 */
    bytes: number;
    /** 固定版本的 SHA256。 */
    sha256: string;
}

/**
 * 模型的一个下载源：仓库页面用于手动下载，resolve 基址用于程序化下载
 * （不同源的默认分支名不同：ModelScope 为 master，HuggingFace 为 main）。
 */
export interface ModelSource {
    /** 仓库页面地址，手动下载时展示。 */
    pageUrl: string;
    /** 文件下载基址（不含文件名）。 */
    resolveBase: string;
}

/** 模型的安装与下载状态；大小单位为字节。 */
export interface FileModelStatus {
    /** 模型是否已完整安装（全部文件校验通过）。 */
    ready: boolean;
    /** 下载任务阶段。 */
    phase: 'idle' | 'downloading' | 'verifying';
    /** 已下载字节数（跨全部文件累计）。 */
    downloaded: number;
    /** 总字节数。 */
    total: number;
    /** 模型安装目录的绝对路径。 */
    modelPath: string;
    /** 有序候选仓库页面地址，用于网络不佳时手动下载。 */
    downloadUrls: string[];
    /** 最近一次下载失败原因；成功或无记录时为 null。 */
    error: string | null;
}
