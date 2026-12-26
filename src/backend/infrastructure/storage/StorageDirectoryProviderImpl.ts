import { inject, injectable } from 'inversify';
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import type { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import type { SettingsStore } from '@/backend/services/gateways/SettingsStore';
import TYPES from '@/backend/ioc/types';
import {
    getStorageRootStatus,
    resolveStorageDirectory,
    resolveStorageRootPath,
} from './StorageDirectorySupport';
import type { StorageStatusVO } from '@/common/types/vo/StorageStatusVO';

/** 解析应用存储路径，通过文件网关创建所需目录。 */
@injectable()
export default class StorageDirectoryProviderImpl implements StorageDirectoryProvider {
    /** 注入当前存储设置和文件网关，每次解析均使用最新配置。 */
    constructor(
        @inject(TYPES.SettingsStore) private readonly settingsStore: SettingsStore,
        @inject(TYPES.FileSystemGateway) private readonly fileSystemGateway: FileSystemGateway,
    ) {}

    /** 解析当前配置下的目标路径，不产生磁盘访问。 */
    public resolveDirectory(target: StorageDirectoryTarget): string {
        const root = resolveStorageRootPath(this.settingsStore.get('storage.path'));
        return resolveStorageDirectory(root, target);
    }

    /** 返回指定应用目录的路径，创建失败时原样抛出文件系统错误。 */
    public async provideDirectory(target: StorageDirectoryTarget): Promise<string> {
        const folder = this.resolveDirectory(target);
        await this.fileSystemGateway.ensureDirectory(folder);
        return folder;
    }

    /** 仅在设置页主动检查存储根目录是否可读写，不触发授权弹窗。 */
    public async getRootStatus(configuredPath?: string): Promise<StorageStatusVO> {
        return getStorageRootStatus(configuredPath);
    }
}
