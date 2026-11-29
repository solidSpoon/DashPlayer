import React, { type FC, memo } from 'react';
import ReactMarkdown, { type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import Playable from '@/fronted/components/shared/common/Playable';

// react-markdown v10 移除了 className prop，样式类由外层容器承载，这里只需比较内容是否变化
export const MemoizedReactMarkdown: FC<Options> = memo(
    ReactMarkdown,
    (prevProps, nextProps) => prevProps.children === nextProps.children,
);

const TTS_LINK_PREFIX = 'tts:';
const TTS_START_MARKER = '[[tts:';

/** 内部最小化的 mdast 节点结构，避免引入额外 AST 依赖。 */
interface MdastNode {
    /** 节点类型（如 `text`、`inlineCode`、`link`、`code` 等）。 */
    type: string;
    /** 叶子节点的原始文本内容。 */
    value?: string;
    /** 链接节点的目标地址。 */
    url?: string;
    /** 容器节点的子节点列表。 */
    children?: MdastNode[];
    /** 透传给 remark-rehype 的 HAST 映射元信息。 */
    data?: {
        hName?: string;
        hProperties?: Record<string, unknown>;
    };
}

/**
 * 安全解码自定义朗读链接目标，遇到非法百分比编码时回退原值。
 *
 * @param value 待解码的编码文本。
 * @returns 解码后的字符串。
 */
const safeDecode = (value: string): string => {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
};

/**
 * 构建用于渲染可点读词条的自定义 AST 节点。
 *
 * @param text 需要朗读并展示的纯英文文本。
 * @returns 映射为 `<span data-tts-text="...">` 的 mdast 节点。
 */
const createTtsNode = (text: string): MdastNode => ({
    type: 'ttsPlayable',
    data: {
        hName: 'span',
        hProperties: {
            'data-tts-text': text,
        },
    },
    children: [{ type: 'text', value: text }],
});

/**
 * 递归提取 AST 节点下的纯文本内容。
 *
 * @param node 目标 mdast 节点。
 * @returns 拼接后的纯文本。
 */
const extractNodeText = (node: MdastNode): string => {
    if (typeof node.value === 'string') {
        return node.value;
    }
    if (Array.isArray(node.children)) {
        return node.children.map(extractNodeText).join('');
    }
    return '';
};

/**
 * 单遍扫描字符串中的 `[[tts:...]]` 与 `[label](tts:target)` 朗读标记并拆分为 AST 节点。
 *
 * @param raw 原始文本或行内代码字符串。
 * @param stripTrailingIncomplete 是否在流式阶段剥离未闭合的末尾 `[[tts:` 前缀。
 * @returns 若命中至少一处标记则返回替换后的节点数组；未命中时返回 `null` 以保持原节点不变。
 */
const parseTtsSegments = (raw: string, stripTrailingIncomplete: boolean): MdastNode[] | null => {
    if (!raw.includes('[')) {
        return null;
    }

    const segments: MdastNode[] = [];
    let cursor = 0;
    let searchPos = 0;
    let matched = false;

    while (searchPos < raw.length) {
        const openIdx = raw.indexOf('[', searchPos);
        if (openIdx < 0) {
            break;
        }

        if (raw.startsWith(TTS_START_MARKER, openIdx)) {
            const closeIdx = raw.indexOf(']]', openIdx + TTS_START_MARKER.length);
            if (closeIdx >= 0) {
                if (openIdx > cursor) {
                    segments.push({ type: 'text', value: raw.slice(cursor, openIdx) });
                }
                const spoken = raw.slice(openIdx + TTS_START_MARKER.length, closeIdx).trim();
                if (spoken) {
                    segments.push(createTtsNode(spoken));
                }
                cursor = closeIdx + 2;
                searchPos = cursor;
                matched = true;
                continue;
            }

            if (stripTrailingIncomplete) {
                if (openIdx > cursor) {
                    segments.push({ type: 'text', value: raw.slice(cursor, openIdx) });
                }
                const trailing = raw.slice(openIdx + TTS_START_MARKER.length);
                if (trailing) {
                    segments.push({ type: 'text', value: trailing });
                }
                cursor = raw.length;
                matched = true;
                break;
            }

            searchPos = openIdx + 1;
            continue;
        }

        const closeBracket = raw.indexOf(']', openIdx + 1);
        if (
            closeBracket > openIdx + 1
            && !raw.slice(openIdx + 1, closeBracket).includes('[')
            && raw.startsWith('(tts:', closeBracket + 1)
        ) {
            const closeParen = raw.indexOf(')', closeBracket + 6);
            if (closeParen >= 0) {
                const label = raw.slice(openIdx + 1, closeBracket).trim();
                const target = safeDecode(raw.slice(closeBracket + 6, closeParen).trim()).trim();
                const spoken = label || target;
                if (spoken) {
                    if (openIdx > cursor) {
                        segments.push({ type: 'text', value: raw.slice(cursor, openIdx) });
                    }
                    segments.push(createTtsNode(spoken));
                    cursor = closeParen + 1;
                    searchPos = cursor;
                    matched = true;
                    continue;
                }
            }
        }

        searchPos = openIdx + 1;
    }

    if (!matched) {
        return null;
    }

    if (cursor < raw.length) {
        segments.push({ type: 'text', value: raw.slice(cursor) });
    }
    return segments;
};

/**
 * 递归遍历 mdast 容器节点，把合法文本、行内代码误包裹或链接形式的朗读标记统一转为 `ttsPlayable` 节点。
 * 围栏代码块与数学公式节点会被直接跳过，避免误改示例代码。
 *
 * @param parent 当前处理的父级容器节点。
 */
const transformChildren = (parent: MdastNode): void => {
    if (!Array.isArray(parent.children)) {
        return;
    }

    const nextChildren: MdastNode[] = [];
    for (const child of parent.children) {
        if (child.type === 'code' || child.type === 'math' || child.type === 'inlineMath') {
            nextChildren.push(child);
            continue;
        }

        if (child.type === 'link' && typeof child.url === 'string' && child.url.startsWith(TTS_LINK_PREFIX)) {
            const label = extractNodeText(child).trim();
            const target = safeDecode(child.url.slice(TTS_LINK_PREFIX.length)).trim();
            const spoken = label || target;
            if (spoken) {
                nextChildren.push(createTtsNode(spoken));
            } else {
                nextChildren.push(child);
            }
            continue;
        }

        if (child.type === 'inlineCode') {
            const segments = parseTtsSegments(child.value ?? '', false);
            if (segments) {
                nextChildren.push(...segments);
            } else {
                nextChildren.push(child);
            }
            continue;
        }

        if (child.type === 'text') {
            const segments = parseTtsSegments(child.value ?? '', true);
            if (segments) {
                nextChildren.push(...segments);
            } else {
                nextChildren.push(child);
            }
            continue;
        }

        if (Array.isArray(child.children)) {
            transformChildren(child);
        }
        nextChildren.push(child);
    }

    parent.children = nextChildren;
};

/**
 * Remark 插件：在 Markdown AST 层解析 `[[tts:...]]` 及 `[label](tts:...)` 朗读标记。
 *
 * @returns 供 unified 管线执行的语法树转换函数。
 */
const remarkTtsMarkers = () => {
    return (tree: MdastNode) => {
        transformChildren(tree);
    };
};

/**
 * 统一渲染 Markdown 内容，并把朗读标记渲染为带轻柔底纹与朗读图标的 `Playable` 组件。
 */
const Markdown: FC<{ children: string }> = ({ children }) => {
    return (
        <div className="prose dark:prose-invert prose-code:before:content-none prose-code:after:content-none prose-code:rounded prose-code:bg-muted/70 prose-code:px-1.5 prose-code:py-0.5 prose-code:font-normal prose-code:text-[0.9em] [&_pre_code]:bg-transparent [&_pre_code]:p-0">
            <MemoizedReactMarkdown
                remarkPlugins={[remarkGfm, remarkMath, remarkTtsMarkers]}
                components={{
                    span: (spanProps) => {
                        const { node: astNode, children: spanChildren, ...rest } = spanProps as React.HTMLAttributes<HTMLSpanElement> & {
                            node?: unknown;
                            'data-tts-text'?: string;
                        };
                        void astNode;
                        const ttsText = rest['data-tts-text'];
                        if (typeof ttsText === 'string' && ttsText.trim().length > 0) {
                            return (
                                <Playable className="rounded px-0.5 -mx-0.5 font-medium text-foreground underline decoration-foreground/25 decoration-dotted underline-offset-[4px] transition-colors hover:bg-foreground/[0.05] hover:decoration-foreground/60 box-decoration-clone">
                                    {ttsText}
                                </Playable>
                            );
                        }
                        return <span {...rest}>{spanChildren}</span>;
                    },
                }}
            >
                {children}
            </MemoizedReactMarkdown>
        </div>
    );
};

export default Markdown;
