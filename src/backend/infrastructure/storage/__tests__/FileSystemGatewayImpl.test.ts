import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { createMemoryDb } from '@/test/database';
import WatchHistoryLibrary from '@/backend/services/WatchHistoryLibrary';
import WatchHistoryRepositoryImpl from '@/backend/infrastructure/db/repositories/WatchHistoryRepositoryImpl';
import FileSystemGatewayImpl from '../FileSystemGatewayImpl';
import StorageDirectoryProviderImpl from '../StorageDirectoryProviderImpl';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';

describe('文件系统网关', () => {
    const gateway = new FileSystemGatewayImpl();
    let folder: string;
    let file: string;

    beforeEach(async () => {
        folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dash-files-'));
        file = path.join(folder, 'a.srt');
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        await fs.rm(folder, { recursive: true, force: true });
    });

    it('写入字幕后可以读取和复制原文', async () => {
        const copy = path.join(folder, 'b.srt');
        await gateway.writeTextFile(file, 'hello');
        expect(await gateway.readTextFile(file)).toBe('hello');
        await gateway.copyFile(file, copy);
        expect(await gateway.readUtf8File(copy)).toBe('hello');
    });

    it('目录快照区分文件和子目录，文件版本能识别同名替换', async () => {
        await gateway.ensureDirectory(path.join(folder, 'season'));
        await gateway.writeTextFile(file, 'abc');
        expect(await gateway.listEntries(folder)).toEqual({ files: ['a.srt'], folders: ['season'] });
        expect(await gateway.listDirectoryNames(folder)).toEqual(['season']);
        expect((await gateway.fileVersion(file)).size).toBe(3);
        await gateway.writeTextFile(file, 'abcd');
        expect((await gateway.fileVersion(file)).size).toBe(4);
    });

    it('写入被拒绝时返回原始错误，不重试也不产生文件', async () => {
        const denied = Object.assign(new Error('拒绝写入'), { code: 'EACCES', path: file });
        vi.spyOn(fs, 'writeFile').mockRejectedValueOnce(denied);
        await expect(gateway.writeTextFile(file, 'hello')).rejects.toBe(denied);
        expect(await gateway.pathIsMissing(file)).toBe(true);
    });

    it('复制被拒绝时保留源文件且不产生目标文件', async () => {
        const copy = path.join(folder, 'copy.srt');
        await fs.writeFile(file, 'video');
        const denied = Object.assign(new Error('拒绝复制'), { code: 'EPERM', path: file, dest: copy });
        vi.spyOn(fs, 'copyFile').mockRejectedValueOnce(denied);
        await expect(gateway.copyFile(file, copy)).rejects.toBe(denied);
        expect(await gateway.readUtf8File(file)).toBe('video');
        expect(await gateway.pathIsMissing(copy)).toBe(true);
    });

    it('查询文件被拒绝时不会把它当成已删除', async () => {
        const denied = Object.assign(new Error('拒绝查询'), { code: 'EACCES' });
        vi.spyOn(fs, 'stat').mockRejectedValue(denied);
        await expect(gateway.fileExists(file)).rejects.toBe(denied);
        await expect(gateway.fileVersion(file)).rejects.toBe(denied);
        await expect(gateway.pathIsMissing(file)).rejects.toBe(denied);
    });

    it('列目录被拒绝时直接返回系统错误', async () => {
        const denied = Object.assign(new Error('拒绝读取'), { code: 'EPERM' });
        vi.spyOn(fs, 'readdir').mockRejectedValueOnce(denied);
        await expect(gateway.listFileNames(folder)).rejects.toBe(denied);
    });

    it('只读卷写入失败时保留系统错误', async () => {
        const denied = Object.assign(new Error('只读卷'), { code: 'EROFS' });
        vi.spyOn(fs, 'writeFile').mockRejectedValueOnce(denied);
        await expect(gateway.writeTextFile(file, 'abc')).rejects.toBe(denied);
    });

    it('创建应用目录被拒绝时不重选目录或再次写入', async () => {
        const provider = new StorageDirectoryProviderImpl({
            get: () => path.join(folder, 'library'),
            set: () => true,
        }, gateway);
        const denied = Object.assign(new Error('拒绝创建目录'), { code: 'EACCES' });
        vi.spyOn(fs, 'mkdir').mockRejectedValueOnce(denied);
        await expect(provider.provideDirectory(StorageDirectoryTarget.VIDEOS)).rejects.toBe(denied);
        expect(await gateway.listDirectoryNames(folder)).toEqual([]);
    });

    it('文件缺失时查询返回空值，读取仍抛出缺失错误', async () => {
        expect(await gateway.stat(file)).toBeNull();
        await expect(gateway.readTextFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    describe('观看历史刷新遇到文件访问错误', () => {
        let memory: ReturnType<typeof createMemoryDb>;
        let repository: WatchHistoryRepositoryImpl;
        let library: WatchHistoryLibrary;
        let root: string;
        let storage: StorageDirectoryProviderImpl;

        beforeEach(() => {
            memory = createMemoryDb();
            repository = new WatchHistoryRepositoryImpl(memory.db);
            storage = new StorageDirectoryProviderImpl({
                get: () => path.join(folder, 'library'),
                set: () => true,
            }, gateway);
            root = storage.resolveDirectory(StorageDirectoryTarget.VIDEOS);
            library = new WatchHistoryLibrary(repository, storage, gateway);
        });

        afterEach(() => memory.close());

        it('目录拒绝读取时隐藏整组，恢复访问后即使目录未变也保留进度和字幕', async () => {
            const series = path.join(folder, 'series');
            await fs.mkdir(series);
            await fs.writeFile(path.join(series, 'a.mp4'), 'a');
            await fs.writeFile(path.join(series, 'b.mp4'), 'b');
            await library.create([series]);
            await repository.updateByBasePathFileName(series, 'a.mp4', {
                current_position: 42, srt_file: file, updated_at: '2026-01-02 03:04:05',
            });
            const before = repository.listRows(series);
            expect(before).toHaveLength(2);
            vi.spyOn(gateway, 'listFileNames').mockRejectedValueOnce({ code: 'EACCES' });
            await library.refreshFolder(series);
            expect(repository.listRows(series)).toEqual([]);
            expect(repository.listRows('')).toEqual([]);
            await library.sync();
            expect(repository.listRows(series)).toEqual(before);
        });

        it('一个目录离线时仍能发现其他目录的新视频', async () => {
            const offline = path.join(folder, 'offline');
            const online = path.join(folder, 'online');
            for (const dir of [offline, online]) {
                await fs.mkdir(dir);
                await fs.writeFile(path.join(dir, 'first.mp4'), 'a');
            }
            await library.create([offline, online]);
            await fs.writeFile(path.join(online, 'next.mp4'), 'b');
            const restarted = new WatchHistoryLibrary(repository, storage, gateway);
            const readTime = gateway.directoryMtimeMs.bind(gateway);
            vi.spyOn(gateway, 'directoryMtimeMs').mockImplementation(dir =>
                dir === offline ? Promise.reject({ code: 'ESTALE' }) : readTime(dir));
            await restarted.sync();
            expect(repository.listRows(offline)).toEqual([]);
            expect(repository.listRows(online).map(row => row.file_name)).toEqual(['first.mp4', 'next.mp4']);
        });

        it('视频库和单个文件同时拒绝访问时，其他文件仍能显示，权限恢复后记录重新出现', async () => {
            await fs.mkdir(root, { recursive: true });
            const local = path.join(root, 'local.mp4');
            const denied = path.join(folder, 'denied.mp4');
            const visible = path.join(folder, 'visible.mp4');
            for (const source of [local, denied, visible]) {
                await fs.writeFile(source, 'media');
            }
            await library.create([local, denied, visible]);
            vi.spyOn(gateway, 'listEntries').mockRejectedValueOnce({ code: 'EPERM' });
            const stat = gateway.stat.bind(gateway);
            const probe = vi.spyOn(gateway, 'stat').mockImplementation(target =>
                target === denied ? Promise.reject({ code: 'EACCES' }) : stat(target));
            await library.sync();
            expect(repository.listRows('').map(row => row.file_name)).toEqual(['visible.mp4']);
            probe.mockRestore();
            await library.sync();
            expect(repository.listRows('').map(row => row.file_name).sort())
                .toEqual(['denied.mp4', 'local.mp4', 'visible.mp4']);
        });

        it('系统文件句柄耗尽时报告错误，不把历史记录标为不可用', async () => {
            const source = path.join(folder, 'video.mp4');
            await fs.writeFile(source, 'media');
            await library.create([source]);
            vi.spyOn(gateway, 'stat').mockRejectedValueOnce({ code: 'EMFILE' });
            await expect(library.sync()).rejects.toMatchObject({ code: 'EMFILE' });
            expect(repository.listRows('').map(row => row.file_name)).toEqual(['video.mp4']);
        });
    });

    it('只删除视频库中的文件，保留同名前缀目录和链接指向的外部文件', async () => {
        const root = path.join(folder, 'videos');
        const sibling = path.join(folder, 'videos-backup');
        await fs.mkdir(root);
        await fs.mkdir(sibling);
        const external = path.join(sibling, 'external.mp4');
        const local = path.join(root, 'local.mp4');
        await fs.writeFile(external, 'external');
        await fs.writeFile(local, 'local');
        await fs.symlink(sibling, path.join(root, 'link'), 'junction');
        expect(await gateway.removeFileWithinDirectory(root, external)).toBe(false);
        expect(await gateway.removeFileWithinDirectory(root, path.join(root, 'link', 'external.mp4'))).toBe(false);
        expect(await fs.readFile(external, 'utf8')).toBe('external');
        expect(await gateway.removeFileWithinDirectory(root, local)).toBe(true);
        expect(await gateway.stat(local)).toBeNull();
    });
});
