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
import MediaUtil from '@/common/utils/MediaUtil';

@injectable()
export default class VideoLearningOssServiceImpl extends AbstractOssServiceImpl<ClipMeta> implements ClipOssService {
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
        return this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.WORD_VIDEO);
    }

    parseMetadata(metadata: unknown): (OssBaseMeta & ClipMeta) | null {
        const version = (metadata as { version?: unknown } | null)?.version;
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

    verifyNewMetadata(metadata: unknown): boolean {
        if (this.getVersion() !== (metadata as { version?: unknown } | null)?.version) {
            return false;
        }
        return MetaDataSchemaV1.merge(OssBaseSchema).safeParse(metadata).success;
    }

    /**
     * 写入一条单词学习片段：按媒体类型生成缩略图（纯音频跳过）、移动片段文件并落盘元数据。
     *
     * 行为说明：
     * - 缩略图时间取目标句中点（无目标句时取 0），由 ffmpegService.thumbnail 内部探测并钳制，避免额外 ffprobe；
     * - 优先通过 rename 零拷贝移入片段目录，失败或中断时清理临时缩略图。
     *
     * @param key 片段 key。
     * @param sourcePath 待写入的临时片段文件绝对路径。
     * @param metadata 片段业务元数据。
     * @returns 落盘后的完整元数据。
     */
    async putClip(key: string, sourcePath: string, metadata: ClipMeta): Promise<OssBaseMeta & ClipMeta> {
        const isAudio = MediaUtil.isAudio(sourcePath);
        const clipFileName = isAudio
            ? `clip${path.extname(sourcePath).toLowerCase() || '.mp3'}`
            : this.CLIP_FILE;

        if (isAudio) {
            await this.moveFileIntoClip(key, clipFileName, sourcePath);
            return await this.saveMetadata(key, {
                ...metadata,
                clip_file: clipFileName,
                thumbnail_file: '',
            });
        }

        const tempFolder = await this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.TEMP);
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
                // 底部胶片条卡片宽 176px，使用 low 档（320px）即可清晰展示并显著减小缩略图体积
                options: { quality: 'low' },
            });
            await this.moveFileIntoClip(key, this.THUMBNAIL_FILE, tempThumbnailPath);
            await this.moveFileIntoClip(key, clipFileName, sourcePath);
            return await this.saveMetadata(key, {
                ...metadata,
                clip_file: clipFileName,
                thumbnail_file: this.THUMBNAIL_FILE,
            });
        } finally {
            await this.fileSystemGateway.removeFileIfExists(tempThumbnailPath);
        }
    }

    async updateTags(key: string, tags: string[]): Promise<void> {
        await this.updateMetadata(key, { tags: tags });
    }
}
