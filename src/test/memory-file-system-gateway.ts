import path from 'path';
import type { PathStatus } from '@/backend/services/gateways/storage/FileSystemGateway';
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';

/**
 * 基于内存 Map 的文件系统网关实现，供存储层测试替代真实磁盘 IO。
 *
 * 语义与 {@link FileSystemGateway} 的接口约定保持一致：
 * 缺失路径抛带 `ENOENT` 错误码的异常，删除类操作幂等。
 */
export class MemoryFileSystemGateway implements FileSystemGateway {
    /** 根据内存中的文件和目录模拟一次状态查询。 */
    public async stat(target: string): Promise<PathStatus | null> {
        if (await this.fileExists(target)) {
            return { kind: 'file', ...await this.fileVersion(target) };
        }
        const mtimeMs = await this.directoryMtimeMs(target);
        return mtimeMs === null ? null : { kind: 'directory', size: 0, mtimeMs };
    }

    /** 内存网关不支持符号链接，只删除根目录内的文件。 */
    public async removeFileWithinDirectory(root: string, file: string): Promise<boolean> {
        const relative = path.relative(root, file);
        if (!relative || relative === '..' || relative.startsWith('..' + path.sep)
            || path.isAbsolute(relative) || !await this.fileExists(file)) {
            return false;
        }
        await this.removeFileIfExists(file);
        return true;
    }

    /** 读取文件大小和修改时间，缺失时抛错。 */
    public async fileVersion(filePath: string) {
        return { size: await this.getFileSize(filePath), mtimeMs: await this.getFileMtimeMs(filePath) };
    }

    /** 获取目录修改时间，目标缺失或已变成普通文件时返回空值。 */
    public async directoryMtimeMs(folder: string): Promise<number | null> {
        const directory = this.normalize(folder);
        if (!this.directories.has(directory)) {
            return null;
        }
        const names = [...await this.listFileNames(directory), ...await this.listDirectoryNames(directory)];
        const previous = this.directorySnapshots.get(directory);
        const snapshot = JSON.stringify(names.sort());
        const version = previous?.snapshot === snapshot ? previous.version : (previous?.version ?? 0) + 1;
        this.directorySnapshots.set(directory, { snapshot, version });
        return version;
    }

    /** 返回同一次目录枚举中的文件和子目录。 */
    public async listEntries(folder: string) {
        return { files: await this.listFileNames(folder), folders: await this.listDirectoryNames(folder) };
    }

    /** 内存文件允许直接写入，按目录成员变化模拟修改时间。 */
    private readonly directorySnapshots = new Map<string, { snapshot: string; version: number }>();

    /** 文件路径到文本内容的映射。 */
    public readonly files = new Map<string, string>();
    /** 文件路径到二进制内容的映射，优先于文本映射读取。 */
    public readonly binaryFiles = new Map<string, Buffer>();
    /** 已存在的目录集合。 */
    public readonly directories = new Set<string>();
    /** 文件路径到最后修改时间戳（毫秒）的映射。 */
    public readonly fileMtimes = new Map<string, number>();

    private normalize(targetPath: string): string {
        return path.normalize(targetPath);
    }

    private missingPathError(targetPath: string): NodeJS.ErrnoException {
        const error = new Error(`ENOENT: no such file or directory, ${targetPath}`) as NodeJS.ErrnoException;
        error.code = 'ENOENT';
        return error;
    }

    /**
     * 确保目录存在。
     * @param directoryPath 目录绝对路径。
     */
    public async ensureDirectory(directoryPath: string): Promise<void> {
        const dirPath = this.normalize(directoryPath);
        this.directories.add(dirPath);
        let parentPath = path.dirname(dirPath);
        while (parentPath && parentPath !== dirPath && !this.directories.has(parentPath)) {
            this.directories.add(parentPath);
            parentPath = path.dirname(parentPath);
        }
    }

    /**
     * 判断普通文件是否存在。
     * @param filePath 待检查的文件绝对路径。
     * @returns 普通文件存在时返回 `true`。
     */
    public async fileExists(filePath: string): Promise<boolean> {
        return this.files.has(this.normalize(filePath)) || this.binaryFiles.has(this.normalize(filePath));
    }

    /**
     * 判断目录是否存在。
     * @param directoryPath 待检查的目录绝对路径。
     * @returns 目录存在时返回 `true`。
     */
    public async directoryExists(directoryPath: string): Promise<boolean> {
        return this.directories.has(this.normalize(directoryPath));
    }

    /**
     * 获取普通文件大小。
     * @param filePath 文件绝对路径。
     * @returns 文件大小，单位为字节。
     */
    public async getFileSize(filePath: string): Promise<number> {
        const normalized = this.normalize(filePath);
        const binary = this.binaryFiles.get(normalized);
        if (binary !== undefined) {
            return binary.length;
        }
        const content = this.files.get(normalized);
        if (content === undefined) {
            throw this.missingPathError(filePath);
        }
        return content.length;
    }

    /**
     * 获取普通文件最后修改时间戳；未显式设置时返回 0 保持确定性。
     * @param filePath 文件绝对路径。
     * @returns 最后修改时间戳，单位为毫秒。
     */
    public async getFileMtimeMs(filePath: string): Promise<number> {
        const normalized = this.normalize(filePath);
        if (!this.files.has(normalized) && !this.binaryFiles.has(normalized)) {
            throw this.missingPathError(filePath);
        }
        return this.fileMtimes.get(normalized) ?? 0;
    }

    /**
     * 读取文本文件；内存实现直接返回写入的内容。
     * @param filePath 文件绝对路径。
     * @returns 文件文本内容。
     */
    public async readTextFile(filePath: string): Promise<string> {
        const content = this.files.get(this.normalize(filePath));
        if (content === undefined) {
            throw this.missingPathError(filePath);
        }
        return content;
    }

    /**
     * 直接按 UTF-8 读取文本文件；内存实现复用 readTextFile。
     * @param filePath 文件绝对路径。
     * @returns 文件文本内容。
     */
    public async readUtf8File(filePath: string): Promise<string> {
        return this.readTextFile(filePath);
    }

    /**
     * 读取文件的原始字节内容；内存实现返回文本内容的 UTF-8 字节。
     * @param filePath 文件绝对路径。
     * @returns 文件的二进制内容。
     */
    public async readBinaryFile(filePath: string): Promise<Buffer> {
        const binary = this.binaryFiles.get(this.normalize(filePath));
        if (binary !== undefined) {
            return binary;
        }
        const content = this.files.get(this.normalize(filePath));
        if (content === undefined) {
            throw this.missingPathError(filePath);
        }
        return Buffer.from(content, 'utf-8');
    }

    /**
     * 读取文件头部指定长度的字节。
     * @param filePath 文件绝对路径。
     * @param length 期望读取的最大字节数。
     * @returns 文件头部字节。
     */
    public async readBinaryFileSlice(filePath: string, length: number): Promise<Buffer> {
        const buffer = await this.readBinaryFile(filePath);
        return buffer.subarray(0, length);
    }

    /**
     * 计算目录内所有普通文件的总大小。
     * @param directoryPath 目录绝对路径。
     * @returns 文件总大小，单位为字节。
     */
    public async getDirectorySize(directoryPath: string): Promise<number> {
        const dirPath = this.normalize(directoryPath);
        let totalSize = 0;
        for (const [filePath, content] of this.files) {
            if (filePath.startsWith(dirPath + path.sep)) {
                totalSize += content.length;
            }
        }
        return totalSize;
    }

    /**
     * 计算目录内所有普通文件的总大小；目录不存在时返回 0。
     *
     * 内存实现没有不可读目录的形态，直接复用目录遍历结果。
     *
     * @param directoryPath 目录绝对路径。
     * @returns 文件总大小，单位为字节；目录不存在时返回 0。
     */
    public async getDirectorySizeIfExists(directoryPath: string): Promise<number> {
        return this.getDirectorySize(directoryPath);
    }

    /**
     * 复制普通文件。
     * @param sourcePath 源文件绝对路径。
     * @param targetPath 目标文件绝对路径。
     */
    public async copyFile(sourcePath: string, targetPath: string): Promise<void> {
        const normalizedSource = this.normalize(sourcePath);
        const normalizedTarget = this.normalize(targetPath);
        const content = this.files.get(normalizedSource);
        if (content === undefined) {
            throw this.missingPathError(sourcePath);
        }
        this.files.set(normalizedTarget, content);
        const sourceMtime = this.fileMtimes.get(normalizedSource);
        if (sourceMtime !== undefined) {
            this.fileMtimes.set(normalizedTarget, sourceMtime);
        } else {
            this.fileMtimes.delete(normalizedTarget);
        }
    }

    /**
     * 写入 UTF-8 文本文件。
     * @param filePath 文件绝对路径。
     * @param content 待写入的文本内容。
     */
    public async writeTextFile(filePath: string, content: string): Promise<void> {
        const normalized = this.normalize(filePath);
        this.files.set(normalized, content);
        this.binaryFiles.delete(normalized);
        this.fileMtimes.set(normalized, Date.now());
    }

    /**
     * 写入二进制文件；内存实现按原始字节保存，读取时优先于文本映射。
     * @param filePath 文件绝对路径。
     * @param data 待写入的字节内容。
     */
    public async writeBinaryFile(filePath: string, data: Uint8Array): Promise<void> {
        const normalized = this.normalize(filePath);
        this.binaryFiles.set(normalized, Buffer.from(data));
        this.fileMtimes.set(normalized, Date.now());
    }

    /**
     * 移动或重命名文件或目录；目录移动时连同其下全部内容一起迁移。
     * @param sourcePath 原文件或目录绝对路径。
     * @param targetPath 目标绝对路径。
     */
    public async moveFile(sourcePath: string, targetPath: string): Promise<void> {
        const normalizedSource = this.normalize(sourcePath);
        const normalizedTarget = this.normalize(targetPath);

        if (this.directories.has(normalizedSource)) {
            this.directories.delete(normalizedSource);
            this.directories.add(normalizedTarget);
            for (const filePath of [...this.files.keys()]) {
                if (filePath.startsWith(normalizedSource + path.sep)) {
                    const content = this.files.get(filePath)!;
                    this.files.delete(filePath);
                    this.files.set(normalizedTarget + filePath.slice(normalizedSource.length), content);
                    const mtime = this.fileMtimes.get(filePath);
                    if (mtime !== undefined) {
                        this.fileMtimes.delete(filePath);
                        this.fileMtimes.set(normalizedTarget + filePath.slice(normalizedSource.length), mtime);
                    }
                }
            }
            for (const childPath of [...this.directories]) {
                if (childPath.startsWith(normalizedSource + path.sep)) {
                    this.directories.delete(childPath);
                    this.directories.add(normalizedTarget + childPath.slice(normalizedSource.length));
                }
            }
            return;
        }

        const content = this.files.get(normalizedSource);
        if (content === undefined) {
            throw this.missingPathError(sourcePath);
        }
        this.files.delete(normalizedSource);
        this.files.set(normalizedTarget, content);
        const mtime = this.fileMtimes.get(normalizedSource);
        this.fileMtimes.delete(normalizedSource);
        if (mtime !== undefined) {
            this.fileMtimes.set(normalizedTarget, mtime);
        } else {
            this.fileMtimes.delete(normalizedTarget);
        }
    }

    /**
     * 删除文件；文件不存在时不报错。
     * @param filePath 待删除的文件绝对路径。
     */
    public async removeFileIfExists(filePath: string): Promise<void> {
        const normalized = this.normalize(filePath);
        this.files.delete(normalized);
        this.binaryFiles.delete(normalized);
        this.fileMtimes.delete(normalized);
    }

    /**
     * 删除目录及其全部内容；目录不存在时不报错。
     * @param directoryPath 待删除的目录绝对路径。
     */
    public async removeDirectoryIfExists(directoryPath: string): Promise<void> {
        const dirPath = this.normalize(directoryPath);
        this.directories.delete(dirPath);
        for (const filePath of [...this.files.keys()]) {
            if (filePath === dirPath || filePath.startsWith(dirPath + path.sep)) {
                this.files.delete(filePath);
                this.fileMtimes.delete(filePath);
            }
        }
        for (const filePath of [...this.binaryFiles.keys()]) {
            if (filePath === dirPath || filePath.startsWith(dirPath + path.sep)) {
                this.binaryFiles.delete(filePath);
                this.fileMtimes.delete(filePath);
            }
        }
        for (const childPath of [...this.directories]) {
            if (childPath === dirPath || childPath.startsWith(dirPath + path.sep)) {
                this.directories.delete(childPath);
            }
        }
    }

    /**
     * 列出目录中的普通文件名。
     * @param directoryPath 目录绝对路径。
     * @returns 目录下普通文件的名称，不包含目录路径。
     */
    public async listFileNames(directoryPath: string): Promise<string[]> {
        const dirPath = this.normalize(directoryPath);
        return [...this.files.keys(), ...this.binaryFiles.keys()]
            .filter(filePath => path.dirname(filePath) === dirPath)
            .map(filePath => path.basename(filePath));
    }

    /**
     * 列出目录中的子目录名。
     * @param directoryPath 目录绝对路径。
     * @returns 目录下子目录的名称，不包含目录路径。
     */
    public async listDirectoryNames(directoryPath: string): Promise<string[]> {
        const dirPath = this.normalize(directoryPath);
        return [...this.directories]
            .filter(childPath => childPath !== dirPath && path.dirname(childPath) === dirPath)
            .map(childPath => path.basename(childPath));
    }

    /**
     * 删除目录下已经为空的子目录。
     * @param directoryPath 待清理的根目录。
     */
    public async removeEmptySubdirectories(directoryPath: string): Promise<void> {
        const dirPath = this.normalize(directoryPath);
        const children = [...this.directories].filter(
            childPath => childPath !== dirPath && path.dirname(childPath) === dirPath
        );
        for (const childPath of children) {
            await this.removeEmptySubdirectories(childPath);
        }
        const hasFiles = [...this.files.keys()].some(
            filePath => path.dirname(filePath) === dirPath
        );
        if (!hasFiles && this.directories.has(dirPath) && children.length === 0) {
            this.directories.delete(dirPath);
        }
    }

    /**
     * 判断路径是否明确不存在。
     * @param targetPath 待检查的路径。
     * @returns 路径明确不存在时返回 `true`。
     */
    public async pathIsMissing(targetPath: string): Promise<boolean> {
        const normalizedPath = this.normalize(targetPath);
        return !this.files.has(normalizedPath)
            && !this.binaryFiles.has(normalizedPath)
            && !this.directories.has(normalizedPath);
    }
}
