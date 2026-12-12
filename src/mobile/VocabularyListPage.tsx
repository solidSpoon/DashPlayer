import React from 'react';
import { useNavigate } from 'react-router-dom';
import {
    BookOpen,
    CheckCircle2,
    Loader2,
    Menu,
    Play,
    RefreshCw,
    Search,
    Undo2,
    X,
} from 'lucide-react';
import type { MobileVocabularyWordItem } from '@/common/contracts/mobile-web';
import { mobileApi } from './api';
import DictionaryBar from './DictionaryBar';
import { t } from './lib';
import MobileDrawer from './MobileDrawer';
import type { DictionaryState } from './useWatchPlayer';

type VocabTab = 'learning' | 'mastered';

/** 词汇表撤销提示条状态。 */
interface VocabToastState {
    /** 提示文案。 */
    message: string;
    /** 可撤销的单词。 */
    undoWord?: string;
    /** 撤销后应恢复的目标掌握状态。 */
    revertMastered?: boolean;
}

/**
 * 手机网页版词汇表页，布局与交互对齐 Android 端 `VocabularyListScreen`：
 * - 支持「学习中 / 已掌握」两栏分段切换与实时计数；
 * - 学习中按片段数降序、已掌握按最近更新时间倒序，支持中英文搜索与「仅有片段」筛选；
 * - 宽屏/横屏下自适应多列卡片网格；
 * - 有片段词卡点击直达词汇漫游，无片段词卡点击弹出词典释义；
 * - 学习中标记「已熟悉」支持二次点击确认，状态变更附带可撤销提示条。
 */
const VocabularyListPage = () => {
    const navigate = useNavigate();
    const [drawerOpen, setDrawerOpen] = React.useState(false);
    const [words, setWords] = React.useState<MobileVocabularyWordItem[]>([]);
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState<string | null>(null);
    const [activeTab, setActiveTab] = React.useState<VocabTab>('learning');
    const [query, setQuery] = React.useState('');
    const [onlyWithClips, setOnlyWithClips] = React.useState(false);
    const [confirmMasteredWord, setConfirmMasteredWord] = React.useState<string | null>(null);
    const [submittingWord, setSubmittingWord] = React.useState<string | null>(null);
    const [toast, setToast] = React.useState<VocabToastState | null>(null);
    const [dict, setDict] = React.useState<DictionaryState | null>(null);

    const confirmTimerRef = React.useRef<number | null>(null);
    const toastTimerRef = React.useRef<number | null>(null);
    const dictRef = React.useRef<HTMLDivElement>(null);
    const dictSeqRef = React.useRef(0);

    const showToast = React.useCallback((next: VocabToastState) => {
        setToast(next);
        if (toastTimerRef.current !== null) {
            window.clearTimeout(toastTimerRef.current);
        }
        toastTimerRef.current = window.setTimeout(() => {
            setToast(null);
            toastTimerRef.current = null;
        }, 4200);
    }, []);

    const loadWords = React.useCallback(async (): Promise<void> => {
        setLoading(true);
        setError(null);
        try {
            const list = await mobileApi.listAllWords();
            setWords(list);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('无法加载词汇表', 'Failed to load vocabulary'));
        } finally {
            setLoading(false);
        }
    }, []);

    React.useEffect(() => {
        document.title = `${t('词汇表', 'Vocabulary')} · DashPlayer`;
        let cancelled = false;
        mobileApi.listAllWords()
            .then((list) => {
                if (!cancelled) {
                    setWords(list);
                    setError(null);
                    setLoading(false);
                }
            })
            .catch((err: unknown) => {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : t('无法加载词汇表', 'Failed to load vocabulary'));
                    setLoading(false);
                }
            });
        return () => {
            cancelled = true;
        };
    }, []);

    React.useEffect(() => {
        return () => {
            if (confirmTimerRef.current !== null) {
                window.clearTimeout(confirmTimerRef.current);
            }
            if (toastTimerRef.current !== null) {
                window.clearTimeout(toastTimerRef.current);
            }
        };
    }, []);

    // 点击查词卡片外部收起查词面板
    React.useEffect(() => {
        if (!dict) {
            return;
        }
        const handlePointerDown = (event: PointerEvent): void => {
            const target = event.target as HTMLElement | null;
            if (!target || dictRef.current?.contains(target)) {
                return;
            }
            setDict(null);
        };
        document.addEventListener('pointerdown', handlePointerDown);
        return () => document.removeEventListener('pointerdown', handlePointerDown);
    }, [dict]);

    const learningCount = React.useMemo(() => words.filter((w) => !w.mastered).length, [words]);
    const masteredCount = React.useMemo(() => words.filter((w) => w.mastered).length, [words]);

    const visibleWords = React.useMemo(() => {
        const keyword = query.trim().toLowerCase();
        const filtered = words.filter((item) => {
            const tabMatches = activeTab === 'learning' ? !item.mastered : item.mastered;
            if (!tabMatches) {
                return false;
            }
            if (activeTab === 'learning' && onlyWithClips && item.clipCount <= 0) {
                return false;
            }
            if (keyword && !item.word.toLowerCase().includes(keyword) && !item.translate.toLowerCase().includes(keyword)) {
                return false;
            }
            return true;
        });

        return [...filtered].sort((a, b) => {
            if (activeTab === 'learning') {
                if (b.clipCount !== a.clipCount) {
                    return b.clipCount - a.clipCount;
                }
                return a.word.toLowerCase().localeCompare(b.word.toLowerCase());
            }
            if (b.updatedAt !== a.updatedAt) {
                return b.updatedAt.localeCompare(a.updatedAt);
            }
            return a.word.toLowerCase().localeCompare(b.word.toLowerCase());
        });
    }, [activeTab, onlyWithClips, query, words]);

    const openDictionary = (word: string): void => {
        const clean = word.trim();
        if (!clean) {
            return;
        }
        const seq = dictSeqRef.current + 1;
        dictSeqRef.current = seq;
        setDict({ word: clean, loading: true, data: null, error: null });
        void mobileApi.lookupWord(clean)
            .then((data) => {
                if (dictSeqRef.current === seq) {
                    setDict({ word: clean, loading: false, data, error: null });
                }
            })
            .catch((err: unknown) => {
                if (dictSeqRef.current === seq) {
                    setDict({
                        word: clean,
                        loading: false,
                        data: null,
                        error: err instanceof Error ? err.message : t('查词失败', 'Lookup failed'),
                    });
                }
            });
    };

    const submitWordMastered = async (targetWord: string, nextMastered: boolean): Promise<void> => {
        if (submittingWord) {
            return;
        }
        setSubmittingWord(targetWord);
        try {
            const updated = await mobileApi.setWordMastered(targetWord, nextMastered);
            setWords((prev) => prev.map((w) => (
                w.word.toLowerCase() === targetWord.toLowerCase()
                    ? { ...w, mastered: updated.mastered }
                    : w
            )));
            showToast({
                message: nextMastered
                    ? t(`已将「${targetWord}」移入已掌握`, `Moved "${targetWord}" to mastered`)
                    : t(`已将「${targetWord}」恢复到学习中`, `Restored "${targetWord}" to learning`),
                undoWord: targetWord,
                revertMastered: !nextMastered,
            });
        } catch (err: unknown) {
            showToast({ message: err instanceof Error ? err.message : t('更新状态失败', 'Failed to update') });
        } finally {
            setSubmittingWord(null);
        }
    };

    const handleUndo = async (targetWord: string, revertMastered: boolean): Promise<void> => {
        setToast(null);
        try {
            const reverted = await mobileApi.setWordMastered(targetWord, revertMastered);
            setWords((prev) => prev.map((w) => (
                w.word.toLowerCase() === targetWord.toLowerCase()
                    ? { ...w, mastered: reverted.mastered }
                    : w
            )));
        } catch (err: unknown) {
            showToast({ message: err instanceof Error ? err.message : t('撤销失败', 'Undo failed') });
        }
    };

    const handleMasteredClick = (item: MobileVocabularyWordItem): void => {
        if (submittingWord) {
            return;
        }
        if (item.mastered) {
            void submitWordMastered(item.word, false);
            return;
        }
        if (confirmMasteredWord?.toLowerCase() !== item.word.toLowerCase()) {
            setConfirmMasteredWord(item.word);
            if (confirmTimerRef.current !== null) {
                window.clearTimeout(confirmTimerRef.current);
            }
            confirmTimerRef.current = window.setTimeout(() => {
                setConfirmMasteredWord(null);
                confirmTimerRef.current = null;
            }, 3000);
        } else {
            if (confirmTimerRef.current !== null) {
                window.clearTimeout(confirmTimerRef.current);
                confirmTimerRef.current = null;
            }
            setConfirmMasteredWord(null);
            void submitWordMastered(item.word, true);
        }
    };

    return (
        <div className="view vocab-view">
            <header className="wander-topbar">
                <div className="wander-topbar-left">
                    <button
                        type="button"
                        className="dl-icon-btn"
                        aria-label={t('打开菜单', 'Open menu')}
                        onClick={() => setDrawerOpen(true)}
                    >
                        <Menu size={21} />
                    </button>
                    <h1 className="wander-page-title">{t('词汇表', 'Vocabulary')}</h1>
                </div>

                <button
                    type="button"
                    className="dl-icon-btn"
                    aria-label={t('刷新词表', 'Refresh vocabulary')}
                    onClick={() => void loadWords()}
                >
                    <RefreshCw size={18} />
                </button>
            </header>

            {error && <div className="dl-error-bar">{error}</div>}

            <div className="vocab-toolbar">
                <div className="vocab-tabs" role="tablist">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'learning'}
                        className={`vocab-tab${activeTab === 'learning' ? ' active' : ''}`}
                        onClick={() => {
                            setActiveTab('learning');
                            setConfirmMasteredWord(null);
                        }}
                    >
                        <span>{t('学习中', 'Learning')}</span>
                        <span className="vocab-tab-count">{learningCount}</span>
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'mastered'}
                        className={`vocab-tab${activeTab === 'mastered' ? ' active' : ''}`}
                        onClick={() => {
                            setActiveTab('mastered');
                            setConfirmMasteredWord(null);
                        }}
                    >
                        <span>{t('已掌握', 'Mastered')}</span>
                        <span className="vocab-tab-count">{masteredCount}</span>
                    </button>
                </div>

                <div className="vocab-filter-row">
                    <div className="vocab-search">
                        <Search size={16} className="vocab-search-icon" aria-hidden />
                        <input
                            type="search"
                            className="vocab-search-input"
                            placeholder={t('搜索单词或释义', 'Search word or meaning')}
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                        />
                        {query && (
                            <button
                                type="button"
                                className="vocab-search-clear"
                                aria-label={t('清除搜索', 'Clear search')}
                                onClick={() => setQuery('')}
                            >
                                <X size={15} />
                            </button>
                        )}
                    </div>

                    {activeTab === 'learning' && (
                        <button
                            type="button"
                            className={`vocab-filter-pill${onlyWithClips ? ' active' : ''}`}
                            onClick={() => setOnlyWithClips((prev) => !prev)}
                        >
                            {t('仅有片段', 'With clips')}
                        </button>
                    )}
                </div>
            </div>

            {loading && words.length === 0 ? (
                <div className="state">
                    <Loader2 size={24} className="dl-spin" />
                </div>
            ) : visibleWords.length === 0 ? (
                <div className="state">
                    <div className="state-title">
                        {query.trim()
                            ? t('没有匹配的单词', 'No matching words')
                            : activeTab === 'learning'
                                ? t('暂无学习中的生词', 'No learning words')
                                : t('还没有已掌握的单词', 'No mastered words')}
                    </div>
                </div>
            ) : (
                <div className="vocab-scroll">
                    <div className="vocab-grid">
                        {visibleWords.map((item) => {
                            const isConfirming = !item.mastered && confirmMasteredWord?.toLowerCase() === item.word.toLowerCase();
                            const isSubmitting = submittingWord?.toLowerCase() === item.word.toLowerCase();
                            return (
                                <div key={item.word} className="vocab-card">
                                    <button
                                        type="button"
                                        className="vocab-row-main"
                                        onClick={() => {
                                            if (item.clipCount > 0) {
                                                navigate(`/wander/${encodeURIComponent(item.word)}`);
                                            } else {
                                                openDictionary(item.word);
                                            }
                                        }}
                                    >
                                        <div className="vocab-row-top">
                                            <span className={`vocab-word${item.mastered ? ' mastered' : ''}`}>{item.word}</span>
                                            {item.clipCount > 0 ? (
                                                <span className="vocab-clip-badge">
                                                    <Play size={10} fill="currentColor" aria-hidden />
                                                    <span>{`${item.clipCount} ${t('片段', 'clips')}`}</span>
                                                </span>
                                            ) : (
                                                <span className="vocab-dict-badge">
                                                    <BookOpen size={11} aria-hidden />
                                                    <span>{t('查词', 'Dict')}</span>
                                                </span>
                                            )}
                                        </div>
                                        {item.translate && <div className="vocab-trans">{item.translate}</div>}
                                    </button>

                                    <button
                                        type="button"
                                        className={`vocab-action-pill${isConfirming ? ' confirm' : ''}${item.mastered ? ' restore' : ''}`}
                                        disabled={isSubmitting}
                                        onClick={() => handleMasteredClick(item)}
                                    >
                                        {isSubmitting ? (
                                            <Loader2 size={14} className="dl-spin" aria-hidden />
                                        ) : item.mastered ? (
                                            <Undo2 size={14} aria-hidden />
                                        ) : (
                                            <CheckCircle2 size={14} aria-hidden />
                                        )}
                                        <span>
                                            {item.mastered
                                                ? t('恢复', 'Restore')
                                                : isConfirming
                                                    ? t('确认', 'Confirm')
                                                    : t('已熟悉', 'Mastered')}
                                        </span>
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {toast && (
                <div className="mobile-snackbar" role="status">
                    <span>{toast.message}</span>
                    {toast.undoWord && toast.revertMastered !== undefined && (
                        <button
                            type="button"
                            className="mobile-snackbar-action"
                            onClick={() => void handleUndo(toast.undoWord!, toast.revertMastered!)}
                        >
                            {t('撤销', 'Undo')}
                        </button>
                    )}
                </div>
            )}

            <DictionaryBar ref={dictRef} dict={dict} />
            <MobileDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
        </div>
    );
};

export default VocabularyListPage;
