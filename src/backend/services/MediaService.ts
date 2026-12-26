import type MediaDurationRepository from '@/backend/services/repositories/MediaDurationRepository';
import type { FileVersion } from '@/backend/services/gateways/storage/FileSystemGateway';
import path from 'path';
import { inject, injectable } from 'inversify';
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import type FfmpegService from '@/backend/services/FfmpegService';
import TYPES from '@/backend/ioc/types';
import { ObjUtil } from '@/backend/utils/ObjUtil';
import { calculateThumbnailTimestamp } from '@/common/utils/thumbnail-timestamp';
import type { VideoInfo } from '@/common/types/video-info';

/** 缩略图清晰度。 */
export type ThumbnailQuality = 'low' | 'medium' | 'high' | 'ultra';

/** 缩略图生成参数。 */
export interface ThumbnailOptions {
    /** 预设清晰度。 */
    quality?: ThumbnailQuality;
    /** 输出宽度，单位为像素。 */
    width?: number;
    /** 输出图片格式。 */
    format?: 'jpg' | 'png';
    /** 是否按传入时间精确截帧（跳过 15 秒区间对齐），用于让片段封面与起播帧对齐。 */
    exact?: boolean;
}

/**
 * MediaService 的业务契约。
 */
export default interface MediaService {
    /**
     * 获取或生成媒体缩略图。
     *
     * 相同文件、时间和选项会复用已有的非空缩略图；空文件会被删除后重新生成。
     *
     * @param sourceFilePath 媒体文件绝对路径。
     * @param timestamp 截图时间，单位为秒；未提供时使用视频中点附近。
     * @param options 缩略图清晰度、宽度和格式。
     * @returns 缩略图文件绝对路径。
     */
    thumbnail(sourceFilePath: string, timestamp?: number, options?: ThumbnailOptions): Promise<string>;

    /**
     * 获取媒体文件时长。
     * @param inputFile 媒体文件绝对路径。
     * @returns 媒体时长，单位为秒。
     */
    duration(inputFile: string): Promise<number>;

    /**
     * 获取媒体文件信息。
     * @param inputFile 媒体文件绝对路径。
     * @returns FFprobe 解析后的媒体信息。
     */
    info(inputFile: string): Promise<VideoInfo>;
}



/**
 * 提供媒体文件信息、时长读取和缩略图生成能力。
 */
@injectable()
export class MediaServiceImpl implements MediaService {
    private readonly probing = new Map<string, Promise<number>>();

    /** 注入目录、媒体工具、文件访问和持久化时长仓储。 */
    public constructor(
        @inject(TYPES.MediaDurationRepository)
        private readonly durations: MediaDurationRepository,
        @inject(TYPES.StorageDirectoryProvider)
        private readonly storageDirectoryProvider: StorageDirectoryProvider,
        @inject(TYPES.FfmpegService)
        private readonly ffmpegService: FfmpegService,
        @inject(TYPES.FileSystemGateway)
        private readonly fileSystemGateway: FileSystemGateway,
    ) {}

    /**
     * 获取或生成媒体缩略图。
     *
     * 相同文件、时间和选项会复用已有的非空缩略图；空文件会被删除后重新生成。
     *
     * @param sourceFilePath 媒体文件绝对路径。
     * @param timestamp 截图时间，单位为秒；未提供时使用视频中点附近。
     * @param options 缩略图清晰度、宽度和格式。
     * @returns 缩略图文件绝对路径。
     */
    public async thumbnail(
        sourceFilePath: string,
        timestamp?: number,
        options: ThumbnailOptions = {},
    ): Promise<string> {
        const version = await this.fileSystemGateway.fileVersion(sourceFilePath);
        const duration = await this.readPositiveDuration(sourceFilePath, version);
        const adjustedTimestamp = options.exact && timestamp !== undefined
            ? this.clampExactTimestamp(timestamp, duration)
            : calculateThumbnailTimestamp(timestamp, duration);
        const tempDirectory = await this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.TEMP);
        const thumbnailPath = this.buildThumbnailPath(
            tempDirectory,
            sourceFilePath,
            adjustedTimestamp,
            version,
            options,
        );

        const cached = await this.fileSystemGateway.stat(thumbnailPath);
        if (cached) {
            if (cached.kind !== 'file') {
                throw new Error(`缩略图路径不是文件：${thumbnailPath}`);
            }
            if (cached.size > 0) {
                return thumbnailPath;
            }
            await this.fileSystemGateway.removeFileIfExists(thumbnailPath);
        }

        await this.ffmpegService.thumbnail({
            inputFile: sourceFilePath,
            outputFolder: tempDirectory,
            outputFileName: path.basename(thumbnailPath),
            time: adjustedTimestamp,
            options,
        });

        const created = await this.fileSystemGateway.stat(thumbnailPath);
        if (created?.kind !== 'file' || created.size === 0) {
            throw new Error(`缩略图生成失败：${thumbnailPath}`);
        }

        return thumbnailPath;
    }

    /**
     * 获取媒体文件时长。
     * @param inputFile 媒体文件绝对路径。
     * @returns 媒体时长，单位为秒。
     */
    public async duration(inputFile: string): Promise<number> {
        return this.readPositiveDuration(inputFile, await this.fileSystemGateway.fileVersion(inputFile));
    }

    /**
     * 获取媒体文件信息。
     * @param inputFile 媒体文件绝对路径。
     * @returns FFprobe 解析后的媒体信息。
     */
    public async info(inputFile: string): Promise<VideoInfo> {
        await this.assertSourceFileExists(inputFile);
        return this.ffmpegService.getVideoInfo(inputFile);
    }

    /**
     * 校验媒体文件存在且为普通文件。
     * @param sourceFilePath 媒体文件绝对路径。
     */
    private async assertSourceFileExists(sourceFilePath: string): Promise<void> {
        if (!(await this.fileSystemGateway.fileExists(sourceFilePath))) {
            throw new Error(`媒体文件不存在：${sourceFilePath}`);
        }
    }

    /**
     * 复用同一版本的缓存和进行中的探测，失败后允许重试。
     * @param version 本次请求读取的文件版本。
     * @param sourceFilePath 媒体文件绝对路径。
     * @returns 大于零的媒体时长，单位为秒。
     */
    private async readPositiveDuration(sourceFilePath: string, version: FileVersion): Promise<number> {
        const cached = this.durations.find(sourceFilePath, version);
        if (cached !== undefined) {
            return cached;
        }
        const key = JSON.stringify([sourceFilePath, version.size, version.mtimeMs]);
        const pending = this.probing.get(key);
        if (pending) {
            return pending;
        }
        const task = this.probeDuration(sourceFilePath, version);
        this.probing.set(key, task);
        try {
            return await task;
        } finally {
            this.probing.delete(key);
        }
    }

    /** 仅保存有效秒数，探测期间文件被替换时拒绝写入过期结果。 */
    private async probeDuration(sourceFilePath: string, version: FileVersion): Promise<number> {
        const duration = await this.ffmpegService.duration(sourceFilePath);
        if (!Number.isFinite(duration) || duration <= 0) {
            throw new Error(`无法读取有效的媒体时长：${sourceFilePath}`);
        }
        const current = await this.fileSystemGateway.fileVersion(sourceFilePath);
        if (current.size !== version.size || current.mtimeMs !== version.mtimeMs) {
            throw new Error(`探测期间媒体文件发生变化：${sourceFilePath}`);
        }
        this.durations.save(sourceFilePath, version, duration);
        return duration;
    }

    /**
     * 将精确截帧时间钳制在视频有效范围内并保留两位小数，兼顾帧对齐与磁盘缓存复用。
     *
     * @param timestamp 请求的截图时间，单位为秒。
     * @param duration 媒体总时长，单位为秒。
     * @returns 钳制后的截图时间，单位为秒。
     */
    private clampExactTimestamp(timestamp: number, duration: number): number {
        if (!Number.isFinite(timestamp)) {
            throw new Error('缩略图时间必须是有限数字');
        }
        const maxSafe = Math.max(duration - 0.05, 0);
        const clamped = Math.min(Math.max(timestamp, 0), maxSafe);
        return Math.round(clamped * 100) / 100;
    }

    /**
     * 生成稳定的缩略图缓存路径。
     * @param tempDirectory 临时目录绝对路径。
     * @param sourceFilePath 媒体文件绝对路径。
     * @param timestamp 实际截图时间，单位为秒。
     * @param version 文件替换后用于隔离旧封面的版本。
     * @param options 缩略图参数。
     * @returns 缩略图文件绝对路径。
     */
    private buildThumbnailPath(
        tempDirectory: string,
        sourceFilePath: string,
        timestamp: number,
        version: FileVersion,
        options: ThumbnailOptions,
    ): string {
        const exactSuffix = options.exact ? '-exact' : '';
        const quality = options.quality ?? 'medium';
        const qualitySuffix = quality === 'medium' ? '' : `-${quality}`;
        const widthSuffix = options.width === undefined ? '' : `-w${options.width}`;
        const extension = options.format === 'png' ? '.png' : '.jpg';
        const fileName = `${ObjUtil.hash(JSON.stringify([sourceFilePath, version.size, version.mtimeMs]))}-${timestamp}${exactSuffix}${qualitySuffix}${widthSuffix}${extension}`;
        return path.join(tempDirectory, fileName);
    }
}
