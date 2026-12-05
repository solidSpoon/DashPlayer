import path from 'path';
import { concurrency } from '@/backend/utils/concurrency';
import type SysConfRepository from '@/backend/services/repositories/SysConfRepository';

/** 持久化已自动触发过剪裁（或用户显式删除过）的视频标识列表配置键。 */
const AUTO_CLIP_TRIGGERED_CONF_KEY = 'videoLearning.autoClipTriggeredKeys';

/** 持久化记录上限，按先进先出顺序裁剪，避免无限膨胀。 */
const AUTO_CLIP_TRIGGERED_MAX_ENTRIES = 2000;

/**
 * 管理观看自动剪裁的持久化去重注册表。
 *
 * 行为说明：
 * - 以字幕哈希（`srt:`）和归一化完整视频路径（`path:`）组合去重，
 *   避免仅按 basename 误杀不同目录下同名的集数文件（如 `S01/01.mp4` 与 `S02/01.mp4`）；
 * - 所有检查与写入在同一个互斥锁内原子完成，消除并发 TOCTOU 竞态。
 */
export default class AutoClipTriggerRegistry {
    public constructor(private readonly sysConfRepository: SysConfRepository) {}

    /**
     * 生成字幕级与完整路径级的去重标识列表。
     *
     * @param videoPath 视频绝对路径。
     * @param srtKey 字幕缓存键。
     * @returns 过滤空值后的去重标识。
     */
    public buildVideoTokens(videoPath: string, srtKey?: string): string[] {
        const tokens: string[] = [];
        const srtToken = this.buildSrtToken(srtKey);
        if (srtToken) {
            tokens.push(srtToken);
        }
        const pathToken = this.buildVideoPathToken(videoPath);
        if (pathToken) {
            tokens.push(pathToken);
        }
        return tokens;
    }

    /**
     * 生成归一化视频路径标识（保留目录层级，仅忽略大小写并规范化分隔符）。
     */
    public buildVideoPathToken(videoPath: string): string {
        const trimmed = videoPath.trim();
        if (!trimmed) {
            return '';
        }
        const normalized = path.normalize(trimmed).toLowerCase();
        return normalized ? `path:${normalized}` : '';
    }

    /**
     * 在互斥锁内检查是否已触发；若未触发则校验 `shouldClaim`，通过后原子写入并返回 true。
     *
     * @param tokens 本次视频关联的去重标识。
     * @param shouldClaim 尚无历史记录时执行的业务前检回调。
     * @returns `'claimed'` 表示成功占位；`'already_triggered'` 表示已触发过；`'skipped'` 表示前检未通过。
     */
    public async tryClaim(
        tokens: string[],
        shouldClaim: () => Promise<boolean>,
    ): Promise<'claimed' | 'already_triggered' | 'skipped'> {
        const cleanTokens = tokens.map((token) => token.trim()).filter(Boolean);
        if (cleanTokens.length === 0) {
            return (await shouldClaim()) ? 'claimed' : 'skipped';
        }

        return await concurrency.withMutex('video-learning-auto-clip-registry', async () => {
            const current = await this.loadTokens();
            if (cleanTokens.some((token) => current.includes(token))) {
                return 'already_triggered';
            }
            const allowed = await shouldClaim();
            if (!allowed) {
                return 'skipped';
            }
            await this.appendTokensLocked(current, cleanTokens);
            return 'claimed';
        });
    }

    /**
     * 互斥追加已手动清除不再自动剪裁的视频标识。
     *
     * @param tokens 视频去重标识。
     */
    public async recordTokens(tokens: string[]): Promise<void> {
        const cleanTokens = tokens.map((token) => token.trim()).filter(Boolean);
        if (cleanTokens.length === 0) {
            return;
        }
        await concurrency.withMutex('video-learning-auto-clip-registry', async () => {
            const current = await this.loadTokens();
            await this.appendTokensLocked(current, cleanTokens);
        });
    }

    /** 生成字幕级自动剪裁去重标识。 */
    private buildSrtToken(srtKey?: string): string {
        const normalized = srtKey?.trim() ?? '';
        return normalized ? `srt:${normalized}` : '';
    }

    /** 读取已自动触发过剪裁的视频标识列表。 */
    private async loadTokens(): Promise<string[]> {
        const raw = await this.sysConfRepository.getValue(AUTO_CLIP_TRIGGERED_CONF_KEY);
        if (!raw) {
            return [];
        }
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed)) {
            throw new Error(`系统配置 ${AUTO_CLIP_TRIGGERED_CONF_KEY} 格式无效`);
        }
        return parsed.filter((item): item is string => typeof item === 'string');
    }

    /** 在持有互斥锁时按 FIFO 上限合并并持久化标识列表。 */
    private async appendTokensLocked(current: string[], cleanTokens: string[]): Promise<void> {
        const merged = [...current];
        for (const token of cleanTokens) {
            if (!merged.includes(token)) {
                merged.push(token);
            }
        }
        const trimmed = merged.slice(-AUTO_CLIP_TRIGGERED_MAX_ENTRIES);
        await this.sysConfRepository.setValue(
            AUTO_CLIP_TRIGGERED_CONF_KEY,
            JSON.stringify(trimmed),
        );
    }
}
