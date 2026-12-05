import { inject, injectable } from 'inversify';

import type { LearnedCapabilityOverlay, PlaybackEvidenceInput } from '@/common/contracts/playback-repair';
import { getMainLogger } from '@/backend/infrastructure/logger';
import type SysConfRepository from '@/backend/services/repositories/SysConfRepository';
import TYPES from '@/backend/ioc/types';
import TimeUtil from '@/common/utils/TimeUtil';

/**
 * dp_sys_conf 中的存储键。
 *
 * v2 起改用完整流能力签名（`<codec>:<profile>:<pixFmt>` / `<codec>:<channels>`）作键，
 * 彻底作废旧版裸编码名键，防止单个 10-bit 文件把整台机器的 `h264` 标死。
 */
export const PLAYBACK_CAPABILITY_CACHE_KEY = 'playback.capabilities.v2';

/** 缓存结构版本；字段形状变化时递增，读取到不一致版本时按空缓存处理。 */
const CACHE_SCHEMA_VERSION = 2;

/**
 * 单个能力签名的实测结论条目。
 */
interface CapabilityEntry {
    /** 实测结论。 */
    verdict: 'playable' | 'unplayable';
    /** 支撑该结论的证据票数。 */
    votes: number;
    /** 产生证据的源文件路径，最多保留最近两条，便于排障。 */
    sources: string[];
    /** 最近一次证据时间，UTC 格式。 */
    updatedAt: string;
}

/** dp_sys_conf 中缓存值的结构。 */
interface CapabilityCacheFile {
    /** 缓存结构版本。 */
    schemaVersion: number;
    /** 采集证据时的 Electron 版本；升级后条目全部作废，重新学习。 */
    electronVersion: string;
    /** 完整流能力签名（小写）→ 结论。 */
    entries: Record<string, CapabilityEntry>;
}

/**
 * 播放能力学习缓存的业务契约。
 *
 * 在 `navigator.mediaCapabilities.decodingInfo()` 前置查询之外，记录特定机器上的真实不可解签名，
 * 按「签名级」收紧修复配方，绝不跨 Profile/位深误伤其它媒体文件。
 */
export default interface PlaybackCapabilityService {
    /**
     * 查询诊断用的学习覆盖层。
     *
     * @param videoSignature 视频流能力签名（如 `h264:high 10:yuv420p10le`）；无视频流时传空。
     * @param audioSignature 音频流能力签名（如 `aac:multich`）；无音轨时传空。
     * @returns 覆盖层；没有任何负面学习结论时字段缺省。
     */
    getOverlay(videoSignature?: string, audioSignature?: string): Promise<LearnedCapabilityOverlay>;

    /**
     * 记录一次结论性播放证据。
     *
     * @param input 渲染端上报的证据。
     */
    recordEvidence(input: PlaybackEvidenceInput): Promise<void>;

    /**
     * 清空本机学习缓存（用于排障或重置能力判定）。
     */
    clearCache(): Promise<void>;
}

/**
 * 播放能力学习缓存的默认实现。
 */
@injectable()
export class PlaybackCapabilityServiceImpl implements PlaybackCapabilityService {
    private readonly logger = getMainLogger('PlaybackCapabilityService');

    /**
     * 创建播放能力学习缓存服务。
     *
     * @param sysConfRepository 系统配置键值存储。
     */
    constructor(
        @inject(TYPES.SysConfRepository) private readonly sysConfRepository: SysConfRepository,
    ) {}

    /** @inheritdoc */
    public async getOverlay(videoSignature?: string, audioSignature?: string): Promise<LearnedCapabilityOverlay> {
        const { entries } = await this.loadCache();
        const overlay: LearnedCapabilityOverlay = {};
        const isUnplayable = (signature?: string): boolean =>
            typeof signature === 'string' && signature.length > 0 && entries[signature.toLowerCase()]?.verdict === 'unplayable';
        if (isUnplayable(videoSignature)) {
            overlay.video = 'unplayable';
        }
        if (isUnplayable(audioSignature)) {
            overlay.audio = 'unplayable';
        }
        return overlay;
    }

    /** @inheritdoc */
    public async recordEvidence(input: PlaybackEvidenceInput): Promise<void> {
        const signature = input.signature.trim().toLowerCase();
        if (signature.length === 0) {
            return;
        }
        if (!input.conclusive) {
            this.logger.debug('忽略非结论性播放证据', { signature: input.signature, kind: input.kind });
            return;
        }

        const file = await this.loadCache();
        const existing = file.entries[signature];
        if (input.playable) {
            if (existing?.verdict === 'unplayable') {
                this.logger.info('签名已有不可解结论，忽略单次正面证据', { signature });
                return;
            }
            if (existing?.verdict === 'playable') {
                return;
            }
        }

        file.entries[signature] = {
            verdict: input.playable ? 'playable' : 'unplayable',
            votes: 1,
            sources: this.mergeSources(existing?.sources, input.sourceFile),
            updatedAt: TimeUtil.timeUtc(),
        };
        await this.saveCache(file);
        this.logger.info('记录播放能力签名证据', {
            signature,
            kind: input.kind,
            playable: input.playable,
            sourceFile: input.sourceFile,
        });
    }

    /** @inheritdoc */
    public async clearCache(): Promise<void> {
        await this.saveCache(createEmptyCacheFile(this.getCurrentElectronVersion()));
    }

    /**
     * 读取缓存快照；键不存在、结构版本不一致或 Electron 版本变化时返回空缓存。
     */
    private async loadCache(): Promise<CapabilityCacheFile> {
        const raw = await this.sysConfRepository.getValue(PLAYBACK_CAPABILITY_CACHE_KEY);
        if (raw === null || raw === '') {
            return createEmptyCacheFile(this.getCurrentElectronVersion());
        }

        let parsed: CapabilityCacheFile;
        try {
            parsed = JSON.parse(raw) as CapabilityCacheFile;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.logger.error('播放能力缓存损坏，重置为空缓存', { error: message });
            const fresh = createEmptyCacheFile(this.getCurrentElectronVersion());
            await this.saveCache(fresh);
            return fresh;
        }

        if (
            parsed?.schemaVersion !== CACHE_SCHEMA_VERSION
            || parsed?.electronVersion !== this.getCurrentElectronVersion()
            || typeof parsed.entries !== 'object'
            || parsed.entries === null
        ) {
            return createEmptyCacheFile(this.getCurrentElectronVersion());
        }
        return parsed;
    }

    /**
     * 写回缓存快照。
     *
     * @param file 最新缓存内容。
     */
    private async saveCache(file: CapabilityCacheFile): Promise<void> {
        await this.sysConfRepository.setValue(PLAYBACK_CAPABILITY_CACHE_KEY, JSON.stringify(file));
    }

    /**
     * 合并证据来源列表，最多保留最近两条。
     *
     * @param sources 既有来源。
     * @param sourceFile 新证据来源。
     * @returns 去重后的来源列表。
     */
    private mergeSources(sources: string[] | undefined, sourceFile: string): string[] {
        const merged = [...(sources ?? []).filter((item) => item !== sourceFile), sourceFile];
        return merged.slice(-2);
    }

    /**
     * 当前 Electron 版本；绑定到缓存条目，升级后条目作废重新学习。
     */
    protected getCurrentElectronVersion(): string {
        return process.versions.electron ?? 'unknown';
    }
}

/**
 * 创建一份空缓存快照。
 *
 * @param electronVersion 当前 Electron 版本。
 * @returns 空缓存。
 */
function createEmptyCacheFile(electronVersion: string): CapabilityCacheFile {
    return { schemaVersion: CACHE_SCHEMA_VERSION, electronVersion, entries: {} };
}
