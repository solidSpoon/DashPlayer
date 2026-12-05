import AbstractOssServiceImpl from '@/backend/infrastructure/storage/AbstractOssServiceImpl';
import { type ClipMeta, ClipVersion, type OssBaseMeta } from '@/common/types/clipMeta';
import { inject, injectable } from 'inversify';
import TYPES from '@/backend/ioc/types';
import type { ClipOssService } from '@/backend/services/OssService';
import path from 'path';
import type FfmpegService from '@/backend/services/FfmpegService';
import { MetaDataSchemaV1 } from '@/common/types/clipMeta/ClipMetaDataV1';
import { OssBaseSchema } from '@/common/types/clipMeta/base';
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';

@injectable()
export default class ClipOssServiceImpl extends AbstractOssServiceImpl<ClipMeta> implements ClipOssService {
    private readonly storageDirectoryProvider: StorageDirectoryProvider;
    private readonly ffmpegService: FfmpegService;

    private readonly CLIP_FILE = 'clip.mp4';
    private readonly THUMBNAIL_FILE = 'thumbnail.jpg';

    constructor(
        @inject(TYPES.FileSystemGateway) fileSystemGateway: FileSystemGateway,
        @inject(TYPES.StorageDirectoryProvider) storageDirectoryProvider: StorageDirectoryProvider,
        @inject(TYPES.FfmpegService) ffmpegService: FfmpegService,
    ) {
        super(fileSystemGateway);
        this.storageDirectoryProvider = storageDirectoryProvider;
        this.ffmpegService = ffmpegService;
    }

    getVersion(): number {
        return ClipVersion;
    }

    async getBasePath(): Promise<string> {
        return this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.FAVORITE_CLIPS_COLLECTION);
    }

    /**
     * 解析收藏片段元数据。
     * @param metadata 原始元数据。
     * @returns 校验通过后的结构化元数据。
     */
    parseMetadata(metadata: unknown): (OssBaseMeta & ClipMeta) | null {
        const version = typeof metadata === 'object' && metadata !== null
            ? (metadata as { version?: unknown }).version
            : undefined;
        if (!version) {
            return null;
        }
        if (version === 1) {
            const safeParse = MetaDataSchemaV1.merge(OssBaseSchema).safeParse(metadata);
            if (safeParse.success) {
                return safeParse.data;
            }
        }
        return null;
    }

    /**
     * 校验待写入的新元数据是否合法。
     * @param metadata 候选元数据。
     * @returns 是否满足当前版本约束。
     */
    verifyNewMetadata(metadata: unknown): boolean {
        const version = typeof metadata === 'object' && metadata !== null
            ? (metadata as { version?: unknown }).version
            : undefined;
        if (this.getVersion() !== version) {
            return false;
        }
        return MetaDataSchemaV1.merge(OssBaseSchema).safeParse(metadata).success;
    }

    /**
     * 写入一条收藏片段：生成缩略图、移动片段文件并落元数据。
     *
     * 行为说明：
     * - 临时缩略图在 finally 中清理，收藏中途失败也不会遗留在 temp 目录。
     *
     * @param key 片段 key。
     * @param sourcePath 待收藏的临时片段文件绝对路径。
     * @param metadata 片段业务元数据。
     * @returns 落盘后的完整元数据。
     */
    async putClip(key: string, sourcePath: string, metadata: ClipMeta): Promise<OssBaseMeta & ClipMeta> {
        const tempFolder = await this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.TEMP);
        // 生成缩略图
        const thumbnailFileName = `${key}-${this.THUMBNAIL_FILE}`;
        const tempThumbnailPath = path.join(tempFolder, thumbnailFileName);
        const targetLine = metadata.clip_content.find((line) => line.isClip) ?? metadata.clip_content[0];
        const thumbnailTime = targetLine
            ? Math.max(0, (targetLine.start + targetLine.end) / 2)
            : 0;
        try {
            await this.ffmpegService.thumbnail({
                inputFile: sourcePath,
                outputFileName: thumbnailFileName,
                outputFolder: tempFolder,
                time: thumbnailTime,
            });
            await this.moveFileIntoClip(key, this.THUMBNAIL_FILE, tempThumbnailPath);
            await this.moveFileIntoClip(key, this.CLIP_FILE, sourcePath);
            return await this.saveMetadata(key, {
                ...metadata,
                clip_file: this.CLIP_FILE,
                thumbnail_file: this.THUMBNAIL_FILE
            });
        } finally {
            await this.fileSystemGateway.removeFileIfExists(tempThumbnailPath);
        }
    }

    async updateTags(key: string, tags: string[]): Promise<void> {
        await this.updateMetadata(key, { tags: tags });
    }
}
