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
  /** 自定义交互行渲染（用于目标句及当前播放句的单词级查词与生词高亮）。 */
  renderInteractiveLine?: (line: ClipSrtLine, idx: number, isTargetLine: boolean) => React.ReactNode;
  /** 鼠标点击某一句时的跳转回调。 */
  onPickLine?: (idx: number) => void;
};

/**
 * 渲染词汇工坊右侧极简上下文双语字幕列表。
 *
 * 行为说明：
 * - 静态展示前后文与目标句，无缩放、模糊或弹簧位移干扰；
 * - 中间目标句（`line.isClip`）始终保持大字加粗与中文译文，作为视觉主角；
 * - 当前播放行仅通过极浅底色作清亮提示，非当前非目标行只展示弱化英文，点击任意行可跳转播放。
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

  // 订阅词表版本号以同步非交互行的生词下划线提示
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
      block: 'center',
    });
  }, [clipKey, activeIndex]);

  /**
   * 按 token 渲染非交互行里的生词轻提示。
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
          const showInteractive = isTarget || isActive;
          const showZh = Boolean(line.contentZh) && (isTarget || isActive);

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
                isTarget ? 'py-3' : 'py-2',
                isActive ? 'bg-primary/[0.06]' : 'hover:bg-muted/45'
              )}
            >
              <div
                className={cn(
                  'leading-relaxed break-words whitespace-normal',
                  isTarget
                    ? 'text-base sm:text-[17px] font-semibold text-foreground select-text'
                    : isActive
                      ? 'text-sm font-medium text-foreground select-text'
                      : 'text-sm text-muted-foreground/70 hover:text-foreground'
                )}
              >
                {showInteractive && renderInteractiveLine
                  ? renderInteractiveLine(line, idx, isTarget)
                  : renderHighlightedText(line.contentEn, `${idx}-${line.index}`)}
              </div>

              {showZh && (
                <div
                  className={cn(
                    'leading-relaxed break-words whitespace-normal',
                    isTarget
                      ? 'text-sm text-muted-foreground mt-1'
                      : 'text-xs text-muted-foreground/85 mt-1'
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
