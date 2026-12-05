import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import {
  Shuffle,
  MoreHorizontal,
  Upload,
  Download,
  RotateCcw,
  Film,
} from 'lucide-react';
import { apiPath } from '@/fronted/lib/swr-util';
import type { VideoLearningClipPage } from '@/common/contracts/video-learning';
import type { GlobalVideoLearningClipQueueStatusVO } from '@/common/types/vo/VideoLearningClipStatusVO';
import type { VideoClip } from './types';
import ClipFilmstrip from '@/fronted/features/video-learning/components/ClipFilmstrip';
import VideoPlayerPane from '@/fronted/features/video-learning/components/VideoPlayerPane';
import SourceVideosDialog from '@/fronted/features/video-learning/components/SourceVideosDialog';
import WordSidebar, {
  sortWordItems,
  type SortMode,
  type WordItem,
  type WordStatusFilter,
} from '@/fronted/features/video-learning/components/WordSidebar';
import WordEditDialog from '@/fronted/features/video-learning/components/WordEditDialog';
import { usePlayer } from '@/fronted/features/player/playerStore';
import useVocabularyStore from '@/fronted/features/player/vocabularyStore';
import { videoLearningApi } from '@/fronted/features/video-learning/videoLearningApi';
import { useVocabularyWords } from '@/fronted/features/video-learning/hooks/useVocabularyWords';
import { useClipWanderBag } from '@/fronted/features/video-learning/hooks/useClipWanderBag';
import { useLocalClipThumbnails } from '@/fronted/features/video-learning/hooks/useLocalClipThumbnails';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import { Button } from '@/fronted/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/fronted/components/ui/dropdown-menu';
import toast from 'react-hot-toast';
import PageHeader from '@/fronted/components/shared/common/PageHeader';
import { useTranslation as useI18nTranslation } from 'react-i18next';

const logger = getRendererLogger('VideoLearning');

type PendingClipTarget = number | 'last';
type PendingClipRequest = {
  /** 触发该待播请求时对应的查询词，防止 SWR 旧数据提前消费请求。 */
  word: string;
  page: number;
  index: PendingClipTarget;
  /** 到达目标页后是否自动起播。 */
  autoPlay?: boolean;
};

type LearningClipQueryResult = {
  success: boolean;
  data: VideoLearningClipPage;
  queryWord: string;
};

const PAGE_SIZE = 30;
const CLIP_SEARCH_PREFIX = `${apiPath('video-learning/search')}::`;
const DEFAULT_LEARNING_RESPONSE: LearningClipQueryResult = {
  success: true,
  queryWord: '',
  data: {
    items: [],
    total: 0,
    page: 1,
    pageSize: PAGE_SIZE,
  },
};

/**
 * 判断键盘事件发生时用户是否正处于输入控件、弹层或菜单交互中。
 *
 * @param target 事件触发元素。
 * @returns 需要放行给原生控件时返回 true。
 */
const isInteractiveOverlayOrInput = (target: EventTarget | null): boolean => {
  const checkElement = (node: Element | null): boolean => {
    if (!node) return false;
    const tagName = node.tagName;
    if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
      return true;
    }
    if ((node as HTMLElement).isContentEditable) {
      return true;
    }
    if (node.closest('[role="dialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]')) {
      return true;
    }
    return false;
  };

  return (
    checkElement(target instanceof Element ? target : null) ||
    checkElement(document.activeElement)
  );
};

/**
 * 词汇工坊页面。
 *
 * 行为说明：
 * - 以“左窄词表 + 右沉浸主舞台 + 底部片段胶片条”的布局呈现；
 * - 首次加载静默定位到最常用的有片段单词，不自动出声；用户显式选词、漫游或切片段时跟随当前播放/暂停状态；
 * - 全局轻量快捷键：Space 播放/暂停，Enter 随机切换下一个有片段单词，← / → 切换上一个/下一个片段。
 */
export default function VideoLearningPage() {
  const { t } = useI18nTranslation('pages');
  const { t: tCommon } = useI18nTranslation('common');
  const { mutate } = useSWRConfig();

  const [selectedWord, setSelectedWord] = useState<WordItem | null>(null);
  const [editingWord, setEditingWord] = useState<WordItem | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<WordStatusFilter>('learning');
  const [onlyWithClips, setOnlyWithClips] = useState(false);
  /** 学习中默认按出现次数排序，已掌握默认按最近标记时间倒序，切页签各自记忆。 */
  const [sortModes, setSortModes] = useState<Record<WordStatusFilter, SortMode>>({
    learning: 'usage',
    mastered: 'recentMastered',
  });
  const sortMode = sortModes[statusFilter];
  const handleSortModeChange = useCallback((mode: SortMode) => {
    setSortModes((prev) => ({ ...prev, [statusFilter]: mode }));
  }, [statusFilter]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [togglingMastered, setTogglingMastered] = useState(false);
  const [sourceVideosOpen, setSourceVideosOpen] = useState(false);
  const [dislikingClipKey, setDislikingClipKey] = useState<string | null>(null);
  const [deletingClipKey, setDeletingClipKey] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [pendingClip, setPendingClip] = useState<PendingClipRequest | null>(null);
  const [forcePlayKey, setForcePlayKey] = useState(0);
  const [currentClipIndex, setCurrentClipIndex] = useState(-1);
  const [currentLineIndex, setCurrentLineIndex] = useState(-1);

  /** 记录用户是否主动按了暂停；首次静默进入后未暂停时，切词/漫游会自然起播，主动暂停后则保持暂停。 */
  const userPausedRef = useRef(false);

  const invalidateAllClipSearches = useCallback(async () => {
    await mutate(
      (key) => typeof key === 'string' && key.startsWith(CLIP_SEARCH_PREFIX),
      undefined,
      { revalidate: true },
    );
  }, [mutate]);

  const {
    words,
    setWords,
    loading,
    fetchWords,
    recoverVocabularyStudio,
    exportTemplate,
    handleImportMenuClick,
  } = useVocabularyWords({
    selectedWord,
    setSelectedWord,
    invalidateAllClipSearches,
  });

  const { pickNextWanderWord } = useClipWanderBag();

  const selectedWordValue = selectedWord?.word ?? '';
  const searchKey = `${CLIP_SEARCH_PREFIX}word=${selectedWordValue}::page=${page}::size=${PAGE_SIZE}`;
  const { data: learningClips = DEFAULT_LEARNING_RESPONSE, isValidating } = useSWR(
    searchKey,
    async (): Promise<LearningClipQueryResult> => {
      const res = await videoLearningApi.search({
        word: selectedWordValue,
        page,
        pageSize: PAGE_SIZE,
      });
      return {
        ...res,
        queryWord: selectedWordValue,
      };
    },
    { fallbackData: DEFAULT_LEARNING_RESPONSE, keepPreviousData: true },
  );

  const clips: VideoClip[] = useMemo(() => {
    if (learningClips?.success && Array.isArray(learningClips.data.items)) {
      return learningClips.data.items as VideoClip[];
    }
    return [];
  }, [learningClips]);
  const totalClips = learningClips?.success ? learningClips.data.total : 0;
  const totalPages = totalClips > 0 ? Math.ceil(totalClips / PAGE_SIZE) : 1;
  const loadedPage = learningClips?.success ? learningClips.data.page : page;
  const loadedWord = learningClips.queryWord;
  const isCurrentQueryLoaded = loadedWord === selectedWordValue && loadedPage === page;
  const isPageSwitching = isValidating && !isCurrentQueryLoaded;

  const thumbnailUrls = useLocalClipThumbnails(clips, isCurrentQueryLoaded);

  const { data: globalQueueStatus } = useSWR<GlobalVideoLearningClipQueueStatusVO>(
    'video-learning/clip-queue-status',
    () => videoLearningApi.getClipQueueStatus(),
    {
      revalidateOnMount: true,
      refreshInterval: (data) => (data?.hasQueuedTasks ? 1000 : 0),
    },
  );

  const wordsWithClips = useMemo(
    () => sortWordItems(words.filter((word) => !word.mastered && (word.activeVideoCount ?? 0) > 0), sortMode),
    [words, sortMode],
  );

  const shouldAutoPlayOnSwitch = useCallback(() => {
    if (usePlayer.getState().playing) {
      return true;
    }
    return !userPausedRef.current;
  }, []);

  const handlePageChange = useCallback((
    nextPage: number,
    options?: { targetIndex?: PendingClipTarget; autoPlay?: boolean; word?: string },
  ) => {
    if (nextPage < 1 || nextPage > totalPages) {
      return;
    }
    setPendingClip({
      word: options?.word ?? selectedWordValue,
      page: nextPage,
      index: options?.targetIndex ?? 0,
      autoPlay: options?.autoPlay,
    });
    setPage(nextPage);
    setCurrentClipIndex(-1);
    setCurrentLineIndex(-1);
  }, [totalPages, selectedWordValue]);

  const currentClip = useMemo(() => {
    return currentClipIndex >= 0 ? clips[currentClipIndex] : null;
  }, [clips, currentClipIndex]);

  const playingKey = currentClip?.key;

  const findMainSentenceIndex = useCallback((clip: VideoClip) => {
    const centerIdx = clip.clipContent.findIndex((l) => l.isClip);
    return centerIdx >= 0 ? centerIdx : Math.floor((clip.clipContent.length || 1) / 2);
  }, []);

  const playClip = useCallback((index: number) => {
    const clip = clips[index];
    if (!clip) return;
    setCurrentClipIndex(index);
    setCurrentLineIndex(findMainSentenceIndex(clip));
    setForcePlayKey((prev) => prev + 1);
  }, [clips, findMainSentenceIndex]);

  const selectClip = useCallback((index: number) => {
    const clip = clips[index];
    if (!clip) return;
    setCurrentClipIndex(index);
    setCurrentLineIndex(findMainSentenceIndex(clip));
  }, [clips, findMainSentenceIndex]);

  const goToLine = useCallback((lineIdx: number) => {
    if (!currentClip) return;
    const safe = Math.max(0, Math.min(lineIdx, currentClip.clipContent.length - 1));
    setCurrentLineIndex(safe);
  }, [currentClip]);

  // 片段列表就绪后同步待播放目标或默认选中首个片段；忽略 keepPreviousData 返回的旧词缓存
  useEffect(() => {
    if (!isCurrentQueryLoaded) {
      return;
    }

    if (!clips.length) {
      const timer = window.setTimeout(() => {
        if (page > 1) {
          setPage(1);
          return;
        }
        setCurrentClipIndex(-1);
        setCurrentLineIndex(-1);
        if (pendingClip && pendingClip.word === selectedWordValue && pendingClip.page === loadedPage) {
          setPendingClip(null);
        }
      }, 0);
      return () => window.clearTimeout(timer);
    }

    if (pendingClip && pendingClip.word === selectedWordValue && pendingClip.page === loadedPage) {
      const targetIndex = pendingClip.index === 'last'
        ? clips.length - 1
        : Math.max(0, Math.min(pendingClip.index, clips.length - 1));
      const shouldAutoPlay = Boolean(pendingClip.autoPlay);
      const timer = window.setTimeout(() => {
        if (shouldAutoPlay) {
          playClip(targetIndex);
        } else {
          selectClip(targetIndex);
        }
        setPendingClip(null);
      }, 0);
      return () => window.clearTimeout(timer);
    }

    if (currentClipIndex < 0 || currentClipIndex >= clips.length) {
      const timer = window.setTimeout(() => selectClip(0), 0);
      return () => window.clearTimeout(timer);
    }
  }, [
    isCurrentQueryLoaded,
    clips,
    currentClipIndex,
    loadedPage,
    selectedWordValue,
    pendingClip,
    page,
    playClip,
    selectClip,
  ]);

  const selectWordAndSyncPlayback = useCallback((word: WordItem) => {
    const autoPlay = shouldAutoPlayOnSwitch();
    setSelectedWord(word);
    setPendingClip({ word: word.word, page: 1, index: 0, autoPlay });
    setPage(1);
    setCurrentClipIndex(-1);
    setCurrentLineIndex(-1);
  }, [shouldAutoPlayOnSwitch]);

  const handleWordClick = useCallback((word: WordItem) => {
    if (selectedWord?.id === word.id) {
      if (clips.length > 0) {
        const targetIdx = currentClipIndex >= 0 ? currentClipIndex : 0;
        if (shouldAutoPlayOnSwitch()) {
          playClip(targetIdx);
        } else {
          selectClip(targetIdx);
        }
      }
      return;
    }
    selectWordAndSyncPlayback(word);
  }, [selectedWord?.id, clips.length, currentClipIndex, shouldAutoPlayOnSwitch, playClip, selectClip, selectWordAndSyncPlayback]);

  const handleClearSelection = useCallback(() => {
    setSelectedWord(null);
    setPendingClip({ word: '', page: 1, index: 0, autoPlay: false });
    setPage(1);
    setCurrentClipIndex(-1);
    setCurrentLineIndex(-1);
  }, []);

  const jumpToWordRandomClip = useCallback((targetWord: WordItem) => {
    const clipCount = Math.max(targetWord.activeVideoCount ?? 1, 1);
    const randomGlobalIdx = Math.floor(Math.random() * clipCount);
    const targetPage = Math.floor(randomGlobalIdx / PAGE_SIZE) + 1;
    const targetIndex = randomGlobalIdx % PAGE_SIZE;

    setSelectedWord(targetWord);
    setPendingClip({
      word: targetWord.word,
      page: targetPage,
      index: targetIndex,
      autoPlay: shouldAutoPlayOnSwitch(),
    });
    setPage(targetPage);
    setCurrentClipIndex(-1);
    setCurrentLineIndex(-1);
  }, [shouldAutoPlayOnSwitch]);

  const handleWanderRandomWord = useCallback(() => {
    const picked = pickNextWanderWord(wordsWithClips, selectedWord?.id);
    if (!picked) return;
    jumpToWordRandomClip(picked);
  }, [pickNextWanderWord, wordsWithClips, selectedWord?.id, jumpToWordRandomClip]);

  // 词汇工坊捕获阶段快捷键：仅接管 Enter 随机换词，其余播控键交给 VideoPlayerShortcut 与主播放器统一
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (editingWord || sourceVideosOpen || event.isComposing) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (isInteractiveOverlayOrInput(event.target)) return;

      if (event.key === 'Enter') {
        if (wordsWithClips.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        handleWanderRandomWord();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [editingWord, sourceVideosOpen, wordsWithClips.length, handleWanderRandomWord]);

  const handleSelectVocabularyWord = useCallback((wordText: string) => {
    const target = wordText.toLowerCase().trim();
    const matched = words.find((word) => word.word.toLowerCase().trim() === target);
    if (matched) {
      selectWordAndSyncPlayback(matched);
    }
  }, [words, selectWordAndSyncPlayback]);

  const handleWordSaved = useCallback(async (newWord: string) => {
    const editedId = editingWord?.id;
    setSelectedWord((prev) => (prev && editedId != null && prev.id === editedId ? { ...prev, word: newWord } : prev));
    setEditingWord(null);
    await Promise.all([fetchWords(), invalidateAllClipSearches()]);
  }, [editingWord, fetchWords, invalidateAllClipSearches]);

  const handleWordDeleted = useCallback(async (deleted: WordItem) => {
    setSelectedWord((prev) => (prev && prev.id === deleted.id ? null : prev));
    await Promise.all([fetchWords(), invalidateAllClipSearches()]);
  }, [fetchWords, invalidateAllClipSearches]);

  /**
   * 切换单词“已掌握”状态，并同步生词高亮、更新时间与当前学习焦点。
   */
  const handleToggleMastered = useCallback(async (word: WordItem, nextMastered: boolean) => {
    if (togglingMastered) return;
    setTogglingMastered(true);
    try {
      const result = await videoLearningApi.setWordMastered(word.word, nextMastered);
      if (!result.success) {
        toast.error(result.error || t('vocabularyStudio.masteredToggleFailed'));
        return;
      }

      const vocabularyState = useVocabularyStore.getState();
      if (nextMastered) {
        vocabularyState.removeVocabularyWords([word.word]);
      } else {
        vocabularyState.addVocabularyWords([word.word]);
      }

      const updatedAt = new Date().toISOString();
      const updatedWords = words.map((item) =>
        item.id === word.id ? { ...item, mastered: nextMastered, updated_at: updatedAt } : item,
      );
      setWords(updatedWords);

      if (nextMastered && statusFilter === 'learning' && selectedWord?.id === word.id) {
        const remainingPool = sortWordItems(
          updatedWords.filter((item) => !item.mastered && (item.activeVideoCount ?? 0) > 0),
          sortMode,
        );
        const nextWord = pickNextWanderWord(remainingPool, word.id);
        if (nextWord) {
          jumpToWordRandomClip(nextWord);
        } else {
          handleClearSelection();
        }
      } else if (selectedWord?.id === word.id) {
        setSelectedWord({ ...word, mastered: nextMastered, updated_at: updatedAt });
      }

      void invalidateAllClipSearches();
    } catch {
      toast.error(t('vocabularyStudio.masteredToggleFailed'));
    } finally {
      setTogglingMastered(false);
    }
  }, [
    togglingMastered,
    words,
    setWords,
    statusFilter,
    selectedWord,
    sortMode,
    pickNextWanderWord,
    jumpToWordRandomClip,
    handleClearSelection,
    invalidateAllClipSearches,
    t,
  ]);

  /**
   * 切换片段“不喜欢”状态，使不喜欢片段沉底淡化且不参与随机漫游推荐。
   */
  const handleToggleClipDisliked = useCallback(async (clip: VideoClip) => {
    if (clip.sourceType === 'local' || dislikingClipKey) return;
    const nextDisliked = !clip.disliked;
    const wasPlayingCurrent = currentClip?.key === clip.key;
    const playingClipKey = currentClip?.key ?? null;
    const remainingActiveCount = clips.filter((item) => item.key !== clip.key && !item.disliked).length;

    setDislikingClipKey(clip.key);
    try {
      const result = await videoLearningApi.setClipDisliked(clip.key, nextDisliked);
      if (!result?.success) {
        toast.error(t('vocabularyStudio.clipDislikeFailed'));
        return;
      }

      if (wasPlayingCurrent && nextDisliked) {
        if (remainingActiveCount > 0) {
          const targetIdx = Math.min(Math.max(currentClipIndex, 0), remainingActiveCount - 1);
          setPendingClip({
            word: selectedWordValue,
            page,
            index: targetIdx,
            autoPlay: shouldAutoPlayOnSwitch(),
          });
        } else {
          setPendingClip({
            word: selectedWordValue,
            page: 1,
            index: 0,
            autoPlay: false,
          });
          setPage(1);
        }
        setCurrentClipIndex(-1);
        setCurrentLineIndex(-1);
      }

      await invalidateAllClipSearches();
      const updatedQuery = await mutate(searchKey) as LearningClipQueryResult | undefined;
      if (!wasPlayingCurrent && playingClipKey && updatedQuery?.success) {
        const updatedIdx = updatedQuery.data.items.findIndex((item) => item.key === playingClipKey);
        if (updatedIdx >= 0 && updatedIdx !== currentClipIndex) {
          setCurrentClipIndex(updatedIdx);
        }
      }
      await fetchWords();
    } catch {
      toast.error(t('vocabularyStudio.clipDislikeFailed'));
    } finally {
      setDislikingClipKey(null);
    }
  }, [
    dislikingClipKey,
    currentClip,
    clips,
    currentClipIndex,
    selectedWordValue,
    page,
    shouldAutoPlayOnSwitch,
    invalidateAllClipSearches,
    mutate,
    searchKey,
    fetchWords,
    t,
  ]);

  const handleSourceVideosChanged = useCallback(async (deletedVideoName?: string) => {
    if (deletedVideoName && currentClip?.videoName === deletedVideoName) {
      setPendingClip({
        word: selectedWordValue,
        page: 1,
        index: 0,
        autoPlay: false,
      });
      setPage(1);
      setCurrentClipIndex(-1);
      setCurrentLineIndex(-1);
    }
    await Promise.all([invalidateAllClipSearches(), fetchWords()]);
  }, [currentClip?.videoName, selectedWordValue, invalidateAllClipSearches, fetchWords]);

  const handleClipDeleted = useCallback(async (index: number) => {
    const clip = clips[index];
    if (!clip || deletingClipKey) return;
    setDeletingClipKey(clip.key);
    try {
      const result = await videoLearningApi.deleteClip(clip.key);
      if (!result?.success) {
        toast.error(t('vocabularyStudio.clipDeleteFailed'));
        return;
      }

      setCurrentClipIndex((prev) => {
        if (prev === index) return -1;
        if (prev > index) return prev - 1;
        return prev;
      });
      if (currentClipIndex === index) {
        setCurrentLineIndex(-1);
      }

      const newTotalPages = Math.max(1, Math.ceil(Math.max(0, totalClips - 1) / PAGE_SIZE));
      if (page > newTotalPages) {
        setPage(newTotalPages);
      }
      await Promise.all([invalidateAllClipSearches(), fetchWords()]);
    } catch (error) {
      logger.error('删除片段失败', { error });
      toast.error(t('vocabularyStudio.clipDeleteFailed'));
    } finally {
      setDeletingClipKey(null);
    }
  }, [clips, currentClipIndex, deletingClipKey, fetchWords, invalidateAllClipSearches, page, t, totalClips]);

  const showFullEmptyState = !selectedWord && clips.length === 0;

  return (
    <div className="w-full h-full flex flex-col overflow-hidden select-none bg-background text-foreground">
      {/* 顶栏标题与轻量入口 */}
      <div className="px-6 pt-5 pb-2 shrink-0">
        <PageHeader
          title={t('vocabularyStudio.title')}
          description={t('vocabularyStudio.description')}
          rightSlot={(
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs rounded-lg"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setSidebarCollapsed((prev) => !prev);
                }}
              >
                {sidebarCollapsed
                  ? t('vocabularyStudio.expandSidebar')
                  : t('vocabularyStudio.collapseSidebar')}
              </Button>

              <Button
                type="button"
                variant="default"
                size="sm"
                className="h-8 text-xs gap-2 rounded-lg shadow-2xs"
                disabled={wordsWithClips.length === 0}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleWanderRandomWord();
                }}
              >
                <Shuffle className="w-3.5 h-3.5" />
                <span>{t('vocabularyStudio.wander')}</span>
                <kbd className="hidden sm:inline-flex items-center rounded bg-primary-foreground/20 px-1.5 py-0.5 text-[10px] font-sans font-medium leading-none">
                  Enter
                </kbd>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1.5 rounded-lg"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setSourceVideosOpen(true);
                }}
              >
                <Film className="w-3.5 h-3.5" />
                <span>{t('vocabularyStudio.sourceVideos.button')}</span>
                {globalQueueStatus?.hasQueuedTasks && (
                  <span className="inline-flex items-center justify-center rounded-full bg-primary/15 text-primary px-1.5 py-0.2 text-[10px] font-medium tabular-nums">
                    {globalQueueStatus.queuedCount}
                  </span>
                )}
              </Button>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs gap-1.5 rounded-lg"
                  >
                    <MoreHorizontal className="w-3.5 h-3.5" />
                    <span>{t('vocabularyStudio.libraryMenu')}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={() => void handleImportMenuClick()}>
                    <Upload className="w-4 h-4" />
                    <span>{tCommon('importExcel')}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void exportTemplate()}>
                    <Download className="w-4 h-4" />
                    <span>{tCommon('exportTemplate')}</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => void recoverVocabularyStudio()}>
                    <RotateCcw className="w-4 h-4" />
                    <span>{t('vocabularyStudio.recover.button')}</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        />
      </div>

      {/* 主体工作区：左窄词表 + 右沉浸主舞台 */}
      <div className="flex-1 min-h-0 flex gap-4 px-6 pb-5 pt-1 overflow-hidden">
        {!sidebarCollapsed && (
          <div className="w-[280px] shrink-0 flex flex-col rounded-2xl border border-border/70 bg-card p-3.5 shadow-2xs min-h-0">
            <WordSidebar
              words={words}
              loading={loading}
              selectedWord={selectedWord}
              searchTerm={searchTerm}
              onSearchChange={setSearchTerm}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
              onlyWithClips={onlyWithClips}
              onOnlyWithClipsChange={setOnlyWithClips}
              sortMode={sortMode}
              onSortModeChange={handleSortModeChange}
              onWordClick={handleWordClick}
              onClearSelection={handleClearSelection}
              onEditWord={setEditingWord}
              onWordDeleted={handleWordDeleted}
            />
          </div>
        )}

        <div className="flex-1 min-w-0 flex flex-col gap-3 min-h-0 overflow-hidden">
          <div className="flex-1 min-h-0 flex flex-col rounded-2xl border border-border/70 bg-card p-5 shadow-2xs overflow-hidden">
            {showFullEmptyState ? (
              <div className="h-full w-full rounded-xl border border-dashed border-border/60 p-8 flex flex-col gap-4 items-center justify-center text-center">
                <h3 className="text-base font-semibold">{t('vocabularyStudio.empty.title')}</h3>
                <p className="text-xs text-muted-foreground leading-5 max-w-sm">
                  {t('vocabularyStudio.empty.guideAdd')}
                </p>
                <Button type="button" size="sm" variant="outline" className="text-xs h-8" onClick={recoverVocabularyStudio}>
                  {t('vocabularyStudio.recover.button')}
                </Button>
              </div>
            ) : (
              <VideoPlayerPane
                clip={currentClip}
                selectedWord={selectedWord}
                lineIdx={currentLineIndex}
                onLineIdxChange={goToLine}
                onSelectVocabularyWord={handleSelectVocabularyWord}
                onEditWord={setEditingWord}
                onToggleMastered={handleToggleMastered}
                togglingMastered={togglingMastered}
                onToggleDislikeClip={handleToggleClipDisliked}
                dislikingClip={!!currentClip && dislikingClipKey === currentClip.key}
                onWander={handleWanderRandomWord}
                canWander={wordsWithClips.length > 0}
                forcePlayKey={forcePlayKey}
                shortcutsEnabled={!editingWord && !sourceVideosOpen}
                onUserPlayStateChange={(nextPlaying) => {
                  userPausedRef.current = !nextPlaying;
                }}
              />
            )}
          </div>

          {clips.length > 0 && (
            <div className="shrink-0 rounded-2xl border border-border/70 bg-card px-4 py-3 shadow-2xs">
              <ClipFilmstrip
                clips={clips}
                playingKey={playingKey}
                thumbnails={thumbnailUrls}
                totalClips={totalClips}
                pageSize={PAGE_SIZE}
                page={page}
                totalPages={totalPages}
                isPageSwitching={isPageSwitching}
                onPageChange={(nextPage) => handlePageChange(nextPage, {
                  targetIndex: 0,
                  autoPlay: shouldAutoPlayOnSwitch(),
                })}
                onClickClip={(idx) => {
                  userPausedRef.current = false;
                  playClip(idx);
                }}
                deletingKey={deletingClipKey}
                onDeleteClip={handleClipDeleted}
                dislikingKey={dislikingClipKey}
                onToggleDislike={(idx) => {
                  const targetClip = clips[idx];
                  if (targetClip) {
                    void handleToggleClipDisliked(targetClip);
                  }
                }}
              />
            </div>
          )}
        </div>
      </div>

      <WordEditDialog
        open={!!editingWord}
        wordItem={editingWord}
        onOpenChange={(open) => {
          if (!open) {
            setEditingWord(null);
          }
        }}
        onSaved={handleWordSaved}
      />

      <SourceVideosDialog
        open={sourceVideosOpen}
        onOpenChange={setSourceVideosOpen}
        onChanged={handleSourceVideosChanged}
      />
    </div>
  );
}
