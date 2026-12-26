import path from 'path';
import { getMainLogger } from '@/backend/infrastructure/logger';

import type WatchHistoryRepository from '@/backend/services/repositories/WatchHistoryRepository';
import { WatchHistoryProjectType, type WatchHistoryRecord, type WatchHistoryInsert } from '@/backend/services/repositories/WatchHistoryRepository';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { ObjUtil } from '@/backend/utils/ObjUtil';
import MediaUtil from '@/common/utils/MediaUtil';
import TimeUtil from '@/common/utils/TimeUtil';
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';

/** 只隔离路径不可用和设备离线错误，资源耗尽、配置和数据库错误仍须上报。 */
const unavailableCodes = new Set([
    'EACCES', 'EPERM', 'ENOENT', 'ENOTDIR', 'ELOOP', 'EIO', 'ENODEV', 'ENXIO', 'ESTALE',
    'ETIMEDOUT', 'ENETDOWN', 'ENETUNREACH', 'EHOSTDOWN', 'EHOSTUNREACH', 'ENOTCONN',
    'ECONNRESET', 'ECONNREFUSED', 'ENOLINK',
]);

/**
 * 负责扫描媒体文件并维护观看历史数据库记录。
 *
 * 该类只处理“磁盘文件与数据库记录如何同步”，不负责展示数据构建或 IPC 编排。
 */
export default class WatchHistoryLibrary {
    private readonly logger = getMainLogger('WatchHistoryLibrary');

    /** 仅缓存成功枚举过的目录。访问失败后，即使修改时间不变也要重新扫描。 */
    private readonly indexedFolders = new Map<string, number>();
    private readonly scans = new Map<string, Promise<string[]>>();

    /** 仅供历史刷新使用。单个来源暂不可读时记下原因，主动导入仍直接报告错误。 */
    private async readSource<T>(source: string, read: () => Promise<T>): Promise<T | null> {
        try {
            return await read();
        } catch (error) {
            if (!error || typeof error !== 'object' || !('code' in error)
                || typeof error.code !== 'string' || !unavailableCodes.has(error.code)) {
                throw error;
            }
            this.logger.warn('观看历史来源暂时不可访问', { source, code: error.code, error });
            return null;
        }
    }

    /**
     * 创建媒体库同步器。
     *
     * @param watchHistoryRepository 观看历史仓储。
     * @param storageDirectoryProvider 应用存储目录提供器。
     * @param fileSystemGateway 文件系统访问入口。
     */
    public constructor(
        private readonly watchHistoryRepository: WatchHistoryRepository,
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
        const ids: string[] = [];
        for (const filePath of filePaths) {
            const status = await this.fileSystemGateway.stat(filePath);
            if (status?.kind === 'directory') {
                const names = await this.listFolder(filePath);
                ids.push(...await this.indexFolder(filePath, names, status.mtimeMs));
                continue;
            }
            if (status?.kind !== 'file' || !MediaUtil.isMedia(filePath)) {
                continue;
            }
            const folder = path.dirname(filePath);
            const name = path.basename(filePath);
            const type = WatchHistoryProjectType.FILE;
            const records = await this.watchHistoryRepository.findByBasePathFileNameType(folder, name, type);
            ids.push(...this.indexFiles(folder, [name], type, records));
        }

        this.watchHistoryRepository.touch(ids, TimeUtil.timeUtc());
        return ids;
    }

    /** 同一目录的并发请求共用一次实际枚举，失败后不保留旧请求。 */
    private async listFolder(folder: string): Promise<string[]> {
        const pending = this.scans.get(folder);
        if (pending) {
            return pending;
        }
        const scan = this.fileSystemGateway.listFileNames(folder);
        this.scans.set(folder, scan);
        try {
            return await scan;
        } finally {
            this.scans.delete(folder);
        }
    }

    /** 首页只扫描变更的目录，进入目录时强制刷新。目录不可读时隐藏该目录的记录。 */
    public async refreshFolder(folder: string, onlyChanged = false): Promise<void> {
        const modified = await this.readSource(folder, () => this.fileSystemGateway.directoryMtimeMs(folder));
        if (onlyChanged && modified !== null && modified === this.indexedFolders.get(folder)) {
            return;
        }
        const names = modified === null ? null : await this.readSource(folder, () => this.listFolder(folder));
        if (names === null || modified === null) {
            this.indexedFolders.delete(folder);
            this.watchHistoryRepository.hideFolder(folder);
            return;
        }
        await this.indexFolder(folder, names, modified);
    }

    /** 仅在目录扫描和索引写入都成功后记录修改时间，返回当前媒体标识。 */
    private async indexFolder(folder: string, names: string[], modified: number): Promise<string[]> {
        const records = await this.watchHistoryRepository.listByBasePathAndProjectTypeOrderedByFileName(
            folder, WatchHistoryProjectType.DIRECTORY,
        );
        const ids = this.indexFiles(folder, names, WatchHistoryProjectType.DIRECTORY, records);
        this.indexedFolders.set(folder, modified);
        return ids;
    }

    /** 将一次目录快照与已有索引比对，返回当前媒体的记录标识，保留历史记录原有标识。 */
    private indexFiles(folder: string, names: string[], type: WatchHistoryProjectType, records: WatchHistoryRecord[]): string[] {
        const existing = new Map(records.map(record => [record.file_name, record]));
        const present = new Set(names.filter(name => MediaUtil.isMedia(name)));
        const added: WatchHistoryInsert[] = [];
        const ids: string[] = [];
        for (const name of present) {
            const record = existing.get(name);
            if (record) {
                ids.push(record.id);
            } else {
                const id = this.mapId(folder, name, type);
                added.push({ id, base_path: folder, file_name: name, project_type: type, current_position: 0 });
                ids.push(id);
            }
        }
        this.watchHistoryRepository.reconcile(added,
            records.filter(r => !r.missing && !present.has(r.file_name)).map(r => r.id),
            records.filter(r => r.missing && present.has(r.file_name)).map(r => r.id),
        );
        return ids;
    }

    /** 分别刷新应用视频库、已登记目录和独立文件，单个来源不可用不影响其他来源。 */
    public async sync(): Promise<void> {
        const root = this.storageDirectoryProvider.resolveDirectory(StorageDirectoryTarget.VIDEOS);
        const entries = await this.readSource(root, async () => {
            await this.fileSystemGateway.ensureDirectory(root);
            return this.fileSystemGateway.listEntries(root);
        });
        const { files, folders } = this.watchHistoryRepository.sources();
        const paths = new Set(folders);
        const rootFiles = files.filter(record => record.base_path === root);
        if (entries) {
            this.indexFiles(root, entries.files, WatchHistoryProjectType.FILE, rootFiles);
            for (const name of entries.folders) {
                paths.add(path.join(root, name));
            }
        } else {
            this.watchHistoryRepository.reconcile([], rootFiles.filter(r => !r.missing).map(r => r.id), []);
        }
        for (const folder of this.indexedFolders.keys()) {
            if (!paths.has(folder)) {
                this.indexedFolders.delete(folder);
            }
        }
        for (const folder of paths) {
            await this.refreshFolder(folder, true);
        }

        const missing: string[] = [];
        const restored: string[] = [];
        for (const record of files) {
            if (record.base_path === root) {
                continue;
            }
            const file = path.join(record.base_path, record.file_name);
            const status = await this.readSource(file, () => this.fileSystemGateway.stat(file));
            const available = status?.kind === 'file';
            if (record.missing === available) {
                (available ? restored : missing).push(record.id);
            }
        }
        this.watchHistoryRepository.reconcile([], missing, restored);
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
}
