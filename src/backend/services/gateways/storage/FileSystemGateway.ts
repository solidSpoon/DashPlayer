/** 文件版本由字节数和毫秒级修改时间共同标识。 */
export type FileVersion = { size: number; mtimeMs: number };

/** 一次查询返回路径类型、字节数和毫秒级修改时间。 */
export type PathStatus = FileVersion & { kind: 'file' | 'directory' | 'other' };

/**
 * 后端业务代码使用的文件系统访问入口。
 *
 * 仅提供当前业务确实需要的基础操作，路径规则和业务判断仍由 Service 负责。
 */
export default interface FileSystemGateway {
    /** 路径缺失时返回空值，权限不足等其他错误直接抛出。 */
    stat(target: string): Promise<PathStatus | null>;

    /** 仅删除指定目录内的普通文件，外部路径、符号链接和缺失路径返回假。 */
    removeFileWithinDirectory(root: string, file: string): Promise<boolean>;

    /** 一次读取普通文件的版本，缺失或无法访问时抛错。 */
    fileVersion(filePath: string): Promise<FileVersion>;

    /** 目录修改时间用于判断是否需要重新枚举，目录不存在时返回空值。 */
    directoryMtimeMs(folder: string): Promise<number | null>;

    /** 一次枚举目录，分别返回普通文件名和子目录名。 */
    listEntries(folder: string): Promise<{ files: string[]; folders: string[] }>;

    /**
     * 确保目录存在。
     * @param directoryPath 目录绝对路径。
     */
    ensureDirectory(directoryPath: string): Promise<void>;

    /**
     * 判断普通文件是否存在。
     *
     * 路径存在但不是普通文件时会直接抛错，避免业务代码把同名目录误判为文件。
     *
     * @param filePath 待检查的文件绝对路径。
     * @returns 普通文件存在时返回 `true`。
     */
    fileExists(filePath: string): Promise<boolean>;

    /**
     * 判断目录是否存在。
     *
     * 路径不存在、上级路径不是目录或目标是普通文件时返回 `false`；其他文件系统错误继续抛出。
     *
     * @param directoryPath 待检查的目录绝对路径。
     * @returns 目录存在时返回 `true`，目标不是目录时返回 `false`。
     */
    directoryExists(directoryPath: string): Promise<boolean>;
    /**
     * 获取普通文件大小。
     * @param filePath 文件绝对路径。
     * @returns 文件大小，单位为字节。
     */
    getFileSize(filePath: string): Promise<number>;

    /**
     * 读取文本文件，并自动识别常见字符编码。
     * @param filePath 文件绝对路径。
     * @returns 文件文本内容。
     */
    readTextFile(filePath: string): Promise<string>;

    /**
     * 直接按 UTF-8 编码读取文本文件（跳过编码探测），适用于已知固定为 UTF-8 的元数据文件。
     * @param filePath 文件绝对路径。
     * @returns UTF-8 解码后的文本内容。
     */
    readUtf8File(filePath: string): Promise<string>;

    /**
     * 读取文件的原始字节内容。
     * @param filePath 文件绝对路径。
     * @returns 文件的二进制内容。
     */
    readBinaryFile(filePath: string): Promise<Buffer>;

    /**
     * 读取文件头部指定长度的字节。
     *
     * 用于只需要看文件开头特征的场景（如判定 MP3 码率模式），
     * 避免为了几百 KB 的特征把整个大文件读进内存。
     *
     * @param filePath 文件绝对路径。
     * @param length 期望读取的最大字节数；实际文件更短时返回实际内容。
     * @returns 文件头部字节。
     */
    readBinaryFileSlice(filePath: string, length: number): Promise<Buffer>;

    /**
     * 计算目录内所有普通文件的总大小。
     * @param directoryPath 目录绝对路径。
     * @returns 文件总大小，单位为字节；遍历失败时直接抛出错误。
     */
    getDirectorySize(directoryPath: string): Promise<number>;

    /**
     * 复制普通文件。
     * @param sourcePath 源文件绝对路径。
     * @param targetPath 目标文件绝对路径；目标路径的目录需已存在。
     */
    copyFile(sourcePath: string, targetPath: string): Promise<void>;

    /**
     * 计算目录内所有普通文件的总大小；目录不存在时返回 0。
     *
     * 适用于可选目录的统计场景（例如尚未下载的模型目录）；
     * 目录存在但无法读取时仍然直接抛出错误。
     *
     * @param directoryPath 目录绝对路径。
     * @returns 文件总大小，单位为字节；目录不存在时返回 0。
     */
    getDirectorySizeIfExists(directoryPath: string): Promise<number>;

    /**
     * 写入 UTF-8 文本文件。
     * @param filePath 文件绝对路径。
     * @param content 待写入的文本内容。
     */
    writeTextFile(filePath: string, content: string): Promise<void>;

    /**
     * 写入二进制文件。
     * @param filePath 文件绝对路径。
     * @param data 待写入的字节内容。
     */
    writeBinaryFile(filePath: string, data: Uint8Array): Promise<void>;

    /**
     * 移动或重命名文件。
     * @param sourcePath 原文件绝对路径。
     * @param targetPath 目标文件绝对路径。
     */
    moveFile(sourcePath: string, targetPath: string): Promise<void>;

    /**
     * 删除文件；文件不存在时不报错。
     *
     * 路径指向目录或删除失败时会直接抛错，避免遗留无效转换结果。
     *
     * @param filePath 待删除的文件绝对路径。
     */
    removeFileIfExists(filePath: string): Promise<void>;

    /**
     * 删除目录及其全部内容；目录不存在时不报错。
     *
     * @param directoryPath 待删除的目录绝对路径。
     */
    removeDirectoryIfExists(directoryPath: string): Promise<void>;

    /**
     * 列出目录中的普通文件名。
     * @param directoryPath 目录绝对路径。
     * @returns 目录下普通文件的名称，不包含目录路径。
     */
    listFileNames(directoryPath: string): Promise<string[]>;

    /**
     * 列出目录中的子目录名。
     * @param directoryPath 目录绝对路径。
     * @returns 目录下子目录的名称，不包含目录路径。
     */
    listDirectoryNames(directoryPath: string): Promise<string[]>;

    /**
     * 删除目录下已经为空的子目录。
     *
     * 目标目录本身不会删除；无法读取或删除目录时直接抛出错误。
     *
     * @param directoryPath 待清理的根目录。
     */
    removeEmptySubdirectories(directoryPath: string): Promise<void>;

    /**
     * 判断路径是否明确不存在。
     *
     * 只有路径不存在或上级路径不是目录时返回 `true`；权限等其他错误继续抛出。
     *
     * @param targetPath 待检查的路径。
     * @returns 路径明确不存在时返回 `true`。
     */
    pathIsMissing(targetPath: string): Promise<boolean>;
}
