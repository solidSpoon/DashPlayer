import React, { useState } from 'react';
import Word from './word';
import useSetting from '@/fronted/features/settings/settingsStore';
import { cn } from '@/fronted/lib/utils';
import { FONT_SIZE } from '@/fronted/styles/style';
import type { Sentence } from '@/common/types/SentenceC';
import hash from 'object-hash';
import { useTransLineTheme } from './translatable-theme';

/** 字幕正文的可见性、单词交互和排版配置。 */
export interface TranslatableSubtitleLineCoreParam {
    sentence: Sentence;
    show: boolean;
    /** 关闭时不挂载词典、发音和生词高亮组件。 */
    wordLookup?: 'enter' | 'move' | 'disabled';
    hoverDark?: boolean;
    className?: string; // 新增：root class
    wordClassNames?: {
        word?: string;
        hover?: string;
        vocab?: string;
    }; // 新增：Word 的 classNames
}

/**
 * 按解析结果渲染字幕，纯文本和可查词状态共用分词边界与间距。
 * @param props 字幕句子和显示交互配置。
 */
const TranslatableLine = ({
    sentence,
    show,
    wordLookup = 'enter',
    hoverDark,
    className,
    wordClassNames,
}: TranslatableSubtitleLineCoreParam) => {
    const theme = useTransLineTheme();

    const text = sentence.text;
    const fontSize = useSetting((state) =>
        state.values.get('appearance.fontSize'),
    );
    const [popELe, setPopEle] = useState<string | null>(null);
    const textHash = hash(text);

    /**
     * 记录当前应显示释义弹层的词项。
     */
    const handleRequestPop = (k: string) => {
        if (popELe !== k) {
            setPopEle(k);
        }
    };

    /**
     * 禁止双击默认选词，同时保留单击和拖拽选区。
     */
    const handleLineMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
        if (event.detail > 1) {
            event.preventDefault();
        }
    };

    return text === undefined ? (
        <div />
    ) : (
        // 该容器只用于文本选择/拖拽，不承担交互语义
        // eslint-disable-next-line jsx-a11y/no-static-element-interactions
        <div
            className={cn(
                theme.core.root,
                wordLookup === 'disabled' ? 'select-none' : 'select-text',
                FONT_SIZE['ms1-large'],
                fontSize === 'fontSizeSmall' && FONT_SIZE['ms1-small'],
                fontSize === 'fontSizeMedium' && FONT_SIZE['ms1-medium'],
                fontSize === 'fontSizeLarge' && FONT_SIZE['ms1-large'],
                className,
            )}
            onMouseDown={handleLineMouseDown}
        >
            {sentence.struct.map((part, index) => {
                const partId = `${textHash}:${index}`;
                if (part.kind === 'word' && wordLookup !== 'disabled') {
                    return <Word key={partId} sentence={sentence} token={part}
                        pop={popELe === partId} requestPop={() => handleRequestPop(partId)} show={show}
                        hoverOnMove={wordLookup === 'move'} alwaysDark={hoverDark} classNames={wordClassNames} />;
                }
                if (part.kind === 'word') {
                    return (
                        <span key={partId} className={cn(wordClassNames?.word, !show && 'text-transparent')}>
                            {part.text}
                        </span>
                    );
                }
                return <span className={cn('whitespace-pre-wrap', !show && 'text-transparent')} key={partId}>{part.text}</span>;
            })}
        </div>
    );
};

export default TranslatableLine;

TranslatableLine.defaultProps = {
    hoverDark: false
};
