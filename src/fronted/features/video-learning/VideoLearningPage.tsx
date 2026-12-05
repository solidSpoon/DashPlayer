import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import {
  Shuffle,
  MoreHorizontal,
  Upload,
  Download,
  RotateCcw,
  Film
} from 'lucide-react';
import { apiPath } from '@/fronted/lib/swr-util';
import type { VideoLearningClipPage } from '@/common/types/vo/VideoLearningClipVO';
import type { GlobalVideoLearningClipQueueStatusVO } from '@/common/types/vo/VideoLearningClipStatusVO';
import type { VideoClip } from './types';
import ClipFilmstrip from '@/fronted/features/video-learning/components/ClipFilmstrip';
import VideoPlayerPane from '@/fronted/features/video-learning/components/VideoPlayerPane';
import SourceVideosDialog from '@/fronted/features/video-learning/components/SourceVideosDialog';
import WordSidebar, {
  sortWordItems,
  type SortMode,
  type WordItem,
  type WordStatusFilter
} from '@/fronted/features/video-learning/components/WordSidebar';
import WordEditDialog from '@/fronted/features/video-learning/components/WordEditDialog';
import { usePlayer } from '@/fronted/features/player/playerStore';
import useVocabularyStore from '@/fronted/features/player/vocabularyStore';
import { videoLearningApi } from '@/fronted/features/video-learning/videoLearningApi';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import { Button } from '@/fronted/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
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
const DEFAULT_LEARNING_RESPONSE: LearningClipQueryResult = {
  success: true,
  queryWord: '',
  data: {
    items: [],
    total: 0,
    page: 1,
    pageSize: PAGE_SIZE
  }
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
 * - 以“左窄词表 + 右沉浸主舞台 + 底部片段胶片条”的布局呈现，右侧字幕采用播客式聚焦动效；
 * - 首次加载静默定位到最常用的有片段单词，不自动出声；用户显式选词、漫游或切片段时跟随当前播放/暂停状态；
 * - 全局轻量快捷键：Space 播放/暂停，Enter 随机切换下一个有片段单词，← / → 切换上一个/下一个片段。
 */
export default function VideoLearningPage() {
  const { t } = useI18nTranslation('pages');
  const { t: tCommon } = useI18nTranslation('common');
  const [selectedWord, setSelectedWord] = useState<WordItem | null>(null);
  // 正在编辑的单词；null 表示编辑弹窗关闭
  const [editingWord, setEditingWord] = useState<WordItem | null>(null);
  const [words, setWords] = useState<WordItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<WordStatusFilter>('learning');
  const [onlyWithClips, setOnlyWithClips] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('usage');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [togglingMastered, setTogglingMastered] = useState(false);
  const [sourceVideosOpen, setSourceVideosOpen] = useState(false);
  const [dislikingClipKey, setDislikingClipKey] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [pendingClip, setPendingClip] = useState<PendingClipRequest | null>(null);
  const [thumbnailUrls, setThumbnailUrls] = useState<Record<string, string>>({});
  const [forcePlayKey, setForcePlayKey] = useState(0);
  // 正在删除的片段键，用于删除按钮转圈与防重复提交
  const [deletingClipKey, setDeletingClipKey] = useState<string | null>(null);
  const inFlightThumbsRef = useRef<Set<string>>(new Set());
  const hasInitializedSelectionRef = useRef(false);
  const selectedWordRef = useRef<WordItem | null>(null);
  /** 记录用户是否主动按了暂停；首次静默进入后未暂停时，切词/漫游会自然起播，主动暂停后则保持暂停。 */
  const userPausedRef = useRef(false);
  /** 洗牌袋（Shuffle Bag）：存放本轮尚未逛过的单词 ID，保证一轮内不重不漏。 */
  const wanderBagRef = useRef<number[]>([]);
  const { mutate } = useSWRConfig();

  useEffect(() => {
    selectedWordRef.current = selectedWord;
  }, [selectedWord]);

  // 播放状态管理
  const [currentClipIndex, setCurrentClipIndex] = useState(-1);
  const [currentLineIndex, setCurrentLineIndex] = useState(-1);

  const selectedWordValue = selectedWord?.word ?? '';
  const searchKey = `${apiPath('video-learning/search')}::word=${selectedWordValue}::page=${page}::size=${PAGE_SIZE}`;
  const { data: learningClips = DEFAULT_LEARNING_RESPONSE, isValidating } = useSWR(
    searchKey,
    async (): Promise<LearningClipQueryResult> => {
      const res = await videoLearningApi.search({
        word: selectedWordValue,
        page,
        pageSize: PAGE_SIZE
      });
      return {
        ...res,
        queryWord: selectedWordValue,
      };
    },
    { fallbackData: DEFAULT_LEARNING_RESPONSE, keepPreviousData: true }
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

  const { data: globalQueueStatus } = useSWR<GlobalVideoLearningClipQueueStatusVO>(
    'video-learning/clip-queue-status',
    () => videoLearningApi.getClipQueueStatus(),
    {
      revalidateOnMount: true,
      refreshInterval: (data) => (data?.hasQueuedTasks ? 1000 : 0),
    }
  );

  const wordsWithClips = useMemo(
    () => sortWordItems(words.filter((word) => !word.mastered && (word.activeVideoCount ?? 0) > 0), sortMode),
    [words, sortMode]
  );

  /**
   * 判定切换单词或视频片段时是否应该保持播放状态。
   *
   * 规则：正在播放则保持播放；用户主动暂停则保持暂停；首次静默进入尚未主动暂停时允许直接起播。
   */
  const shouldAutoPlayOnSwitch = useCallback(() => {
    if (usePlayer.getState().playing) {
      return true;
    }
    return !userPausedRef.current;
  }, []);

  const handlePageChange = useCallback((
    nextPage: number,
    options?: { targetIndex?: PendingClipTarget; autoPlay?: boolean; word?: string }
  ) => {
    if (nextPage < 1 || nextPage > totalPages) {
      return;
    }
    setPendingClip({
      word: options?.word ?? selectedWordValue,
      page: nextPage,
      index: options?.targetIndex ?? 0,
      autoPlay: options?.autoPlay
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

  /**
   * 选中指定片段并立即起播。
   *
   * @param index 片段在当前页列表中的下标。
   */
  const playClip = useCallback((index: number) => {
    const clip = clips[index];
    if (!clip) return;
    const lineIndex = findMainSentenceIndex(clip);
    setCurrentClipIndex(index);
    setCurrentLineIndex(lineIndex);
    setForcePlayKey((prev) => prev + 1);
  }, [clips, findMainSentenceIndex]);

  /**
   * 仅选中片段（加载到播放器但不自动出声），用于首次进入页面或用户暂停后切词/切片段。
   *
   * @param index 片段在当前页列表中的下标。
   */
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

  /**
   * 获取全部单词与片段统计，首次加载时静默选中最常出现的有片段单词。
   */
  const fetchWords = useCallback(async () => {
    setLoading(true);
    try {
      const [result, statsResult] = await Promise.all([
        videoLearningApi.getVocabulary(),
        videoLearningApi.getWordClipStats()
      ]);
      if (result.success) {
        const wordData: WordItem[] = Array.isArray(result.data) ? result.data as WordItem[] : [];
        let clipStats: Record<string, { count: number; activeCount: number; lastAddedAt: string }> = {};
        if (statsResult?.success && statsResult.data) {
          clipStats = statsResult.data as Record<string, { count: number; activeCount: number; lastAddedAt: string }>;
        }

        const wordsWithVideoCount = wordData.map((word) => {
          const lowerWord = word.word?.toLowerCase?.() ?? word.word;
          const stat = clipStats[lowerWord];
          return {
            ...word,
            videoCount: stat?.count ?? 0,
            activeVideoCount: stat?.activeCount ?? 0,
            lastClipAddedAt: stat?.lastAddedAt || null
          };
        });

        setWords(wordsWithVideoCount);

        if (!hasInitializedSelectionRef.current) {
          hasInitializedSelectionRef.current = true;
          const defaultWord = sortWordItems(
            wordsWithVideoCount.filter((word) => !word.mastered && (word.activeVideoCount ?? 0) > 0),
            'usage'
          )[0];
          if (defaultWord) {
            setSelectedWord(defaultWord);
          }
        } else if (selectedWordRef.current) {
          const refreshed = wordsWithVideoCount.find((word) => word.id === selectedWordRef.current?.id);
          if (refreshed) {
            setSelectedWord(refreshed);
          }
        }
      } else {
        toast.error(result.error || t('vocabularyStudio.fetchWordsFailed'));
      }
    } catch (error) {
      logger.error('获取单词失败', { error });
      toast.error(t('vocabularyStudio.fetchWordsFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  /**
   * 从本地 Vocabulary Studio 文件夹重建片段索引。
   */
  const recoverVocabularyStudio = useCallback(async (): Promise<void> => {
    await toast.promise(
      (async () => {
        const result = await videoLearningApi.syncFromOss();
        if (!result?.success) {
          throw new Error('sync failed');
        }
        await mutate(searchKey);
        await fetchWords();
      })(),
      {
        loading: t('vocabularyStudio.recover.loading'),
        success: t('vocabularyStudio.recover.success'),
        error: t('vocabularyStudio.recover.error'),
      }
    );
  }, [fetchWords, mutate, searchKey, t]);

  /**
   * 导出单词模板 Excel。
   */
  const exportTemplate = useCallback(async () => {
    try {
      const result = await videoLearningApi.exportVocabularyTemplate();
      if (result.success) {
        const dataUrl = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${result.data}`;
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = t('vocabularyStudio.exportTemplateFileName');
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);

        toast.success(t('vocabularyStudio.exportSuccess'));
      } else {
        toast.error(result.error || t('vocabularyStudio.exportFailed'));
      }
    } catch (error) {
      logger.error('导出模板失败', { error });
      toast.error(t('vocabularyStudio.exportFailed'));
    }
  }, [t]);

  /**
   * 从 Excel 文件导入词表并刷新界面数据。
   *
   * @param filePath 选中的 Excel 文件绝对路径。
   */
  const importWords = useCallback(async (filePath: string) => {
    setLoading(true);
    try {
      if (!filePath) {
        toast.error(t('vocabularyStudio.importFailed'));
        return;
      }

      const result = await videoLearningApi.importVocabulary(filePath);

      if (result.success) {
        await fetchWords();
        await mutate(searchKey);
        toast.success(result.message || t('vocabularyStudio.importSuccess'));
      } else {
        toast.error(result.error || t('vocabularyStudio.importFailed'));
      }
    } catch (error) {
      logger.error('导入单词失败', { error });
      toast.error(t('vocabularyStudio.importFailed'));
    } finally {
      setLoading(false);
    }
  }, [fetchWords, mutate, searchKey, t]);

  /**
   * 顶栏菜单触发文件选择后导入词表。
   */
  const handleImportMenuClick = useCallback(async () => {
    const selectedFiles = await videoLearningApi.selectVocabularyFile();
    const filePath = selectedFiles?.[0];
    if (!filePath) {
      return;
    }
    await importWords(filePath);
  }, [importWords]);

  /**
   * 按需生成当前页片段缩略图。
   */
  const ensureThumbnails = useCallback(async (visibleIndices: number[] = []) => {
    if (!visibleIndices.length) return;

    const clipsToProcess = visibleIndices
      .map((idx) => clips[idx])
      .filter((clip) => clip && !thumbnailUrls[clip.key] && !inFlightThumbsRef.current.has(clip.key));

    if (clipsToProcess.length === 0) return;

    clipsToProcess.forEach((clip) => inFlightThumbsRef.current.add(clip.key));

    try {
      const newThumbnailUrls: Record<string, string> = {};
      const tasks = clipsToProcess.map(async (clip) => {
        try {
          const startTime = clip.clipContent.find((c) => c.isClip)?.start || 0;
          const thumbnailPathOrUrl = await videoLearningApi.getThumbnail(clip.videoPath, startTime);
          // 纯音频片段没有画面，拿不到缩略图属于正常情况，跳过即可。
          if (thumbnailPathOrUrl) {
            newThumbnailUrls[clip.key] = thumbnailPathOrUrl;
          }
        } catch (error) {
          logger.error('Failed to generate thumbnail for clip', { error });
        } finally {
          inFlightThumbsRef.current.delete(clip.key);
        }
      });

      await Promise.all(tasks);

      if (Object.keys(newThumbnailUrls).length > 0) {
        setThumbnailUrls((prev) => ({ ...prev, ...newThumbnailUrls }));
      }
    } catch (error) {
      logger.error('Failed to generate thumbnails', { error });
    }
  }, [clips, thumbnailUrls]);

  useEffect(() => {
    if (!clips.length || !isCurrentQueryLoaded) return;
    const initialIndices = Array.from(
      { length: Math.min(clips.length, PAGE_SIZE) },
      (_, idx) => idx
    );
    const timer = window.setTimeout(() => ensureThumbnails(initialIndices), 0);
    return () => window.clearTimeout(timer);
  }, [clips, isCurrentQueryLoaded, ensureThumbnails]);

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
      const shouldAutoPlay = !!pendingClip.autoPlay;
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
    selectClip
  ]);

  // 初始化加载单词列表
  useEffect(() => {
    const timer = window.setTimeout(() => fetchWords(), 0);
    return () => window.clearTimeout(timer);
  }, [fetchWords]);

  /**
   * 切换到目标单词，并按当前播放意图决定起播或保持暂停。
   *
   * @param word 目标单词。
   */
  const selectWordAndSyncPlayback = useCallback((word: WordItem) => {
    const autoPlay = shouldAutoPlayOnSwitch();
    setSelectedWord(word);
    setPendingClip({ word: word.word, page: 1, index: 0, autoPlay });
    setPage(1);
    setCurrentClipIndex(-1);
    setCurrentLineIndex(-1);
  }, [shouldAutoPlayOnSwitch]);

  /**
   * 侧栏点击单词：点新词切入该词，点当前词按当前意图重播或定位。
   */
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

  /**
   * 切换到“全部片段”视图（取消选中特定单词）。
   */
  const handleClearSelection = useCallback(() => {
    setSelectedWord(null);
    setPendingClip({ word: '', page: 1, index: 0, autoPlay: false });
    setPage(1);
    setCurrentClipIndex(-1);
    setCurrentLineIndex(-1);
  }, []);

  /**
   * 从洗牌袋（Fisher-Yates 无放回随机队列）中抽取下一个单词。
   *
   * 行为说明：
   * - 一轮内每个有片段的单词至多出现一次，刷完一轮才重新洗牌；
   * - 跨轮衔接时避免新队列首项与刚看过的当前词撞车。
   *
   * @param pool 有视频片段的单词候选池。
   * @param currentWordId 当前正在看的单词 ID。
   * @returns 抽中的下一个单词。
   */
  const pickNextWanderWord = useCallback((pool: WordItem[], currentWordId?: number): WordItem | null => {
    if (pool.length === 0) return null;
    const poolMap = new Map(pool.map((word) => [word.id, word]));

    while (wanderBagRef.current.length > 0) {
      const candidateId = wanderBagRef.current.pop()!;
      const candidate = poolMap.get(candidateId);
      if (candidate && (pool.length === 1 || candidate.id !== currentWordId)) {
        return candidate;
      }
    }

    const ids = pool.map((word) => word.id);
    for (let i = ids.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    if (ids.length > 1 && ids[ids.length - 1] === currentWordId) {
      const swapIdx = Math.floor(Math.random() * (ids.length - 1));
      [ids[ids.length - 1], ids[swapIdx]] = [ids[swapIdx], ids[ids.length - 1]];
    }

    wanderBagRef.current = ids;
    const nextId = wanderBagRef.current.pop();
    return nextId !== undefined ? (poolMap.get(nextId) ?? null) : null;
  }, []);

  /**
   * 跳转到目标单词名下随机一页随机一条片段，保持当前播放/暂停状态。
   *
   * @param targetWord 目标单词。
   */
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

  /**
   * “随便逛逛”：通过洗牌袋随机抽取一个未掌握单词，并随机跳转其名下的一条例句片段。
   */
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

  /**
   * 在“全部片段”模式下点击片段关联词标签时，切入对应单词学习视图。
   */
  const handleSelectVocabularyWord = useCallback((wordText: string) => {
    const target = wordText.toLowerCase().trim();
    const matched = words.find((word) => word.word.toLowerCase().trim() === target);
    if (matched) {
      selectWordAndSyncPlayback(matched);
    }
  }, [words, selectWordAndSyncPlayback]);

  /**
   * 编辑弹窗保存成功后刷新列表，并在编辑了选中词时同步选中态。
   *
   * @param newWord 保存后的单词（后端已小写化）。
   */
  const handleWordSaved = useCallback(async (newWord: string) => {
    const editedId = editingWord?.id;
    setSelectedWord((prev) => (prev && editedId != null && prev.id === editedId ? { ...prev, word: newWord } : prev));
    setEditingWord(null);
    await fetchWords();
    await mutate(searchKey);
  }, [editingWord, fetchWords, mutate, searchKey]);

  /**
   * 单词删除成功后刷新列表，并清除指向被删单词的选中态。
   *
   * @param deleted 被删除的单词。
   */
  const handleWordDeleted = useCallback(async (deleted: WordItem) => {
    setSelectedWord((prev) => (prev && prev.id === deleted.id ? null : prev));
    await fetchWords();
    await mutate(searchKey);
  }, [fetchWords, mutate, searchKey]);

  /**
   * 切换单词“已掌握”状态，并同步生词高亮与当前学习焦点。
   *
   * 行为说明：
   * - 同步更新前端生词高亮词表（标为已掌握后立即移除生词下划线，恢复学习后立即恢复）；
   * - 在“学习中”视图下将当前单词标为已掌握时，自动抽取下一个未掌握的有片段单词并随机播放一例。
   *
   * @param word 目标单词。
   * @param nextMastered 目标掌握状态。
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

      const updatedWords = words.map((item) =>
        item.id === word.id ? { ...item, mastered: nextMastered } : item
      );
      setWords(updatedWords);

      if (nextMastered && statusFilter === 'learning' && selectedWord?.id === word.id) {
        const remainingPool = sortWordItems(
          updatedWords.filter((item) => !item.mastered && (item.activeVideoCount ?? 0) > 0),
          sortMode
        );
        const nextWord = pickNextWanderWord(remainingPool, word.id);
        if (nextWord) {
          jumpToWordRandomClip(nextWord);
        } else {
          handleClearSelection();
        }
      } else if (selectedWord?.id === word.id) {
        setSelectedWord({ ...word, mastered: nextMastered });
      }

      void mutate(searchKey);
    } catch {
      toast.error(t('vocabularyStudio.masteredToggleFailed'));
    } finally {
      setTogglingMastered(false);
    }
  }, [
    togglingMastered,
    words,
    statusFilter,
    selectedWord,
    sortMode,
    pickNextWanderWord,
    jumpToWordRandomClip,
    handleClearSelection,
    mutate,
    searchKey,
    t,
  ]);

  /**
   * 切换片段“不喜欢”状态，使不喜欢片段沉底淡化且不参与随机漫游推荐。
   *
   * @param clip 目标学习片段。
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
    mutate,
    searchKey,
    fetchWords,
    t,
  ]);

  /**
   * 来源视频弹窗完成批量删除或队列变更后刷新词表与当前片段列表。
   */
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
    await Promise.all([mutate(searchKey), fetchWords()]);
  }, [currentClip?.videoName, selectedWordValue, mutate, searchKey, fetchWords]);

  /**
   * 删除片段并修正页面状态。
   *
   * @param index 被删除片段在当前页列表中的下标。
   */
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

      await mutate(searchKey, (current: LearningClipQueryResult | undefined) => {
        if (!current) return undefined;
        return {
          ...current,
          data: {
            ...current.data,
            items: current.data.items.filter((item) => item.key !== clip.key),
            total: Math.max(0, current.data.total - 1)
          }
        };
      }, { revalidate: true, rollbackOnError: false });

      const newTotalPages = Math.max(1, Math.ceil(Math.max(0, totalClips - 1) / PAGE_SIZE));
      if (page > newTotalPages) {
        setPage(newTotalPages);
      }
      await fetchWords();
    } catch (error) {
      logger.error('删除片段失败', { error });
      toast.error(t('vocabularyStudio.clipDeleteFailed'));
    } finally {
      setDeletingClipKey(null);
    }
  }, [clips, currentClipIndex, deletingClipKey, fetchWords, mutate, page, searchKey, t, totalClips]);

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
              onSortModeChange={setSortMode}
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
