import type {
    PiLearningChoiceCardInfo,
    PiLearningChoiceOption,
    PiLearningCitationCardInfo,
    PiLearningCitationLine,
} from '@/common/contracts/pi-learning';
import type { Sentence } from '@/common/types/SentenceC';

/**
 * 解析学习扩展工具 `cite_subtitles` 的参数，并按字幕缓存补全起止时间。
 *
 * @param toolCallId 工具调用唯一标识，用作卡片 citationId。
 * @param args 工具调用参数对象。
 * @param sentences 当前视频字幕列表（用于补全 startTime/endTime）。
 * @returns 合法的引用台词卡片；无有效条目时返回 null。
 */
export function parseCiteSubtitlesToolArgs(
    toolCallId: string,
    args: unknown,
    sentences: Sentence[] = [],
): PiLearningCitationCardInfo | null {
    if (!toolCallId || !args || typeof args !== 'object') {
        return null;
    }
    const { title, lines } = args as { title?: unknown; lines?: unknown };
    if (!Array.isArray(lines) || lines.length === 0) {
        return null;
    }

    const sentenceByIndex = new Map<number, Sentence>();
    for (const sentence of sentences) {
        sentenceByIndex.set(sentence.index, sentence);
    }

    const parsedLines: PiLearningCitationLine[] = [];
    for (const rawLine of lines) {
        if (!rawLine || typeof rawLine !== 'object') {
            continue;
        }
        const { index, text, translation, note } = rawLine as Record<string, unknown>;
        if (typeof index !== 'number' || !Number.isFinite(index)) {
            continue;
        }
        if (typeof text !== 'string' || text.trim().length === 0) {
            continue;
        }
        const matched = sentenceByIndex.get(index);
        parsedLines.push({
            index,
            text: text.trim(),
            translation: typeof translation === 'string' && translation.trim().length > 0
                ? translation.trim()
                : (matched?.textZH?.trim() || undefined),
            note: typeof note === 'string' && note.trim().length > 0 ? note.trim() : undefined,
            startTime: matched ? matched.start : undefined,
            endTime: matched ? matched.end : undefined,
        });
    }

    if (parsedLines.length === 0) {
        return null;
    }

    return {
        citationId: toolCallId,
        title: typeof title === 'string' && title.trim().length > 0 ? title.trim() : undefined,
        lines: parsedLines,
    };
}

/**
 * 解析学习扩展工具 `ask_user` 的参数，生成交互提问卡片数据。
 *
 * @param toolCallId 工具调用唯一标识，用作卡片 choiceId。
 * @param args 工具调用参数对象。
 * @returns 合法的选择卡片对象；必填字段缺失或无有效选项时返回 null。
 */
export function parseLearningAskUserToolArgs(
    toolCallId: string,
    args: unknown,
): PiLearningChoiceCardInfo | null {
    if (!toolCallId || !args || typeof args !== 'object') {
        return null;
    }
    const {
        question,
        description,
        selectionMode,
        options,
        confirmLabel,
    } = args as Record<string, unknown>;

    if (typeof question !== 'string' || question.trim().length === 0) {
        return null;
    }
    if (selectionMode !== 'single' && selectionMode !== 'multiple') {
        return null;
    }
    if (!Array.isArray(options) || options.length === 0) {
        return null;
    }

    const parsedOptions: PiLearningChoiceOption[] = [];
    for (const rawOption of options) {
        if (!rawOption || typeof rawOption !== 'object') {
            continue;
        }
        const { value, label, description: optDesc } = rawOption as Record<string, unknown>;
        if (typeof value !== 'string' || value.trim().length === 0) {
            continue;
        }
        if (typeof label !== 'string' || label.trim().length === 0) {
            continue;
        }
        parsedOptions.push({
            value: value.trim(),
            label: label.trim(),
            description: typeof optDesc === 'string' && optDesc.trim().length > 0
                ? optDesc.trim()
                : undefined,
        });
    }

    if (parsedOptions.length === 0) {
        return null;
    }

    return {
        choiceId: toolCallId,
        question: question.trim(),
        description: typeof description === 'string' && description.trim().length > 0
            ? description.trim()
            : undefined,
        selectionMode,
        options: parsedOptions,
        confirmLabel: typeof confirmLabel === 'string' && confirmLabel.trim().length > 0
            ? confirmLabel.trim()
            : undefined,
    };
}
