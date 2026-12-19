import type { SpeechRecognitionToken } from '@/backend/services/gateways/media/SpeechRecognitionGateway';
import type { TranscriptionSegmentationMode } from '@/common/contracts/transcript/transcript-task';
import type { SrtLine } from '@/common/utils/subtitle';

/** 语音识别时间轴归并后的英文单词。 */
interface TimedWord {
    /** 单词及其尾随标点。 */
    word: string;
    /** 开始时间，单位为秒。 */
    start: number;
    /** 结束时间，单位为秒；引擎未提供真实结束时为封顶估算值。 */
    end: number;
}

/** 候选字幕行在动态规划搜索中逐步累计的指标。 */
interface LineMetrics {
    /** 展示字符数，含词间空格；附着标点不加空格。 */
    chars: number;
    /** 实词数量；附着标点不计。 */
    wordCount: number;
    /** 行内停顿次数：相邻词间隔达到自然停顿阈值。 */
    pauseCount: number;
    /** 行内句末标点次数：相邻词满足句子结束边界。 */
    sentenceEndCount: number;
}

/**
 * 字幕分句长度风格的约束与代价参数配置。
 */
interface SegmentationProfile {
    /** 行时间跨度硬上限（秒）。 */
    maxLineSeconds: number;
    /** 行实词数硬上限。 */
    maxLineWords: number;
    /** 行展示字符数硬上限。 */
    maxLineChars: number;
    /** 逗号、分号、冒号后断行的代价。 */
    breakAfterMediumPunctCost: number;
    /** 中等停顿（无标点）处断行的代价。 */
    breakAfterMediumPauseCost: number;
    /** 无标点、无停顿硬切行的代价。 */
    breakHardCutCost: number;
    /** 短行惩罚触发字符数阈值。 */
    shortLineChars: number;
    /** 短行每少一字符的线性惩罚。 */
    shortLineCostPerChar: number;
    /** 长行平方惩罚触发字符数阈值。 */
    longLineChars: number;
    /** 长行超出字符数的平方惩罚系数。 */
    longLineCostK: number;
    /** 行时长惩罚触发阈值（秒）。 */
    longDurationStartSeconds: number;
    /** 行时长超时每秒线性惩罚。 */
    longDurationCostPerSecond: number;
    /** 把两句话跨长停顿并成一行的惩罚。 */
    internalPauseCost: number;
    /** 把两个带句末标点的完整句并成一行的惩罚。 */
    internalSentenceEndCost: number;
}

/** 纯标点 token（附着到前一个词，不单独成词）。 */
const PUNCTUATION_TOKEN = /^[,.;:!?]+$/;

/** 词间停顿达到该值（秒）视为自然断点。 */
const PAUSE_BREAK_SECONDS = 0.6;
/** 中等停顿阈值（秒）：无标点时也优于硬切。 */
const MEDIUM_PAUSE_SECONDS = 0.3;
/** 行最短展示时长（秒）：更短的行向下延伸，但不越过下一行。 */
const MIN_DISPLAY_SECONDS = 0.9;
/** 无真实结束时间时单个子词的估算时长上限（秒），防止词尾吞掉后续静音。 */
const ESTIMATED_TOKEN_MAX_SECONDS = 0.8;
/** 时间轴末尾子词的估算展示时长（秒）。 */
const LAST_TOKEN_TAIL_SECONDS = 0.32;

/** 行代价：阅读速度超过舒适值（字符/秒）后按平方惩罚，另有封顶。 */
const COMFORT_CPS = 18;
const FAST_CPS_COST_K = 0.5;
const FAST_CPS_COST_CAP = 300;
/** 每行基础代价：让总代价在同分时偏向更少的行。 */
const LINE_BASE_COST = 1;

/** 两种字幕分句长度风格对应的参数预设。 */
const SEGMENTATION_PROFILES: Record<TranscriptionSegmentationMode, SegmentationProfile> = {
    standard: {
        maxLineSeconds: 6.5,
        maxLineWords: 16,
        maxLineChars: 80,
        breakAfterMediumPunctCost: 30,
        breakAfterMediumPauseCost: 45,
        breakHardCutCost: 140,
        shortLineChars: 24,
        shortLineCostPerChar: 6,
        longLineChars: 40,
        longLineCostK: 0.05,
        longDurationStartSeconds: 5.5,
        longDurationCostPerSecond: 20,
        internalPauseCost: 250,
        internalSentenceEndCost: 0,
    },
    sentence: {
        maxLineSeconds: 12,
        maxLineWords: 32,
        maxLineChars: 160,
        breakAfterMediumPunctCost: 90,
        breakAfterMediumPauseCost: 100,
        breakHardCutCost: 220,
        shortLineChars: 14,
        shortLineCostPerChar: 3,
        longLineChars: 110,
        longLineCostK: 0.02,
        longDurationStartSeconds: 10,
        longDurationCostPerSecond: 15,
        internalPauseCost: 250,
        internalSentenceEndCost: 120,
    },
};

/** 相邻分段切点处搜索重叠锚点词的时间窗半径（秒）。 */
const OVERLAP_SEARCH_WINDOW_SECONDS = 2.0;

/** 重叠区同一单词在相邻分段中允许的最大时间戳漂移（秒）。 */
const OVERLAP_MAX_TIME_DELTA_SECONDS = 0.6;

/**
 * 归一化用于重叠边界对齐的单词文本：转小写并剥离首尾标点。
 */
function normalizeWordForOverlap(word: string): string {
    return word.toLowerCase().replace(/^[,.;:!?]+|[,.;:!?]+$/g, '');
}

/**
 * 英文字幕分段器，将模型子词时间轴转换为播放器使用的字幕行。
 *
 * 切分采用动态规划求全局最优：断点代价按信号强度计（句末标点/自然停顿免费、
 * 逗号次之、无信号硬切最贵），行代价综合阅读速度、行长、行时长与跨停顿合并，
 * 避免贪心逐词判定产生孤行与失衡切分。
 */
export default class EnglishSubtitleSegmenter {
    /**
     * 将多个分段的 SentencePiece 子词时间轴合并为英文字幕行。
     * 多分段场景下先将各片子词归并为单词，再在切点附近按词序列对齐衔接，
     * 消除帧步长漂移导致的边界重复词与双标点。
     * @param chunkTimelines 每个分段的时间轴；时间戳均已加上该分段的起始偏移。
     * @param cutPoints 每个分段的原始切分点（秒）：第 0 段为 0，第 i 段为上一个切分点（不含重叠）。
     * @param mode 分句长度风格，默认 `'standard'`。
     * @returns 已按阅读时长、字数和停顿切分的字幕行。
     */
    public segment(
        chunkTimelines: SpeechRecognitionToken[][],
        cutPoints: number[],
        mode: TranscriptionSegmentationMode = 'standard',
    ): SrtLine[] {
        const profile = this.resolveProfile(mode);
        const words = this.mergeChunkWords(chunkTimelines, cutPoints);
        return this.createSegments(words, profile).map((segment, index) => ({
            index: index + 1,
            start: segment.start,
            end: segment.end,
            contentEn: segment.text,
            contentZh: '',
        }));
    }

    /**
     * 仅补入首轮空档内的完整单词，保留原时间轴和已有标点。
     * 先合并子词再按词首判断归属，排除上下文中因时间漂移重复出现的相邻词。
     * 所有时间均为相对整条音轨的秒数。
     */
    public insertGapWords(
        original: SpeechRecognitionToken[], recovered: SpeechRecognitionToken[], start: number, end: number,
    ): SpeechRecognitionToken[] {
        const existing = this.createWords(original);
        const additions = this.createWords(recovered)
            .filter(word => word.start >= start && word.start < end)
            .filter(word => !existing.some(other =>
                Math.abs(other.start - word.start) <= OVERLAP_MAX_TIME_DELTA_SECONDS
                && normalizeWordForOverlap(other.word) === normalizeWordForOverlap(word.word)))
            .map(word => ({ text: ' ' + word.word, start: word.start, end: Math.min(word.end, end) }));
        if (!additions.length) return original;
        return [...original, ...additions].sort((a, b) => a.start - b.start);
    }

    /**
     * 将多段时间轴归并为单调递增的单词序列。
     * 单分段直接沿用 `[ownCut, nextCut)` 区间过滤，多分段在切点处做词级重叠对齐拼接。
     */
    private mergeChunkWords(chunkTimelines: SpeechRecognitionToken[][], cutPoints: number[]): TimedWord[] {
        if (chunkTimelines.length === 0) {
            return [];
        }
        if (chunkTimelines.length === 1) {
            return this.createWords(this.mergeTimelines(chunkTimelines, cutPoints));
        }

        let merged: TimedWord[] = [];
        for (let index = 0; index < chunkTimelines.length; index++) {
            const currentWords = this.createWords(chunkTimelines[index]);
            if (currentWords.length === 0) {
                continue;
            }
            if (merged.length === 0) {
                merged = currentWords;
                continue;
            }
            const cutPoint = cutPoints[index] ?? 0;
            merged = this.stitchWordsAtBoundary(merged, currentWords, cutPoint);
        }
        return merged;
    }

    /**
     * 在相邻分段切点附近按词序列最长公共连续匹配做边界拼接。
     *
     * 命中重叠锚点时，单词匹配保留左侧词（保自然大小写），多词匹配取中点交接；
     * 未命中匹配（如切点本身处于长静音）时退回按 `cutPoint` 时间切分拼接，并保证结果起止单调。
     */
    private stitchWordsAtBoundary(leftWords: TimedWord[], rightWords: TimedWord[], cutPoint: number): TimedWord[] {
        const searchStart = cutPoint - OVERLAP_SEARCH_WINDOW_SECONDS;
        const searchEnd = cutPoint + OVERLAP_SEARCH_WINDOW_SECONDS;

        let leftFrom = leftWords.length;
        for (let i = 0; i < leftWords.length; i++) {
            if (leftWords[i].start >= searchStart) {
                leftFrom = i;
                break;
            }
        }
        let rightTo = 0;
        for (let j = 0; j < rightWords.length; j++) {
            if (rightWords[j].start <= searchEnd) {
                rightTo = j + 1;
            } else {
                break;
            }
        }

        let bestLen = 0;
        let bestLeftStart = -1;
        let bestRightStart = -1;
        let bestAvgDelta = Number.POSITIVE_INFINITY;

        for (let i = leftFrom; i < leftWords.length; i++) {
            const leftNorm = normalizeWordForOverlap(leftWords[i].word);
            if (!leftNorm) continue;
            for (let j = 0; j < rightTo; j++) {
                const rightNorm = normalizeWordForOverlap(rightWords[j].word);
                if (leftNorm !== rightNorm) continue;
                if (Math.abs(leftWords[i].start - rightWords[j].start) > OVERLAP_MAX_TIME_DELTA_SECONDS) continue;

                let len = 0;
                let deltaSum = 0;
                while (i + len < leftWords.length && j + len < rightTo) {
                    const ln = normalizeWordForOverlap(leftWords[i + len].word);
                    const rn = normalizeWordForOverlap(rightWords[j + len].word);
                    if (!ln || ln !== rn) break;
                    const delta = Math.abs(leftWords[i + len].start - rightWords[j + len].start);
                    if (delta > OVERLAP_MAX_TIME_DELTA_SECONDS) break;
                    deltaSum += delta;
                    len += 1;
                }

                const avgDelta = deltaSum / len;
                if (len > bestLen || (len === bestLen && avgDelta < bestAvgDelta)) {
                    bestLen = len;
                    bestLeftStart = i;
                    bestRightStart = j;
                    bestAvgDelta = avgDelta;
                }
            }
        }

        let leftPrefix: TimedWord[];
        let rightSuffix: TimedWord[];
        if (bestLen > 0) {
            const splitOffset = bestLen === 1 ? 1 : Math.floor(bestLen / 2);
            leftPrefix = leftWords.slice(0, bestLeftStart + splitOffset);
            rightSuffix = rightWords.slice(bestRightStart + splitOffset);
        } else {
            leftPrefix = leftWords.filter((w) => w.start < cutPoint);
            rightSuffix = rightWords.filter((w) => w.start >= cutPoint);
        }

        if (leftPrefix.length === 0) {
            return rightSuffix;
        }
        if (rightSuffix.length === 0) {
            return leftPrefix;
        }

        // 若衔接处右侧词时间戳因跨片帧抖动而略早于左侧尾词，钳制为单调递增，防止断句丢行。
        let minStart = leftPrefix[leftPrefix.length - 1].start;
        const adjustedRight = rightSuffix.map((w) => {
            if (w.start >= minStart) {
                minStart = w.start;
                return w;
            }
            return {
                word: w.word,
                start: minStart,
                end: Math.max(minStart, w.end),
            };
        });
        return [...leftPrefix, ...adjustedRight];
    }

    /**
     * 将多段时间轴按切分点分区合并：每个分段只保留 [ownCut, nextCut) 区间内的子词，
     * 重叠区（同一音频被相邻两段识别）只由覆盖它的后续分段贡献，不依赖时间戳完全相等。
     * @param chunkTimelines 每个分段的时间轴。
     * @param cutPoints 每个分段的原始切分点（秒）。
     * @returns 全局唯一、按时间排序的子词序列。
     */
    public mergeTimelines(chunkTimelines: SpeechRecognitionToken[][], cutPoints: number[]): SpeechRecognitionToken[] {
        const raw: SpeechRecognitionToken[] = [];
        for (let index = 0; index < chunkTimelines.length; index++) {
            const ownCut = cutPoints[index] ?? 0;
            const nextCut = cutPoints[index + 1] ?? Number.POSITIVE_INFINITY;
            for (const token of chunkTimelines[index]) {
                const text = token.text.trim();
                if (!text) continue;
                if (token.start < ownCut || token.start >= nextCut) continue;
                raw.push(token);
            }
        }
        // 按音频绝对时间排序。
        raw.sort((a, b) => a.start - b.start);
        const merged: SpeechRecognitionToken[] = [];
        const seen = new Set<string>();
        for (const token of raw) {
            const text = token.text.trim();
            const key = `${text}@${token.start.toFixed(3)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            merged.push(token);
        }
        return merged;
    }

    /**
     * 将全局子词时间轴转换为英文字幕行。
     * @param tokens 按时间顺序排列的模型子词。
     * @param mode 分句长度风格，默认 `'standard'`。
     * @returns 已按全局最优代价切分的字幕行。
     */
    public segmentTimeline(
        tokens: SpeechRecognitionToken[],
        mode: TranscriptionSegmentationMode = 'standard',
    ): SrtLine[] {
        const profile = this.resolveProfile(mode);
        return this.createSegments(this.createWords(tokens), profile).map((segment, index) => ({
            index: index + 1,
            start: segment.start,
            end: segment.end,
            contentEn: segment.text,
            contentZh: '',
        }));
    }

    /**
     * 根据分句长度风格获取对应的参数配置；遇到未知档位立即抛错。
     *
     * @param mode 分句长度风格。
     * @returns 对应风格的参数配置。
     */
    private resolveProfile(mode: TranscriptionSegmentationMode): SegmentationProfile {
        const profile = SEGMENTATION_PROFILES[mode];
        if (!profile) {
            throw new Error(`未知的字幕分句风格: ${String(mode)}`);
        }
        return profile;
    }

    /**
     * 将 SentencePiece 子词归并为单词。
     *
     * 纯标点 token 附着到当前词（或上一个已完成词）的尾部，不单独成词；
     * 词结束时间优先取引擎返回的真实值，缺失时用下一个子词开始时间估算并封顶。
     * @param tokens 按时间顺序排列的模型子词。
     * @returns 带起止时间的英文单词。
     */
    private createWords(tokens: SpeechRecognitionToken[]): TimedWord[] {
        const words: TimedWord[] = [];
        let current: TimedWord | null = null;
        for (let index = 0; index < tokens.length; index++) {
            const token = tokens[index];
            const nextToken = tokens[index + 1] ?? null;
            const startsWord = /^\s/.test(token.text);
            const text = token.text.trim();
            if (!text) continue;
            if (startsWord && current) {
                words.push(current);
                current = null;
            }
            const end = this.resolveTokenEnd(token, nextToken);
            if (PUNCTUATION_TOKEN.test(text)) {
                const target = current ?? words[words.length - 1];
                if (target) {
                    target.word += text;
                    target.end = Math.max(target.end, end);
                    continue;
                }
            }
            if (!current) {
                current = { word: text, start: token.start, end };
            } else {
                current.word += text;
                current.end = Math.max(current.end, end);
            }
        }
        if (current) words.push(current);
        return words;
    }

    /**
     * 解析子词结束时间：优先使用引擎返回的真实结束时间；
     * 只提供开始时间的引擎用下一子词开始时间估算，并按子词时长上限封顶，
     * 避免词尾被后续静音无限拉长。
     * @param token 当前子词。
     * @param nextToken 时间轴上的下一个子词，可能为空。
     * @returns 子词的结束时间（秒）。
     */
    private resolveTokenEnd(token: SpeechRecognitionToken, nextToken: SpeechRecognitionToken | null): number {
        if (token.end !== undefined) return token.end;
        const estimated = nextToken ? nextToken.start : token.start + LAST_TOKEN_TAIL_SECONDS;
        return Math.min(estimated, token.start + ESTIMATED_TOKEN_MAX_SECONDS);
    }

    /**
     * 用动态规划把单词时间轴切成展示总代价最低的字幕行。
     *
     * bestCost[i] 为切完前 i 个单词的最小总代价；行首从 i-1 向左扩展，
     * 任一硬约束（字符数/词数/时长）越界后更长的行必然也越界，直接停止。
     * 单词行不受硬上限约束：超长单词也必须完整展示，只钳制展示时长。
     * @param words 按时间顺序排列的单词。
     * @returns 切好的字幕段。
     */
    private createSegments(
        words: TimedWord[],
        profile: SegmentationProfile,
    ): Array<{ start: number; end: number; text: string }> {
        const total = words.length;
        if (total === 0) return [];
        const bestCost = new Array<number>(total + 1).fill(Number.POSITIVE_INFINITY);
        const bestFrom = new Array<number>(total + 1).fill(-1);
        bestCost[0] = 0;
        for (let end = 1; end <= total; end++) {
            const metrics: LineMetrics = { chars: 0, wordCount: 0, pauseCount: 0, sentenceEndCount: 0 };
            for (let start = end - 1; start >= 0; start--) {
                const word = words[start];
                const isPunctuation = PUNCTUATION_TOKEN.test(word.word);
                metrics.wordCount += isPunctuation ? 0 : 1;
                if (start === end - 1) {
                    metrics.chars += word.word.length;
                } else {
                    metrics.chars += word.word.length + (isPunctuation ? 0 : 1);
                    const gap = words[start + 1].start - word.end;
                    if (gap >= PAUSE_BREAK_SECONDS) metrics.pauseCount++;
                    if (this.isSentenceBoundary(word, words[start + 1])) metrics.sentenceEndCount++;
                }
                const span = words[end - 1].end - word.start;
                const singleWord = start === end - 1;
                const withinLimits = singleWord
                    || (
                        metrics.chars <= profile.maxLineChars
                        && metrics.wordCount <= profile.maxLineWords
                        && span <= profile.maxLineSeconds
                    );
                if (withinLimits) {
                    const candidate = bestCost[start]
                        + this.breakCost(words, start, profile)
                        + this.lineCost(metrics, span, profile)
                        + LINE_BASE_COST;
                    if (candidate < bestCost[end]) {
                        bestCost[end] = candidate;
                        bestFrom[end] = start;
                    }
                }
                if (
                    !singleWord
                    && (
                        metrics.chars > profile.maxLineChars
                        || metrics.wordCount > profile.maxLineWords
                        || span > profile.maxLineSeconds
                    )
                ) {
                    break;
                }
            }
        }
        return this.buildLines(words, bestFrom, profile);
    }

    /**
     * 判断相邻两个单词之间是否为句末边界。
     *
     * 要求前词以句末标点（含常见尾随引号/括号）结尾，且后词以大写字母开头，
     * 避免把 "U.S." 这类缩写词误判为句子结束。
     *
     * @param previous 前一个单词。
     * @param next 后一个单词。
     * @returns 是否为句子结束边界。
     */
    private isSentenceBoundary(previous: TimedWord, next: TimedWord): boolean {
        return /[.!?]["')]*$/.test(previous.word) && /^[A-Z]/.test(next.word);
    }

    /**
     * 计算在 wordIndex 前断行的代价。
     *
     * 句末标点与自然停顿是免费断点；句末判定要求下一个词以大写开头，
     * 避免 "U.S." 这类缩写词误判为句子结束。逗号类标点与中等停顿次之，
     * 无任何信号的硬切最贵。
     * @param words 单词时间轴。
     * @param wordIndex 断点所在单词下标。
     * @returns 断点代价。
     */
    private breakCost(words: TimedWord[], wordIndex: number, profile: SegmentationProfile): number {
        if (wordIndex === 0) return 0;
        const previous = words[wordIndex - 1];
        const next = words[wordIndex];
        if (this.isSentenceBoundary(previous, next)) return 0;
        const gap = next.start - previous.end;
        if (gap >= PAUSE_BREAK_SECONDS) return 0;
        if (/[,;:]$/.test(previous.word)) return profile.breakAfterMediumPunctCost;
        if (gap >= MEDIUM_PAUSE_SECONDS) return profile.breakAfterMediumPauseCost;
        return profile.breakHardCutCost;
    }

    /**
     * 计算一条候选行的展示代价：阅读速度过快、行过短/过长、
     * 行时长过久、跨长停顿与跨句末标点合并都会被惩罚。
     * @param metrics 行的累计指标。
     * @param span 行时间跨度（秒）。
     * @param profile 分句长度风格的参数配置。
     * @returns 行展示代价。
     */
    private lineCost(metrics: LineMetrics, span: number, profile: SegmentationProfile): number {
        const duration = Math.max(span, 0.2);
        const cps = metrics.chars / duration;
        const fastCost = Math.min(FAST_CPS_COST_CAP, FAST_CPS_COST_K * Math.max(0, cps - COMFORT_CPS) ** 2);
        const shortCost = profile.shortLineCostPerChar * Math.max(0, profile.shortLineChars - metrics.chars);
        const longCost = profile.longLineCostK * Math.max(0, metrics.chars - profile.longLineChars) ** 2;
        const lingeringCost = profile.longDurationCostPerSecond * Math.max(0, span - profile.longDurationStartSeconds);
        return (
            fastCost
            + shortCost
            + longCost
            + lingeringCost
            + metrics.pauseCount * profile.internalPauseCost
            + metrics.sentenceEndCount * profile.internalSentenceEndCost
        );
    }

    /**
     * 回溯最优切分并生成字幕段：行尾取行末单词的结束时间，
     * 展示时长做最短时长、下一行起点与行时长上限的三向钳制。
     * @param words 单词时间轴。
     * @param bestFrom 动态规划记录的每段行首下标。
     * @param profile 分句长度风格的参数配置。
     * @returns 可直接序列化的字幕段。
     */
    private buildLines(
        words: TimedWord[],
        bestFrom: number[],
        profile: SegmentationProfile,
    ): Array<{ start: number; end: number; text: string }> {
        const total = words.length;
        const starts: number[] = [];
        for (let boundary = total; boundary > 0; boundary = bestFrom[boundary]) {
            starts.push(bestFrom[boundary]);
        }
        starts.reverse();
        const segments: Array<{ start: number; end: number; text: string }> = [];
        for (let position = 0; position < starts.length; position++) {
            const from = starts[position];
            const to = position + 1 < starts.length ? starts[position + 1] : total;
            const text = words.slice(from, to).map((word) => word.word).join(' ').replace(/\s+([,.;:!?]+)/g, '$1').trim();
            if (!text) continue;
            const start = words[from].start;
            const nextStart = to < total ? words[to].start : Number.POSITIVE_INFINITY;
            const end = Math.min(
                nextStart,
                Math.max(words[to - 1].end, start + MIN_DISPLAY_SECONDS),
                start + profile.maxLineSeconds,
            );
            segments.push({ start, end, text });
        }
        return segments.filter((segment) => Number.isFinite(segment.start) && Number.isFinite(segment.end) && segment.end > segment.start);
    }
}
