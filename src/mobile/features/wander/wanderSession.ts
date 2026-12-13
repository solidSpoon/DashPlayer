import type { MobileWordClipsDetail } from '@/common/contracts/mobile-web';
import { t } from '../../shared/lib';

/** 控制当前词揭晓前可见的文字范围。 */
export type ListeningMode = 'normal' | 'english' | 'audio';

/** 听力模式下拉菜单项定义。 */
export interface ListeningModeOption {
    /** 模式值。 */
    value: ListeningMode;
    /** 中文名称。 */
    labelZh: string;
    /** 英文名称。 */
    labelEn: string;
}

/** 全部可选听力模式列表。 */
export const LISTENING_MODE_OPTIONS: readonly ListeningModeOption[] = [
    { value: 'normal', labelZh: '正常', labelEn: 'Normal' },
    { value: 'english', labelZh: '隐藏中文', labelEn: 'Hide CN' },
    { value: 'audio', labelZh: '纯盲听', labelEn: 'Audio only' },
] as const;

/**
 * 获取听力模式的本地化展示标签。
 *
 * @param mode 听力模式。
 * @returns 展示文案。
 */
export const getListeningModeLabel = (mode: ListeningMode): string => {
    const found = LISTENING_MODE_OPTIONS.find((item) => item.value === mode);
    return found ? t(found.labelZh, found.labelEn) : t('正常', 'Normal');
};

/** 一次自动漫游的播放规则；`clips` 为 null 表示播放该词的全部片段。 */
export interface WanderPlan {
    /** 是否开启自动漫游。 */
    enabled: boolean;
    /** 每个片段（或当前单句）重复播放次数。 */
    repeats: number;
    /** 每个单词自动播放的片段数；null 表示全部片段。 */
    clips: number | null;
    /** 切换片段或单词前的停顿秒数。 */
    pauseSeconds: number;
}

/** 默认自动漫游配置。 */
export const DEFAULT_WANDER_PLAN: WanderPlan = {
    enabled: false,
    repeats: 2,
    clips: 1,
    pauseSeconds: 0,
};

/**
 * 单次词汇漫游会话状态。
 *
 * 会话内按词去重统计浏览/已熟悉/已播放片段，播放时长仅累计视频实际播放时段；
 * 同时维护“稍后再看”的延后复习队列。
 */
export class WanderSession {
    /** 本次会话已浏览过的去重单词集合。 */
    public readonly seen = new Set<string>();
    /** 本次会话已标记熟悉的单词集合。 */
    public readonly mastered = new Set<string>();
    /** 本次会话已实际播放过的 `(word::clipKey)` 去重集合。 */
    public readonly played = new Set<string>();
    /** 本次会话实际播放累计时长（毫秒）。 */
    public elapsedMs = 0;
    /** 待延后复习的单词及其剩余间隔词数（保持插入顺序）。 */
    private readonly later = new Map<string, number>();

    /**
     * 将当前词安排在最多三个其他词之后再次出现，小词库自动缩短间隔。
     *
     * @param word 目标单词。
     * @param count 当前可用词库总数。
     */
    public revisit(word: string, count: number): void {
        if (count <= 1) {
            return;
        }
        this.later.delete(word);
        this.later.set(word, Math.min(3, count - 1));
    }

    /**
     * 刷新词库后剔除已经不再可用的复习词。
     *
     * @param words 最新可用单词集合。
     */
    public retainWords(words: Set<string>): void {
        for (const key of Array.from(this.later.keys())) {
            if (!words.has(key)) {
                this.later.delete(key);
            }
        }
    }

    /**
     * 取消指定单词的待复习安排（已展示或已标记熟悉时调用）。
     *
     * @param word 目标单词。
     */
    public forgetReminder(word: string): void {
        this.later.delete(word);
    }

    /**
     * 抽取下一个要学习的单词：优先取到期的复习词，其余从未安排复习的词袋中依次取词。
     *
     * @param bag 当前洗牌词袋（会被原地移除抽出的词）。
     * @param current 当前展示的单词（尽量避开连续重复）。
     * @returns 选中的下一个单词。
     */
    public draw(bag: string[], current: string | null): string {
        let due: string | undefined;
        for (const [word, remaining] of this.later.entries()) {
            if (word !== current && remaining <= 0) {
                due = word;
                break;
            }
        }
        const next = due
            ?? bag.find((w) => w !== current && !this.later.has(w))
            ?? bag.find((w) => w !== current)
            ?? bag[0];

        const idx = bag.indexOf(next);
        if (idx >= 0) {
            bag.splice(idx, 1);
        }
        return next;
    }

    /**
     * 仅在成功加载单词详情后记录浏览并推进其余复习词的倒计时。
     *
     * @param word 已成功展示的单词。
     */
    public visited(word: string): void {
        this.seen.add(word);
        this.forgetReminder(word);
        for (const [key, remaining] of Array.from(this.later.entries())) {
            this.later.set(key, remaining - 1);
        }
    }

    /**
     * 记录已实际播放过的单词片段。
     *
     * @param word 单词。
     * @param clipKey 片段唯一键。
     */
    public markPlayed(word: string, clipKey: string): void {
        this.played.add(`${word}::${clipKey}`);
    }
}

/**
 * 合并单词音标与前两条精简释义；隐藏中文时仅保留音标。
 *
 * @param detail 单词详情。
 * @param showMeaning 是否包含中文释义。
 * @returns 合并后的单行/两行摘要文本。
 */
export const formatWordSummary = (detail: MobileWordClipsDetail, showMeaning: boolean): string => {
    const phonetic = detail.definition?.phonetic?.trim().replace(/^\/+|\/+$/g, '') ?? '';
    const meaning = (detail.definition?.definitions ?? [])
        .slice(0, 2)
        .map((def) => `${def.partOfSpeech ?? ''} ${def.meaning ?? ''}`.trim())
        .filter(Boolean)
        .join('；');

    const parts: string[] = [];
    if (phonetic) {
        parts.push(`/${phonetic}/`);
    }
    if (showMeaning && meaning) {
        parts.push(meaning);
    }
    return parts.join('   ');
};
