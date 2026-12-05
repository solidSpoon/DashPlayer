import path from 'path';
import type { ClipVocabularyEntry, VideoLearningClipVO } from '@/common/contracts/video-learning';
import type { ClipMeta, OssBaseMeta } from '@/common/types/clipMeta';
import type { SrtSentence } from '@/common/types/SentenceC';
import TimeUtil from '@/common/utils/TimeUtil';
import { buildClipContext } from '@/common/utils/subtitle';

/** 词汇工坊学习片段在目标句前后各取的上下文句数（共 7 句）。 */
export const LEARNING_CLIP_CONTEXT_RANGE = 3;

/**
 * 单次片段上下文构造结果：同时给出落盘元数据和媒体裁切区间，避免重复计算。
 */
export interface ClipMetaAndRange {
    metaData: ClipMeta;
    trimStart: number;
    trimEnd: number;
}

/**
 * 一次调用 `buildClipContext` 同时生成片段元数据与起止裁切时间（前后各取 3 句上下文）。
 *
 * @param videoPath 源视频绝对路径。
 * @param srt 已加载的字幕内容。
 * @param indexInSrt 目标字幕行序号。
 * @returns 元数据与裁切时间区间。
 */
export function buildClipMetaAndRange(
    videoPath: string,
    srt: SrtSentence,
    indexInSrt: number,
): ClipMetaAndRange {
    const { clipLines, startTime, endTime } = buildClipContext(
        srt.sentences,
        indexInSrt,
        LEARNING_CLIP_CONTEXT_RANGE,
    );
    return {
        metaData: {
            clip_file: '',
            thumbnail_file: '',
            tags: [],
            video_name: videoPath,
            created_at: Date.now(),
            clip_content: clipLines,
        },
        trimStart: startTime,
        trimEnd: endTime,
    };
}

/**
 * 将磁盘元数据中的毫秒时间戳转为数据库 UTC 时间字符串；缺失或非法时回退当前 UTC 时间。
 *
 * @param timestampMs 毫秒时间戳。
 * @returns `YYYY-MM-DD HH:mm:ss` 格式的 UTC 时间。
 */
export function resolveClipCreatedAtUtc(timestampMs: number | undefined | null): string {
    if (typeof timestampMs === 'number' && Number.isFinite(timestampMs) && timestampMs > 0) {
        return TimeUtil.dateToUtc(new Date(timestampMs));
    }
    return TimeUtil.timeUtc();
}

/**
 * 规范化词汇及其命中词形，去除空值并统一小写。
 *
 * @param entries 原始词汇条目。
 * @returns 清洗后的词汇条目列表。
 */
export function normalizeVocabularyEntries(
    entries: ClipVocabularyEntry[] | undefined | null,
): ClipVocabularyEntry[] {
    if (!entries || entries.length === 0) {
        return [];
    }

    return entries
        .map((entry) => {
            const word = typeof entry.word === 'string' ? entry.word.toLowerCase().trim() : '';
            if (!word) {
                return null;
            }
            const matchedForms = new Set<string>();
            (entry.matchedForms || []).forEach((form) => {
                const normalizedForm = typeof form === 'string' ? form.toLowerCase().trim() : '';
                if (normalizedForm) {
                    matchedForms.add(normalizedForm);
                }
            });
            if (!matchedForms.size) {
                matchedForms.add(word);
            }
            return {
                word,
                matchedForms: Array.from(matchedForms),
            };
        })
        .filter((entry): entry is ClipVocabularyEntry => entry !== null);
}

/**
 * 将基础单词列表映射为最小词汇条目（仅含基础词形）。
 *
 * @param baseWords 命中的基础词列表。
 * @returns 去重并统一为小写的词汇条目。
 */
export function buildVocabularyEntriesFromMatchedWords(
    baseWords: string[] | undefined | null,
): ClipVocabularyEntry[] {
    if (!baseWords || baseWords.length === 0) {
        return [];
    }

    const normalizedBaseWords = Array.from(
        new Set(
            baseWords
                .map((word) => (typeof word === 'string' ? word.toLowerCase().trim() : ''))
                .filter((word): word is string => Boolean(word)),
        ),
    );

    return normalizedBaseWords.map((word) => ({
        word,
        matchedForms: [word],
    }));
}

/**
 * 将内部片段元数据转换为前端视图对象。
 *
 * 本地排队任务使用原视频和绝对字幕时间，远端已落盘片段使用片段文件和相对时间，并附带已落盘的缩略图路径。
 *
 * @param clip 本地任务或远端片段元数据。
 * @param vocabularyEntries 片段关联的词汇。
 * @param disliked 是否已被标为不喜欢。
 * @returns 视频学习片段视图对象。
 */
export function convertToVideoLearningClipVO(
    clip: OssBaseMeta & ClipMeta & { sourceType: 'oss' | 'local'; clipBeginAt?: number },
    vocabularyEntries: ClipVocabularyEntry[],
    disliked = false,
): VideoLearningClipVO {
    const videoPath = clip.sourceType === 'local'
        ? clip.video_name
        : (clip.baseDir && clip.clip_file ? path.join(clip.baseDir, clip.clip_file) : clip.video_name);

    const thumbnailPath = clip.sourceType === 'oss' && clip.baseDir && clip.thumbnail_file
        ? path.join(clip.baseDir, clip.thumbnail_file)
        : undefined;

    const clipBeginAt = clip.sourceType === 'local' ? (clip.clipBeginAt ?? 0) : 0;
    const processedClipContent = (clip.clip_content ?? []).map((item) => ({
        index: item.index,
        start: clip.sourceType === 'local' ? clipBeginAt + item.start : item.start,
        end: clip.sourceType === 'local' ? clipBeginAt + item.end : item.end,
        contentEn: item.contentEn,
        contentZh: item.contentZh,
        isClip: item.isClip,
    }));

    return {
        key: clip.key,
        sourceType: clip.sourceType,
        videoName: clip.video_name,
        videoPath,
        thumbnailPath,
        createdAt: clip.created_at,
        disliked: Boolean(disliked),
        clipContent: processedClipContent,
        vocabulary: normalizeVocabularyEntries(vocabularyEntries),
    };
}

/**
 * 以有限并发度映射异步任务列表，避免大量文件 I/O 瞬时并发打满句柄或阻塞事件循环。
 *
 * @param items 待处理元素列表。
 * @param concurrencyLimit 最大并发数。
 * @param mapper 单个元素处理函数。
 * @returns 与入参顺序一致的结果数组。
 */
export async function mapWithConcurrency<T, R>(
    items: T[],
    concurrencyLimit: number,
    mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    if (items.length === 0) {
        return [];
    }

    const limit = Math.max(1, Math.min(concurrencyLimit, items.length));
    const results: R[] = new Array(items.length);
    let cursor = 0;

    const workers = Array.from({ length: limit }, async () => {
        while (cursor < items.length) {
            const currentIndex = cursor++;
            results[currentIndex] = await mapper(items[currentIndex], currentIndex);
        }
    });

    await Promise.all(workers);
    return results;
}
