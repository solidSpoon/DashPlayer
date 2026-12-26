/**
 * 播放修复用例服务：受管缓存隔离、并发守护、临时文件原子发布、多音轨透传、缓存清理与取消。
 */
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MemoryFileSystemGateway } from '@/test/memory-file-system-gateway';
import { createMemoryDb, type MemoryDb } from '@/test/database';
import RepairTaskRepositoryImpl from '@/backend/infrastructure/db/repositories/RepairTaskRepositoryImpl';
import RepairGroupRepositoryImpl from '@/backend/infrastructure/db/repositories/RepairGroupRepositoryImpl';
import { PlaybackRepairServiceImpl } from '@/backend/services/PlaybackRepairService';
import { RepairCacheServiceImpl } from '@/backend/services/RepairCacheService';
import { getRepairCachePaths } from '@/backend/services/repair-cache-paths';
import type RendererEvents from '@/backend/services/gateways/renderer/RendererEvents';
import type FfmpegService from '@/backend/services/FfmpegService';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import type PlaybackCapabilityService from '@/backend/services/PlaybackCapabilityService';
import { CancelByUserError } from '@/backend/utils/errors/errors';
import { RepairTaskState } from '@/common/contracts/playback-repair';

vi.mock('@/backend/infrastructure/logger', () => ({
    getMainLogger: () => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

const CACHE_DIR = '/library/repair_cache';
const SOURCE = '/media/a.mkv';
const CACHE_PATHS = getRepairCachePaths(CACHE_DIR, SOURCE, false);
const OUTPUT = CACHE_PATHS.outputPath;
const TEMP = CACHE_PATHS.tempPath;

describe('播放修复用例服务', () => {
    let memoryDb: MemoryDb;
    let fsGateway: MemoryFileSystemGateway;
    let repairTaskRepository: RepairTaskRepositoryImpl;
    let repairGroupRepository: RepairGroupRepositoryImpl;
    let repairCacheService: RepairCacheServiceImpl;
    let rendererEvents: { repairTaskUpdate: ReturnType<typeof vi.fn> };
    let ffmpeg: {
        getVideoInfo: ReturnType<typeof vi.fn>;
        repair: ReturnType<typeof vi.fn>;
        extractSubtitles: ReturnType<typeof vi.fn>;
        isHardwareRepairAvailable: ReturnType<typeof vi.fn>;
    };
    let service: PlaybackRepairServiceImpl;
    let writtenWhileRepairing: string[];

    beforeEach(() => {
        memoryDb = createMemoryDb();
        repairTaskRepository = new RepairTaskRepositoryImpl(memoryDb.db);
        repairGroupRepository = new RepairGroupRepositoryImpl(memoryDb.db);
        fsGateway = new MemoryFileSystemGateway();
        fsGateway.files.set(SOURCE, 'x'.repeat(1024));
        fsGateway.directories.add(CACHE_DIR);
        writtenWhileRepairing = [];
        rendererEvents = {
            repairTaskUpdate: vi.fn(),
        };
        ffmpeg = {
            getVideoInfo: vi.fn(async () => ({
                duration: 100,
                videoCodec: 'h264',
                videoProfile: 'High',
                videoPixFmt: 'yuv420p',
                audioCodec: 'aac',
                audioChannels: 2,
            })),
            repair: vi.fn(async (args: { outputFile: string }) => {
                writtenWhileRepairing.push(args.outputFile);
                fsGateway.files.set(args.outputFile, 'y'.repeat(2048));
            }),
            extractSubtitles: vi.fn(async () => false),
            isHardwareRepairAvailable: vi.fn(async () => false),
        };
        const storage = {
            resolveDirectory: (target: StorageDirectoryTarget) => target === StorageDirectoryTarget.REPAIR_CACHE ? CACHE_DIR : '/library',
            provideDirectory: vi.fn(async (target: StorageDirectoryTarget) => {
                if (target === StorageDirectoryTarget.REPAIR_CACHE) {
                    return CACHE_DIR;
                }
                return '/library';
            }),
            getRootStatus: vi.fn(),
        } as unknown as StorageDirectoryProvider;
        repairCacheService = new RepairCacheServiceImpl(storage, fsGateway);
        const capability = {
            getOverlay: vi.fn(async () => ({})),
        } as unknown as PlaybackCapabilityService;
        service = new PlaybackRepairServiceImpl(
            rendererEvents as unknown as RendererEvents,
            ffmpeg as unknown as FfmpegService,
            fsGateway,
            repairCacheService,
            capability,
            repairTaskRepository,
            repairGroupRepository,
        );
    });

    afterEach(() => {
        memoryDb.close();
    });

    it('同一文件并发发起时只启动一次修复，两个调用方都拿到启动中的结果', async () => {
        let releaseDiagnose: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
            releaseDiagnose = resolve;
        });
        ffmpeg.getVideoInfo.mockImplementation(async () => {
            await gate;
            return { duration: 100, videoCodec: 'h264', videoPixFmt: 'yuv420p', audioCodec: 'aac' };
        });

        const first = service.startRepair({ filePath: SOURCE });
        const second = service.startRepair({ filePath: SOURCE });
        releaseDiagnose();

        const [firstResult, secondResult] = await Promise.all([first, second]);
        expect(firstResult.started).toBe(true);
        expect(secondResult.started).toBe(true);
        expect(firstResult.diagnosis.needsRepair).toBe(true);
        await vi.waitFor(() => expect(ffmpeg.repair).toHaveBeenCalledTimes(1));
        expect(await repairTaskRepository.list()).toHaveLength(1);
    });

    it('产物写入受管缓存目录临时名，验收通过后原子发布，不污染源文件所在目录', async () => {
        const started = await service.startRepair({ filePath: SOURCE });
        expect(started.started).toBe(true);
        expect(started.diagnosis.outputPath).toBe(OUTPUT);
        expect(path.dirname(started.diagnosis.outputPath!)).toBe(CACHE_DIR);
        expect(await repairTaskRepository.findByFilePath(SOURCE)).toMatchObject({
            status: RepairTaskState.IN_PROGRESS,
            outputPath: OUTPUT,
        });

        await vi.waitFor(async () => {
            expect(await repairTaskRepository.findByFilePath(SOURCE)).toMatchObject({
                status: RepairTaskState.DONE,
            });
        });

        expect(writtenWhileRepairing).toEqual([TEMP]);
        expect(fsGateway.files.has(TEMP)).toBe(false);
        expect(fsGateway.files.has(OUTPUT)).toBe(true);
        expect(fsGateway.files.has('/media/a.html5.mp4')).toBe(false);
        expect(rendererEvents.repairTaskUpdate).toHaveBeenCalledWith(
            expect.objectContaining({ file: SOURCE, status: RepairTaskState.DONE, progress: 100 }),
        );
    });

    it('提取内嵌字幕阶段进度单调递增，绝不从 100% 倒跳回 0%', async () => {
        ffmpeg.repair.mockImplementation(async (args: { outputFile: string; onProgress?: (p: number) => void }) => {
            args.onProgress?.(50);
            args.onProgress?.(100);
            fsGateway.files.set(args.outputFile, 'y'.repeat(2048));
        });
        ffmpeg.extractSubtitles.mockImplementation(async (args: { outputFile: string; onProgress?: (p: number) => void }) => {
            args.onProgress?.(0);
            args.onProgress?.(50);
            fsGateway.files.set(args.outputFile, '1\n00:00:01,000 --> 00:00:02,000\nhello\n');
            return true;
        });

        await service.startRepair({ filePath: SOURCE });
        await vi.waitFor(async () => {
            expect(await repairTaskRepository.findByFilePath(SOURCE)).toMatchObject({ status: RepairTaskState.DONE });
        });

        const progresses = rendererEvents.repairTaskUpdate.mock.calls
            .map(([ev]) => ev.progress as number | undefined)
            .filter((p): p is number => typeof p === 'number');
        for (let i = 1; i < progresses.length; i += 1) {
            expect(progresses[i]).toBeGreaterThanOrEqual(progresses[i - 1]);
        }
        expect(progresses[progresses.length - 1]).toBe(100);
    });

    it('修复中取消：产物不落盘，记录与事件都按已取消收尾', async () => {
        ffmpeg.repair.mockImplementation(async (args: { registerCancel?: (cancel: () => void) => void }) => {
            await new Promise<void>((resolve) => {
                args.registerCancel?.(() => resolve());
            });
            throw new CancelByUserError();
        });

        const started = await service.startRepair({ filePath: SOURCE });
        expect(started.started).toBe(true);

        await service.cancelRepair(SOURCE);

        await vi.waitFor(async () => {
            expect(await repairTaskRepository.findByFilePath(SOURCE)).toMatchObject({
                status: RepairTaskState.CANCELLED,
                error: '已取消修复',
            });
        });
        expect(fsGateway.files.has(OUTPUT)).toBe(false);
        expect(rendererEvents.repairTaskUpdate).toHaveBeenCalledWith(
            expect.objectContaining({ file: SOURCE, status: RepairTaskState.CANCELLED }),
        );
    });

    it('已有受管缓存且未过期时诊断返回已修复，不重复启动转码', async () => {
        fsGateway.files.set(OUTPUT, 'y'.repeat(2048));

        const result = await service.startRepair({ filePath: SOURCE });

        expect(result.started).toBe(false);
        expect(result.diagnosis.usingCachedOutput).toBe(true);
        expect(ffmpeg.repair).not.toHaveBeenCalled();
        expect(await repairTaskRepository.findByFilePath(SOURCE)).toMatchObject({
            status: RepairTaskState.DONE,
            reason: 'already-repaired',
        });
    });

    it('丢弃缓存产物会删除缓存文件并拒绝删除受管目录外的路径', async () => {
        fsGateway.files.set(OUTPUT, 'y'.repeat(2048));
        await service.enqueueRepairTasks({ source: 'folder', path: '/media', filePaths: [SOURCE] });

        await expect(
            service.discardRepairOutput({ filePath: SOURCE, outputPath: SOURCE }),
        ).rejects.toThrow('拒绝删除非受管修复缓存文件');
        expect(fsGateway.files.has(SOURCE)).toBe(true);

        const discarded = await service.discardRepairOutput({ filePath: SOURCE, outputPath: OUTPUT });
        expect(discarded).toBe(true);
        expect(fsGateway.files.has(OUTPUT)).toBe(false);
        expect(await repairTaskRepository.findByFilePath(SOURCE)).toMatchObject({
            status: RepairTaskState.DISCARDED,
            outputPath: undefined,
        });
    });

    it('清理解放修复缓存：跳过正在运行的任务并同步更新过期记录', async () => {
        const idleSource = '/media/idle.mkv';
        const idleCache = getRepairCachePaths(CACHE_DIR, idleSource, false).outputPath;
        fsGateway.files.set(idleSource, 'x'.repeat(1024));
        fsGateway.files.set(idleCache, 'cached-data');
        await service.enqueueRepairTasks({ source: 'files', filePaths: [idleSource] });
        await repairTaskRepository.updateByFilePath(idleSource, {
            status: RepairTaskState.DONE,
            recipe: 'remux-copy',
            outputPath: idleCache,
        });

        let releaseActive: () => void = () => undefined;
        ffmpeg.repair.mockImplementation(async (args: { outputFile: string }) => {
            await new Promise<void>((resolve) => {
                releaseActive = resolve;
            });
            fsGateway.files.set(args.outputFile, 'y'.repeat(2048));
        });
        await service.startRepair({ filePath: SOURCE });

        const summary = await service.getCacheSummary();
        expect(summary.fileCount).toBe(1);
        expect(summary.totalBytes).toBe('cached-data'.length);

        const cleared = await service.clearRepairCache();
        expect(cleared.deletedCount).toBe(1);
        expect(fsGateway.files.has(idleCache)).toBe(false);
        expect(await repairTaskRepository.findByFilePath(idleSource)).toMatchObject({
            status: RepairTaskState.DISCARDED,
        });

        releaseActive();
        await vi.waitFor(async () => {
            expect(await repairTaskRepository.findByFilePath(SOURCE)).toMatchObject({ status: RepairTaskState.DONE });
        });
    });

    it('支持按用户选定音轨启动修复，即使已有缓存也会按新音轨重生成', async () => {
        fsGateway.files.set(OUTPUT, 'old-cache');
        await service.startRepair({
            filePath: SOURCE,
            forceRecipe: 'video-copy-audio-transcode',
            audioStreamIndex: 2,
        });

        await vi.waitFor(() => expect(ffmpeg.repair).toHaveBeenCalledTimes(1));
        expect(ffmpeg.repair).toHaveBeenCalledWith(
            expect.objectContaining({
                audioStreamIndex: 2,
                recipe: 'video-copy-audio-transcode',
            }),
        );
    });

    it('源文件比已有缓存更新时，诊断不再视为已修复并重新生成覆盖旧缓存', async () => {
        fsGateway.files.set(OUTPUT, 'old-repaired'.repeat(100));
        fsGateway.fileMtimes.set(OUTPUT, 1_000);
        fsGateway.fileMtimes.set(SOURCE, 2_000);

        const diagnosis = await service.diagnose(SOURCE);
        expect(diagnosis.needsRepair).toBe(true);

        const started = await service.startRepair({ filePath: SOURCE });
        expect(started.started).toBe(true);

        await vi.waitFor(async () => {
            expect(await repairTaskRepository.findByFilePath(SOURCE)).toMatchObject({
                status: RepairTaskState.DONE,
            });
        });
        expect(ffmpeg.repair).toHaveBeenCalledTimes(1);
        expect(fsGateway.files.get(OUTPUT)).toBe('y'.repeat(2048));
    });

    it('列出文件夹时不筛文件且强制修复配方不匹配时报错释放运行位', async () => {
        fsGateway.files.set('/media/ok.mp4', 'x'.repeat(1024));
        fsGateway.files.set('/media/song.mp3', 'x'.repeat(1024));

        const folders = await service.listFolderVideos(['/media']);
        expect(folders[0].videos.sort()).toEqual([SOURCE, '/media/ok.mp4', '/media/song.mp3']);

        await expect(service.startRepair({
            filePath: '/media/song.mp3',
            forceRecipe: 'full-transcode',
        })).rejects.toThrow('纯音频文件只能转为通用 AAC 音频');
    });

    it('预览只使用有效的修复版，未修复或已过期时没有可用路径', async () => {
        const uncached = '/media/uncached.mkv';
        const stale = '/media/stale.mkv';
        const staleCache = getRepairCachePaths(CACHE_DIR, stale, false).outputPath;
        fsGateway.files.set(uncached, 'x'.repeat(512));
        fsGateway.files.set(stale, 'x'.repeat(512));
        fsGateway.files.set(OUTPUT, 'cached-ok');
        fsGateway.files.set(staleCache, 'cached-old');
        fsGateway.fileMtimes.set(staleCache, 1_000);
        fsGateway.fileMtimes.set(stale, 2_000);

        const previews = await Promise.all([SOURCE, uncached, stale, SOURCE]
            .map(file => repairCacheService.findFreshOutput(file)));
        expect(previews).toEqual([OUTPUT, null, null, OUTPUT]);
    });

    it('查询分组时实时填充缓存状态与字节体积，并支持单文件直接并入未分组列表', async () => {
        const extra = '/media/extra.mkv';
        fsGateway.files.set(extra, 'x'.repeat(512));
        fsGateway.files.set(OUTPUT, 'cached-bytes');

        const first = await service.enqueueRepairTasks({
            source: 'files',
            filePaths: [SOURCE],
            mergeIntoUngrouped: true,
        });
        const second = await service.enqueueRepairTasks({
            source: 'files',
            filePaths: [extra],
            mergeIntoUngrouped: true,
        });
        expect(first.groupKey).toBe('');
        expect(second.addedFiles).toEqual([extra]);

        const groups = await service.listRepairGroups();
        expect(groups).toHaveLength(1);
        expect(groups[0].key).toBe('');
        const sourceTask = groups[0].tasks.find((t) => t.file === SOURCE);
        const extraTask = groups[0].tasks.find((t) => t.file === extra);
        expect(sourceTask?.hasFreshCache).toBe(true);
        expect(sourceTask?.cachedSizeBytes).toBe('cached-bytes'.length);
        expect(extraTask?.hasFreshCache).toBe(false);
    });

    it('清空已完成任务只删终态记录，保留待修与修复中任务且不删受管缓存文件', async () => {
        const doneFile = '/media/done.mkv';
        const doneCache = getRepairCachePaths(CACHE_DIR, doneFile, false).outputPath;
        const todoFile = '/media/todo.mkv';
        fsGateway.files.set(doneFile, 'x'.repeat(512));
        fsGateway.files.set(doneCache, 'keep-my-cache');
        fsGateway.files.set(todoFile, 'x'.repeat(512));

        await service.enqueueRepairTasks({ source: 'files', filePaths: [doneFile, todoFile], mergeIntoUngrouped: true });
        await repairTaskRepository.updateByFilePath(doneFile, {
            status: RepairTaskState.DONE,
            recipe: 'remux-copy',
            outputPath: doneCache,
        });
        await repairTaskRepository.updateByFilePath(todoFile, {
            status: RepairTaskState.TODO,
            reason: 'unsupported-container',
        });

        await service.clearCompletedTasks();

        expect(await repairTaskRepository.findByFilePath(doneFile)).toBeNull();
        expect(await repairTaskRepository.findByFilePath(todoFile)).not.toBeNull();
        expect(fsGateway.files.has(doneCache)).toBe(true);
    });

    it('修复完成后写入元数据并可通过已修复列表查出体积、配方与按片删除', async () => {
        ffmpeg.getVideoInfo.mockResolvedValueOnce({
            duration: 100,
            videoCodec: 'mpeg2video',
            audioCodec: 'ac3',
            audioChannels: 2,
        });
        await service.startRepair({ filePath: SOURCE });
        await vi.waitFor(async () => {
            expect(await repairTaskRepository.findByFilePath(SOURCE)).toMatchObject({
                status: RepairTaskState.DONE,
            });
        });

        const repaired = await service.listRepairedMedia();
        expect(repaired).toHaveLength(1);
        expect(repaired[0]).toMatchObject({
            filePath: SOURCE,
            outputPath: OUTPUT,
            recipe: 'full-transcode',
            sizeBytes: 2048,
            sourceExists: true,
        });

        // 元数据不虚增摘要计数
        const summary = await service.getCacheSummary();
        expect(summary).toEqual({ fileCount: 1, totalBytes: 2048 });

        const removed = await service.discardRepairOutput({ filePath: SOURCE, outputPath: OUTPUT });
        expect(removed).toBe(true);
        expect(await service.listRepairedMedia()).toEqual([]);
        expect(await service.getCacheSummary()).toEqual({ fileCount: 0, totalBytes: 0 });
    });
});
