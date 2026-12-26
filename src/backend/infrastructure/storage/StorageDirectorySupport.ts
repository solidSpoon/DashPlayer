import path from 'path';
import fs from 'fs/promises';
import { app } from 'electron';
import { getEnvironmentSuffix } from '@/backend/utils/runtimeEnv';
import StrUtil from '@/common/utils/str-util';
import type { StorageStatusVO } from '@/common/types/vo/StorageStatusVO';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';

const DEFAULT_STORAGE_FOLDER_NAME = 'DashPlayer';
const DEFAULT_COLLECTION = 'default';

/**
 * 解析外部存储根目录。
 * @param configuredPath 用户保存的原始路径。
 * @returns 带环境后缀的最终根目录。
 */
export function resolveStorageRootPath(configuredPath?: string | null): string {
    let rawPath = configuredPath;
    if (StrUtil.isBlank(rawPath)) {
        rawPath = path.join(app.getPath('documents'), DEFAULT_STORAGE_FOLDER_NAME);
    }

    const dirName = path.basename(rawPath);
    const parentDir = path.dirname(rawPath);
    const baseName = dirName.endsWith('-dev')
        ? dirName.slice(0, -4)
        : dirName;
    const finalName = `${baseName}${getEnvironmentSuffix()}`;

    if (finalName !== dirName) {
        return path.join(parentDir, finalName);
    }

    return rawPath;
}

/**
 * 获取外部存储根目录状态。
 * @param configuredPath 用户保存的原始路径。
 * @returns 可供前端展示的状态信息。
 */
export async function getStorageRootStatus(configuredPath?: string): Promise<StorageStatusVO> {
    const resolvedPath = resolveStorageRootPath(configuredPath);
    const status: StorageStatusVO = {
        configuredPath: configuredPath ?? '',
        resolvedPath,
        exists: false,
        isDirectory: false,
        readable: false,
        writable: false,
        available: false,
        code: 'missing',
        message: `当前存储目录暂时无法访问：${resolvedPath}`,
    };
    let checkPath = path.resolve(resolvedPath);
    try {
        const stat = await fs.stat(checkPath);
        status.exists = true;
        status.isDirectory = stat.isDirectory();
        if (!status.isDirectory) {
            status.code = 'not_directory';
            return status;
        }
    } catch (error) {
        if (readFsErrorCode(error) !== 'ENOENT') {
            status.code = readFsErrorCode(error) === 'ENOTDIR' ? 'not_directory' : 'not_readable';
            return status;
        }
        // 设置页允许指定尚未创建的目录，此时检查最近的现有父目录。
        checkPath = await findExistingAncestor(path.dirname(checkPath));
    }
    try {
        await fs.access(checkPath, fs.constants.R_OK);
        status.readable = true;
        await fs.access(checkPath, fs.constants.W_OK);
        status.writable = true;
    } catch {
        status.code = status.readable ? 'not_writable' : 'not_readable';
        return status;
    }
    status.available = true;
    status.code = 'ok';
    status.message = `当前存储目录可用：${resolvedPath}`;
    return status;
}

/**
 * 从未知异常中读取 Node.js 错误码。
 * @param error 文件系统抛出的未知异常。
 * @returns Node.js 错误码；不存在时返回 `undefined`。
 */
function readFsErrorCode(error: unknown): string | undefined {
    return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
        ? error.code
        : undefined;
}

/**
 * 递归查找最近的已存在路径。
 * @param candidatePath 当前候选路径。
 * @returns 最近的已存在路径；若遇到非缺失错误则返回当前路径。
 */
async function findExistingAncestor(candidatePath: string): Promise<string> {
    try {
        await fs.stat(candidatePath);
        return candidatePath;
    } catch (error: unknown) {
        const errorCode = readFsErrorCode(error);
        if (errorCode !== 'ENOENT') {
            return candidatePath;
        }
    }

    const parentPath = path.dirname(candidatePath);
    if (parentPath === candidatePath) {
        return candidatePath;
    }
    return findExistingAncestor(parentPath);
}

/**
 * 解析指定目标目录。
 * @param rootPath 已确认的外部存储根目录。
 * @param target 目录目标。
 * @returns 对应目标目录。
 */
export function resolveStorageDirectory(rootPath: string, target: StorageDirectoryTarget): string {
    switch (target) {
        case StorageDirectoryTarget.LIBRARY_ROOT:
            return rootPath;
        case StorageDirectoryTarget.FAVORITE_CLIPS:
            return path.join(rootPath, 'favorite_clips');
        case StorageDirectoryTarget.FAVORITE_CLIPS_COLLECTION:
            return path.join(rootPath, 'favorite_clips', DEFAULT_COLLECTION);
        case StorageDirectoryTarget.WORD_VIDEO:
            return path.join(rootPath, 'favorite_clips', 'word_video');
        case StorageDirectoryTarget.VIDEOS:
            return path.join(rootPath, 'videos');
        case StorageDirectoryTarget.TEMP:
            return path.join(rootPath, 'temp');
        case StorageDirectoryTarget.TEMP_OSS:
            return path.join(rootPath, 'temp_oss');
        case StorageDirectoryTarget.MODELS:
            return path.join(rootPath, 'models');
        case StorageDirectoryTarget.RUNTIMES:
            return path.join(rootPath, 'runtimes');
        case StorageDirectoryTarget.DOWNLOAD_WORKSPACE:
            return path.join(rootPath, 'download_workspace');
        case StorageDirectoryTarget.LEARNING_WORKSPACE:
            return path.join(rootPath, 'learning_workspace');
        case StorageDirectoryTarget.DUBBING:
            return path.join(rootPath, 'dubbing');
        case StorageDirectoryTarget.REPAIR_CACHE:
            return path.join(rootPath, 'repair_cache');
        default:
            throw new Error(`未知的外部目录目标：${target satisfies never}`);
    }
}
