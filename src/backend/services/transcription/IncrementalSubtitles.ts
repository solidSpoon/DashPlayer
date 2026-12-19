import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import type SubtitleService from '@/backend/services/SubtitleService';
import type { Sentence } from '@/common/types/SentenceC';
import type { SrtLine } from '@/common/utils/subtitle';
import { isChunkCoveringPlayback, isChunkNearPlayback, type PlannedAudioChunk } from './AudioChunkPlanner';

/** 增量推送间隔（毫秒）。首个有效片段和播放点所在片段立即推送。 */
const NEAR_PLAYBACK_PUSH_MIN_INTERVAL_MS = 1500;
const FAR_PLAYBACK_PUSH_MIN_INTERVAL_MS = 5000;

/** 单个转录任务的增量字幕。按分片号恢复时间顺序，快照和主动推送共用相同的句子索引。 */
export class IncrementalSubtitles {
    private readonly chunks = new Map<number, SrtLine[]>();
    private readonly builtSentences = new Map<number, Sentence>();
    private lastPushAt: number | null = null;
    private pending: 'none' | 'near' | 'far' = 'none';

    /** 会话标识用于隔离同一视频多次生成期间的字幕和翻译缓存。 */
    constructor(
        private readonly filePath: string,
        private readonly sessionId: string,
        private readonly subtitles: SubtitleService,
        private readonly renderer: RendererGateway,
    ) {}

    /** 返回当前全部句子，包含尚未到推送时间的分片。 */
    public snapshot(): { sessionId: string; sentences: Sentence[] } {
        const lines = Array.from(this.chunks.entries())
            .sort(([left], [right]) => left - right)
            .flatMap(([, chunk]) => chunk);
        const { sentences } = this.subtitles.buildSentencesFromLines(lines, this.sessionId, {
            reuseSentences: this.builtSentences,
        });
        return { sessionId: this.sessionId, sentences };
    }

    /** 以分片号分配稳定的行号，按片段与当前播放点的距离决定推送时机。 */
    public record(index: number, chunk: PlannedAudioChunk, lines: SrtLine[], position: number): void {
        if (!lines.length) return;
        this.chunks.set(index, lines.map(line => ({ ...line, index: index * 100000 + line.index })));
        const near = isChunkNearPlayback(chunk, position);
        const interval = near ? NEAR_PLAYBACK_PUSH_MIN_INTERVAL_MS : FAR_PLAYBACK_PUSH_MIN_INTERVAL_MS;
        if (this.lastPushAt === null || isChunkCoveringPlayback(chunk, position) || Date.now() - this.lastPushAt >= interval) {
            this.flush();
        } else if (near || this.pending === 'none') {
            this.pending = near ? 'near' : 'far';
        }
    }

    /** 批末优先推送播放点附近的更新。最后一批的远端字幕由完成事件触发全量刷新。 */
    public finishBatch(hasMore: boolean): void {
        if (this.pending === 'near' || (this.pending === 'far' && hasMore && this.lastPushAt !== null
            && Date.now() - this.lastPushAt >= FAR_PLAYBACK_PUSH_MIN_INTERVAL_MS)) {
            this.flush();
        }
    }

    /** 缓存已推送的句子，供后续快照复用。 */
    private flush(): void {
        this.lastPushAt = Date.now();
        this.pending = 'none';
        const snapshot = this.snapshot();
        for (const sentence of snapshot.sentences) this.builtSentences.set(sentence.index, sentence);
        this.renderer.fireAndForget('transcript/chunk-result', { filePath: this.filePath, ...snapshot });
    }
}
