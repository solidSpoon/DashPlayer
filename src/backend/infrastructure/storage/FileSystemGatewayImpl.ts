import fs from 'fs/promises';
import path from 'path';
import jschardet from 'jschardet';
import iconv from 'iconv-lite';
import { injectable } from 'inversify';
import type { PathStatus } from '@/backend/services/gateways/storage/FileSystemGateway';
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';

/** 按完整路径分段判断子路径，排除根本身、父目录和跨盘路径。 */
function isDescendant(root: string, file: string): boolean {
    const relative = path.relative(root, file);
    return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

/**
 * 基于 Node.js 文件系统 API 的文件访问实现。
 */
@injectable()
export default class FileSystemGatewayImpl implements FileSystemGateway {
    /** 只把文件或父目录缺失视为不存在，其他错误保留给调用方处理。 */
    public async stat(target: string): Promise<PathStatus | null> {
        try {
            const stat = await fs.stat(target);
            return {
                kind: stat.isFile() ? 'file' : stat.isDirectory() ? 'directory' : 'other',
                size: stat.size,
                mtimeMs: stat.mtimeMs,
            };
        } catch (error) {
            if (this.isMissingPathError(error)) {
                return null;
            }
            throw error;
        }
    }

    /** 检查路径边界和真实父目录，避免误删同前缀目录或经符号链接指向的外部文件。 */
    public async removeFileWithinDirectory(root: string, file: string): Promise<boolean> {
        if (!isDescendant(root, file)) {
            return false;
        }
        try {
            const [base, parent] = await Promise.all([fs.realpath(root), fs.realpath(path.dirname(file))]);
            const target = path.join(parent, path.basename(file));
            if (!isDescendant(base, target) || !(await fs.lstat(target)).isFile()) {
                return false;
            }
            await fs.unlink(target);
            return true;
        } catch (error) {
            if (this.isMissingPathError(error)) {
                return false;
            }
            throw error;
        }
    }

    /** 读取文件大小和修改时间，缺失时抛错。 */
    public async fileVersion(filePath: string) {
        const stat = await fs.stat(filePath);
        if (!stat.isFile()) {
            throw new Error(`目标路径不是文件：${filePath}`);
        }
        return { size: stat.size, mtimeMs: stat.mtimeMs };
    }

    /** 获取目录修改时间，目标缺失或已变成普通文件时返回空值。 */
    public async directoryMtimeMs(folder: string): Promise<number | null> {
        const stat = await this.stat(folder);
        return stat?.kind === 'directory' ? stat.mtimeMs : null;
    }

    /** 返回同一次目录枚举中的文件和子目录。 */
    public async listEntries(folder: string) {
        const entries = await fs.readdir(folder, { withFileTypes: true });
        return {
            files: entries.filter(entry => entry.isFile()).map(entry => entry.name),
            folders: entries.filter(entry => entry.isDirectory()).map(entry => entry.name),
        };
    }

    /**
     * 确保目录存在。
     * @param directoryPath 目录绝对路径。
     */
    public async ensureDirectory(directoryPath: string): Promise<void> {
        await fs.mkdir(directoryPath, { recursive: true });
    }

    /**
     * 判断普通文件是否存在。
     * @param filePath 待检查的文件绝对路径。
     * @returns 普通文件存在时返回 `true`。
     */
    public async fileExists(filePath: string): Promise<boolean> {
        const stat = await this.stat(filePath);
        if (stat && stat.kind !== 'file') {
            throw new Error(`目标路径不是文件：${filePath}`);
        }
        return stat !== null;
    }

    /**
     * 判断目录是否存在。
     * @param directoryPath 待检查的目录绝对路径。
     * @returns 目录存在时返回 `true`。
     */
    public async directoryExists(directoryPath: string): Promise<boolean> {
        return await this.directoryMtimeMs(directoryPath) !== null;
    }

    /** 返回普通文件的字节数，缺失或类型错误时抛错。 */
    public async getFileSize(filePath: string): Promise<number> {
        return (await this.fileVersion(filePath)).size;
    }

    /**
     * 读取文本文件，并根据文件内容识别常见字符编码。
     * @param filePath 文件绝对路径。
     * @returns 解码后的文件文本。
     */
    public async readTextFile(filePath: string): Promise<string> {
        const buffer = await fs.readFile(filePath);
        const detected = jschardet.detect(buffer);
        const encoding = detected.encoding || 'utf-8';
        return iconv.decode(buffer, encoding);
    }

    /**
     * 直接按 UTF-8 编码读取文本文件，避免对 JSON 等固定编码文件执行统计编码探测。
     * @param filePath 文件绝对路径。
     * @returns UTF-8 解码后的文本内容。
     */
    public async readUtf8File(filePath: string): Promise<string> {
        return fs.readFile(filePath, 'utf8');
    }

    /**
     * 读取文件的原始字节内容。
     * @param filePath 文件绝对路径。
     * @returns 文件的二进制内容。
     */
    public async readBinaryFile(filePath: string): Promise<Buffer> {
        return fs.readFile(filePath);
    }

    /**
     * 读取文件头部指定长度的字节。
     * @param filePath 文件绝对路径。
     * @param length 期望读取的最大字节数。
     * @returns 文件头部字节；文件比 length 短时返回实际内容。
     */
    public async readBinaryFileSlice(filePath: string, length: number): Promise<Buffer> {
        const handle = await fs.open(filePath, 'r');
        try {
            const buffer = Buffer.alloc(length);
            const { bytesRead } = await handle.read(buffer, 0, length, 0);
            return buffer.subarray(0, bytesRead);
        } finally {
            await handle.close();
        }
    }

    /**
     * 计算目录内所有普通文件的总大小。
     * @param directoryPath 目录绝对路径。
     * @returns 文件总大小，单位为字节。
     */
    public async getDirectorySize(directoryPath: string): Promise<number> {
        const entries = await fs.readdir(directoryPath, { withFileTypes: true });
        let totalSize = 0;
        for (const entry of entries) {
            const entryPath = path.join(directoryPath, entry.name);
            if (entry.isDirectory()) {
                totalSize += await this.getDirectorySize(entryPath);
                continue;
            }
            if (entry.isFile()) {
                const stat = await fs.stat(entryPath);
                totalSize += stat.size;
            }
        }
        return totalSize;
    }

    /**
     * 复制普通文件。
     * @param sourcePath 源文件绝对路径。
     * @param targetPath 目标文件绝对路径。
     */
    public async copyFile(sourcePath: string, targetPath: string): Promise<void> {
        await fs.copyFile(sourcePath, targetPath);
    }

    /**
     * 计算目录内所有普通文件的总大小；目录不存在时返回 0。
     *
     * @param directoryPath 目录绝对路径。
     * @returns 文件总大小，单位为字节；目录不存在时返回 0。
     */
    public async getDirectorySizeIfExists(directoryPath: string): Promise<number> {
        try {
            return await this.getDirectorySize(directoryPath);
        } catch (error) {
            if (this.isMissingPathError(error)) {
                return 0;
            }
            throw error;
        }
    }

    /**
     * 写入 UTF-8 文本文件。
     * @param filePath 文件绝对路径。
     * @param content 待写入的文本内容。
     */
    public async writeTextFile(filePath: string, content: string): Promise<void> {
        await fs.writeFile(filePath, content, 'utf8');
    }

    /**
     * 写入二进制文件。
     * @param filePath 文件绝对路径。
     * @param data 待写入的字节内容。
     */
    public async writeBinaryFile(filePath: string, data: Uint8Array): Promise<void> {
        await fs.writeFile(filePath, data);
    }

    /**
     * 移动或重命名文件。
     * @param sourcePath 原文件绝对路径。
     * @param targetPath 目标文件绝对路径。
     */
    public async moveFile(sourcePath: string, targetPath: string): Promise<void> {
        await fs.rename(sourcePath, targetPath);
    }

    /**
     * 删除文件；文件不存在时不报错。
     * @param filePath 待删除的文件绝对路径。
     */
    public async removeFileIfExists(filePath: string): Promise<void> {
        try {
            await fs.unlink(filePath);
        } catch (error) {
            if (!this.isMissingPathError(error)) {
                throw error;
            }
        }
    }

    /**
     * 删除目录及其全部内容；目录不存在时不报错。
     * @param directoryPath 待删除的目录绝对路径。
     */
    public async removeDirectoryIfExists(directoryPath: string): Promise<void> {
        await fs.rm(directoryPath, { recursive: true, force: true });
    }

    /**
     * 列出目录中的普通文件名。
     * @param directoryPath 目录绝对路径。
     * @returns 目录下普通文件的名称，不包含目录路径。
     */
    public async listFileNames(directoryPath: string): Promise<string[]> {
        const entries = await fs.readdir(directoryPath, { withFileTypes: true });
        return entries
            .filter((entry) => entry.isFile())
            .map((entry) => entry.name);
    }

    /**
     * 列出目录中的子目录名。
     * @param directoryPath 目录绝对路径。
     * @returns 目录下子目录的名称，不包含目录路径。
     */
    public async listDirectoryNames(directoryPath: string): Promise<string[]> {
        const entries = await fs.readdir(directoryPath, { withFileTypes: true });
        return entries
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name);
    }

    /**
     * 删除目录下已经为空的子目录。
     *
     * @param directoryPath 待清理的根目录。
     */
    public async removeEmptySubdirectories(directoryPath: string): Promise<void> {
        const directoryNames = await this.listDirectoryNames(directoryPath);
        for (const directoryName of directoryNames) {
            const childPath = path.join(directoryPath, directoryName);
            await this.removeEmptySubdirectories(childPath);
            const childEntries = await fs.readdir(childPath);
            if (childEntries.length === 0) {
                await fs.rmdir(childPath);
            }
        }
    }

    /**
     * 判断路径是否明确不存在。
     * @param targetPath 待检查的路径。
     * @returns 路径明确不存在时返回 `true`。
     */
    public async pathIsMissing(targetPath: string): Promise<boolean> {
        return await this.stat(targetPath) === null;
    }

    /**
     * 从未知异常中读取 Node.js 错误码。
     * @param error 文件系统抛出的未知异常。
     * @returns Node.js 错误码；不存在时返回 `undefined`。
     */
    private readErrorCode(error: unknown): string | undefined {
        if (error instanceof Error && 'code' in error) {
            return (error as NodeJS.ErrnoException).code;
        }
        return undefined;
    }

    /**
     * 判断文件系统错误是否表示路径不存在。
     * @param error 文件系统抛出的未知异常。
     * @returns 仅在路径不存在或上级路径不是目录时返回 `true`。
     */
    private isMissingPathError(error: unknown): boolean {
        const code = this.readErrorCode(error);
        return code === 'ENOENT' || code === 'ENOTDIR';
    }
}
