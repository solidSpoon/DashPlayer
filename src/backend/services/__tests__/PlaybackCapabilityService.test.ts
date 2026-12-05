import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SysConfRepositoryImpl from '@/backend/infrastructure/db/repositories/SysConfRepositoryImpl';
import { createMemoryDb, type MemoryDb } from '@/test/database';
import { PlaybackCapabilityServiceImpl, PLAYBACK_CAPABILITY_CACHE_KEY } from '@/backend/services/PlaybackCapabilityService';
import type SysConfRepository from '@/backend/services/repositories/SysConfRepository';
import type { PlaybackEvidenceInput } from '@/common/contracts/playback-repair';

vi.mock('@/backend/infrastructure/logger', () => ({
    getMainLogger: () => ({
        info: vi.fn(),
        debug: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    }),
}));

/**
 * 可固定 Electron 版本的测试替身：版本不一致会让缓存整体作废，用例借此模拟升级。
 */
class FixedVersionCapabilityService extends PlaybackCapabilityServiceImpl {
    /** 用例固定的版本号。 */
    constructor(
        sysConfRepository: SysConfRepository,
        private readonly fixedVersion: string,
    ) {
        super(sysConfRepository);
    }

    protected override getCurrentElectronVersion(): string {
        return this.fixedVersion;
    }
}

describe('播放能力学习缓存', () => {
    let memoryDb: MemoryDb;
    let sysConfRepository: SysConfRepositoryImpl;
    let service: FixedVersionCapabilityService;

    beforeEach(() => {
        memoryDb = createMemoryDb();
        sysConfRepository = new SysConfRepositoryImpl(memoryDb.db);
        service = new FixedVersionCapabilityService(sysConfRepository, '45.0.0');
    });

    afterEach(() => {
        memoryDb.close();
    });

    const videoEvidence = (overrides: Partial<PlaybackEvidenceInput> = {}): PlaybackEvidenceInput => ({
        signature: 'hevc:main:yuv420p',
        kind: 'video',
        playable: false,
        conclusive: true,
        sourceFile: '/media/a.mp4',
        ...overrides,
    });

    it('初始没有任何学习结论时，覆盖层为空', async () => {
        expect(await service.getOverlay('h264:high:yuv420p', 'aac:stereo')).toEqual({});
    });

    it('10-bit H.264 不可解的负面证据不会污染同机器 8-bit H.264', async () => {
        await service.recordEvidence(videoEvidence({ signature: 'h264:high 10:yuv420p10le' }));

        expect(await service.getOverlay('h264:high 10:yuv420p10le')).toEqual({ video: 'unplayable' });
        expect(await service.getOverlay('h264:high:yuv420p')).toEqual({});
    });

    it('非结论性证据被忽略，不下任何结论', async () => {
        await service.recordEvidence(videoEvidence({ conclusive: false }));

        expect(await service.getOverlay('hevc:main:yuv420p')).toEqual({});
    });

    it('正面证据不影响诊断结论，也不翻案已有不可解签名', async () => {
        await service.recordEvidence(videoEvidence({ signature: 'h264:high:yuv420p', playable: true }));
        expect(await service.getOverlay('h264:high:yuv420p')).toEqual({});

        await service.recordEvidence(videoEvidence());
        await service.recordEvidence(videoEvidence({ playable: true, sourceFile: '/media/b.mp4' }));
        expect(await service.getOverlay('hevc:main:yuv420p')).toEqual({ video: 'unplayable' });
    });

    it('视频与音频签名互不干扰，按各自维度返回覆盖层', async () => {
        await service.recordEvidence(videoEvidence({ signature: 'hevc:main:yuv420p', kind: 'video' }));
        await service.recordEvidence(videoEvidence({ signature: 'aac:multich', kind: 'audio', playable: false }));

        expect(await service.getOverlay('hevc:main:yuv420p', 'aac:stereo')).toEqual({ video: 'unplayable' });
        expect(await service.getOverlay('h264:high:yuv420p', 'aac:multich')).toEqual({ audio: 'unplayable' });
    });

    it('Electron 版本变化或手动清理缓存后条目作废', async () => {
        await service.recordEvidence(videoEvidence());
        expect(await service.getOverlay('hevc:main:yuv420p')).toEqual({ video: 'unplayable' });

        const upgraded = new FixedVersionCapabilityService(sysConfRepository, '46.0.0');
        expect(await upgraded.getOverlay('hevc:main:yuv420p')).toEqual({});

        await service.clearCache();
        expect(await service.getOverlay('hevc:main:yuv420p')).toEqual({});
    });

    it('缓存内容损坏时重置为空缓存，不抛错也不影响后续写入', async () => {
        await sysConfRepository.setValue(PLAYBACK_CAPABILITY_CACHE_KEY, '{not-json');

        expect(await service.getOverlay('hevc:main:yuv420p')).toEqual({});

        await service.recordEvidence(videoEvidence());
        expect(await service.getOverlay('hevc:main:yuv420p')).toEqual({ video: 'unplayable' });
    });

    it('同一条证据重复上报不会叠加来源', async () => {
        await service.recordEvidence(videoEvidence());
        await service.recordEvidence(videoEvidence());

        const raw = JSON.parse(await sysConfRepository.getValue(PLAYBACK_CAPABILITY_CACHE_KEY) as string);
        expect(raw.entries['hevc:main:yuv420p'].sources).toEqual(['/media/a.mp4']);
        expect(raw.entries['hevc:main:yuv420p'].votes).toBe(1);
    });
});
