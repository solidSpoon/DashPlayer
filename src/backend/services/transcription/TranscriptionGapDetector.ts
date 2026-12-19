import type { PcmEnergyProfile } from '@/backend/services/gateways/media/FfmpegGateway';
import type { PlannedAudioChunk } from './AudioChunkPlanner';
import type { SpeechRecognitionToken } from '@/backend/services/gateways/media/SpeechRecognitionGateway';

/** 至少三秒未出词才检查，避免对正常换气和短暂停顿反复启动识别。 */
const MIN_GAP_SECONDS = 3;
/** 补识别缩短上下文，避免以原来的切片再次触发跳句。 */
const MAX_GAP_SECONDS = 12;
/** 两端各保留一百毫秒，避免把已识别的上下句大段带入短片。 */
const CONTEXT_SECONDS = 0.1;

/** 排除边缘已识别语音，仅在空档内部有持续声音时补识别。能量不作为删除字幕的依据。 */
function hasActivity(start: number, end: number, profile: PcmEnergyProfile): boolean {
    const { energies, windowSeconds } = profile;
    const from = Math.ceil((start + 0.3) / windowSeconds);
    const to = Math.floor((end - 0.3) / windowSeconds);
    let active = 0;
    // 均方根约高于满幅下 46 分贝，且累计至少一秒，排除底噪和孤立脉冲。
    for (let i = from; i < to; i++) {
        if (energies[i] >= 0.005) active++;
    }
    return active * windowSeconds >= 1;
}

/** 将片内时间戳平移至原音轨，首轮与补识别共用同一坐标系。 */
export function offsetTokens(tokens: SpeechRecognitionToken[], offset: number): SpeechRecognitionToken[] {
    return tokens.map(token => ({
        ...token, start: token.start + offset, end: token.end === undefined ? undefined : token.end + offset,
    }));
}

/** 从首轮绝对时间轴找出片首、片中和片尾空档。只检查归属区，切片额外带上两侧语境。 */
export function planTranscriptionGaps(
    chunk: PlannedAudioChunk, tokens: SpeechRecognitionToken[], profile: PcmEnergyProfile,
): PlannedAudioChunk[] {
    const gaps: PlannedAudioChunk[] = [];
    let cursor = chunk.cutStart;
    /** 长空档均分为短片，保留互斥的归属区间。 */
    const inspect = (end: number) => {
        const duration = end - cursor;
        if (duration < MIN_GAP_SECONDS) return;
        const count = Math.ceil(duration / MAX_GAP_SECONDS);
        for (let i = 0; i < count; i++) {
            const cutStart = cursor + duration * i / count;
            const cutEnd = i === count - 1 ? end : cursor + duration * (i + 1) / count;
            if (!hasActivity(cutStart, cutEnd, profile)) continue;
            gaps.push({
                cutStart, cutEnd,
                audioStart: Math.max(chunk.audioStart, cutStart - CONTEXT_SECONDS),
                audioEnd: Math.min(chunk.audioEnd, cutEnd + CONTEXT_SECONDS),
            });
        }
    };
    for (const token of tokens) {
        if (token.start >= chunk.cutEnd) break;
        inspect(token.start);
        cursor = Math.max(cursor, token.end ?? token.start);
    }
    inspect(chunk.cutEnd);
    return gaps;
}
