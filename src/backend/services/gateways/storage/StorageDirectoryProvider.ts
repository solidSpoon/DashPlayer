import type { StorageStatusVO } from '@/common/types/vo/StorageStatusVO';

/**
 * 外部存储目录目标。
 *
 * 说明：
 * - 仅表示用户可配置的外部存储目录；
 * - 不包含数据库、日志等应用内部状态目录。
 */
export enum StorageDirectoryTarget {
    LIBRARY_ROOT = 'library_root',
    FAVORITE_CLIPS = 'favorite_clips',
    FAVORITE_CLIPS_COLLECTION = 'favorite_clips_collection',
    WORD_VIDEO = 'word_video',
    VIDEOS = 'videos',
    TEMP = 'temp',
    TEMP_OSS = 'temp_oss',
    MODELS = 'models',
    RUNTIMES = 'runtimes',
    DOWNLOAD_WORKSPACE = 'download_workspace',
    LEARNING_WORKSPACE = 'learning_workspace',
    DUBBING = 'dubbing',
    REPAIR_CACHE = 'repair_cache',
}

/**
 * 外部存储目录提供器。
 */
export default interface StorageDirectoryProvider {
    /** 仅解析路径，查询可选缓存时不创建目录。 */
    resolveDirectory(target: StorageDirectoryTarget): string;

    /** 解析并创建目标目录，创建失败时将错误交给调用方处理。 */
    provideDirectory(target: StorageDirectoryTarget): Promise<string>;

    /**
     * 解析指定配置路径对应的媒体库根目录状态。
     *
     * 行为说明：
     * - 仅做解析与访问状态检查，不创建目录；
     * - 用于设置保存前的路径校验，避免和目录提供器的主动创建/恢复流程耦合。
     *
     * @param configuredPath 用户保存的原始路径；为空时按默认媒体库目录解析。
     * @returns 媒体库根目录健康状态。
     */
    getRootStatus(configuredPath?: string): Promise<StorageStatusVO>;
}
