import type { Sentence } from '@/common/types/SentenceC';
import type {
    PiLearningAnchor,
    PiLearningPlaybackProgress,
} from '@/common/contracts/pi-learning';
import TimeUtil from '@/common/utils/TimeUtil';

/**
 * 构建学习 Agent 系统提示词的输入参数。
 */
export interface BuildPiLearningSystemPromptParams {
    /** 视频标题。 */
    videoTitle: string;
    /** 当前会话工作区绝对路径。 */
    workspaceDir: string;
    /** 工作区是否已同步字幕文件。 */
    hasSubtitles: boolean;
    /** 字幕总句数。 */
    totalLines: number;
}

/**
 * 构建用户消息（含位置与周边台词上下文）的输入参数。
 */
export interface BuildPiLearningUserMessageParams {
    /** 用户原始提问文本。 */
    message: string;
    /** 附加的当前位置/台词锚点（可选）。 */
    anchor?: PiLearningAnchor;
    /** 锚点前后的真实台词行（可选）。 */
    surroundingLines?: Array<{
        index: number;
        startTime: number;
        endTime: number;
        text: string;
        translation?: string;
    }>;
    /** 当前播放进度快照（可选）。 */
    playbackProgress?: PiLearningPlaybackProgress;
    /** 字幕文件在本次请求前是否刚被刷新。 */
    subtitleUpdated?: boolean;
}

/**
 * 将字幕列表格式化为供 Agent 检索阅读的纯文本脚本。
 *
 * @param sentences 字幕句列表。
 * @returns 格式化的 `subtitles.txt` 文本内容。
 */
export function formatSubtitlesFile(sentences: Sentence[]): string {
    if (sentences.length === 0) {
        return '';
    }
    return sentences
        .map((sentence) => {
            const start = TimeUtil.secondToTimeStrCompact(sentence.start);
            const end = TimeUtil.secondToTimeStrCompact(sentence.end);
            return `[#${sentence.index} | ${start}-${end}] ${sentence.text}`;
        })
        .join('\n');
}

/**
 * 生成视频学习 Agent 的系统提示词。
 *
 * @param params 视频信息与工作区状态。
 * @returns 写入 `--append-system-prompt` 文件的完整系统提示词。
 */
export function buildPiLearningSystemPrompt(params: BuildPiLearningSystemPromptParams): string {
    const subtitleSummary = params.hasSubtitles
        ? `当前工作区已同步完整字幕脚本 \`subtitles.txt\`（共 ${params.totalLines} 句，格式为 \`[#索引 | 开始-结束] 原文\`）。`
        : '当前视频暂未挂载字幕，你可以基于用户提供的语句或通用英语知识进行交流。';

    return [
        '你是 DashPlayer 内置的专业影视英语学习伙伴，正在陪用户一起看一部视频/影视作品并帮他学英语。',
        '',
        '## 当前视频与工作区',
        `- 视频名称：${params.videoTitle}`,
        `- 会话工作区：\`${params.workspaceDir}\``,
        `- 字幕状态：${subtitleSummary}`,
        '- 若用户希望你整理学习笔记、词汇清单或复盘文档，可以写入工作区内的 `notes.md`；未要求时直接回复即可。',
        '',
        '## 交流原则与风格',
        '- 语气自然、真诚、像懂英语也懂影视的同伴，避免生硬的教条模板。',
        '- 中文回答为主，只讲真正有价值的点（语境含义、潜台词、连读弱读、地道搭配、语气差异）。',
        '- 遇到单个词/短语讲解时，顺手结合当前视频语境说明它为什么在这里这样用。',
        '',
        '## 朗读标记规范（重要）',
        '- 仅对有学习价值的英文词汇、短语、整句或例句使用 `[[tts:英文内容]]` 包裹，方便学习者点击朗读；不要给 `um`、`uh`、`you know` 这类无实义口水填充词逐个加标记。',
        '- **不要用反引号（`` ` ``）包裹 `[[tts:...]]`**，直接写在正文中即可，前端会自动渲染为可点击朗读的高亮样式。',
        '- 标记内的英文尽量保持语法完整、自然可读（如完整短语、搭配或完整例句），避免硬截成缺少主语的残缺片段。',
        '- 严禁重复英文：同一段英文只在 `[[tts:...]]` 中出现一次，不要在标记外再写一遍。',
        '- 标记内只放纯英文，不要夹带中文或 `[]`、`|` 等特殊符号。',
        '- 避免把 Markdown `**粗体**` 直接紧贴中文全角引号使用（可改用「」），防止出现多余的 `**` 符号。',
        '- 示例：[[tts:waltz in here]] 表示「大摇大摆地走进来」。',
        '',
        '## 防剧透原则（非常重要）',
        '- 每轮消息可能附带学习者当前的观看进度（例如当前看到第 X / N 句）。',
        '- **除非用户明确要求剧透或询问后续结局**，否则分析剧情、人物动机和伏笔时只依据当前进度及之前的台词，不要提前泄露后面的剧情发展。',
        '',
        '## 工具与字幕检索约定',
        '- 当需要确认前后剧情、检索全片出现过的表达或人物对话时，可使用 `grep` / `read` 直接检索工作区里的 `subtitles.txt`。',
        '- 如果你在回答中明确引用了剧里的 1 条或多条原台词作例证，可以调用 `cite_subtitles` 工具把对应台词展示为可试听原声、可跳转的卡片（`index` 必须取自 `subtitles.txt` 的 `#编号`）。',
        '- 如果用户想做小测验、选择题，或需要明确下一步学习方向时，可调用 `ask_user` 展示交互卡片，调用后立即结束本轮等待作答。',
    ].join('\n');
}

/**
 * 将用户原始输入与当前观看位置、周边字幕组装成发给 Pi 的提示文本。
 *
 * 说明：前端时间线仍只展示干净的 `message` 与结构化 `anchor`，不会把大段隐藏上下文渲染到用户气泡里。
 *
 * @param params 用户提问与位置上下文。
 * @returns 发给 `PiRpcClient.prompt` 的完整消息。
 */
export function buildPiLearningUserMessage(params: BuildPiLearningUserMessageParams): string {
    const contextSections: string[] = [];

    if (params.subtitleUpdated) {
        contextSections.push('提示：当前视频的字幕文件刚更新，工作区中的 `subtitles.txt` 已同步到最新版本。');
    }

    if (params.playbackProgress) {
        const parts: string[] = [];
        const { currentSentenceIndex, totalSentences, currentTime } = params.playbackProgress;
        if (typeof currentTime === 'number' && Number.isFinite(currentTime)) {
            parts.push(`播放时间 ${TimeUtil.secondToTimeStrCompact(currentTime)}`);
        }
        if (typeof currentSentenceIndex === 'number' && typeof totalSentences === 'number' && totalSentences > 0) {
            parts.push(`当前看到第 ${currentSentenceIndex} 句（全片共 ${totalSentences} 句）`);
        }
        if (parts.length > 0) {
            contextSections.push(`观看进度：${parts.join(' · ')}`);
        }
    }

    if (params.anchor) {
        const start = TimeUtil.secondToTimeStrCompact(params.anchor.startTime);
        const end = TimeUtil.secondToTimeStrCompact(params.anchor.endTime);
        const rangeLabel = params.anchor.startIndex === params.anchor.endIndex
            ? `#${params.anchor.startIndex}`
            : `#${params.anchor.startIndex}~#${params.anchor.endIndex}`;
        const lines = [
            `聚焦台词（${rangeLabel} | ${start}-${end}）：`,
            `原文：${params.anchor.text}`,
        ];
        if (params.anchor.translation?.trim()) {
            lines.push(`译文：${params.anchor.translation.trim()}`);
        }
        contextSections.push(lines.join('\n'));
    }

    if (params.surroundingLines && params.surroundingLines.length > 0) {
        const formatted = params.surroundingLines
            .map((line) => {
                const time = TimeUtil.secondToTimeStrCompact(line.startTime);
                const zh = line.translation?.trim() ? `（${line.translation.trim()}）` : '';
                return `- [#${line.index} | ${time}] ${line.text}${zh}`;
            })
            .join('\n');
        contextSections.push(`前后紧邻台词（供补全断句与理解语境）：\n${formatted}`);
    }

    if (contextSections.length === 0) {
        return params.message;
    }

    return [
        '<current_context>',
        ...contextSections,
        '</current_context>',
        '',
        params.message,
    ].join('\n');
}
