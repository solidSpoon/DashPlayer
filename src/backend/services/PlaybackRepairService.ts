import path from 'path';
import { createHash } from 'crypto';
import { inject, injectable } from 'inversify';
import {
    type AudioTrackInfo,
    type FolderVideos,
    type Mp3BitrateMode,
    type PlaybackRepairDiagnosis,
    type PlaybackRepairDiscardRequest,
    type PlaybackRepairStartRequest,
    type PlaybackRepairStartResult,
    type RepairCacheClearResult,
    type RepairCacheSummary,
    type RepairedMediaItem,
    type RepairEnqueueRequest,
    type RepairEnqueueResult,
    type RepairGroup,
    type RepairGroupSource,
    type RepairRecipe,
    type RepairTaskEvent,
    RepairTaskState,
} from '@/common/contracts/playback-repair';
import MediaUtil from '@/common/utils/MediaUtil';
import {
    buildAudioCapabilitySignature,
    buildAudioContentType,
    buildVideoCapabilitySignature,
    buildVideoContentType,
    isHdrTransfer,
} from '@/common/utils/media-codec-string';
import { CancelByUserError } from '@/backend/utils/errors/errors';
import { detectMp3BitrateMode } from '@/backend/utils/mp3-bitrate-mode';
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import type RendererEvents from '@/backend/services/gateways/renderer/RendererEvents';
import type FfmpegService from '@/backend/services/FfmpegService';
import TYPES from '@/backend/ioc/types';
import {
    decideRepair,
    estimateOutputBytes,
    estimateRepairEffort,
    isCopyableAudioCodec,
    isCopyableVideoCodec,
    type PlaybackFacts,
} from '@/backend/services/playback-repair-rules';
import type RepairCacheService from '@/backend/services/RepairCacheService';
import { getMainLogger } from '@/backend/infrastructure/logger';
import type RepairTaskRepository from '@/backend/services/repositories/RepairTaskRepository';
import type RepairGroupRepository from '@/backend/services/repositories/RepairGroupRepository';
import type PlaybackCapabilityService from '@/backend/services/PlaybackCapabilityService';

/** 判定 MP3 码率模式需要读取的文件头部字节数；约覆盖 200 帧。 */
const MP3_HEADER_BYTES = 128 * 1024;

/** 文件夹来源的组标识前缀。 */
const GROUP_KEY_FOLDER_PREFIX = 'folder:';

/** 手动多选来源的组标识前缀。 */
const GROUP_KEY_FILES_PREFIX = 'files:';

/**
 * 收集到的完整媒体流探测结果，供诊断与修复复用。
 */
interface CollectedMediaSnapshot {
    /** 供规则引擎判定的事实集合。 */
    facts: PlaybackFacts;
    /** 源文件大小（字节）。 */
    sourceSizeBytes: number;
    /** 媒体总时长（秒）。 */
    durationSeconds: number;
    /** 视频 Profile。 */
    videoProfile?: string;
    /** 视频 Level。 */
    videoLevel?: number;
    /** 视频宽度（像素）。 */
    videoWidth?: number;
    /** 视频高度（像素）。 */
    videoHeight?: number;
    /** 规范化视频能力签名。 */
    videoSignature?: string;
    /** 规范化音频能力签名。 */
    audioSignature?: string;
    /** 标准视频 `MediaCapabilities` contentType。 */
    videoContentType?: string;
    /** 标准音频 `MediaCapabilities` contentType。 */
    audioContentType?: string;
    /** 全部音轨清单。 */
    audioTracks?: AudioTrackInfo[];
    /** 按英语优先挑出的音轨索引。 */
    selectedAudioStreamIndex?: number;
    /** 是否属于 HDR 片源。 */
    isHdr: boolean;
}

/**
 * 规范化媒体路径，作为内存运行表去重键。
 *
 * @param filePath 媒体绝对路径。
 * @returns 规范化路径键。
 */
function normalizeMediaKey(filePath: string): string {
    const resolved = path.resolve(filePath);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * 生成修复任务的日志检索键。
 *
 * @param filePath 媒体绝对路径。
 * @returns 形如 `repair:<媒体绝对路径>` 的 job 键。
 */
function repairJob(filePath: string): string {
    return `repair:${filePath}`;
}

/**
 * 计算组标识。
 *
 * @param source 组来源类型。
 * @param groupPath 文件夹来源的目录绝对路径。
 * @param filePaths 组内媒体绝对路径（已去重）。
 * @returns 组标识。
 */
function buildGroupKey(
    source: RepairGroupSource,
    groupPath: string | undefined,
    filePaths: string[],
): string {
    if (source === 'folder') {
        if (!groupPath) {
            throw new Error('按文件夹加入修复名单时必须提供文件夹路径');
        }
        return `${GROUP_KEY_FOLDER_PREFIX}${groupPath}`;
    }
    const sorted = [...filePaths].sort();
    const digest = createHash('sha1').update(sorted.join('\n')).digest('hex');
    return `${GROUP_KEY_FILES_PREFIX}${digest}`;
}

/**
 * 一次正在进行的修复，防止播放页与修复页并发启动同一文件。
 */
class RunningRepairEntry {
    /** 启动结果；同一媒体重复发起时直接复用这次修复。 */
    public readonly started: Promise<PlaybackRepairStartResult>;
    /** 本次修复占用的受管缓存路径集合（用于清缓存时保护）。 */
    public readonly protectedPaths = new Set<string>();

    /**
     * 创建运行记录并立即开始诊断。
     *
     * @param start 启动函数。
     */
    constructor(start: (entry: RunningRepairEntry) => Promise<PlaybackRepairStartResult>) {
        this.started = start(this);
    }
}

/**
 * 一次修复的取消状态，随修复存续期存活。
 */
class RepairCancellation {
    private requested = false;
    private readonly handles: Array<() => void> = [];

    /**
     * 请求取消：触发全部已注册句柄。
     */
    public requestCancel(): void {
        this.requested = true;
        for (const cancel of this.handles) {
            cancel();
        }
    }

    /**
     * 注册取消句柄；取消请求已置位时立即触发。
     *
     * @param cancel 句柄；调用即终止对应操作。
     */
    public registerHandle(cancel: () => void): void {
        this.handles.push(cancel);
        if (this.requested) {
            cancel();
        }
    }

    /**
     * 是否已收到取消请求。
     */
    public get isRequested(): boolean {
        return this.requested;
    }
}

/**
 * 播放修复的业务契约：诊断媒体在当前播放器上会不会出问题，并把修复产物写入受管缓存。
 */
export default interface PlaybackRepairService {
    /**
     * 诊断媒体文件在当前播放器上是否需要修复。
     *
     * @param filePath 源媒体绝对路径。
     * @returns 诊断结论；已有新鲜受管缓存或可直接播放时 `needsRepair` 为 `false`。
     */
    diagnose(filePath: string): Promise<PlaybackRepairDiagnosis>;

    /**
     * 诊断并启动修复任务。
     *
     * @param request 待修复媒体、可选强制配方与指定音轨索引。
     * @returns 是否已启动修复与诊断结论。
     */
    startRepair(request: PlaybackRepairStartRequest): Promise<PlaybackRepairStartResult>;

    /**
     * 取消正在运行的修复任务。
     *
     * @param filePath 待取消修复的媒体绝对路径。
     */
    cancelRepair(filePath: string): Promise<void>;

    /**
     * 把媒体加入修复名单。
     *
     * @param request 分组信息与媒体路径列表。
     */
    enqueueRepairTasks(request: RepairEnqueueRequest): Promise<RepairEnqueueResult>;

    /**
     * 查询修复名单，按组返回。
     */
    listRepairGroups(): Promise<RepairGroup[]>;

    /**
     * 探测单个媒体并把结论写进记录。
     *
     * @param filePath 媒体绝对路径。
     */
    probeRepairTask(filePath: string): Promise<PlaybackRepairDiagnosis>;

    /**
     * 删除整组标记。
     *
     * @param groupKey 组标识。
     */
    removeRepairGroup(groupKey: string): Promise<void>;

    /**
     * 删除修复记录（不删除源媒体）。
     *
     * @param filePath 媒体绝对路径。
     */
    removeRepairTask(filePath: string): Promise<void>;

    /**
     * 清理应用重启前遗留的进行中记录。
     */
    recoverInterruptedTasks(): Promise<void>;

    /**
     * 列出文件夹里的全部媒体文件。
     *
     * @param folders 待扫描的文件夹绝对路径。
     */
    listFolderVideos(folders: string[]): Promise<FolderVideos[]>;

    /**
     * 丢弃某个媒体的受管修复缓存产物，回到原始媒体播放。
     *
     * @param request 源媒体与受管缓存产物绝对路径。
     * @returns 产物存在并被删除时返回 `true`。
     * @throws 传入产物路径不在受管缓存目录内时直接抛错，严禁误删用户源文件。
     */
    discardRepairOutput(request: PlaybackRepairDiscardRequest): Promise<boolean>;

    /**
     * 查询受管修复缓存占用的空间与文件数量。
     */
    getCacheSummary(): Promise<RepairCacheSummary>;

    /**
     * 清理所有闲置的播放修复缓存，并同步更新已失效的完成记录。
     */
    clearRepairCache(): Promise<RepairCacheClearResult>;

    /**
     * 批量检查哪些源媒体当前已存在未过期的受管修复缓存。
     *
     * @param filePaths 源媒体绝对路径列表。
     * @returns 命中有效受管缓存的源媒体绝对路径子集。
     */
    checkCachedFiles(filePaths: string[]): Promise<string[]>;

    /**
     * 清空队列中已结束的任务记录（保留待检查/待修复/修复中任务，不删除受管修复版文件）。
     */
    clearCompletedTasks(): Promise<void>;

    /**
     * 列出受管目录中当前生效的全部修复版媒体记录（含占用体积与源文件路径）。
     */
    listRepairedMedia(): Promise<RepairedMediaItem[]>;
}

/**
 * 负责播放修复用例的完整业务流程。
 */
@injectable()
export class PlaybackRepairServiceImpl implements PlaybackRepairService {
    private logger = getMainLogger('PlaybackRepairService');

    /** 正在进行的修复记录表，按规范化源路径去重。 */
    private readonly runningRepairs = new Map<string, RunningRepairEntry>();

    /** 正在运行的修复取消句柄表。 */
    private readonly runningCancellations = new Map<string, RepairCancellation>();

    /**
     * 创建播放修复用例服务。
     *
     * @param rendererEvents 渲染进程事件推送端口。
     * @param ffmpegService FFmpeg 基础能力服务。
     * @param storageDirectoryProvider 外部路径权限恢复服务。
     * @param fileSystemGateway 文件系统访问入口。
     * @param repairCacheService 受管修复缓存服务。
     * @param playbackCapabilityService 播放能力学习缓存。
     * @param repairTaskRepository 修复记录仓储。
     * @param repairGroupRepository 修复名单组标记仓储。
     */
    constructor(
        @inject(TYPES.RendererEvents) private readonly rendererEvents: RendererEvents,
        @inject(TYPES.FfmpegService) private readonly ffmpegService: FfmpegService,
        @inject(TYPES.StorageDirectoryProvider) private readonly storageDirectoryProvider: StorageDirectoryProvider,
        @inject(TYPES.FileSystemGateway) private readonly fileSystemGateway: FileSystemGateway,
        @inject(TYPES.RepairCacheService) private readonly repairCacheService: RepairCacheService,
        @inject(TYPES.PlaybackCapabilityService) private readonly playbackCapabilityService: PlaybackCapabilityService,
        @inject(TYPES.RepairTaskRepository) private readonly repairTaskRepository: RepairTaskRepository,
        @inject(TYPES.RepairGroupRepository) private readonly repairGroupRepository: RepairGroupRepository,
    ) {}

    /** @inheritdoc */
    public async diagnose(filePath: string): Promise<PlaybackRepairDiagnosis> {
        await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(filePath);
        await this.assertRepairableSource(filePath);

        const [snapshot, cachedOutputPath] = await Promise.all([
            this.collectSnapshot(filePath),
            this.repairCacheService.findFreshOutput(filePath),
        ]);

        if (cachedOutputPath) {
            return {
                filePath,
                needsRepair: false,
                reason: 'already-repaired',
                outputPath: cachedOutputPath,
                usingCachedOutput: true,
                durationSeconds: snapshot.durationSeconds,
                videoWidth: snapshot.videoWidth,
                videoHeight: snapshot.videoHeight,
                videoCodec: snapshot.facts.videoCodec,
                audioCodec: snapshot.facts.audioCodec,
                videoSignature: snapshot.videoSignature,
                audioSignature: snapshot.audioSignature,
                videoContentType: snapshot.videoContentType,
                audioContentType: snapshot.audioContentType,
                hasVideoStream: snapshot.facts.hasVideoStream,
                hasAudioStream: snapshot.facts.hasAudioStream,
                audioTracks: snapshot.audioTracks,
                selectedAudioStreamIndex: snapshot.selectedAudioStreamIndex,
                mp3BitrateMode: snapshot.facts.mp3BitrateMode,
            };
        }

        const learned = await this.playbackCapabilityService.getOverlay(
            snapshot.videoSignature,
            snapshot.audioSignature,
        );
        const decision = decideRepair(snapshot.facts, learned);
        const targetPaths = decision.needsRepair && decision.recipe
            ? await this.repairCacheService.resolvePaths(filePath, !snapshot.facts.hasVideoStream)
            : undefined;
        const hardwareAccelerated = decision.recipe === 'full-transcode'
            ? await this.ffmpegService.isHardwareRepairAvailable()
            : undefined;

        return {
            filePath,
            needsRepair: decision.needsRepair,
            reason: decision.reason,
            recipe: decision.recipe,
            effortTier: decision.recipe ? estimateRepairEffort(decision.recipe) : undefined,
            estimatedOutputBytes: decision.recipe
                ? estimateOutputBytes(decision.recipe, snapshot.sourceSizeBytes, snapshot.durationSeconds)
                : undefined,
            hardwareAccelerated,
            outputPath: targetPaths?.outputPath,
            usingCachedOutput: false,
            durationSeconds: snapshot.durationSeconds,
            videoWidth: snapshot.videoWidth,
            videoHeight: snapshot.videoHeight,
            videoCodec: snapshot.facts.videoCodec,
            audioCodec: snapshot.facts.audioCodec,
            videoSignature: snapshot.videoSignature,
            audioSignature: snapshot.audioSignature,
            videoContentType: snapshot.videoContentType,
            audioContentType: snapshot.audioContentType,
            hasVideoStream: snapshot.facts.hasVideoStream,
            hasAudioStream: snapshot.facts.hasAudioStream,
            audioTracks: snapshot.audioTracks,
            selectedAudioStreamIndex: snapshot.selectedAudioStreamIndex,
            mp3BitrateMode: snapshot.facts.mp3BitrateMode,
        };
    }

    /** @inheritdoc */
    public startRepair(request: PlaybackRepairStartRequest): Promise<PlaybackRepairStartResult> {
        const key = normalizeMediaKey(request.filePath);
        const running = this.runningRepairs.get(key);
        if (running) {
            this.logger.info('reuse running repair', { filePath: request.filePath });
            return running.started;
        }

        const entry = new RunningRepairEntry((self) => this.beginRepair(request, key, self));
        this.runningRepairs.set(key, entry);
        return entry.started;
    }

    /** @inheritdoc */
    public cancelRepair(filePath: string): Promise<void> {
        const key = normalizeMediaKey(filePath);
        const cancellation = this.runningCancellations.get(key);
        if (!cancellation) {
            this.logger.debug('cancel requested for idle repair', { filePath });
            return Promise.resolve();
        }
        this.logger.info('repair cancel requested', { filePath });
        cancellation.requestCancel();
        return Promise.resolve();
    }

    /** @inheritdoc */
    public async enqueueRepairTasks(request: RepairEnqueueRequest): Promise<RepairEnqueueResult> {
        const filePaths = [...new Set(request.filePaths)];
        if (filePaths.length === 0) {
            return { groupKey: '', addedFiles: [] };
        }

        for (const filePath of filePaths) {
            await this.assertRepairableSource(filePath);
        }

        if (request.mergeIntoUngrouped) {
            const addedFiles: string[] = [];
            for (const filePath of filePaths) {
                const existingTask = await this.repairTaskRepository.findByFilePath(filePath);
                if (!existingTask) {
                    await this.repairTaskRepository.createIfAbsent({ filePath });
                    addedFiles.push(filePath);
                }
            }
            return { groupKey: '', addedFiles };
        }

        const groupKey = buildGroupKey(request.source, request.path, filePaths);
        const existing = new Set(
            (await this.repairGroupRepository.listMemberships())
                .filter((membership) => membership.groupKey === groupKey)
                .map((membership) => membership.filePath),
        );

        for (const filePath of filePaths) {
            await this.repairTaskRepository.createIfAbsent({ filePath });
        }
        await this.repairGroupRepository.addMemberships(filePaths.map((filePath) => ({
            groupKey,
            source: request.source,
            path: request.path,
            filePath,
        })));
        return {
            groupKey,
            addedFiles: filePaths.filter((filePath) => !existing.has(filePath)),
        };
    }

    /** @inheritdoc */
    public async listRepairGroups(): Promise<RepairGroup[]> {
        const [tasks, memberships] = await Promise.all([
            this.repairTaskRepository.list(),
            this.repairGroupRepository.listMemberships(),
        ]);
        const enrichedTasks = await Promise.all(
            tasks.map(async (task) => {
                const freshCachePath = await this.repairCacheService.findFreshOutput(task.file);
                if (!freshCachePath) {
                    return {
                        ...task,
                        hasFreshCache: false,
                        cachedSizeBytes: undefined,
                    };
                }
                const cachedSizeBytes = await this.fileSystemGateway.getFileSize(freshCachePath);
                return {
                    ...task,
                    outputPath: freshCachePath,
                    hasFreshCache: true,
                    cachedSizeBytes,
                };
            }),
        );

        const taskByFile = new Map(enrichedTasks.map((task) => [task.file, task]));
        const groups = new Map<string, RepairGroup>();
        const grouped = new Set<string>();

        for (const membership of memberships) {
            const task = taskByFile.get(membership.filePath);
            if (!task) {
                this.logger.warn('orphan repair group membership', {
                    groupKey: membership.groupKey,
                    filePath: membership.filePath,
                });
                continue;
            }
            const group = groups.get(membership.groupKey) ?? {
                key: membership.groupKey,
                source: membership.source,
                path: membership.path,
                tasks: [],
            };
            group.tasks.push(task);
            groups.set(membership.groupKey, group);
            grouped.add(membership.filePath);
        }

        const ungrouped = enrichedTasks.filter((task) => !grouped.has(task.file));
        if (ungrouped.length > 0) {
            groups.set('', { key: '', source: 'files', tasks: ungrouped });
        }
        return [...groups.values()];
    }

    /** @inheritdoc */
    public async probeRepairTask(filePath: string): Promise<PlaybackRepairDiagnosis> {
        const diagnosis = await this.diagnose(filePath);
        const existing = await this.repairTaskRepository.findByFilePath(filePath);
        const updatable = !existing
            || existing.status === RepairTaskState.INIT
            || existing.status === RepairTaskState.TODO
            || (existing.status === RepairTaskState.DONE && (existing.reason === 'playable' || diagnosis.needsRepair));
        if (!updatable) {
            return diagnosis;
        }

        await this.recordRepairResult(filePath, {
            status: diagnosis.needsRepair ? RepairTaskState.TODO : RepairTaskState.DONE,
            reason: diagnosis.reason,
            recipe: diagnosis.recipe ?? null,
            outputPath: diagnosis.outputPath ?? null,
        });
        return diagnosis;
    }

    /** @inheritdoc */
    public async removeRepairTask(filePath: string): Promise<void> {
        await this.repairGroupRepository.removeFileFromAllGroups(filePath);
        await this.repairTaskRepository.deleteByFilePath(filePath);
    }

    /** @inheritdoc */
    public async removeRepairGroup(groupKey: string): Promise<void> {
        const memberships = await this.repairGroupRepository.listMemberships();
        const files = memberships
            .filter((membership) => membership.groupKey === groupKey)
            .map((membership) => membership.filePath);
        await this.repairGroupRepository.removeGroup(groupKey);

        for (const filePath of files) {
            const remaining = await this.repairGroupRepository.listGroupKeysOfFile(filePath);
            if (remaining.length === 0) {
                await this.repairTaskRepository.deleteByFilePath(filePath);
            }
        }
    }

    /** @inheritdoc */
    public recoverInterruptedTasks(): Promise<void> {
        return this.repairTaskRepository.markActiveAsInterrupted();
    }

    /** @inheritdoc */
    public async listFolderVideos(folders: string[]): Promise<FolderVideos[]> {
        const result: FolderVideos[] = [];
        for (const folder of folders) {
            await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(folder);
            const fileNames = await this.fileSystemGateway.listFileNames(folder);
            const videos = fileNames
                .filter((fileName) => MediaUtil.isMedia(fileName))
                .map((fileName) => path.join(folder, fileName));
            result.push({ folder, videos });
        }
        return result;
    }

    /** @inheritdoc */
    public async discardRepairOutput(request: PlaybackRepairDiscardRequest): Promise<boolean> {
        const { filePath, outputPath } = request;
        if (!await this.repairCacheService.isCachePath(outputPath)) {
            throw new Error(`拒绝删除非受管修复缓存文件：${outputPath}`);
        }
        const discarded = await this.fileSystemGateway.fileExists(outputPath);
        if (filePath) {
            const paths = await this.repairCacheService.resolvePaths(filePath, MediaUtil.isAudio(outputPath));
            await this.fileSystemGateway.removeFileIfExists(paths.tempPath);
            await this.fileSystemGateway.removeFileIfExists(paths.subtitlePath);
            await this.fileSystemGateway.removeFileIfExists(paths.metadataPath);
            if (discarded) {
                await this.fileSystemGateway.removeFileIfExists(outputPath);
            }
            await this.recordRepairResult(filePath, {
                status: RepairTaskState.DISCARDED,
                outputPath: null,
            });
        } else {
            // 缺少元数据的历史遗留产物：按产物同键清理媒体/字幕/元数据/临时文件
            const dir = path.dirname(outputPath);
            const key = path.basename(outputPath, path.extname(outputPath));
            await this.fileSystemGateway.removeFileIfExists(`${outputPath}.part`);
            await this.fileSystemGateway.removeFileIfExists(path.join(dir, `${key}.srt`));
            await this.fileSystemGateway.removeFileIfExists(path.join(dir, `${key}.meta.json`));
            if (discarded) {
                await this.fileSystemGateway.removeFileIfExists(outputPath);
            }
        }
        return discarded;
    }

    /** @inheritdoc */
    public getCacheSummary(): Promise<RepairCacheSummary> {
        return this.repairCacheService.getSummary();
    }

    /** @inheritdoc */
    public async clearRepairCache(): Promise<RepairCacheClearResult> {
        const protectedPaths = new Set<string>();
        for (const entry of this.runningRepairs.values()) {
            for (const p of entry.protectedPaths) {
                protectedPaths.add(p);
            }
        }
        const result = await this.repairCacheService.clearCache(protectedPaths);
        // 清理完缓存后，把没有在跑且曾指向缓存产物的 DONE 记录标记回待重新评估状态，避免界面显示过期的「已修复」。
        const tasks = await this.repairTaskRepository.list();
        for (const task of tasks) {
            const key = normalizeMediaKey(task.file);
            if (this.runningRepairs.has(key)) {
                continue;
            }
            if (task.status === RepairTaskState.DONE && task.outputPath && !await this.fileSystemGateway.fileExists(task.outputPath)) {
                await this.repairTaskRepository.updateByFilePath(task.file, {
                    status: RepairTaskState.DISCARDED,
                    outputPath: null,
                });
            }
        }
        return result;
    }

    /** @inheritdoc */
    public async checkCachedFiles(filePaths: string[]): Promise<string[]> {
        const unique = [...new Set(filePaths)];
        const cached: string[] = [];
        for (const filePath of unique) {
            if (await this.repairCacheService.findFreshOutput(filePath)) {
                cached.push(filePath);
            }
        }
        return cached;
    }

    /** @inheritdoc */
    public async clearCompletedTasks(): Promise<void> {
        const tasks = await this.repairTaskRepository.list();
        for (const task of tasks) {
            if (
                task.status === RepairTaskState.INIT
                || task.status === RepairTaskState.TODO
                || task.status === RepairTaskState.IN_PROGRESS
            ) {
                continue;
            }
            if (this.runningRepairs.has(normalizeMediaKey(task.file))) {
                continue;
            }
            await this.repairGroupRepository.removeFileFromAllGroups(task.file);
            await this.repairTaskRepository.deleteByFilePath(task.file);
        }
    }

    /** @inheritdoc */
    public async listRepairedMedia(): Promise<RepairedMediaItem[]> {
        const entries = await this.repairCacheService.listEntries();
        if (entries.length === 0) {
            return [];
        }
        const tasks = await this.repairTaskRepository.list();
        const taskByOutputPath = new Map(
            tasks
                .filter((task) => Boolean(task.outputPath))
                .map((task) => [path.resolve(task.outputPath!), task]),
        );

        const items: RepairedMediaItem[] = [];
        for (const entry of entries) {
            const matchedTask = taskByOutputPath.get(path.resolve(entry.outputPath));
            const filePath = entry.metadata?.sourcePath ?? matchedTask?.file ?? '';
            const recipe = entry.metadata?.recipe ?? matchedTask?.recipe;
            const sourceExists = filePath ? await this.fileSystemGateway.fileExists(filePath) : false;
            items.push({
                filePath,
                outputPath: entry.outputPath,
                recipe,
                sizeBytes: entry.sizeBytes,
                updatedAt: entry.updatedAt,
                sourceExists,
            });
        }
        return items;
    }

    /**
     * 执行诊断并启动后台修复；无论成功失败都会释放占位。
     */
    private async beginRepair(
        request: PlaybackRepairStartRequest,
        runningKey: string,
        entry: RunningRepairEntry,
    ): Promise<PlaybackRepairStartResult> {
        const { filePath, forceRecipe, audioStreamIndex } = request;
        try {
            await this.storageDirectoryProvider.ensurePathAccessPermissionIfExists(filePath);
            await this.assertRepairableSource(filePath);

            const snapshot = await this.collectSnapshot(filePath);
            const diagnosis = forceRecipe
                ? await this.buildForcedDiagnosis(filePath, snapshot, forceRecipe, audioStreamIndex)
                : await this.buildAutoDiagnosis(filePath, snapshot, audioStreamIndex);

            if (!diagnosis.needsRepair) {
                this.runningRepairs.delete(runningKey);
                await this.recordRepairResult(filePath, {
                    status: RepairTaskState.DONE,
                    reason: diagnosis.reason,
                    outputPath: diagnosis.outputPath ?? null,
                });
                return { started: false, diagnosis };
            }

            const paths = await this.repairCacheService.resolvePaths(filePath, !snapshot.facts.hasVideoStream);
            entry.protectedPaths.add(paths.outputPath);
            entry.protectedPaths.add(paths.tempPath);
            entry.protectedPaths.add(paths.subtitlePath);
            entry.protectedPaths.add(paths.metadataPath);

            const cancellation = new RepairCancellation();
            this.runningCancellations.set(runningKey, cancellation);
            await this.recordRepairResult(filePath, {
                status: RepairTaskState.IN_PROGRESS,
                recipe: diagnosis.recipe ?? null,
                outputPath: paths.outputPath,
                reason: diagnosis.reason,
            });
            this.emitRepairEvent({ file: filePath, status: RepairTaskState.IN_PROGRESS, progress: 0 });
            void this.executeRepair(filePath, diagnosis, snapshot, paths, audioStreamIndex, cancellation)
                .catch((error: unknown) => {
                    const message = error instanceof Error ? error.message : String(error);
                    this.logger.error('repair task crashed', { job: repairJob(filePath), error });
                    this.emitRepairEvent({ file: filePath, status: RepairTaskState.FAILED, error: message });
                })
                .finally(() => {
                    this.runningRepairs.delete(runningKey);
                    this.runningCancellations.delete(runningKey);
                });
            return { started: true, diagnosis };
        } catch (error) {
            this.runningRepairs.delete(runningKey);
            throw error;
        }
    }

    /**
     * 按正常自动规则构建诊断结论（若存在新鲜缓存且未指定强制重做则返回无需重复修复）。
     */
    private async buildAutoDiagnosis(
        filePath: string,
        snapshot: CollectedMediaSnapshot,
        audioStreamIndex?: number,
    ): Promise<PlaybackRepairDiagnosis> {
        const cachedOutputPath = await this.repairCacheService.findFreshOutput(filePath);
        if (cachedOutputPath && audioStreamIndex === undefined) {
            return {
                filePath,
                needsRepair: false,
                reason: 'already-repaired',
                outputPath: cachedOutputPath,
                usingCachedOutput: true,
                durationSeconds: snapshot.durationSeconds,
                videoWidth: snapshot.videoWidth,
                videoHeight: snapshot.videoHeight,
                videoCodec: snapshot.facts.videoCodec,
                audioCodec: snapshot.facts.audioCodec,
                videoSignature: snapshot.videoSignature,
                audioSignature: snapshot.audioSignature,
                videoContentType: snapshot.videoContentType,
                audioContentType: snapshot.audioContentType,
                hasVideoStream: snapshot.facts.hasVideoStream,
                hasAudioStream: snapshot.facts.hasAudioStream,
                audioTracks: snapshot.audioTracks,
                selectedAudioStreamIndex: snapshot.selectedAudioStreamIndex,
                mp3BitrateMode: snapshot.facts.mp3BitrateMode,
            };
        }

        const learned = await this.playbackCapabilityService.getOverlay(
            snapshot.videoSignature,
            snapshot.audioSignature,
        );
        const decision = decideRepair(snapshot.facts, learned);
        const paths = decision.needsRepair && decision.recipe
            ? await this.repairCacheService.resolvePaths(filePath, !snapshot.facts.hasVideoStream)
            : undefined;
        const hardwareAccelerated = decision.recipe === 'full-transcode'
            ? await this.ffmpegService.isHardwareRepairAvailable()
            : undefined;

        return {
            filePath,
            needsRepair: decision.needsRepair,
            reason: decision.reason,
            recipe: decision.recipe,
            effortTier: decision.recipe ? estimateRepairEffort(decision.recipe) : undefined,
            estimatedOutputBytes: decision.recipe
                ? estimateOutputBytes(decision.recipe, snapshot.sourceSizeBytes, snapshot.durationSeconds)
                : undefined,
            hardwareAccelerated,
            outputPath: paths?.outputPath,
            usingCachedOutput: false,
            durationSeconds: snapshot.durationSeconds,
            videoWidth: snapshot.videoWidth,
            videoHeight: snapshot.videoHeight,
            videoCodec: snapshot.facts.videoCodec,
            audioCodec: snapshot.facts.audioCodec,
            videoSignature: snapshot.videoSignature,
            audioSignature: snapshot.audioSignature,
            videoContentType: snapshot.videoContentType,
            audioContentType: snapshot.audioContentType,
            hasVideoStream: snapshot.facts.hasVideoStream,
            hasAudioStream: snapshot.facts.hasAudioStream,
            audioTracks: snapshot.audioTracks,
            selectedAudioStreamIndex: audioStreamIndex ?? snapshot.selectedAudioStreamIndex,
            mp3BitrateMode: snapshot.facts.mp3BitrateMode,
        };
    }

    /**
     * 构造「用户强制修复」或「切换音轨重生成」用的诊断结论。
     */
    private async buildForcedDiagnosis(
        filePath: string,
        snapshot: CollectedMediaSnapshot,
        recipe: RepairRecipe,
        audioStreamIndex?: number,
    ): Promise<PlaybackRepairDiagnosis> {
        if (snapshot.facts.hasVideoStream && recipe === 'audio-transcode') {
            throw new Error('视频文件不能只保留音频，请改用更换容器或重新编码');
        }
        if (!snapshot.facts.hasVideoStream && recipe !== 'audio-transcode') {
            throw new Error('纯音频文件只能转为通用 AAC 音频');
        }
        const paths = await this.repairCacheService.resolvePaths(filePath, !snapshot.facts.hasVideoStream);
        const hardwareAccelerated = recipe === 'full-transcode'
            ? await this.ffmpegService.isHardwareRepairAvailable()
            : undefined;

        return {
            filePath,
            needsRepair: true,
            reason: 'playable',
            recipe,
            effortTier: estimateRepairEffort(recipe),
            estimatedOutputBytes: estimateOutputBytes(recipe, snapshot.sourceSizeBytes, snapshot.durationSeconds),
            hardwareAccelerated,
            outputPath: paths.outputPath,
            usingCachedOutput: false,
            durationSeconds: snapshot.durationSeconds,
            videoWidth: snapshot.videoWidth,
            videoHeight: snapshot.videoHeight,
            videoCodec: snapshot.facts.videoCodec,
            audioCodec: snapshot.facts.audioCodec,
            videoSignature: snapshot.videoSignature,
            audioSignature: snapshot.audioSignature,
            videoContentType: snapshot.videoContentType,
            audioContentType: snapshot.audioContentType,
            hasVideoStream: snapshot.facts.hasVideoStream,
            hasAudioStream: snapshot.facts.hasAudioStream,
            audioTracks: snapshot.audioTracks,
            selectedAudioStreamIndex: audioStreamIndex ?? snapshot.selectedAudioStreamIndex,
            mp3BitrateMode: snapshot.facts.mp3BitrateMode,
        };
    }

    /**
     * 收集源媒体完整流事实与能力签名（不再跳过非 MP3 纯音频探测）。
     */
    private async collectSnapshot(filePath: string): Promise<CollectedMediaSnapshot> {
        const fileName = path.basename(filePath);
        const [mp3BitrateMode, info, fileSize] = await Promise.all([
            path.extname(fileName).toLowerCase() === '.mp3'
                ? this.detectBitrateMode(filePath)
                : Promise.resolve(undefined),
            this.ffmpegService.getVideoInfo(filePath),
            this.fileSystemGateway.getFileSize(filePath),
        ]);

        const isAudioFile = MediaUtil.isAudio(fileName);
        const hasVideoStream = !isAudioFile && typeof info.videoCodec === 'string' && info.videoCodec.length > 0;
        const hasAudioStream = typeof info.audioCodec === 'string' && info.audioCodec.length > 0;
        const isHdr = hasVideoStream && isHdrTransfer(info.videoColorTransfer);

        const facts: PlaybackFacts = {
            fileName,
            hasVideoStream,
            hasAudioStream,
            containerFormat: info.containerFormat,
            videoCodec: info.videoCodec,
            videoProfile: info.videoProfile,
            videoPixFmt: info.videoPixFmt,
            videoCodecTag: info.videoCodecTag,
            videoColorTransfer: info.videoColorTransfer,
            audioCodec: info.audioCodec,
            audioChannels: info.audioChannels,
            mp3BitrateMode,
        };

        return {
            facts,
            sourceSizeBytes: info.size > 0 ? info.size : fileSize,
            durationSeconds: info.duration,
            videoProfile: info.videoProfile,
            videoLevel: info.videoLevel,
            videoWidth: info.videoWidth,
            videoHeight: info.videoHeight,
            videoSignature: hasVideoStream
                ? buildVideoCapabilitySignature({
                    codec: info.videoCodec,
                    profile: info.videoProfile,
                    pixFmt: info.videoPixFmt,
                })
                : undefined,
            audioSignature: hasAudioStream
                ? buildAudioCapabilitySignature({
                    codec: info.audioCodec,
                    channels: info.audioChannels,
                })
                : undefined,
            videoContentType: hasVideoStream
                ? buildVideoContentType({
                    codec: info.videoCodec,
                    profile: info.videoProfile,
                    level: info.videoLevel,
                    pixFmt: info.videoPixFmt,
                })
                : undefined,
            audioContentType: hasAudioStream ? buildAudioContentType(info.audioCodec) : undefined,
            audioTracks: info.audioTracks,
            selectedAudioStreamIndex: info.selectedAudioStreamIndex,
            isHdr,
        };
    }

    /**
     * 读取文件头部并判定 MP3 码率模式。
     */
    private async detectBitrateMode(filePath: string): Promise<Mp3BitrateMode> {
        const header = await this.fileSystemGateway.readBinaryFileSlice(filePath, MP3_HEADER_BYTES);
        return detectMp3BitrateMode(header);
    }

    /**
     * 校验待修复媒体存在且非空。
     */
    private async assertRepairableSource(inputFile: string): Promise<void> {
        if (!MediaUtil.isMedia(inputFile)) {
            throw new Error(`不支持修复的媒体格式：${inputFile}`);
        }
        if (!await this.fileSystemGateway.fileExists(inputFile)) {
            throw new Error(`待修复的媒体文件不存在：${inputFile}`);
        }
        if (await this.fileSystemGateway.getFileSize(inputFile) === 0) {
            throw new Error(`待修复的媒体文件为空：${inputFile}`);
        }
    }

    /**
     * 执行修复任务并推送单调递增的进度与终态事件。
     */
    private async executeRepair(
        inputFile: string,
        diagnosis: PlaybackRepairDiagnosis,
        snapshot: CollectedMediaSnapshot,
        paths: { outputPath: string; tempPath: string; subtitlePath: string },
        audioStreamIndex: number | undefined,
        cancellation: RepairCancellation,
    ): Promise<void> {
        const recipe = diagnosis.recipe;
        if (!recipe) {
            throw new Error(`修复诊断缺少配方：${diagnosis.filePath}`);
        }

        const hasSubtitleStage = recipe !== 'audio-transcode';
        let currentProgress = 0;
        const emitMonotonicProgress = (targetProgress: number): void => {
            const clamped = Math.max(currentProgress, Math.min(99, Math.round(targetProgress)));
            currentProgress = clamped;
            this.emitRepairEvent({ file: inputFile, status: RepairTaskState.IN_PROGRESS, progress: clamped });
        };

        try {
            emitMonotonicProgress(0);
            await this.repairMedia(
                inputFile,
                paths,
                recipe,
                diagnosis,
                snapshot,
                audioStreamIndex,
                (rawProgress) => {
                    const scaled = hasSubtitleStage ? rawProgress * 0.95 : rawProgress * 0.99;
                    emitMonotonicProgress(scaled);
                },
                cancellation,
            );

            if (hasSubtitleStage) {
                emitMonotonicProgress(96);
                await this.extractSubtitleIfNeeded(
                    inputFile,
                    paths.subtitlePath,
                    (rawProgress) => {
                        emitMonotonicProgress(96 + rawProgress * 0.03);
                    },
                    cancellation,
                );
            }

            await this.repairCacheService.writeMetadata(inputFile, {
                sourcePath: inputFile,
                recipe,
                createdAt: Date.now(),
            });
            this.logger.info('repair finished', { job: repairJob(inputFile), outputPath: paths.outputPath });
            this.emitRepairEvent({ file: inputFile, status: RepairTaskState.DONE, progress: 100 });
            await this.recordRepairResult(inputFile, {
                status: RepairTaskState.DONE,
                recipe,
                outputPath: paths.outputPath,
            });
        } catch (error) {
            if (this.confirmUserCancellation(cancellation, error)) {
                this.logger.info('repair cancelled', { job: repairJob(inputFile) });
                this.emitRepairEvent({ file: inputFile, status: RepairTaskState.CANCELLED, error: '已取消修复' });
                await this.recordRepairResult(inputFile, {
                    status: RepairTaskState.CANCELLED,
                    error: '已取消修复',
                });
                return;
            }

            const message = error instanceof Error ? error.message : String(error);
            this.logger.error('repair failed', { job: repairJob(inputFile), error });
            this.emitRepairEvent({ file: inputFile, status: RepairTaskState.FAILED, error: message });
            await this.recordRepairResult(inputFile, {
                status: RepairTaskState.FAILED,
                recipe,
                outputPath: paths.outputPath,
                error: message,
            });
        }
    }

    /**
     * 写入修复记录。
     */
    private async recordRepairResult(
        filePath: string,
        patch: Parameters<RepairTaskRepository['updateByFilePath']>[1],
    ): Promise<void> {
        const existing = await this.repairTaskRepository.findByFilePath(filePath);
        if (!existing) {
            await this.repairTaskRepository.createIfAbsent({ filePath });
        }
        await this.repairTaskRepository.updateByFilePath(filePath, patch);
    }

    /**
     * 执行修复命令，落盘到 `.part` 临时文件并校验通过后再原子改名发布到受管缓存。
     */
    private async repairMedia(
        inputFile: string,
        paths: { outputPath: string; tempPath: string; subtitlePath: string },
        recipe: RepairRecipe,
        diagnosis: PlaybackRepairDiagnosis,
        snapshot: CollectedMediaSnapshot,
        audioStreamIndex: number | undefined,
        onProgress: (progress: number) => void,
        cancellation: RepairCancellation,
    ): Promise<void> {
        const { outputPath, tempPath } = paths;
        await this.fileSystemGateway.removeFileIfExists(tempPath);
        let published = false;
        try {
            await this.ffmpegService.repair({
                job: repairJob(inputFile),
                inputFile,
                outputFile: tempPath,
                recipe,
                videoCodec: snapshot.facts.videoCodec,
                audioStreamIndex: audioStreamIndex ?? snapshot.selectedAudioStreamIndex,
                isHdr: snapshot.isHdr,
                onProgress,
                registerCancel: (cancel) => cancellation.registerHandle(cancel),
            });

            if (!await this.hasNonEmptyFile(tempPath)) {
                throw new Error(`修复未生成有效文件：${outputPath}`);
            }

            await this.verifyRepairedMedia(tempPath, diagnosis, snapshot.durationSeconds);
            await this.fileSystemGateway.moveFile(tempPath, outputPath);
            published = true;
        } catch (error) {
            await this.fileSystemGateway.removeFileIfExists(tempPath);
            if (published) {
                await this.fileSystemGateway.removeFileIfExists(outputPath);
            }
            throw error;
        }
    }

    /**
     * 校验修复产物结构完整、流类型齐全、编码合法且时长未被截断。
     */
    private async verifyRepairedMedia(
        outputPath: string,
        diagnosis: PlaybackRepairDiagnosis,
        sourceDurationSeconds: number,
    ): Promise<void> {
        const output = await this.ffmpegService.getVideoInfo(outputPath);
        if (!(output.duration > 0)) {
            throw new Error('修复产物的时长为 0，无法播放');
        }
        if (diagnosis.hasVideoStream && !output.videoCodec) {
            throw new Error('修复产物缺少视频流');
        }
        if (diagnosis.hasAudioStream && !output.audioCodec) {
            throw new Error('修复产物缺少音轨');
        }
        if (output.videoCodec && !isCopyableVideoCodec(output.videoCodec)) {
            throw new Error(`修复产物的视频编码仍不受播放器支持：${output.videoCodec}`);
        }
        if (output.audioCodec && !isCopyableAudioCodec(output.audioCodec)) {
            throw new Error(`修复产物的音频编码仍不受播放器支持：${output.audioCodec}`);
        }
        if (!diagnosis.hasVideoStream) {
            return;
        }

        const tolerance = Math.max(3, sourceDurationSeconds * 0.01);
        if (sourceDurationSeconds > 0 && Math.abs(sourceDurationSeconds - output.duration) > tolerance) {
            throw new Error(
                `修复产物时长异常：源 ${sourceDurationSeconds.toFixed(1)}s，产物 ${output.duration.toFixed(1)}s`,
            );
        }
    }

    /**
     * 提取内嵌文本字幕到受管缓存目录（优先英语）。
     */
    private async extractSubtitleIfNeeded(
        inputFile: string,
        subtitleFile: string,
        onProgress: (progress: number) => void,
        cancellation: RepairCancellation,
    ): Promise<boolean> {
        if (await this.hasNonEmptyFile(subtitleFile)) {
            return true;
        }

        const tempPath = `${subtitleFile}.part`;
        try {
            await this.fileSystemGateway.removeFileIfExists(tempPath);
            const extracted = await this.ffmpegService.extractSubtitles({
                job: repairJob(inputFile),
                inputFile,
                outputFile: tempPath,
                onProgress,
                registerCancel: (cancel) => cancellation.registerHandle(cancel),
            });

            if (extracted && await this.hasNonEmptyFile(tempPath)) {
                await this.fileSystemGateway.moveFile(tempPath, subtitleFile);
                return true;
            }

            await this.fileSystemGateway.removeFileIfExists(tempPath);
            return false;
        } catch (error) {
            await this.fileSystemGateway.removeFileIfExists(tempPath);
            if (error instanceof CancelByUserError) {
                throw error;
            }
            return false;
        }
    }

    /**
     * 判断路径是否指向非空文件。
     */
    private async hasNonEmptyFile(filePath: string): Promise<boolean> {
        if (!await this.fileSystemGateway.fileExists(filePath)) {
            return false;
        }
        return await this.fileSystemGateway.getFileSize(filePath) > 0;
    }

    /**
     * 确认异常是否来自当前修复的用户取消请求。
     */
    private confirmUserCancellation(cancellation: RepairCancellation, error: unknown): boolean {
        return error instanceof CancelByUserError && cancellation.isRequested;
    }

    /**
     * 推送修复状态事件到渲染进程。
     */
    private emitRepairEvent(event: RepairTaskEvent): void {
        this.rendererEvents.repairTaskUpdate(event);
    }
}
