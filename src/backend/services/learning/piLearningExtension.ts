import fsp from 'fs/promises';
import path from 'path';

const LEARNING_EXTENSION_FILENAME = 'dashplayer-learning.ts';

const LEARNING_EXTENSION_SOURCE = `import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export default function (pi: ExtensionAPI) {
    pi.registerTool({
        name: "cite_subtitles",
        label: "Cite Subtitles",
        description: "在回答中引用视频里的关键台词卡片，便于学习者直接试听原声或跳回视频对应位置。",
        parameters: Type.Object({
            title: Type.Optional(
                Type.String({
                    description: "可选卡片标题，例如「相关台词对照」或「前文伏笔」。",
                }),
            ),
            lines: Type.Array(
                Type.Object({
                    index: Type.Number({
                        description: "字幕句索引号（对应 subtitles.txt 中 # 后面的整数编号）。",
                    }),
                    text: Type.String({
                        description: "英文台词原文。",
                    }),
                    translation: Type.Optional(
                        Type.String({
                            description: "可选中文译文。",
                        }),
                    ),
                    note: Type.Optional(
                        Type.String({
                            description: "可选简短说明，例如该句在剧情或语言点上的作用。",
                        }),
                    ),
                }),
                {
                    description: "要展示给用户的台词列表（至少 1 条）。",
                },
            ),
        }),
        async execute(_toolCallId, params) {
            return {
                content: [
                    {
                        type: "text",
                        text: \`已在界面展示 \${params.lines.length} 条引用台词卡片。\`,
                    },
                ],
                details: {
                    count: params.lines.length,
                },
            };
        },
    });

    pi.registerTool({
        name: "ask_user",
        label: "Ask User",
        description: "向学习者展示单选或多选交互卡片（用于随堂小测验、选择想精讲的方向等）。调用后应立即结束本轮并等待用户作答。",
        parameters: Type.Object({
            question: Type.String({
                description: "简洁明确的提问或题目题干。",
            }),
            description: Type.Optional(
                Type.String({
                    description: "可选补充提示或语境说明。",
                }),
            ),
            selectionMode: Type.Union(
                [Type.Literal("single"), Type.Literal("multiple")],
                {
                    description: "选择模式：single（单选）或 multiple（多选）。",
                },
            ),
            options: Type.Array(
                Type.Object({
                    value: Type.String({
                        description: "选项唯一值。",
                    }),
                    label: Type.String({
                        description: "展示给用户的选项文案。",
                    }),
                    description: Type.Optional(
                        Type.String({
                            description: "可选补充说明。",
                        }),
                    ),
                }),
                {
                    description: "选项列表（至少 1 项）。",
                },
            ),
            confirmLabel: Type.Optional(
                Type.String({
                    description: "可选确认按钮文案，默认「确认提交」。",
                }),
            ),
        }),
        async execute(_toolCallId, params) {
            return {
                content: [
                    {
                        type: "text",
                        text: \`已在界面展示交互提问卡片：\${params.question}。请立即结束本轮并等待用户选择。\`,
                    },
                ],
                details: {
                    question: params.question,
                },
            };
        },
    });
}
`;

/**
 * 在学习专用 `PI_CODING_AGENT_DIR/extensions/` 下写入 DashPlayer 视频学习扩展。
 *
 * @param agentDir 学习专用受管 Pi Agent 配置目录。
 * @returns 写入的扩展文件绝对路径。
 */
export async function ensurePiLearningExtension(agentDir: string): Promise<string> {
    const extensionsDir = path.join(agentDir, 'extensions');
    await fsp.mkdir(extensionsDir, { recursive: true });
    const extensionPath = path.join(extensionsDir, LEARNING_EXTENSION_FILENAME);
    await fsp.writeFile(extensionPath, LEARNING_EXTENSION_SOURCE, 'utf8');
    return extensionPath;
}
