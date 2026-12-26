import type { FileVersion } from '@/backend/services/gateways/storage/FileSystemGateway';

/** 按绝对路径和文件版本复用探测成功的媒体时长，单位为秒。 */
export default interface MediaDurationRepository {
    find(file: string, version: FileVersion): number | undefined;
    save(file: string, version: FileVersion, seconds: number): void;
}
