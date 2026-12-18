import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { sortWordItems, type WordItem } from '@/fronted/features/video-learning/components/WordSidebar';
import { videoLearningApi } from '@/fronted/features/video-learning/videoLearningApi';
import { getRendererLogger } from '@/fronted/log/simple-logger';

const logger = getRendererLogger('VideoLearning');

/**
 * 词表与片段统计加载、导入导出、以及词条状态同步 Hook 参数。
 */
export interface UseVocabularyWordsParams {
    selectedWord: WordItem | null;
    setSelectedWord: React.Dispatch<React.SetStateAction<WordItem | null>>;
    invalidateAllClipSearches: () => Promise<void>;
}

/**
 * 管理词汇工坊侧栏词表加载、首次默认选中、Excel 导入导出与列表本地同步。
 *
 * @param params 选中词状态与片段缓存失效回调。
 */
export function useVocabularyWords({
    selectedWord,
    setSelectedWord,
    invalidateAllClipSearches,
}: UseVocabularyWordsParams) {
    const { t } = useTranslation('pages');
    const [words, setWords] = useState<WordItem[]>([]);
    const [loading, setLoading] = useState(true);
    // 首次选词结束后，导入或刷新词表无需中断当前片段查询。
    const [initialSelectionPending, setInitialSelectionPending] = useState(true);

    const hasInitializedSelectionRef = useRef(false);
    const selectedWordRef = useRef<WordItem | null>(selectedWord);

    useEffect(() => {
        selectedWordRef.current = selectedWord;
    }, [selectedWord]);

    /**
     * 获取全部单词与片段统计，首次加载时静默选中最常出现的有片段单词。
     */
    const fetchWords = useCallback(async () => {
        setLoading(true);
        try {
            const [result, statsResult] = await Promise.all([
                videoLearningApi.getVocabulary(),
                videoLearningApi.getWordClipStats(),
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
                        lastClipAddedAt: stat?.lastAddedAt || null,
                    };
                });

                setWords(wordsWithVideoCount);

                if (!hasInitializedSelectionRef.current) {
                    hasInitializedSelectionRef.current = true;
                    const defaultWord = sortWordItems(
                        wordsWithVideoCount.filter((word) => !word.mastered && (word.activeVideoCount ?? 0) > 0),
                        'usage',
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
            setInitialSelectionPending(false);
            setLoading(false);
        }
    }, [setSelectedWord, t]);

    useEffect(() => {
        let cancelled = false;
        void Promise.resolve().then(() => {
            if (!cancelled) {
                void fetchWords();
            }
        });
        return () => {
            cancelled = true;
        };
    }, [fetchWords]);

    /**
     * 从本地 Vocabulary Studio 文件夹重建片段索引并刷新全部缓存。
     */
    const recoverVocabularyStudio = useCallback(async (): Promise<void> => {
        await toast.promise(
            (async () => {
                const result = await videoLearningApi.syncFromOss();
                if (!result?.success) {
                    throw new Error('sync failed');
                }
                await Promise.all([invalidateAllClipSearches(), fetchWords()]);
            })(),
            {
                loading: t('vocabularyStudio.recover.loading'),
                success: t('vocabularyStudio.recover.success'),
                error: t('vocabularyStudio.recover.error'),
            },
        );
    }, [fetchWords, invalidateAllClipSearches, t]);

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
     * 顶栏菜单触发文件选择后导入词表。
     */
    const handleImportMenuClick = useCallback(async () => {
        const selectedFiles = await videoLearningApi.selectVocabularyFile();
        const filePath = selectedFiles?.[0];
        if (!filePath) {
            return;
        }
        setLoading(true);
        try {
            const result = await videoLearningApi.importVocabulary(filePath);
            if (result.success) {
                await Promise.all([fetchWords(), invalidateAllClipSearches()]);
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
    }, [fetchWords, invalidateAllClipSearches, t]);

    return {
        words,
        setWords,
        loading,
        initialSelectionPending,
        fetchWords,
        recoverVocabularyStudio,
        exportTemplate,
        handleImportMenuClick,
    };
}
