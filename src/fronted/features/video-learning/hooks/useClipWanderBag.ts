import { useCallback, useRef } from 'react';
import type { WordItem } from '@/fronted/features/video-learning/components/WordSidebar';

/**
 * 封装“随便逛逛”洗牌袋（Fisher-Yates 无放回随机队列）抽词逻辑。
 *
 * 行为说明：
 * - 一轮内每个有有效片段的单词至多出现一次，刷完一轮才重新洗牌；
 * - 跨轮衔接时避免新队列首项与刚看过的当前词撞车。
 */
export function useClipWanderBag() {
    const wanderBagRef = useRef<number[]>([]);

    const pickNextWanderWord = useCallback((pool: WordItem[], currentWordId?: number): WordItem | null => {
        if (pool.length === 0) return null;
        const poolMap = new Map(pool.map((word) => [word.id, word]));

        while (wanderBagRef.current.length > 0) {
            const candidateId = wanderBagRef.current.pop()!;
            const candidate = poolMap.get(candidateId);
            if (candidate && (pool.length === 1 || candidate.id !== currentWordId)) {
                return candidate;
            }
        }

        const ids = pool.map((word) => word.id);
        for (let i = ids.length - 1; i > 0; i -= 1) {
            const j = Math.floor(Math.random() * (i + 1));
            [ids[i], ids[j]] = [ids[j], ids[i]];
        }
        if (ids.length > 1 && ids[ids.length - 1] === currentWordId) {
            const swapIdx = Math.floor(Math.random() * (ids.length - 1));
            [ids[ids.length - 1], ids[swapIdx]] = [ids[swapIdx], ids[ids.length - 1]];
        }

        wanderBagRef.current = ids;
        const nextId = wanderBagRef.current.pop();
        return nextId !== undefined ? (poolMap.get(nextId) ?? null) : null;
    }, []);

    return { pickNextWanderWord };
}
