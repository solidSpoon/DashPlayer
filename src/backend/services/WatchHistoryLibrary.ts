import path from 'path';

import type WatchHistoryRepository from '@/backend/services/repositories/WatchHistoryRepository';
import { WatchHistoryProjectType } from '@/backend/services/repositories/WatchHistoryRepository';
import type WatchHistoryExtRepository from '@/backend/services/repositories/WatchHistoryExtRepository';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { ObjUtil } from '@/backend/utils/ObjUtil';
import MediaUtil from '@/common/utils/MediaUtil';
import TimeUtil from '@/common/utils/TimeUtil';
import {
    getHtml5VariantPath,
    isHtml5VariantFileName,
    isSourceForHtml5Variant,
} from '@/backend/services/watch-history-file-rules';
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';

/**
 * 负责扫描媒体文件并维护观看历史数据库记录。
 *
 * 该类只处理“磁盘文件与数据库记录如何同步”，不负责展示数据构建或 IPC 编排。
 */
export default class WatchHistoryLibrary {
    /**
     * 创建媒体库同步器。
     *
     * @param watchHistoryRepository 观看历史仓储。
     * @param watchHistoryExtRepository 观看历史扩展信息仓储。
     * @param storageDirectoryProvider 存储目录与访问权限提供器。
     * @param fileSystemGateway 文件系统访问入口。
     */
    public constructor(
        private readonly watchHistoryRepository: WatchHistoryRepository,
        private readonly watchHistoryExtRepository: WatchHistoryExtRepository,
        private readonly storageDirectoryProvider: StorageDirectoryProvider,
        private readonly fileSystemGateway: FileSystemGateway,
    ) {
    }

    /**
     * 将用户选择的文件或目录加入观看历史。
     *
     * @param filePaths 文件或目录路径列表。
     * @returns 新建或已存在的观看记录 ID。
     */
    public async create(filePaths: string[]): Promise<string[]> {
        const existingPaths: string[] = [];
        for (const filePath of filePaths) {
            await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(filePath);
            if (!await this.fileSystemGateway.pathIsMissing(filePath)) {
                existingPaths.push(filePath);
            }
        }

        const ids: string[] = [];
        for (const filePath of existingPaths) {
            if (await this.fileSystemGateway.directoryExists(filePath)) {
                ids.push(...await this.scanFolder(filePath));
                continue;
            }
            if (MediaUtil.isMedia(filePath) && await this.fileSystemGateway.fileExists(filePath)) {
                ids.push(...await this.ensureRecord(await this.preferHtml5VideoPath(filePath)));
            }
        }

        for (const id of ids) {
            await this.watchHistoryRepository.updateById(id, {
                updated_at: TimeUtil.timeUtc(),
            });
        }
        return ids;
    }

    /**
     * 扫描文件夹并补建其中的视频观看记录。
     *
     * @param folder 待扫描的文件夹。
     * @returns 新建或已存在的观看记录 ID。
     */
    public async scanFolder(folder: string): Promise<string[]> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(folder);
        if (!await this.fileSystemGateway.directoryExists(folder)) {
            return [];
        }

        const videoPaths = (await this.fileSystemGateway.listFileNames(folder))
            .filter((fileName) => MediaUtil.isMedia(fileName))
            .map((fileName) => path.join(folder, fileName));

        const ids: string[] = [];
        for (const videoPath of videoPaths) {
            ids.push(...await this.ensureRecord(videoPath, WatchHistoryProjectType.DIRECTORY));
        }
        return ids;
    }

    /**
     * 确保指定视频存在对应的观看记录。
     *
     * @param videoPath 视频文件路径。
     * @param projectType 独立文件或目录内文件。
     * @returns 新建或已存在的观看记录 ID。
     */
    public async ensureRecord(
        videoPath: string,
        projectType: WatchHistoryProjectType = WatchHistoryProjectType.FILE,
    ): Promise<string[]> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(videoPath);
        if (!await this.fileSystemGateway.fileExists(videoPath)) {
            return [];
        }

        const folder = path.dirname(videoPath);
        const fileName = path.basename(videoPath);
        const records = await this.watchHistoryRepository.findByBasePathFileNameType(
            folder,
            fileName,
            projectType,
        );
        if (records.length > 0) {
            return records.map((record) => record.id);
        }

        const record = await this.watchHistoryRepository.insert({
            id: this.mapId(folder, fileName, projectType),
            base_path: folder,
            file_name: fileName,
            project_type: projectType,
            current_position: 0,
        });
        return [record.id];
    }

    /**
     * 扫描视频库根目录和一级子目录，补建缺失的观看记录。
     */
    public async sync(): Promise<void> {
        const libraryPath = await this.storageDirectoryProvider.provideDirectory(
            StorageDirectoryTarget.VIDEOS,
        );
        if (!await this.fileSystemGateway.directoryExists(libraryPath)) {
            return;
        }

        const fileNames = await this.fileSystemGateway.listFileNames(libraryPath);
        const videoPaths = fileNames
            .filter((fileName) => MediaUtil.isMedia(fileName))
            .map((fileName) => path.join(libraryPath, fileName));
        for (const videoPath of videoPaths) {
            await this.ensureRecord(videoPath);
        }

        const folders = (await this.fileSystemGateway.listDirectoryNames(libraryPath))
            .map((directoryName) => path.join(libraryPath, directoryName));
        for (const folder of folders) {
            await this.scanFolder(folder);
        }
    }

    /**
     * 删除源文件已经明确不存在的观看记录。
     *
     * 权限不足等无法确认文件状态的情况不会删除记录。
     */
    public async cleanDeletedRecords(): Promise<void> {
        const files = await this.watchHistoryRepository.listDistinctBasePathFileName();
        const deletedFiles: typeof files = [];
        for (const file of files) {
            if (await this.fileSystemGateway.pathIsMissing(path.join(file.base_path, file.file_name))) {
                deletedFiles.push(file);
            }
        }

        for (const { base_path, file_name } of deletedFiles) {
            const records = await this.watchHistoryRepository.findByBasePathFileName(
                base_path,
                file_name,
            );
            for (const record of records) {
                await this.watchHistoryExtRepository.deleteByWatchHistoryId(record.id);
            }
            await this.watchHistoryRepository.deleteByBasePathFileName(base_path, file_name);
        }
    }

    /**
     * 为观看记录生成稳定 ID。
     *
     * @param folder 视频所在目录。
     * @param fileName 视频文件名。
     * @param projectType 记录类型。
     * @returns 基于路径和类型生成的哈希 ID。
     */
    private mapId(folder: string, fileName: string, projectType: WatchHistoryProjectType): string {
        return ObjUtil.hash(`${folder}-${fileName}-${projectType}`);
    }

    /**
     * 判断 HTML5 修复产物相对于源文件是否仍然有效（未过期）。
     *
     * 仅当产物存在，且源文件不存在或修改时间不晚于产物时返回 `true`。
     * 当用户用新生成的同名文件覆盖了旧源文件时，源文件 mtime 晚于旧产物，
     * 此时旧产物失效，应重新选用新的源文件。
     *
     * @param sourcePath 源媒体文件路径。
     * @param html5Path HTML5 变体文件路径。
     * @returns 产物可用且未过期时返回 `true`。
     */
    public async isHtml5VariantFresh(sourcePath: string, html5Path: string): Promise<boolean> {
        if (!await this.fileSystemGateway.fileExists(html5Path)) {
            return false;
        }
        if (!await this.fileSystemGateway.fileExists(sourcePath)) {
            return true;
        }
        const [sourceMtimeMs, variantMtimeMs] = await Promise.all([
            this.fileSystemGateway.getFileMtimeMs(sourcePath),
            this.fileSystemGateway.getFileMtimeMs(html5Path),
        ]);
        return sourceMtimeMs <= variantMtimeMs;
    }

    /**
     * 查找比指定 HTML5 修复产物更新的同组源媒体文件。
     *
     * @param html5Path HTML5 修复产物绝对路径。
     * @returns 存在修改时间晚于该产物的同组源文件时返回最新源文件路径，否则返回 `null`。
     */
    public async findFresherSourcePath(html5Path: string): Promise<string | null> {
        const variantFileName = path.basename(html5Path);
        if (!isHtml5VariantFileName(variantFileName)) {
            return null;
        }
        if (!await this.fileSystemGateway.fileExists(html5Path)) {
            return null;
        }

        const dirPath = path.dirname(html5Path);
        const [variantMtimeMs, fileNames] = await Promise.all([
            this.fileSystemGateway.getFileMtimeMs(html5Path),
            this.fileSystemGateway.listFileNames(dirPath),
        ]);

        let freshestPath: string | null = null;
        let freshestMtimeMs = variantMtimeMs;
        for (const candidateName of fileNames) {
            if (!isSourceForHtml5Variant(candidateName, variantFileName)) {
                continue;
            }
            const candidatePath = path.join(dirPath, candidateName);
            const candidateMtimeMs = await this.fileSystemGateway.getFileMtimeMs(candidatePath);
            if (candidateMtimeMs > freshestMtimeMs) {
                freshestMtimeMs = candidateMtimeMs;
                freshestPath = candidatePath;
            }
        }
        return freshestPath;
    }

    /**
     * 优先选择视频已生成的未过期 HTML5 变体。
     *
     * 若传入源文件：仅当对应的 HTML5 变体存在且修改时间不早于源文件时返回变体路径；
     * 若传入变体自身：若同目录存在比它更新的源文件，则回退到该源文件。
     *
     * @param filePath 原始视频或 HTML5 变体路径。
     * @returns 实际应使用的媒体路径。
     */
    public async preferHtml5VideoPath(filePath: string): Promise<string> {
        if (isHtml5VariantFileName(path.basename(filePath))) {
            return await this.findFresherSourcePath(filePath) ?? filePath;
        }
        const html5Path = getHtml5VariantPath(filePath);
        return await this.isHtml5VariantFresh(filePath, html5Path) ? html5Path : filePath;
    }
}
