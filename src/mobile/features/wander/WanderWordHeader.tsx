import React from 'react';
import type { MobileWordClipsDetail } from '@/common/contracts/mobile-web';
import { t } from '../../shared/lib';
import { formatWordSummary, type ListeningMode } from './wanderSession';

/** 词汇漫游紧凑释义条入参。 */
export interface WanderWordHeaderProps {
    /** 当前单词详情。 */
    detail: MobileWordClipsDetail;
    /** 当前听力模式。 */
    mode: ListeningMode;
    /** 是否已揭晓释义/单词。 */
    revealed: boolean;
    /** 切换揭晓状态。 */
    onToggleReveal: () => void;
}

/**
 * 词汇漫游紧凑释义条（单词本身已合并进顶栏以节省竖屏空间）：
 * - 默认单行展示音标与精简释义，轻点可展开/收起完整释义；
 * - 隐藏中文未揭晓时展示音标与“看释义”快捷操作；
 * - 纯盲听未揭晓时展示单行居中揭晓提示。
 */
const WanderWordHeader = ({
    detail,
    mode,
    revealed,
    onToggleReveal,
}: WanderWordHeaderProps) => {
    const expandKey = `${detail.word}::${mode}`;
    const [expandedKey, setExpandedKey] = React.useState<string | null>(null);
    const expanded = expandedKey === expandKey;

    const blind = mode === 'audio' && !revealed;
    const summaryText = React.useMemo(() => {
        if (blind) {
            return '';
        }
        return formatWordSummary(detail, mode === 'normal' || revealed);
    }, [blind, detail, mode, revealed]);

    if (blind) {
        return (
            <button
                type="button"
                className="wander-summary-bar blind"
                onClick={onToggleReveal}
            >
                {t('先听一听，轻点揭晓单词和字幕', 'Listen first, tap to reveal word & subtitles')}
            </button>
        );
    }

    return (
        <div className="wander-summary-bar">
            <button
                type="button"
                className={`wander-summary-text${expanded ? ' expanded' : ''}`}
                onClick={() => {
                    if (mode !== 'normal' && !revealed) {
                        onToggleReveal();
                        return;
                    }
                    setExpandedKey((prev) => (prev === expandKey ? null : expandKey));
                }}
            >
                {summaryText || t('暂无释义', 'No definition')}
            </button>
            {mode !== 'normal' && (
                <button
                    type="button"
                    className="wander-reveal-link"
                    onClick={onToggleReveal}
                >
                    {revealed ? t('收起', 'Hide') : t('看释义', 'Meaning')}
                </button>
            )}
        </div>
    );
};

export default WanderWordHeader;
