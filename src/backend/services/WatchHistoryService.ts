import { inject, injectable, postConstruct } from 'inversify';
import TYPES from '@/backend/ioc/types';
import { ObjUtil } from '@/backend/utils/ObjUtil';
import path from 'path';
import type MediaService from '@/backend/services/MediaService';
import TimeUtil from '@/common/utils/TimeUtil';
import CollUtil from '@/common/utils/CollUtil';
import type WatchHistoryVO from '@/common/types/WatchHistoryVO';
import StrUtil from '@/common/utils/str-util';
import MatchSrt from '@/backend/utils/MatchSrt';
import MediaUtil from '@/common/utils/MediaUtil';
import type WatchHistoryRepository from '@/backend/services/repositories/WatchHistoryRepository';
import { WatchHistoryProjectType, type WatchHistoryRecord } from '@/backend/services/repositories/WatchHistoryRepository';
import type WatchHistoryExtRepository from '@/backend/services/repositories/WatchHistoryExtRepository';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import WatchHistoryLibrary from '@/backend/services/WatchHistoryLibrary';
import WatchHistoryViewBuilder from '@/backend/services/WatchHistoryViewBuilder';
import type RepairCacheService from '@/backend/services/RepairCacheService';
import type { SubtitleResolution } from '@/common/contracts/subtitle-resolution';
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';
import type SubtitleService from '@/backend/services/SubtitleService';
import { getMainLogger } from '@/backend/infrastructure/logger';

/** 观看记录、索引刷新和播放详情查询。 */
interface WatchHistoryService {
    list(basePath: string): Promise<WatchHistoryVO[]>;
    refresh(basePath: string): Promise<void>;
    preview(id: string): Promise<Pick<WatchHistoryVO, 'duration' | 'playbackPath'> | null>;

    folder(id: string): Promise<string>;

    /**
     * 获取播放页启动所需的轻量详情。
     *
     * @param id 观看记录 ID。
     * @returns 不包含媒体探测和字幕扫描结果的播放详情。
     */
    playerDetail(id: string): Promise<WatchHistoryVO | null>;

    /**
     * 独立解析播放记录应使用的字幕。
     *
     * @param id 观看记录 ID。
     * @returns 字幕解析结论；没有匹配字幕时 `subtitlePath` 为空字符串。
     */
    playerSubtitle(id: string): Promise<SubtitleResolution>;

    /**
     * 读取一条观看记录的轻量详情。
     *
     * 与 `playerDetail` 的区别：不切换桌面播放会话，也不探测媒体时长或扫描字幕，
     * 供手机页这类旁路消费者读取标题和上次播放进度。
     *
     * @param id 观看记录 ID。
     * @returns 轻量详情；记录不存在时返回 `null`。
     */
    basicDetail(id: string): Promise<WatchHistoryVO | null>;

    /**
     * 解析一条观看记录实际要播放的视频文件路径。
     *
     * 优先使用已生成的 HTML5 变体；不解析字幕、不激活桌面播放会话。
     *
     * @param id 观看记录 ID。
     * @returns 视频文件的绝对路径。
     * @throws 记录或媒体文件不存在时抛出。
     */
    videoPath(id: string): Promise<string>;

    /**
     * 添加媒体文件
     * @param filePaths 路径列表，可以是文件或文件夹
     */
    create(filePaths: string[], concatLibrary?: boolean): Promise<string[]>;

    updateProgress(file: string, currentPosition: number): Promise<void>;

    attachSrt(videoPath: string, srtPath: string | 'same'): Promise<void>;

    groupDelete(id: string): Promise<void>;

    /**
     * 获取推荐的字幕文件
     * @param file 视频文件路径
     */
    suggestSrt(file: string): Promise<string[]>;

    /**
     * 获取下一个视频
     * @param currentId 当前视频ID
     */
    getNextVideo(currentId: string): Promise<WatchHistoryVO | null>;

    /**
     * 保存用户手动设置的播客模式偏好。
     *
     * @param videoId 视频观看记录 ID
     * @param podcastMode 用户手动选择的播客模式值
     */
    setPodcastModePreference(videoId: string, podcastMode: boolean): Promise<void>;
}

export default WatchHistoryService;


/**
 * 编排观看历史相关的用户动作。
 *
 * 媒体库扫描和记录维护由 WatchHistoryLibrary 负责，展示数据构建由
 * WatchHistoryViewBuilder 负责；本类保留列表、详情、删除和偏好设置等用例流程。
 */
@injectable()
export class WatchHistoryServiceImpl implements WatchHistoryService {
    private readonly logger = getMainLogger('WatchHistoryServiceImpl');
    private readonly watchHistoryLibrary: WatchHistoryLibrary;
    private readonly watchHistoryViewBuilder: WatchHistoryViewBuilder;

    /**
     * 创建观看历史用例服务。
     *
     * @param storageDirectoryProvider 应用存储目录提供器。
     * @param mediaService 媒体信息服务。
     * @param rendererGateway renderer 事件发送器。
     * @param watchHistoryRepository 观看历史仓储。
     * @param watchHistoryExtRepository 观看历史扩展信息仓储。
     * @param fileSystemGateway 文件系统访问入口。
     * @param subtitleService 字幕解析与播放生词任务服务。
     */
    public constructor(
        @inject(TYPES.StorageDirectoryProvider)
        private readonly storageDirectoryProvider: StorageDirectoryProvider,
        @inject(TYPES.MediaService)
        private readonly mediaService: MediaService,
        @inject(TYPES.RendererGateway)
        private readonly rendererGateway: RendererGateway,
        @inject(TYPES.WatchHistoryRepository)
        private readonly watchHistoryRepository: WatchHistoryRepository,
        @inject(TYPES.WatchHistoryExtRepository)
        private readonly watchHistoryExtRepository: WatchHistoryExtRepository,
        @inject(TYPES.FileSystemGateway)
        private readonly fileSystemGateway: FileSystemGateway,
        @inject(TYPES.SubtitleService)
        private readonly subtitleService: SubtitleService,
        @inject(TYPES.RepairCacheService)
        private readonly repairCacheService: RepairCacheService,
    ) {
        this.watchHistoryLibrary = new WatchHistoryLibrary(
            watchHistoryRepository,
            storageDirectoryProvider,
            fileSystemGateway,
        );
        this.watchHistoryViewBuilder = new WatchHistoryViewBuilder(
            mediaService,
            watchHistoryExtRepository,
            fileSystemGateway,
        );
    }

    /**
     * 将路径或记录 ID 解析成可读取的目录路径。
     *
     * 访问不存在的目录、非目录记录或尚未登记的目录时返回 `null`。
     *
     * @param basePath 目录路径或文件记录 ID。
     * @returns 可读取的目录路径；无效时返回 `null`。
     */
    private async resolveFolderPath(basePath: string): Promise<string | null> {
        if (ObjUtil.isHash(basePath)) {
            const record = await this.watchHistoryRepository.findById(basePath);
            if (!record || record.project_type !== WatchHistoryProjectType.FILE) {
                return null;
            }
            basePath = record.base_path;
        }

        const exists = await this.watchHistoryRepository.existsByBasePathAndProjectType(
            basePath,
            WatchHistoryProjectType.DIRECTORY,
        );
        if (!exists) {
            return null;
        }

        return basePath;
    }

    /**
     * 为观看历史展示项附带有效受管修复路径 `playbackPath`；无有效修复版时原样返回。
     *
     * @param item 观看历史展示数据。
     * @returns 附带或保留 `playbackPath` 的展示数据。
     */
    private async attachPlaybackPath(item: WatchHistoryVO): Promise<WatchHistoryVO> {
        const sourcePath = path.join(item.basePath, item.fileName);
        const cachedPlaybackPath = await this.repairCacheService.findFreshOutput(sourcePath);
        return {
            ...item,
            playbackPath: cachedPlaybackPath ?? undefined,
        };
    }

    /** 仅查询数据库。空路径读取首页，目录路径或记录标识必须已登记。 */
    public async list(basePath: string): Promise<WatchHistoryVO[]> {
        const folder = StrUtil.isBlank(basePath) ? '' : await this.resolveFolderPath(basePath);
        if (folder === null) {
            return [];
        }
        const rows = this.watchHistoryRepository.listRows(folder);
        if (folder) {
            rows.sort((a, b) => a.file_name.localeCompare(b.file_name));
        }
        return rows.map(row => ({
            id: row.id,
            basePath: row.base_path,
            fileName: row.file_name,
            isFolder: !folder && row.project_type === WatchHistoryProjectType.DIRECTORY,
            updatedAt: TimeUtil.isoToDate(row.updated_at),
            duration: row.seconds ?? 0,
            current_position: row.current_position,
            srtFile: row.srt_file ?? '',
            playing: false,
            podcastModeUserSet: row.podcastModeUserSet,
            podcastModeManual: row.podcastModeManual,
        }));
    }

    private syncing?: Promise<void>;

    /** 展开目录只刷新目标，首页与启动任务重叠时共用同一次同步。 */
    public async refresh(basePath: string): Promise<void> {
        if (StrUtil.isNotBlank(basePath)) {
            const folder = await this.resolveFolderPath(basePath);
            if (folder) {
                await this.watchHistoryLibrary.refreshFolder(folder);
            }
            return;
        }
        if (this.syncing) {
            return this.syncing;
        }
        this.syncing = this.watchHistoryLibrary.sync();
        try {
            await this.syncing;
        } finally {
            this.syncing = undefined;
        }
    }

    /** 按记录标识校验可见媒体的时长和修复路径，不匹配字幕或启动播放。 */
    public async preview(id: string): Promise<Pick<WatchHistoryVO, 'duration' | 'playbackPath'> | null> {
        const record = await this.watchHistoryRepository.findById(id);
        if (!record) {
            return null;
        }
        const file = path.join(record.base_path, record.file_name);
        const [duration, playbackPath] = await Promise.all([
            this.mediaService.duration(file),
            this.repairCacheService.findFreshOutput(file),
        ]);
        return { duration, playbackPath: playbackPath ?? undefined };
    }

    /**
     * 将用户选择的媒体文件或目录加入观看历史。
     *
     * @param filePaths 文件或目录路径列表。
     * @param concatLibrary 是否将路径拼接到视频库目录。
     * @returns 新建或已存在的观看记录 ID。
     */
    public async create(filePaths: string[], concatLibrary = false): Promise<string[]> {
        if (concatLibrary) {
            const lp = await this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.VIDEOS);
            filePaths = filePaths.map((f) => path.join(lp, f));
        }
        return this.watchHistoryLibrary.create(filePaths);
    }

    /**
     * 为视频关联字幕文件。
     *
     * @param videoPath 视频文件路径。
     * @param srtPath 字幕路径；传入 `same` 时使用同名 SRT。
     */
    public async attachSrt(videoPath: string, srtPath: string | 'same'): Promise<void> {
        if (srtPath === 'same') {
            srtPath = path.join(path.dirname(videoPath), path.basename(videoPath, path.extname(videoPath)) + '.srt');
        }
        return this.attachSrtInner(videoPath, srtPath);
    }

    /** 侧栏只需记录所属目录，独立文件和已移除的记录展示根列表。 */
    public async folder(id: string): Promise<string> {
        const record = await this.watchHistoryRepository.findById(id);
        return record?.project_type === WatchHistoryProjectType.DIRECTORY ? record.base_path : '';
    }

    /**
     * 读取播放页启动所需的轻量详情，并在存在有效修复缓存时附带实际播放路径。
     *
     * 该流程不读取媒体时长，也不扫描字幕目录，避免 ffprobe 和目录访问阻塞视频起播。
     *
     * @param id 观看历史记录 ID。
     * @returns 轻量播放详情；记录或源文件不存在时返回 `null`。
     */
    public async playerDetail(id: string): Promise<WatchHistoryVO | null> {
        this.subtitleService.activatePlaybackVideo(id);
        const record = await this.watchHistoryRepository.findById(id);
        if (!record) {
            return null;
        }

        const item = await this.watchHistoryViewBuilder.buildPlayerDetail(record);
        if (!item) {
            return null;
        }
        return {
            ...(await this.attachPlaybackPath(item)),
            isFolder: record.project_type === WatchHistoryProjectType.DIRECTORY,
        };
    }

    /**
     * 独立解析播放记录应使用的字幕，未匹配到外挂字幕时兜底使用从容器内提取并缓存在受管目录的字幕。
     *
     * @param id 观看历史记录 ID。
     * @returns 字幕解析结论；没有匹配字幕时 `subtitlePath` 为空字符串。
     */
    public async playerSubtitle(id: string): Promise<SubtitleResolution> {
        const record = await this.watchHistoryRepository.findById(id);
        if (!record) {
            throw new Error(`观看记录不存在：${id}`);
        }

        const subtitle = await this.watchHistoryViewBuilder.resolveSubtitleForPlayback(record);
        if (subtitle === null) {
            throw new Error(`视频文件不存在：${path.join(record.base_path, record.file_name)}`);
        }
        if (StrUtil.isBlank(subtitle.subtitlePath)) {
            const sourcePath = path.join(record.base_path, record.file_name);
            const extractedSubtitle = await this.repairCacheService.findExtractedSubtitle(sourcePath);
            if (extractedSubtitle) {
                return { subtitlePath: extractedSubtitle, mismatchSuspected: false };
            }
        }
        return subtitle;
    }

    /**
     * 读取一条观看记录的轻量详情。
     *
     * @param id 观看记录 ID。
     * @returns 轻量详情；记录不存在时返回 `null`。
     */
    public async basicDetail(id: string): Promise<WatchHistoryVO | null> {
        const record = await this.watchHistoryRepository.findById(id);
        if (!record) {
            return null;
        }

        const item = await this.watchHistoryViewBuilder.buildBasic(record);
        return {
            ...(await this.attachPlaybackPath(item)),
            isFolder: record.project_type === WatchHistoryProjectType.DIRECTORY,
        };
    }

    /**
     * 解析一条观看记录实际要播放的视频文件路径（受管修复缓存优先，否则返回源文件）。
     *
     * @param id 观看记录 ID。
     * @returns 视频文件的绝对路径。
     * @throws 记录或媒体文件不存在时抛出。
     */
    public async videoPath(id: string): Promise<string> {
        const record = await this.watchHistoryRepository.findById(id);
        if (!record) {
            throw new Error(`观看记录不存在：${id}`);
        }

        const sourcePath = path.join(record.base_path, record.file_name);
        const filePath = await this.repairCacheService.findFreshOutput(sourcePath) ?? sourcePath;
        if (!await this.fileSystemGateway.fileExists(filePath)) {
            throw new Error(`视频文件不存在：${filePath}`);
        }
        return filePath;
    }

    /**
     * 删除一条观看记录或其所在目录下的整组记录。
     *
     * @param id 观看历史记录 ID。
     */
    public async groupDelete(id: string): Promise<void> {
        const toDeleteIds: string[] = [];
        const record = await this.watchHistoryRepository.findById(id);
        if (!record) {
            return;
        }
        if (record.project_type === WatchHistoryProjectType.DIRECTORY) {
            const records = await this.watchHistoryRepository.listByBasePathAndProjectTypeOrderedByFileName(
                record.base_path,
                WatchHistoryProjectType.DIRECTORY,
            );
            toDeleteIds.push(...records.map(r => r.id));
        } else {
            toDeleteIds.push(record.id);
        }
        const libraryPath = await this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.VIDEOS);
        await Promise.all(toDeleteIds.map(id => this.deleteById(id, libraryPath)));
        await this.fileSystemGateway.removeEmptySubdirectories(libraryPath);
    }


    /**
     * 更新视频播放进度。
     *
     * @param file 视频文件路径。
     * @param currentPosition 播放位置，单位为秒。
     */
    public async updateProgress(file: string, currentPosition: number): Promise<void> {
        const base_path = path.dirname(file);
        const file_name = path.basename(file);
        await this.watchHistoryRepository.updateByBasePathFileName(base_path, file_name, {
            current_position: currentPosition,
            updated_at: TimeUtil.timeUtc(),
        });
    }

    /**
     * 将字幕文件关联到指定视频记录。
     *
     * @param videoPath 视频文件路径。
     * @param srtPath 字幕文件路径。
     */
    private async attachSrtInner(videoPath: string, srtPath: string): Promise<void> {
        if (!await this.fileSystemGateway.fileExists(videoPath)) {
            return;
        }

        const video = path.basename(videoPath);
        const folder = path.dirname(videoPath);

        // 如果 srtPath 只是文件名，则使用视频文件的目录作为根目录
        if (path.dirname(srtPath) === '.') {
            srtPath = path.join(folder, srtPath);
        }

        if (!await this.fileSystemGateway.fileExists(srtPath)) {
            return;
        }

        const records: WatchHistoryRecord[] = await this.watchHistoryRepository.findByBasePathFileName(folder, video);

        const needsUpdate = records.some((record) => record.srt_file !== srtPath);
        if (needsUpdate) {
            await this.watchHistoryRepository.updateByBasePathFileName(folder, video, {
                srt_file: srtPath,
                updated_at: TimeUtil.timeUtc(),
            });
        }
    }

    /**
     * 推荐与视频文件名匹配的字幕文件。
     *
     * @param file 视频文件路径。
     * @returns 按匹配度排序的字幕路径。
     */
    public async suggestSrt(file: string): Promise<string[]> {
        const folder = path.dirname(file);
        const files = await this.fileSystemGateway.listFileNames(folder);
        const srtInFolder = files.filter(file => MediaUtil.isSubtitle(file))
            .map(file => path.join(folder, file));
        return MatchSrt.matchAll(file, srtInFolder);
    }

    @postConstruct()
    /**
     * 启动观看历史维护任务。
     *
     * 迁移完成后由控制器解析触发；后台任务失败时记录错误，避免产生未处理拒绝。
     */
    public init(): void {
        this.refresh('')
            .catch((error: unknown) => {
                this.logger.error('watch history startup sync failed', { error });
            });
    }

    /**
     * 删除单条观看记录，并按规则删除视频库中的无引用文件。
     * @param libraryPath 允许删除源文件的应用视频库根目录。
     *
     * @param id 观看历史记录 ID。
     */
    private async deleteById(id: string, libraryPath: string): Promise<void> {
        const record = await this.watchHistoryRepository.findById(id);
        if (!record) {
            return;
        }
        const filePath = path.join(record.base_path, record.file_name);
        if (await this.fileSystemGateway.removeFileWithinDirectory(libraryPath, filePath)) {
            this.rendererGateway.fireAndForget('ui/show-toast', {
                message: '该文件位于视频库中，已为您删除原文件',
                variant: 'info',
            });
        }
        await this.watchHistoryRepository.deleteById(id);
        await this.watchHistoryExtRepository.deleteByWatchHistoryId(id);
        // 删除字幕文件
        if (record.srt_file) {
            const srtExists = await this.watchHistoryRepository.findBySrtFile(record.srt_file);
            if (CollUtil.isEmpty(srtExists)) {
                await this.fileSystemGateway.removeFileWithinDirectory(libraryPath, record.srt_file);
            }
        }
    }

    /**
     * 获取同一目录中的下一组视频，并优先选择 HTML5 变体。
     *
     * @param currentId 当前观看历史记录 ID。
     * @returns 下一条视频的完整展示数据；不存在时返回 `null`。
     */
    public async getNextVideo(currentId: string): Promise<WatchHistoryVO | null> {
        const currentRecord = await this.watchHistoryRepository.findById(currentId);

        if (!currentRecord) {
            return null;
        }

        const folderVideos = (await this.watchHistoryRepository.listByBasePathAndProjectTypeOrderedByFileName(
            currentRecord.base_path,
            WatchHistoryProjectType.DIRECTORY,
        )).filter(record => !record.missing);

        if (CollUtil.isEmpty(folderVideos)) {
            return null;
        }

        const currentIndex = folderVideos.findIndex((record) => record.id === currentRecord.id);
        if (currentIndex >= 0 && currentIndex < folderVideos.length - 1) {
            const nextRecord = folderVideos[currentIndex + 1];
            const item = await this.watchHistoryViewBuilder.buildFull(nextRecord);
            if (!item) {
                return null;
            }
            return this.attachPlaybackPath(item);
        }

        return null;
    }

    /**
     * 保存用户手动设置的播客模式偏好。
     *
     * 用户一旦手动开关过播客模式，后续自动切换逻辑都应尊重该选择，
     * 因此这里把偏好落库（写入扩展表），保证重启后依然生效。
     *
     * @param videoId 视频观看记录 ID
     * @param podcastMode 用户手动选择的播客模式值
     */
    public async setPodcastModePreference(videoId: string, podcastMode: boolean): Promise<void> {
        await this.watchHistoryExtRepository.upsert(videoId, {
            podcast_mode_user_set: true,
            podcast_mode_manual: podcastMode,
        });
    }
}
