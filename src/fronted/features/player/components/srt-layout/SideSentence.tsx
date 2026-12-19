import React, { forwardRef } from 'react';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import useSetting from '@/fronted/features/settings/settingsStore';
import { usePlayerUiState } from '@/fronted/features/player/playerUiStore';
import { usePlayerState } from '@/fronted/features/player/playerState';
import { cn } from '@/fronted/lib/utils';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/fronted/components/ui/tooltip';
import { motion } from 'framer-motion';
import useFavouriteClip, { mapClipKey } from '@/fronted/features/favourite/favouriteStore';
import useFile from '@/fronted/features/file-browser/fileStore';
import type { Sentence } from '@/common/types/SentenceC';
import useTranslation from '@/fronted/features/player/translationStore';
import useVocabulary from '@/fronted/features/player/vocabularyStore';
import { shallow } from 'zustand/shallow';
import { splitWords, isWordToken, cleanWord } from '@/common/utils/subtitle';
import { Bookmark, CornerDownRight, Pause, Repeat1 } from 'lucide-react';
import DubbingMark from '@/fronted/features/player/dubbing/components/DubbingMark';

/**
 * 侧边字幕卡片组件入参。
 */
interface SideSentenceNewParam {
    sentence: Sentence;
    onClick?: (sentence: Sentence) => void;
    isCurrent: boolean;
    isRepeat: boolean;
    isPassThrough?: boolean;
    selectionState?: {
        isMember: boolean;
        isGroupStart: boolean;
        isGroupEnd: boolean;
    };
}

interface Part {
    content: string;
    isWord: boolean;
    id: string;
    isVocab?: boolean | "";
}

const IconTip = ({ tip, children }: { tip: string; children: React.ReactNode }) => {
    const { t } = useI18nTranslation('player');
    return (
        <TooltipProvider delayDuration={300}>
            <Tooltip>
                <TooltipTrigger asChild>
                    {children}
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={4} className="text-xs">
                    {t(tip)}
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    );
};

// 精致跳动的音频声波小动效
const PlayingAudioWave = () => (
    <IconTip tip="sideSentence.playing">
        <div className="flex items-end justify-center gap-[2px] w-4 h-4 text-rose-600 dark:text-rose-400">
            <span className="w-[2.5px] h-3.5 bg-current rounded-full animate-[pulse_0.8s_ease-in-out_infinite]" />
            <span className="w-[2.5px] h-2 bg-current rounded-full animate-[pulse_0.6s_ease-in-out_0.2s_infinite]" />
            <span className="w-[2.5px] h-4 bg-current rounded-full animate-[pulse_0.9s_ease-in-out_0.4s_infinite]" />
        </div>
    </IconTip>
);

const RepeatAudioWave = () => (
    <IconTip tip="sideSentence.singleLoop">
        <div className="flex items-center justify-center w-4 h-4 text-rose-600 dark:text-rose-400">
            <Repeat1 className="w-3.5 h-3.5" />
        </div>
    </IconTip>
);

const PassThroughIcon = () => (
    <IconTip tip="sideSentence.passThrough">
        <div className="flex items-center justify-center w-4 h-4 text-amber-600 dark:text-amber-400 animate-pulse">
            <CornerDownRight className="w-3.5 h-3.5" />
        </div>
    </IconTip>
);

const PausedIcon = () => (
    <IconTip tip="sideSentence.paused">
        <div className="flex items-center justify-center w-4 h-4 text-stone-400 dark:text-neutral-500">
            <Pause className="w-3 h-3 fill-current" />
        </div>
    </IconTip>
);

/**
 * 侧边字幕卡片各状态共享的视觉 token，确保选区卡片本体与连接桥始终同色同框。
 * 选区背景与边框均使用不透明实色，避免连接桥重叠覆盖斜角与亚像素缝隙时产生色差。
 */
const SIDE_CARD_THEME = {
    selectedBg: 'bg-stone-200 dark:bg-neutral-800',
    selectedBorder: 'border-stone-400 dark:border-neutral-600',
    selectedText: 'text-stone-900 dark:text-neutral-100',
    current: 'bg-stone-200/90 dark:bg-neutral-800/85 border-stone-400/60 dark:border-neutral-600/70 shadow-xs text-stone-900 dark:text-neutral-100',
    idle: 'bg-stone-200/70 dark:bg-neutral-800/60 border-stone-300/60 dark:border-neutral-700/50 shadow-[0_1px_2px_rgba(0,0,0,0.02)] hover:bg-stone-200/90 dark:hover:bg-neutral-800/80 hover:border-stone-400/50 dark:hover:border-neutral-600 text-stone-700 dark:text-neutral-300',
} as const;

/**
 * 渲染侧边字幕条目（实体卡片流设计：实色卡片、清晰层次与高亮聚焦）。
 */
const SideSentenceBase = forwardRef<HTMLDivElement, SideSentenceNewParam>(
    ({ sentence, onClick, isCurrent, isRepeat, isPassThrough = false, selectionState }: SideSentenceNewParam, ref) => {
        // 仅当前句展示播放/暂停状态图标，非当前句恒返回 false，避免播放态切换触发全列表重渲染
        const playing = usePlayerState((state) => (isCurrent ? state.playing : false));
        const { showEn, syncSide, showSideTranslation } = usePlayerUiState(
            (s) => ({ showEn: s.showEn, syncSide: s.syncSide, showSideTranslation: s.showSideTranslation }),
            shallow
        );
        const translationKey = sentence?.translationKey || '';
        // 关闭侧栏译文时选择器恒返回 undefined，避免白白跟着译文库重渲染
        const newTranslation =
            useTranslation((state) =>
                showSideTranslation ? state.translations.get(translationKey) : undefined
            ) || '';
        
        const primaryText = sentence.text || '';
        // 译文行受侧栏译文开关控制：原文行始终显示，关掉译文时整行不占位
        const secondaryText = showSideTranslation ? (sentence.textZH || newTranslation || '') : '';

        const fontSize = useSetting((state) =>
            state.values.get('appearance.fontSize')
        );
        const isFavourite = useFavouriteClip((s) => s.lineClip.get(mapClipKey(useFile.getState().srtHash, sentence.index)) ?? false);
        const [hover, setHover] = React.useState(false);
        const show = !syncSide ? true : showEn;
        const vocabVersion = useVocabulary((s) => s.version);

        const renderStatusIcon = () => {
            if (!isCurrent) return null;
            if (isPassThrough) return <PassThroughIcon />;
            if (playing) {
                return isRepeat ? <RepeatAudioWave /> : <PlayingAudioWave />;
            }
            return <PausedIcon />;
        };

        // 缓存拆词与生词命中结果，仅在原文或词表版本变化时重新分词
        const textParts = React.useMemo<Part[]>(() => {
            if (vocabVersion < 0) {
                return [];
            }
            const isVocabularyWord = useVocabulary.getState().isVocabularyWord;
            return splitWords(primaryText).map((w, index) => {
                const cleaned = cleanWord(w);
                return {
                    content: w,
                    isWord: isWordToken(w),
                    id: `${primaryText}:${index}`,
                    isVocab: cleaned && isVocabularyWord(cleaned)
                };
            });
        }, [primaryText, vocabVersion]);

        const renderHighlightedText = () => {
            return textParts.map((part) => {
                if (part.isVocab) {
                    return (
                        <span
                            key={part.id}
                            className={cn(
                                'underline decoration-dotted underline-offset-[0.2em] transition-colors',
                                isCurrent
                                    ? 'decoration-stone-900/60 dark:decoration-white/70'
                                    : 'decoration-stone-400/50 dark:decoration-neutral-500/50'
                            )}
                        >
                            {part.content}
                        </span>
                    );
                }
                return <span key={part.id}>{part.content}</span>;
            });
        };

        // 计算选区形态与合并卡片质感
        // 注意：四周 1px 边框必须永远保留（不可用 border-b-0 / border-t-0），否则 box-sizing 会让高度少 1~2px 造成内部文字跳动！
        const selectionClass = React.useMemo(() => {
            if (!selectionState?.isMember) {
                return '';
            }
            const classes: string[] = [
                SIDE_CARD_THEME.selectedBg,
                SIDE_CARD_THEME.selectedBorder,
                SIDE_CARD_THEME.selectedText,
                'shadow-xs',
            ];

            if (selectionState.isGroupStart && selectionState.isGroupEnd) {
                // 单个选中（完整圆角）
                classes.push('rounded-xl');
            } else if (selectionState.isGroupStart) {
                // 选区头部：保留上圆角，下方直角，下边框颜色融入底色（不改边框宽度）
                classes.push('rounded-t-xl rounded-b-none border-b-transparent');
            } else if (selectionState.isGroupEnd) {
                // 选区尾部：保留下圆角，上方直角，上边框颜色融入底色（不改边框宽度）
                classes.push('rounded-b-xl rounded-t-none border-t-transparent');
            } else {
                // 选区中间成员：上下直角，上下边框颜色融入底色（不改边框宽度）
                classes.push('rounded-none border-y-transparent');
            }
            return classes.join(' ');
        }, [selectionState]);

        return (
            // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
            <div
                className={cn(
                    // 外边距与内边距保持绝对恒定，四个方向 1px 边框始终存在，高度与定位 100% 绝对静止
                    'group relative ml-1.5 mr-0 pl-3.5 pr-2.5 py-3 rounded-xl flex items-start gap-2.5 cursor-pointer select-none border transition-colors duration-150',
                    // 卡片色调（激活与常规卡片底色非常接近、仅微调边框和文字，保持整体质感平滑统一）：
                    !selectionState?.isMember && (
                        isCurrent ? SIDE_CARD_THEME.current : SIDE_CARD_THEME.idle
                    ),
                    selectionClass
                )}
                onClick={onClick ? () => onClick(sentence) : undefined}
                onMouseEnter={() => {
                    setHover(true);
                }}
                onMouseLeave={() => {
                    setHover(false);
                }}
                ref={ref}
            >
                {/* 选区卡片上下连接桥：外层容器 py-[3px] 各自贡献 3px 空隙；向卡内延伸 1px 盖住透明上下边框造成的 45° 斜角缺口，
                    向接缝中线外延 0.5px 避免高分屏亚像素舍入留缝（实色背景与边框重叠无色差） */}
                {selectionState?.isMember && !selectionState.isGroupStart && (
                    <div
                        aria-hidden="true"
                        className={cn(
                            'absolute -top-[4.5px] -left-[1px] -right-[1px] h-[5.5px] border-l border-r z-0 pointer-events-none',
                            SIDE_CARD_THEME.selectedBg,
                            SIDE_CARD_THEME.selectedBorder
                        )}
                    />
                )}
                {selectionState?.isMember && !selectionState.isGroupEnd && (
                    <div
                        aria-hidden="true"
                        className={cn(
                            'absolute -bottom-[4.5px] -left-[1px] -right-[1px] h-[5.5px] border-l border-r z-0 pointer-events-none',
                            SIDE_CARD_THEME.selectedBg,
                            SIDE_CARD_THEME.selectedBorder
                        )}
                    />
                )}

                {/* 收藏句右上角精致书签标记（绝对定位，不影响文本排版） */}
                {isFavourite && (
                    <div className="absolute top-2.5 right-2 z-20 pointer-events-none">
                        <Bookmark className="w-3.5 h-3.5 fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400 opacity-90 drop-shadow-xs" />
                    </div>
                )}

                {/* 左上角状态指示器：固定 4x4 占位布局，通过透明度显隐，绝对不挤压文字；
                    下方紧跟已配音话筒标记（同样透明占位），两行布局恒定不跳变 */}
                <div className="relative z-10 flex flex-col items-center shrink-0 mt-0.5">
                    <div
                        className={cn(
                            'flex items-center justify-center w-4 h-4 transition-opacity duration-200',
                            isCurrent ? 'opacity-100' : 'opacity-0'
                        )}
                    >
                        {renderStatusIcon()}
                    </div>
                    <DubbingMark sentenceIndex={sentence.index} />
                </div>

                {/* 文本内容区：水平居中对齐 */}
                <motion.div
                    className={cn(
                        'font-reading relative z-10 flex-1 min-w-0 flex flex-col items-center justify-center text-center transition-opacity duration-300',
                        hover || show ? 'opacity-100' : 'opacity-0'
                    )}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: hover || show ? 1 : 0 }}
                    transition={{ duration: 0.2 }}
                >
                    {/* 英文主句：激活与非激活字体大小、字重严格恒定(font-normal)，仅通过颜色加深，字符宽度100%不变，绝无换行跳动 */}
                    <div className={cn(
                        'w-full leading-snug transition-colors tracking-normal text-center font-normal',
                        fontSize === 'fontSizeSmall' && 'text-[14.5px]',
                        (!fontSize || fontSize === 'fontSizeMedium') && 'text-[16px]',
                        fontSize === 'fontSizeLarge' && 'text-[18px]',
                        isCurrent
                            ? 'text-stone-950 dark:text-white'
                            : 'text-stone-700 dark:text-neutral-300 group-hover:text-stone-950 dark:group-hover:text-white'
                    )}>
                        {renderHighlightedText()}
                    </div>

                    {/* 中文译文：水平居中，激活与非激活字体大小严格一致，加深文本颜色以确保高可读性。
                        关闭「侧栏译文」后整行不渲染，卡片高度随之收回 */}
                    {secondaryText && (
                        <div className={cn(
                            'w-full mt-1.5 leading-normal transition-colors font-normal text-center',
                            fontSize === 'fontSizeSmall' && 'text-[12.5px]',
                            (!fontSize || fontSize === 'fontSizeMedium') && 'text-[14px]',
                            fontSize === 'fontSizeLarge' && 'text-[15.5px]',
                            isCurrent
                                ? 'text-stone-600 dark:text-neutral-300'
                                : 'text-stone-500/90 dark:text-neutral-400/90 group-hover:text-stone-700 dark:group-hover:text-neutral-200'
                        )}>
                            {secondaryText}
                        </div>
                    )}
                </motion.div>
            </div>
        );
    }
);

SideSentenceBase.displayName = 'SideSentence';

/**
 * 精准比较侧边字幕卡片入参，确保切句时仅上一句与新当前句重渲染，避免可视区全量重绘。
 *
 * @param prev 上一次渲染的入参
 * @param next 本次渲染的入参
 * @returns 入参等价无需重渲染时返回 true
 */
function areSideSentencePropsEqual(
    prev: SideSentenceNewParam,
    next: SideSentenceNewParam
): boolean {
    if (
        prev.sentence !== next.sentence ||
        prev.onClick !== next.onClick ||
        prev.isCurrent !== next.isCurrent
    ) {
        return false;
    }
    // 仅当前句展示循环/放行状态图标，非当前句忽略这两个字段的波动
    if (next.isCurrent && (prev.isRepeat !== next.isRepeat || prev.isPassThrough !== next.isPassThrough)) {
        return false;
    }
    const prevSel = prev.selectionState;
    const nextSel = next.selectionState;
    if (prevSel === nextSel) {
        return true;
    }
    if (!prevSel || !nextSel) {
        return false;
    }
    return (
        prevSel.isMember === nextSel.isMember &&
        prevSel.isGroupStart === nextSel.isGroupStart &&
        prevSel.isGroupEnd === nextSel.isGroupEnd
    );
}

const SideSentence = React.memo(SideSentenceBase, areSideSentencePropsEqual);

export default SideSentence;
