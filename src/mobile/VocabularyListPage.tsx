import React from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Circle, Loader2, Menu, PlayCircle, Search } from 'lucide-react';
import type { MobileVocabularyWordItem } from '@/common/contracts/mobile-web';
import { mobileApi } from './api';
import { t } from './lib';
import MobileDrawer from './MobileDrawer';

type VocabFilter = 'all' | 'learning' | 'mastered';

/**
 * 手机网页版词汇表页，布局与交互对齐 Android 端 `VocabularyListScreen`。
 */
const VocabularyListPage = () => {
    const navigate = useNavigate();
    const [drawerOpen, setDrawerOpen] = React.useState(false);
    const [words, setWords] = React.useState<MobileVocabularyWordItem[]>([]);
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState<string | null>(null);
    const [query, setQuery] = React.useState('');
    const [filter, setFilter] = React.useState<VocabFilter>('all');
    const [togglingWord, setTogglingWord] = React.useState<string | null>(null);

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
                    setError(err instanceof Error ? err.message : String(err));
                    setLoading(false);
                }
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const masteredCount = React.useMemo(
        () => words.filter((w) => w.mastered).length,
        [words],
    );

    const filteredWords = React.useMemo(() => {
        const keyword = query.trim().toLowerCase();
        return words.filter((item) => {
            if (filter === 'learning' && item.mastered) {
                return false;
            }
            if (filter === 'mastered' && !item.mastered) {
                return false;
            }
            if (keyword && !item.word.toLowerCase().includes(keyword) && !item.translate.toLowerCase().includes(keyword)) {
                return false;
            }
            return true;
        });
    }, [filter, query, words]);

    const handleToggleMastered = async (item: MobileVocabularyWordItem): Promise<void> => {
        if (togglingWord) {
            return;
        }
        setTogglingWord(item.word);
        try {
            const result = await mobileApi.setWordMastered(item.word, !item.mastered);
            setWords((prev) => prev.map((w) => (w.word === result.word ? { ...w, mastered: result.mastered } : w)));
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setTogglingWord(null);
        }
    };

    return (
        <div className="view dl-view">
            <header className="dl-head">
                <button
                    type="button"
                    className="dl-icon-btn"
                    aria-label={t('打开菜单', 'Open menu')}
                    onClick={() => setDrawerOpen(true)}
                >
                    <Menu size={21} />
                </button>
                <div className="dl-head-text">
                    <div className="dl-head-title">{t('词汇表', 'Vocabulary')}</div>
                    <div className="dl-head-sub">
                        {t(`共 ${words.length} 词 · 已掌握 ${masteredCount} 词`, `${words.length} words · ${masteredCount} mastered`)}
                    </div>
                </div>
            </header>

            {error && <div className="dl-error-bar">{error}</div>}

            <div className="vocab-toolbar">
                <div className="vocab-search">
                    <Search size={16} className="vocab-search-icon" aria-hidden />
                    <input
                        type="search"
                        className="vocab-search-input"
                        placeholder={t('搜索单词或释义', 'Search word or meaning')}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                    />
                </div>
                <div className="vocab-filters">
                    {([
                        ['all', t('全部', 'All')],
                        ['learning', t('学习中', 'Learning')],
                        ['mastered', t('已掌握', 'Mastered')],
                    ] as const).map(([key, label]) => (
                        <button
                            key={key}
                            type="button"
                            className={`vocab-filter-pill${filter === key ? ' active' : ''}`}
                            onClick={() => setFilter(key)}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            </div>

            {loading ? (
                <div className="state">
                    <Loader2 size={24} className="dl-spin" />
                </div>
            ) : filteredWords.length === 0 ? (
                <div className="state">
                    <div className="state-title">{t('没有匹配的单词', 'No matching words')}</div>
                </div>
            ) : (
                <div className="dl-scroll">
                    {filteredWords.map((item) => (
                        <div key={item.word} className="vocab-row">
                            <button
                                type="button"
                                className="vocab-row-main"
                                disabled={item.clipCount <= 0}
                                onClick={() => {
                                    if (item.clipCount > 0) {
                                        navigate(`/wander/${encodeURIComponent(item.word)}`);
                                    }
                                }}
                            >
                                <div className="vocab-row-top">
                                    <span className={`vocab-word${item.mastered ? ' mastered' : ''}`}>{item.word}</span>
                                    {item.clipCount > 0 && (
                                        <span className="vocab-clip-badge">
                                            <PlayCircle size={12} aria-hidden />
                                            <span>{item.clipCount}</span>
                                        </span>
                                    )}
                                </div>
                                {item.translate && <div className="vocab-trans">{item.translate}</div>}
                            </button>
                            <button
                                type="button"
                                className={`vocab-master-btn${item.mastered ? ' on' : ''}`}
                                disabled={togglingWord === item.word}
                                aria-label={item.mastered ? t('取消已掌握', 'Mark learning') : t('标记已掌握', 'Mark mastered')}
                                onClick={() => void handleToggleMastered(item)}
                            >
                                {item.mastered ? <CheckCircle2 size={20} /> : <Circle size={20} />}
                            </button>
                        </div>
                    ))}
                </div>
            )}

            <MobileDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
        </div>
    );
};

export default VocabularyListPage;
