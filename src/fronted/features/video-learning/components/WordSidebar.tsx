import React, { useMemo, useRef, useState } from 'react';
import { Input } from '@/fronted/components/ui/input';
import { Button } from '@/fronted/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/fronted/components/ui/select';
import { Search, X, List, LocateFixed, Pencil, ArrowUpDown, Film } from 'lucide-react';
import toast from 'react-hot-toast';
import { cn } from '@/fronted/lib/utils';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import ConfirmDeleteButton from '@/fronted/components/shared/common/ConfirmDeleteButton';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from '@/fronted/components/ui/tooltip';
import { videoLearningApi } from '@/fronted/features/video-learning/videoLearningApi';
import { useTranslation } from 'react-i18next';

/**
 * 词汇工坊侧栏单词展示条目。
 */
export interface WordItem {
  id: number;
  word: string;
  translate: string;
  /** 是否已标记为掌握；默认 false。 */
  mastered?: boolean;
  created_at: string;
  updated_at: string;
  /** 关联的视频片段总数（含不喜欢）。 */
  videoCount?: number;
  /** 未标记为不喜欢的有效片段数量，用于随机漫游推荐。 */
  activeVideoCount?: number;
  /** 最近一次被添加视频（生成关联片段）的时间；没有关联片段时为 null。 */
  lastClipAddedAt?: string | null;
}

/** 单词学习状态页签。 */
export type WordStatusFilter = 'learning' | 'mastered';

/** 单词列表排序方式。 */
export type SortMode = 'usage' | 'recentVideo' | 'recentAdded' | 'recentMastered' | 'alphabetical';

/**
 * 将 SQLite `CURRENT_TIMESTAMP`（UTC 无时区）或 ISO 时间字符串转为毫秒时间戳，无法解析时返回 0。
 */
function parseUtcTimestampMs(value?: string | null): number {
  if (!value) return 0;
  const trimmed = value.trim();
  if (!trimmed) return 0;
  // SQLite CURRENT_TIMESTAMP 形如 "2026-12-05 06:00:00"，统一转为 ISO UTC 格式以对齐 ISO 字符串比较
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * 按指定排序方式对单词列表排序（纯函数，不修改原数组）。
 *
 * @param items 待排序的单词数组。
 * @param sortMode 排序策略。
 * @returns 排序后的新数组。
 */
export function sortWordItems(items: WordItem[], sortMode: SortMode): WordItem[] {
  const sorted = [...items];
  if (sortMode === 'alphabetical') {
    sorted.sort((a, b) => a.word.localeCompare(b.word));
  } else if (sortMode === 'recentVideo') {
    sorted.sort((a, b) => {
      const aAt = a.lastClipAddedAt ?? '';
      const bAt = b.lastClipAddedAt ?? '';
      // 没有关联片段的单词沉底
      if (!aAt && !bAt) return a.word.localeCompare(b.word);
      if (!aAt) return 1;
      if (!bAt) return -1;
      const diff = bAt.localeCompare(aAt);
      return diff !== 0 ? diff : a.word.localeCompare(b.word);
    });
  } else if (sortMode === 'recentAdded') {
    sorted.sort((a, b) => {
      const diff = parseUtcTimestampMs(b.created_at) - parseUtcTimestampMs(a.created_at);
      return diff !== 0 ? diff : a.word.localeCompare(b.word);
    });
  } else if (sortMode === 'recentMastered') {
    sorted.sort((a, b) => {
      const diff = parseUtcTimestampMs(b.updated_at) - parseUtcTimestampMs(a.updated_at);
      return diff !== 0 ? diff : a.word.localeCompare(b.word);
    });
  } else {
    sorted.sort((a, b) => {
      const diff = (b.videoCount || 0) - (a.videoCount || 0);
      return diff !== 0 ? diff : a.word.localeCompare(b.word);
    });
  }
  return sorted;
}

type Props = {
  words: WordItem[];
  loading: boolean;
  selectedWord: WordItem | null;
  searchTerm: string;
  onSearchChange: (term: string) => void;
  /** 当前展示的单词状态分组（学习中 / 已掌握）。 */
  statusFilter: WordStatusFilter;
  /** 切换单词状态分组。 */
  onStatusFilterChange: (filter: WordStatusFilter) => void;
  onlyWithClips: boolean;
  onOnlyWithClipsChange: (value: boolean) => void;
  sortMode: SortMode;
  onSortModeChange: (mode: SortMode) => void;
  onWordClick: (word: WordItem) => void;
  onClearSelection: () => void;
  /** 请求编辑某个单词，由页面负责打开编辑弹窗。 */
  onEditWord: (word: WordItem) => void;
  /** 某个单词删除成功后的回调。 */
  onWordDeleted: (word: WordItem) => void;
};

/**
 * 词汇工坊左侧精简生词列表栏。
 *
 * 行为说明：
 * - 专注选词、搜索与“仅有片段”筛选，导入/导出等管理操作收拢至页面顶栏；
 * - 使用虚拟列表渲染，支持定位到当前选中词及查看全部片段。
 */
export default function WordSidebar({
  words,
  loading,
  selectedWord,
  searchTerm,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  onlyWithClips,
  onOnlyWithClipsChange,
  sortMode,
  onSortModeChange,
  onWordClick,
  onClearSelection,
  onEditWord,
  onWordDeleted,
}: Props) {
  const virtuosoRef = useRef<VirtuosoHandle>(null);
  const { t } = useTranslation('common');
  // 正在执行删除请求的单词 id，用于按钮转圈与防重复提交
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const { learningCount, masteredCount, statusScopedWords } = useMemo(() => {
    const learning: WordItem[] = [];
    const mastered: WordItem[] = [];
    for (const word of words) {
      if (word.mastered) {
        mastered.push(word);
      } else {
        learning.push(word);
      }
    }
    return {
      learningCount: learning.length,
      masteredCount: mastered.length,
      statusScopedWords: statusFilter === 'mastered' ? mastered : learning,
    };
  }, [words, statusFilter]);

  const wordsWithClipCount = useMemo(
    () => statusScopedWords.filter((word) => (word.videoCount ?? 0) > 0).length,
    [statusScopedWords]
  );

  const displayedWords = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const filtered = statusScopedWords.filter((word) => {
      if (onlyWithClips && (word.videoCount ?? 0) <= 0) {
        return false;
      }
      if (!term) {
        return true;
      }
      return (
        word.word.toLowerCase().includes(term) ||
        word.translate?.toLowerCase().includes(term)
      );
    });
    return sortWordItems(filtered, sortMode);
  }, [statusScopedWords, searchTerm, onlyWithClips, sortMode]);

  /**
   * 滚动虚拟列表使当前选中的单词居中展示。
   */
  const handleLocateCurrent = () => {
    if (!selectedWord) return;
    const targetIndex = displayedWords.findIndex((word) => word.id === selectedWord.id);
    if (targetIndex >= 0) {
      virtuosoRef.current?.scrollToIndex({ index: targetIndex, align: 'center', behavior: 'smooth' });
    }
  };

  /**
   * 删除确认后调用后端删除并通知页面刷新列表与统计。
   *
   * @param word 待删除的单词条目。
   */
  const handleDeleteConfirmed = async (word: WordItem) => {
    setDeletingId(word.id);
    try {
      const result = await videoLearningApi.deleteWord(word.word);
      if (result.success) {
        onWordDeleted(word);
      } else {
        toast.error(result.error || t('wordDeleteFailed'));
      }
    } catch {
      toast.error(t('wordDeleteFailed'));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* 顶部状态页签与搜索/筛选工具栏 */}
      <div className="pb-2.5 space-y-2 shrink-0 border-b border-border/40">
        <div
          role="tablist"
          aria-label={t('wordStatusTabs')}
          className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-muted/45"
        >
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === 'learning'}
            onClick={(e) => {
              e.currentTarget.blur();
              onStatusFilterChange('learning');
            }}
            className={cn(
              'h-7 rounded-[9px] text-[11px] font-medium transition-colors cursor-pointer tabular-nums px-2',
              statusFilter === 'learning'
                ? 'bg-background text-foreground shadow-2xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {t('wordStatusLearning', { count: learningCount })}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === 'mastered'}
            onClick={(e) => {
              e.currentTarget.blur();
              onStatusFilterChange('mastered');
            }}
            className={cn(
              'h-7 rounded-[9px] text-[11px] font-medium transition-colors cursor-pointer tabular-nums px-2',
              statusFilter === 'mastered'
                ? 'bg-background text-foreground shadow-2xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {t('wordStatusMastered', { count: masteredCount })}
          </button>
        </div>

        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground w-3.5 h-3.5" />
          <Input
            className="pl-8 pr-7 h-8 text-xs rounded-xl bg-muted/30 focus-visible:bg-background border-border/50 transition-colors"
            placeholder={t('wordSearch')}
            value={searchTerm}
            onChange={(e) => onSearchChange(e.target.value)}
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer"
              aria-label={t('close')}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <TooltipProvider>
          <div className="flex items-center justify-between gap-1.5 text-xs">
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onOnlyWithClipsChange(!onlyWithClips);
              }}
              className={cn(
                'inline-flex items-center gap-1 h-6 px-2 rounded-lg text-[11px] font-medium transition-colors cursor-pointer tabular-nums border whitespace-nowrap shrink-0',
                onlyWithClips
                  ? 'bg-primary text-primary-foreground border-primary shadow-2xs'
                  : 'bg-muted/40 text-muted-foreground border-transparent hover:bg-muted/70 hover:text-foreground'
              )}
              title={t('onlyWithClipsHint')}
            >
              <Film className="w-3 h-3 shrink-0" />
              <span>{t('onlyWithClips', { count: wordsWithClipCount })}</span>
            </button>

            <Select value={sortMode} onValueChange={(value) => onSortModeChange(value as SortMode)}>
              <SelectTrigger
                className="h-6 w-auto gap-1 rounded-lg px-1.5 text-[11px] text-muted-foreground border-transparent bg-transparent hover:bg-muted/60 whitespace-nowrap shrink-0"
                aria-label={t('sortMode')}
              >
                <ArrowUpDown className="w-3 h-3 shrink-0" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {statusFilter === 'mastered' && (
                  <SelectItem value="recentMastered">{t('sortByRecentMastered')}</SelectItem>
                )}
                <SelectItem value="usage">{t('sortByUsage')}</SelectItem>
                <SelectItem value="recentVideo">{t('sortByRecentVideo')}</SelectItem>
                <SelectItem value="recentAdded">{t('sortByRecentAdded')}</SelectItem>
                <SelectItem value="alphabetical">{t('sortAlphabetical')}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground/80 px-0.5 tabular-nums">
            <div className="flex items-center gap-2 min-w-0 truncate">
              <span className="truncate">{t('wordCount', { count: statusScopedWords.length })}</span>
              {(searchTerm || onlyWithClips) && (
                <span className="text-primary shrink-0">{t('foundWords', { count: displayedWords.length })}</span>
              )}
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant={selectedWord ? 'ghost' : 'secondary'}
                    size="icon"
                    className="h-6 w-6 rounded-lg"
                    aria-label={t('showAllVideos')}
                    type="button"
                    onClick={onClearSelection}
                  >
                    <List className="w-3.5 h-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t('showAllVideos')}</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 rounded-lg text-muted-foreground hover:text-foreground"
                    aria-label={t('locateCurrentWord')}
                    type="button"
                    onClick={handleLocateCurrent}
                    disabled={!selectedWord}
                  >
                    <LocateFixed className="w-3.5 h-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t('locateCurrentWord')}</TooltipContent>
              </Tooltip>
            </div>
          </div>
        </TooltipProvider>
      </div>

      {/* 列表区域：使用虚拟列表，占满剩余高度 */}
      <div className="flex-1 min-h-0 pt-2">
        {loading ? (
          <div className="flex items-center justify-center h-32 text-xs text-muted-foreground">
            <div className="flex items-center gap-2">
              <div className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-primary border-t-transparent" />
              {t('loading')}
            </div>
          </div>
        ) : displayedWords.length === 0 ? (
          <div className="text-center text-muted-foreground py-10 text-xs px-3">
            {searchTerm || onlyWithClips ? t('noMatchingWords') : t('noVocabulary')}
          </div>
        ) : (
          <Virtuoso
            ref={virtuosoRef}
            style={{ height: '100%' }}
            className="scrollbar-thin"
            data={displayedWords}
            increaseViewportBy={200}
            itemContent={(_index, word) => {
              const active = selectedWord?.id === word.id;
              const clipCount = word.videoCount ?? 0;
              return (
                <div
                  role="button"
                  tabIndex={0}
                  className={cn(
                    'group px-2.5 py-2 rounded-xl cursor-pointer transition-colors text-xs mb-1 flex flex-col gap-0.5 border',
                    active
                      ? 'bg-muted/85 dark:bg-muted/70 text-foreground border-border/70 shadow-2xs'
                      : 'border-transparent hover:bg-muted/50 text-foreground'
                  )}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onWordClick(word);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      onWordClick(word);
                    }
                  }}
                >
                  <div className="flex items-center gap-1 min-w-0">
                    <div className="font-semibold text-sm tracking-tight truncate">{word.word}</div>
                    <div className="flex items-center gap-0.5 shrink-0 ml-auto">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditWord(word);
                        }}
                        className={cn(
                          'p-1 rounded-md transition-all cursor-pointer shrink-0',
                          active
                            ? 'text-muted-foreground hover:text-foreground hover:bg-background/70'
                            : 'text-muted-foreground hover:text-foreground hover:bg-muted/80 opacity-0 group-hover:opacity-100'
                        )}
                        title={t('editWord')}
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <ConfirmDeleteButton
                        title={t('deleteWord')}
                        confirmLabel={t('confirmDelete')}
                        deleting={deletingId === word.id}
                        onConfirm={() => handleDeleteConfirmed(word)}
                        triggerClassName={
                          active
                            ? 'text-muted-foreground hover:text-destructive'
                            : 'opacity-0 group-hover:opacity-100'
                        }
                      />
                      {clipCount > 0 && (
                        <div
                          className={cn(
                            'text-[11px] px-1.5 py-0.5 rounded-md shrink-0 tabular-nums',
                            active
                              ? 'bg-primary text-primary-foreground font-semibold'
                              : 'bg-muted text-muted-foreground font-medium'
                          )}
                        >
                          {clipCount}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="text-xs truncate text-muted-foreground">
                    {word.translate || t('noDefinition')}
                  </div>
                </div>
              );
            }}
          />
        )}
      </div>
    </div>
  );
}
