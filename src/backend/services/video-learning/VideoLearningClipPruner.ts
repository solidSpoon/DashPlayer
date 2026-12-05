import type { VideoLearningClipPruneRow } from '@/backend/services/repositories/VideoLearningClipRepository';
import type { ClipWordLinkRow } from '@/backend/services/repositories/VideoLearningClipWordRepository';

/** 允许设置的单词保留片段数最小/最大边界。 */
export const MIN_PRUNE_CLIPS_PER_WORD = 1;
export const MAX_PRUNE_CLIPS_PER_WORD = 100;

/**
 * 精简筛选结果。
 */
export interface PruneSelectionResult {
    /** 满足“所有关联单词都已保留足够片段”的可安全删除片段键列表。 */
    removableKeys: string[];
    /** 实际有片段被移出保留集的单词数量。 */
    affectedWordCount: number;
}

/**
 * 校验并规范化每个单词保留上限；非正整数或超出合理范围直接抛错。
 *
 * @param maxClipsPerWord 期望为每个单词保留的最大片段数。
 * @returns 校验后的正整数上限。
 */
export function assertValidMaxClipsPerWord(maxClipsPerWord: number): number {
    if (
        !Number.isInteger(maxClipsPerWord)
        || maxClipsPerWord < MIN_PRUNE_CLIPS_PER_WORD
        || maxClipsPerWord > MAX_PRUNE_CLIPS_PER_WORD
    ) {
        throw new Error(`每个单词保留片段上限必须是 ${MIN_PRUNE_CLIPS_PER_WORD}~${MAX_PRUNE_CLIPS_PER_WORD} 之间的整数`);
    }
    return maxClipsPerWord;
}

/**
 * 计算可安全删除的多余词汇学习片段。
 *
 * 保留原则：
 * 1. 按单词逐个评估：对每个单词的关联片段按“未标不喜欢优先、创建时间倒序、片段键字典序”排序，
 *    将排名前 `maxClipsPerWord` 的片段加入全局保留集合；
 * 2. 多词共享保护：同一片段可能命中多个生词，只要任一关联生词仍依赖它凑满配额，该片段就不会被删除；
 * 3. 无词关联的孤儿片段不在此清理范围内，避免误删同步异常或特殊片段。
 *
 * @param clips 当前库内全部片段摘要。
 * @param links 当前库内全部片段-单词关联。
 * @param maxClipsPerWord 每个单词保留的最大片段数。
 * @returns 可删除片段键集合与实际受影响词数。
 */
export function selectPrunableClipKeys(
    clips: VideoLearningClipPruneRow[],
    links: ClipWordLinkRow[],
    maxClipsPerWord: number,
): PruneSelectionResult {
    const limit = assertValidMaxClipsPerWord(maxClipsPerWord);
    if (clips.length === 0 || links.length === 0) {
        return { removableKeys: [], affectedWordCount: 0 };
    }

    const clipByKey = new Map(clips.map((clip) => [clip.key, clip]));
    const wordToClips = new Map<string, Map<string, VideoLearningClipPruneRow>>();
    const linkedClipKeys = new Set<string>();

    for (const link of links) {
        const clip = clipByKey.get(link.clipKey);
        if (!clip) {
            continue;
        }
        linkedClipKeys.add(clip.key);
        let group = wordToClips.get(link.word);
        if (!group) {
            group = new Map();
            wordToClips.set(link.word, group);
        }
        group.set(clip.key, clip);
    }

    const keptClipKeys = new Set<string>();
    for (const clipMap of wordToClips.values()) {
        const sorted = Array.from(clipMap.values()).sort((a, b) => {
            const dislikedDiff = Number(a.disliked) - Number(b.disliked);
            if (dislikedDiff !== 0) {
                return dislikedDiff;
            }
            const createdDiff = (b.created_at || '').localeCompare(a.created_at || '');
            if (createdDiff !== 0) {
                return createdDiff;
            }
            return a.key.localeCompare(b.key);
        });

        for (const clip of sorted.slice(0, limit)) {
            keptClipKeys.add(clip.key);
        }
    }

    const removableSet = new Set<string>();
    for (const key of linkedClipKeys) {
        if (!keptClipKeys.has(key)) {
            removableSet.add(key);
        }
    }

    const affectedWords = new Set<string>();
    if (removableSet.size > 0) {
        for (const [word, clipMap] of wordToClips.entries()) {
            for (const key of clipMap.keys()) {
                if (removableSet.has(key)) {
                    affectedWords.add(word);
                    break;
                }
            }
        }
    }

    return {
        removableKeys: Array.from(removableSet),
        affectedWordCount: affectedWords.size,
    };
}
