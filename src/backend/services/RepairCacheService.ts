import path from 'path';
import { inject, injectable } from 'inversify';

import type {
    RepairCacheClearResult,
    RepairCacheSummary,
    RepairRecipe,
} from '@/common/contracts/playback-repair';
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import TYPES from '@/backend/ioc/types';
import { getMainLogger } from '@/backend/infrastructure/logger';
import {
    getRepairCacheCandidateOutputs,
    getRepairCacheMetadataPath,
    getRepairCachePaths,
    getRepairCacheSubtitlePath,
    isManagedRepairCachePath,
    isRepairMediaFileName,
    isRepairMetadataFileName,
    isRepairTempFileName,
    type RepairCachePaths,
} from '@/backend/services/repair-cache-paths';

/**
 * 修复版伴生元数据（与 `.mp4`/`.m4a` 同键存放于 `<key>.meta.json`）。
 */
export interface RepairCacheMetadata {
    /** 源媒体绝对路径。 */
    sourcePath: string;
    /** 生成该修复版使用的配方。 */
    recipe?: RepairRecipe;
    /** 生成时间戳（毫秒）。 */
    createdAt: number;
}

/**
 * 扫描受管目录得到的单条修复版条目。
 */
export interface RepairCacheEntry {
    /** 稳定缓存键（不含扩展名）。 */
    key: string;
    /** 修复版媒体文件绝对路径。 */
    outputPath: string;
    /** 伴生提取字幕路径（无论是否存在）。 */
    subtitlePath: string;
    /** 伴生元数据路径（无论是否存在）。 */
    metadataPath: string;
    /** 磁盘总占用字节数（媒体 + 字幕）。 */
    sizeBytes: number;
    /** 产物最后修改时间戳（毫秒）。 */
    updatedAt: number;
    /** 解析出的伴生元数据（历史产物可能缺失）。 */
    metadata?: RepairCacheMetadata;
}

/**
 * 播放修复受管缓存服务契约。
 *
 * 统一管理媒体库 `repair_cache/` 目录中的转换产物与提取字幕：
 * 既隔离外部只读盘/网盘同步目录，也支持存储设置统计占用与一键清理。
 */
export default interface RepairCacheService {
    /**
     * 获取当前受管缓存目录绝对路径（不存在时由存储提供器确保创建）。
     */
    getCacheDirectory(): Promise<string>;

    /**
     * 解析指定源媒体对应的缓存产物、临时文件与提取字幕路径。
     *
     * @param sourcePath 源媒体绝对路径。
     * @param isAudio 是否按纯音频（`.m4a`）落盘。
     * @returns 受管缓存路径集合。
     */
    resolvePaths(sourcePath: string, isAudio: boolean): Promise<RepairCachePaths>;

    /**
     * 查找源媒体对应的有效缓存产物（存在、非空且不早于源文件修改时间）。
     *
     * 当媒体库根目录暂不可用时返回 `null`，避免阻塞普通播放启动。
     *
     * @param sourcePath 源媒体绝对路径。
     * @returns 命中的缓存产物路径；不存在或已过期时返回 `null`。
     */
    findFreshOutput(sourcePath: string): Promise<string | null>;

    /**
     * 查找源媒体在修复过程中从容器内提取出的可用字幕缓存。
     *
     * @param sourcePath 源媒体绝对路径。
     * @returns 存在且非空时返回 `.srt` 路径，否则返回 `null`。
     */
    findExtractedSubtitle(sourcePath: string): Promise<string | null>;

    /**
     * 判断给定路径是否严格位于受管缓存目录内。
     *
     * @param targetPath 待检验绝对路径。
     * @returns 位于缓存目录内时返回 `true`。
     */
    isCachePath(targetPath: string): Promise<boolean>;

    /**
     * 统计当前播放修复缓存的文件数量与总占用字节数。
     *
     * @returns 缓存占用摘要；目录尚未创建时返回全零。
     */
    getSummary(): Promise<RepairCacheSummary>;

    /**
     * 清理播放修复缓存（跳过正在写入中的受保护路径）。
     *
     * @param protectedPaths 不允许删除的绝对路径集合（含产物、临时文件、字幕与元数据路径）。
     * @returns 本次删除文件数量与释放字节数。
     */
    clearCache(protectedPaths?: ReadonlySet<string>): Promise<RepairCacheClearResult>;

    /**
     * 写入指定源媒体的修复版伴生元数据，记录源路径与配方以便独立展示总账。
     *
     * @param sourcePath 源媒体绝对路径。
     * @param metadata 元数据对象。
     */
    writeMetadata(sourcePath: string, metadata: RepairCacheMetadata): Promise<void>;

    /**
     * 扫描受管目录，列出所有已完成的修复版条目（含占用大小、修改时间及伴生元数据）。
     *
     * @returns 按最近更新时间倒序排列的条目列表。
     */
    listEntries(): Promise<RepairCacheEntry[]>;
}

/**
 * 播放修复受管缓存服务的默认实现。
 */
@injectable()
export class RepairCacheServiceImpl implements RepairCacheService {
    private readonly logger = getMainLogger('RepairCacheService');

    /**
     * 创建受管缓存服务。
     *
     * @param storageDirectoryProvider 媒体库目录提供器。
     * @param fileSystemGateway 文件系统网关。
     */
    constructor(
        @inject(TYPES.StorageDirectoryProvider) private readonly storageDirectoryProvider: StorageDirectoryProvider,
        @inject(TYPES.FileSystemGateway) private readonly fileSystemGateway: FileSystemGateway,
    ) {}

    /** @inheritdoc */
    public async getCacheDirectory(): Promise<string> {
        return this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.REPAIR_CACHE);
    }

    /** @inheritdoc */
    public async resolvePaths(sourcePath: string, isAudio: boolean): Promise<RepairCachePaths> {
        const cacheDir = await this.getCacheDirectory();
        return getRepairCachePaths(cacheDir, sourcePath, isAudio);
    }

    /** @inheritdoc */
    public async findFreshOutput(sourcePath: string): Promise<string | null> {
        const cacheDir = await this.tryResolveExistingCacheDir();
        if (!cacheDir) {
            return null;
        }
        if (!await this.fileSystemGateway.fileExists(sourcePath)) {
            return null;
        }
        const sourceMtimeMs = await this.fileSystemGateway.getFileMtimeMs(sourcePath);
        const candidates = getRepairCacheCandidateOutputs(cacheDir, sourcePath);
        for (const candidate of candidates) {
            if (!await this.fileSystemGateway.fileExists(candidate)) {
                continue;
            }
            const size = await this.fileSystemGateway.getFileSize(candidate);
            if (size <= 0) {
                continue;
            }
            const outputMtimeMs = await this.fileSystemGateway.getFileMtimeMs(candidate);
            if (sourceMtimeMs <= outputMtimeMs) {
                return candidate;
            }
        }
        return null;
    }

    /** @inheritdoc */
    public async findExtractedSubtitle(sourcePath: string): Promise<string | null> {
        const cacheDir = await this.tryResolveExistingCacheDir();
        if (!cacheDir) {
            return null;
        }
        const subtitlePath = getRepairCacheSubtitlePath(cacheDir, sourcePath);
        if (!await this.fileSystemGateway.fileExists(subtitlePath)) {
            return null;
        }
        return await this.fileSystemGateway.getFileSize(subtitlePath) > 0 ? subtitlePath : null;
    }

    /** @inheritdoc */
    public async isCachePath(targetPath: string): Promise<boolean> {
        const cacheDir = await this.getCacheDirectory();
        return isManagedRepairCachePath(cacheDir, targetPath);
    }

    /** @inheritdoc */
    public async getSummary(): Promise<RepairCacheSummary> {
        const cacheDir = await this.tryResolveExistingCacheDir();
        if (!cacheDir) {
            return { fileCount: 0, totalBytes: 0 };
        }
        const entries = await this.fileSystemGateway.listFileNames(cacheDir);
        let fileCount = 0;
        let totalBytes = 0;
        for (const entry of entries) {
            if (isRepairTempFileName(entry) || isRepairMetadataFileName(entry)) {
                continue;
            }
            const fullPath = path.join(cacheDir, entry);
            totalBytes += await this.fileSystemGateway.getFileSize(fullPath);
            fileCount += 1;
        }
        return { fileCount, totalBytes };
    }

    /** @inheritdoc */
    public async clearCache(protectedPaths?: ReadonlySet<string>): Promise<RepairCacheClearResult> {
        const cacheDir = await this.tryResolveExistingCacheDir();
        if (!cacheDir) {
            return { deletedCount: 0, freedBytes: 0 };
        }
        const normalizedProtected = new Set(
            [...(protectedPaths ?? [])].map((item) => path.resolve(item)),
        );
        const entries = await this.fileSystemGateway.listFileNames(cacheDir);
        let deletedCount = 0;
        let freedBytes = 0;
        for (const entry of entries) {
            const fullPath = path.join(cacheDir, entry);
            if (normalizedProtected.has(path.resolve(fullPath))) {
                continue;
            }
            const size = await this.fileSystemGateway.getFileSize(fullPath);
            await this.fileSystemGateway.removeFileIfExists(fullPath);
            if (!isRepairTempFileName(entry) && !isRepairMetadataFileName(entry)) {
                deletedCount += 1;
                freedBytes += size;
            }
        }
        this.logger.info('清理播放修复缓存', { deletedCount, freedBytes });
        return { deletedCount, freedBytes };
    }

    /** @inheritdoc */
    public async writeMetadata(sourcePath: string, metadata: RepairCacheMetadata): Promise<void> {
        const cacheDir = await this.getCacheDirectory();
        const metadataPath = getRepairCacheMetadataPath(cacheDir, sourcePath);
        await this.fileSystemGateway.writeTextFile(metadataPath, JSON.stringify(metadata));
    }

    /** @inheritdoc */
    public async listEntries(): Promise<RepairCacheEntry[]> {
        const cacheDir = await this.tryResolveExistingCacheDir();
        if (!cacheDir) {
            return [];
        }
        const fileNames = await this.fileSystemGateway.listFileNames(cacheDir);
        const result: RepairCacheEntry[] = [];
        for (const fileName of fileNames) {
            if (!isRepairMediaFileName(fileName)) {
                continue;
            }
            const outputPath = path.join(cacheDir, fileName);
            const mediaSize = await this.fileSystemGateway.getFileSize(outputPath);
            if (mediaSize <= 0) {
                continue;
            }
            const key = path.basename(fileName, path.extname(fileName));
            const subtitlePath = path.join(cacheDir, `${key}.srt`);
            const metadataPath = path.join(cacheDir, `${key}.meta.json`);
            const subtitleSize = await this.fileSystemGateway.fileExists(subtitlePath)
                ? await this.fileSystemGateway.getFileSize(subtitlePath)
                : 0;
            const updatedAt = await this.fileSystemGateway.getFileMtimeMs(outputPath);
            const metadata = await this.readMetadataIfExists(metadataPath);
            result.push({
                key,
                outputPath,
                subtitlePath,
                metadataPath,
                sizeBytes: mediaSize + subtitleSize,
                updatedAt,
                metadata,
            });
        }
        result.sort((a, b) => b.updatedAt - a.updatedAt);
        return result;
    }

    /**
     * 若元数据文件存在且格式合法则解析返回；解析失败仅记日志不阻塞列表展示。
     */
    private async readMetadataIfExists(metadataPath: string): Promise<RepairCacheMetadata | undefined> {
        if (!await this.fileSystemGateway.fileExists(metadataPath)) {
            return undefined;
        }
        try {
            const raw = await this.fileSystemGateway.readUtf8File(metadataPath);
            const parsed = JSON.parse(raw) as Partial<RepairCacheMetadata>;
            if (typeof parsed.sourcePath !== 'string' || !parsed.sourcePath) {
                return undefined;
            }
            return {
                sourcePath: parsed.sourcePath,
                recipe: parsed.recipe,
                createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : 0,
            };
        } catch (error) {
            this.logger.warn('读取修复版元数据失败，将按无元数据回退', {
                metadataPath,
                error: error instanceof Error ? error.message : String(error),
            });
            return undefined;
        }
    }

    /**
     * 尝试解析已存在的缓存目录；若尚未创建则返回 `null`。
     */
    private async tryResolveExistingCacheDir(): Promise<string | null> {
        try {
            const cacheDir = await this.getCacheDirectory();
            if (!await this.fileSystemGateway.directoryExists(cacheDir)) {
                return null;
            }
            return cacheDir;
        } catch (error) {
            this.logger.debug('解析播放修复缓存目录失败，按空缓存处理', {
                error: error instanceof Error ? error.message : String(error),
            });
            return null;
        }
    }
}
