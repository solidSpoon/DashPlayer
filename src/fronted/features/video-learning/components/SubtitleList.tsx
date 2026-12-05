import React, { useEffect, useRef, useCallback } from 'react';
import type { ClipSrtLine } from '@/common/types/clipMeta';
import { useVocabularyState } from '@/fronted/features/player/vocabularyStore';
import { splitWords, cleanWord } from '@/common/utils/subtitle';
import { cn } from '@/fronted/lib/utils';

type Props = {
  /** 当前片段唯一标识，用于在切换片段时立即定位而不触发平滑滚动。 */
  clipKey: string;
  lines: ClipSrtLine[];
  activeIndex: number;
  /** 自定义交互行渲染（所有行共用同一渲染路径，避免切句时切换组件造成高度跳变）。 */
  renderInteractiveLine?: (
    line: ClipSrtLine,
    idx: number,
    isTargetLine: boolean,
    isActive: boolean,
  ) => React.ReactNode;
  /** 鼠标点击某一句时的跳转回调。 */
  onPickLine?: (idx: number) => void;
};

/**
 * 渲染词汇工坊右侧极简上下文双语字幕列表。
 *
 * 行为说明：
 * - 所有行保持恒定的 DOM 结构、字号、字重、内边距与双语显隐，仅通过背景色与文字色区分当前播放行，
 *   彻底杜绝切换播放句时列表下移或布局抖动；
 * - 中间目标句（`line.isClip`）始终保持大字加粗，作为视觉主角；
 * - 切入新片段时自动居中定位；同一片段内切换句子仅在超出可视区时平滑滚入视野（`nearest`）。
 */
export default function SubtitleList({
  clipKey,
  lines,
  activeIndex,
  renderInteractiveLine,
  onPickLine,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
  const lastClipKeyRef = useRef<string | null>(null);

  // 订阅词表版本号以同步备用纯文本渲染的生词下划线提示
  useVocabularyState((state) => state.version);
  const isVocabularyWord = useVocabularyState((state) => state.isVocabularyWord);

  useEffect(() => {
    const el = itemRefs.current[activeIndex];
    if (!el || !containerRef.current) {
      lastClipKeyRef.current = clipKey;
      return;
    }
    const isClipChanged = lastClipKeyRef.current !== clipKey;
    lastClipKeyRef.current = clipKey;
    el.scrollIntoView({
      behavior: isClipChanged ? 'auto' : 'smooth',
      block: isClipChanged ? 'center' : 'nearest',
    });
  }, [clipKey, activeIndex]);

  /**
   * 未传自定义渲染器时的兜底文本渲染。
   *
   * @param text 英文字幕文本。
   * @param keyPrefix 列表行级唯一前缀。
   * @returns 切分并附加高亮样式的节点数组。
   */
  const renderHighlightedText = useCallback((text: string, keyPrefix: string) => {
    if (!text) {
      return null;
    }
    return splitWords(text).map((token, index) => {
      const cleaned = cleanWord(token);
      const isVocab = cleaned && isVocabularyWord(cleaned);
      if (isVocab) {
        return (
          <span
            key={`${keyPrefix}-${index}`}
            className="text-emerald-700/85 dark:text-emerald-400/85 font-medium underline decoration-dotted underline-offset-[0.18em] decoration-emerald-600/50 dark:decoration-emerald-400/50"
          >
            {token}
          </span>
        );
      }
      return (
        <span key={`${keyPrefix}-${index}`}>
          {token}
        </span>
      );
    });
  }, [isVocabularyWord]);

  return (
    <div ref={containerRef} className="h-full overflow-auto scrollbar-thin pr-1">
      <div className="space-y-1 py-1">
        {lines.map((line, idx) => {
          const isActive = idx === activeIndex;
          const isTarget = Boolean(line.isClip);
          const hasZh = Boolean(line.contentZh);

          return (
            <div
              key={`${clipKey}-${idx}-${line.index}`}
              ref={(r) => {
                itemRefs.current[idx] = r;
              }}
              role="button"
              tabIndex={0}
              onClick={() => onPickLine?.(idx)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onPickLine?.(idx);
                }
              }}
              className={cn(
                'rounded-xl px-3.5 cursor-pointer transition-colors',
                isTarget ? 'py-2.5' : 'py-2',
                isActive ? 'bg-primary/[0.07]' : 'hover:bg-muted/45'
              )}
            >
              <div
                className={cn(
                  'leading-relaxed break-words whitespace-normal select-text',
                  isTarget
                    ? 'text-base sm:text-[17px] font-semibold text-foreground'
                    : isActive
                      ? 'text-sm font-normal text-foreground'
                      : 'text-sm font-normal text-muted-foreground/75 hover:text-foreground'
                )}
              >
                {renderInteractiveLine
                  ? renderInteractiveLine(line, idx, isTarget, isActive)
                  : renderHighlightedText(line.contentEn, `${idx}-${line.index}`)}
              </div>

              {hasZh && (
                <div
                  className={cn(
                    'leading-relaxed break-words whitespace-normal mt-1 transition-colors',
                    isTarget
                      ? 'text-sm text-muted-foreground'
                      : isActive
                        ? 'text-xs text-muted-foreground/90'
                        : 'text-xs text-muted-foreground/50'
                  )}
                >
                  {line.contentZh}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
