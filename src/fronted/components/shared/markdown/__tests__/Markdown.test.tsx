import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import Markdown from '@/fronted/components/shared/markdown/Markdown';

describe('Markdown', () => {
    it('能把双中括号 tts 标记渲染成可点读文本与朗读按钮', () => {
        const phrase = 'waltz in here';
        render(
            <Markdown>
                {`这句话里的 [[tts:${phrase}]] 表示大摇大摆地走进来。`}
            </Markdown>,
        );

        expect(screen.getByText(phrase)).toBeInTheDocument();
        expect(screen.getByRole('button')).toBeInTheDocument();
        expect(screen.queryByText(/\[\[tts:/)).not.toBeInTheDocument();
    });

    it('能兼容被反引号误包裹的 tts 标记且不泄露原始语法', () => {
        const phrase = 'stop energy';
        render(
            <Markdown>
                {`这里是一个行内代码包裹示例：\`[[tts:${phrase}]]\``}
            </Markdown>,
        );

        expect(screen.getByText(phrase)).toBeInTheDocument();
        expect(screen.getByRole('button')).toBeInTheDocument();
        expect(screen.queryByText(/\[\[tts:/)).not.toBeInTheDocument();
    });

    it('能在粗体等行内格式内部正常渲染朗读按钮并保留加粗', () => {
        const phrase = 'bias to ship';
        const { container } = render(
            <Markdown>
                {`核心表达：**[[tts:${phrase}]]**`}
            </Markdown>,
        );

        const strong = container.querySelector('strong');
        expect(strong).not.toBeNull();
        expect(strong).toHaveTextContent(phrase);
        expect(screen.getByRole('button')).toBeInTheDocument();
    });

    it('能兼容未编码链接及反引号包裹的历史 tts 链接语法', () => {
        const plainPhrase = 'get out there';
        const codePhrase = 'get in your own way';
        render(
            <Markdown>
                {`[${plainPhrase}](tts:${plainPhrase}) 与 \`[${codePhrase}](tts:get%20in%20your%20own%20way)\``}
            </Markdown>,
        );

        expect(screen.getByText(plainPhrase)).toBeInTheDocument();
        expect(screen.getByText(codePhrase)).toBeInTheDocument();
        expect(screen.getAllByRole('button')).toHaveLength(2);
        expect(screen.queryByText(/tts:/)).not.toBeInTheDocument();
    });

    it('不会把普通行内代码和围栏代码块中的标记误转为朗读按钮', () => {
        const { container } = render(
            <Markdown>
                {`请先查看 \`subtitles.txt\` 文件。\n\n\`\`\`md\n[[tts:demo code]]\n\`\`\``}
            </Markdown>,
        );

        expect(screen.getByText('subtitles.txt')).toBeInTheDocument();
        expect(screen.getByText('[[tts:demo code]]')).toBeInTheDocument();
        expect(container.querySelector('pre code')).toHaveTextContent('[[tts:demo code]]');
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('流式阶段未闭合的朗读标记不会暴露原始语法前缀', () => {
        render(
            <Markdown>
                {'正在输出：[[tts:waltz in'}
            </Markdown>,
        );

        expect(screen.getByText(/waltz in/)).toBeInTheDocument();
        expect(screen.queryByText(/\[\[tts:/)).not.toBeInTheDocument();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
});
