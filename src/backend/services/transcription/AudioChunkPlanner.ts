import type { PcmEnergyProfile } from '@/backend/services/gateways/media/FfmpegGateway';
import { TRANSCRIPTION_CHUNK_SECONDS } from '@/common/contracts/transcript/transcript-task';

/** 单批最多合并传入识别进程的静音短片数。 */
export const BATCH_MAX_CHUNKS = 5;

/** 单批目标归属时长上限（秒），与前端播放需求粒度对齐。 */
const BATCH_TARGET_SECONDS = TRANSCRIPTION_CHUNK_SECONDS;

/** 当前播放位置向后优先保障的即时窗口（秒），单批约 120s 可一次覆盖。 */
const PLAYBACK_IMMEDIATE_AHEAD_SECONDS = 60;

/** 当前播放位置向前优先预读的回看缓冲窗口（秒），约 2～3 个静音短片。 */
const PLAYBACK_LOOKBEHIND_SECONDS = 60;

/**
 * 静音对齐后的单个识别分段计划。
 */
export interface PlannedAudioChunk {
    /** 不含重叠区的归属起始边界（秒），用于字幕时间轴归并。 */
    cutStart: number;
    /** 不含重叠区的归属结束边界（秒），用于字幕时间轴归并。 */
    cutEnd: number;
    /** 实际切出音频的起始时间（秒，非首片向左扩展重叠上下文）。 */
    audioStart: number;
    /** 实际切出音频的结束时间（秒，非尾片向右扩展重叠上下文）。 */
    audioEnd: number;
}

/**
 * 静音对齐短片规划的可选参数。
 */
export interface PlanSilenceChunksOptions {
    /** 单片最短归属时长（秒），默认 15。 */
    minSeconds?: number;
    /** 单片最长归属时长（秒），默认 28。 */
    maxSeconds?: number;
    /** 相邻切点两侧各自保留的上下文重叠时长（秒），默认 1。 */
    overlapSeconds?: number;
    /** 评估静音时滑动平均的连续窗口数（3 × 0.1s = 300ms），默认 3。 */
    silenceSpanWindows?: number;
}

/**
 * 基于能量序列在自然停顿处切出 15～28 秒识别短片，并在切点两侧各保留 1 秒重叠。
 *
 * 切分避开单词内部或句中强音，同时控制每片送入模型的时长不超过 30 秒，
 * 减少长音频停顿后识别引擎连续跳句的情况。
 *
 * @param profile 原音轨的时长、能量及其采样窗口。
 * @param options 切片时长与重叠参数。
 * @returns 按时间升序排列的短片计划数组；非正时长返回空数组。
 */
export function planSilenceAlignedChunks(
    profile: PcmEnergyProfile,
    options: PlanSilenceChunksOptions = {},
): PlannedAudioChunk[] {
    const { energies, durationSeconds, windowSeconds } = profile;
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        return [];
    }

    const minSeconds = options.minSeconds ?? 15;
    const maxSeconds = options.maxSeconds ?? 28;
    const overlapSeconds = options.overlapSeconds ?? 1;
    const silenceSpanWindows = Math.max(1, options.silenceSpanWindows ?? 3);

    if (durationSeconds <= maxSeconds) {
        return [{
            cutStart: 0,
            cutEnd: durationSeconds,
            audioStart: 0,
            audioEnd: durationSeconds,
        }];
    }

    const cuts: number[] = [0];
    let cursor = 0;

    while (cursor + maxSeconds < durationSeconds) {
        const loSeconds = cursor + minSeconds;
        const remaining = durationSeconds - cursor;
        // 剩余长度刚好落在最后两片区间内时，避免切出不足几秒的尾片碎片。
        const tailGuard = Math.min(minSeconds * 0.5, 5);
        const hiSeconds = remaining <= maxSeconds + minSeconds
            ? Math.max(loSeconds, Math.min(cursor + maxSeconds, durationSeconds - tailGuard))
            : cursor + maxSeconds;

        let cut: number;
        if (energies.length === 0) {
            cut = Math.min(durationSeconds, hiSeconds);
        } else {
            const maxStartIdx = Math.max(0, energies.length - silenceSpanWindows);
            const loIdx = Math.max(0, Math.min(maxStartIdx, Math.floor(loSeconds / windowSeconds)));
            const hiIdx = Math.max(loIdx, Math.min(maxStartIdx, Math.floor(hiSeconds / windowSeconds)));

            let bestIdx = hiIdx;
            let bestEnergy = Number.POSITIVE_INFINITY;
            for (let i = loIdx; i <= hiIdx; i++) {
                const span = Math.min(silenceSpanWindows, energies.length - i);
                let sum = 0;
                for (let k = 0; k < span; k++) {
                    sum += energies[i + k];
                }
                const avg = sum / span;
                if (avg < bestEnergy) {
                    bestEnergy = avg;
                    bestIdx = i;
                }
            }

            const rawCut = (bestIdx + silenceSpanWindows / 2) * windowSeconds;
            cut = Math.max(loSeconds, Math.min(durationSeconds, hiSeconds, rawCut));
        }

        if (cut <= cursor) {
            break;
        }
        cuts.push(cut);
        cursor = cut;
    }

    cuts.push(durationSeconds);

    const planned: PlannedAudioChunk[] = [];
    for (let i = 0; i < cuts.length - 1; i++) {
        const cutStart = cuts[i];
        const cutEnd = cuts[i + 1];
        const audioStart = i === 0 ? 0 : Math.max(0, cutStart - overlapSeconds);
        const audioEnd = i === cuts.length - 2 ? durationSeconds : Math.min(durationSeconds, cutEnd + overlapSeconds);
        planned.push({ cutStart, cutEnd, audioStart, audioEnd });
    }
    return planned;
}

/**
 * 按三档优先级从待识别队列中挑选下一批连续短片下标并移除。
 *
 * 1. 即时窗口：包含当前播放位置及紧随其后 `PLAYBACK_IMMEDIATE_AHEAD_SECONDS` 秒内的分片，优先秒出；
 * 2. 回看缓冲：紧接当前位置前 `PLAYBACK_LOOKBEHIND_SECONDS` 秒内的分片（仅打包 `cutEnd <= currentPosition`）；
 * 3. 其余补齐：继续向后直到结尾，最后从片头按序补齐更早的远端分片。
 *
 * @param pending 升序排列的剩余待识别短片下标（会就地移除选中项）。
 * @param chunks 全片静音短片计划。
 * @param currentPosition 当前播放位置（秒）。
 * @returns 本轮选中并按时间升序排列的短片下标列表。
 */
export function pickNextBatchIndices(
    pending: number[],
    chunks: PlannedAudioChunk[],
    currentPosition: number,
): number[] {
    if (pending.length === 0) {
        return [];
    }

    let anchorPos = pending.findIndex((chunkIndex) => {
        const chunk = chunks[chunkIndex];
        return chunk.cutEnd > currentPosition && chunk.cutStart < currentPosition + PLAYBACK_IMMEDIATE_AHEAD_SECONDS;
    });
    let restrictBeforeCurrent = false;

    if (anchorPos < 0) {
        const lookbehindStart = Math.max(0, currentPosition - PLAYBACK_LOOKBEHIND_SECONDS);
        anchorPos = pending.findIndex((chunkIndex) => {
            const chunk = chunks[chunkIndex];
            return chunk.cutEnd > lookbehindStart && chunk.cutEnd <= currentPosition;
        });
        if (anchorPos >= 0) {
            restrictBeforeCurrent = true;
        }
    }

    if (anchorPos < 0) {
        const aheadPos = pending.findIndex((chunkIndex) => chunks[chunkIndex].cutStart >= currentPosition);
        anchorPos = aheadPos >= 0 ? aheadPos : 0;
    }

    const selected: number[] = [pending[anchorPos]];
    let accumulatedSeconds = chunks[pending[anchorPos]].cutEnd - chunks[pending[anchorPos]].cutStart;

    for (let offset = 1; anchorPos + offset < pending.length && selected.length < BATCH_MAX_CHUNKS; offset++) {
        const candidateIndex = pending[anchorPos + offset];
        if (candidateIndex !== selected[selected.length - 1] + 1) {
            break;
        }
        const candidate = chunks[candidateIndex];
        if (restrictBeforeCurrent && candidate.cutEnd > currentPosition) {
            break;
        }
        const chunkDuration = candidate.cutEnd - candidate.cutStart;
        if (accumulatedSeconds + chunkDuration > BATCH_TARGET_SECONDS + 15) {
            break;
        }
        selected.push(candidateIndex);
        accumulatedSeconds += chunkDuration;
    }

    pending.splice(anchorPos, selected.length);
    return selected;
}

/**
 * 判断分片归属时间区间是否覆盖当前播放点。
 *
 * @param chunk 分片边界计划。
 * @param currentPosition 当前播放位置（秒）。
 */
export function isChunkCoveringPlayback(chunk: PlannedAudioChunk, currentPosition: number): boolean {
    return chunk.cutStart <= currentPosition && currentPosition < chunk.cutEnd;
}

/**
 * 判断分片是否落在当前播放位置附近的活跃窗口内（前方回看 + 后方单批范围）。
 *
 * @param chunk 分片边界计划。
 * @param currentPosition 当前播放位置（秒）。
 */
export function isChunkNearPlayback(chunk: PlannedAudioChunk, currentPosition: number): boolean {
    const windowStart = Math.max(0, currentPosition - PLAYBACK_LOOKBEHIND_SECONDS);
    return chunk.cutEnd >= windowStart && chunk.cutStart <= currentPosition + TRANSCRIPTION_CHUNK_SECONDS;
}
