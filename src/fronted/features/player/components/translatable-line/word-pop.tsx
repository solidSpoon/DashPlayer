import useSetting from '@/fronted/features/settings/settingsStore';
import React from 'react';
import { FloatingPortal, autoPlacement, autoUpdate, offset, shift, size, useFloating } from '@floating-ui/react';
import type { Sentence } from '@/common/types/SentenceC';
import type { OpenAIDictionaryResult } from '@/common/types/DictionaryResult';
import type { WordToken } from '../../dictionaryStore';
import OpenAIWordPop from './openai-word-pop';

/** 弹窗与当前单词共享悬停区域，收藏只接收通用释义。 */
export interface WordSubParam {
    sentence: Sentence;
    token: WordToken;
    referenceElement: HTMLElement | null;
    onFavorite: (entry: OpenAIDictionaryResult | null) => void;
    isFavorited: boolean;
    isFavoriting: boolean;
}

/** 按可用空间在单词上方或下方放置固定尺寸的词卡。 */
const WordPop = React.forwardRef<HTMLDivElement, WordSubParam>(
    ({ referenceElement, ...props }, ref) => {
        const enabled = useSetting(s => s.setting('player.dictionaryContext') === 'true');
        const { refs, floatingStyles } = useFloating({
            elements: { reference: referenceElement },
            whileElementsMounted: autoUpdate,
            middleware: [
                offset(12),
                autoPlacement({ allowedPlacements: ['top', 'bottom'], padding: 12 }),
                size({
                    padding: 12,
                    /** 小窗口里只收紧可用高度，防止词卡压住悬停的单词。 */
                    apply({ availableHeight, elements }) {
                        elements.floating.style.setProperty('--word-card-max-height', `${Math.max(0, availableHeight)}px`);
                    },
                }),
                shift({ padding: 12 }),
            ],
        });
        return (
            <FloatingPortal>
                <div ref={refs.setFloating} style={floatingStyles} className="z-[9999]">
                    {/* 词卡按钮不应触发播放器的点击行为。 */}
                    {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events */}
                    <div ref={ref} onClick={event => event.stopPropagation()}>
                        <OpenAIWordPop key={`${props.sentence.key}:${props.token.start}:${enabled}`} enabled={enabled} {...props} />
                    </div>
                </div>
            </FloatingPortal>
        );
    }
);
WordPop.displayName = 'WordPop';
export default WordPop;
