import { Bookmark, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import Playable from '@/fronted/components/shared/common/Playable';
import { cn } from '@/fronted/lib/utils';
import { formatPhonetic } from '@/fronted/lib/phonetic';
import useSetting from '@/fronted/features/settings/settingsStore';
import { useDictionaryCard } from '../../dictionaryStore';
import { useTransLineTheme } from './translatable-theme';
import type { WordSubParam } from './word-pop';

/** 增量显示释义和讲解，刷新时以新预览为先，收藏始终使用已完成的词条。 */
const OpenAIWordPop = ({
    sentence, token, enabled, onFavorite, isFavorited, isFavoriting,
}: Omit<WordSubParam, 'referenceElement'> & { enabled: boolean }) => {
    const { t } = useTranslation('common');
    const { pop } = useTransLineTheme();
    const { card, progress, busy, error, refresh } = useDictionaryCard(sentence, token, enabled);
    const save = useSetting(s => s.setSetting);
    const entry = progress?.entry ?? card?.entry;
    const context = progress?.context ?? card?.context;
    const phonetic = formatPhonetic(entry?.phonetic);
    const canGenerate = !!card?.provider;
    const favoriteLabel = t(isFavorited ? 'unfavoriteWord' : 'favoriteWord');
    const action = 'inline-flex size-7 items-center justify-center rounded-md text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground disabled:opacity-50';
    const headword = card?.context?.lemma ?? card?.entry?.word ?? token.lemma;
    const phrase = context?.expression?.toLowerCase() === headword.toLowerCase() ? null : context?.expression;
    const meaning = context?.meaning;
    const quote = context?.sentence;
    const marker = `【${token.text}】`;
    const [before, after] = quote
        ? quote.split(marker)
        : [sentence.text.slice(0, token.start), sentence.text.slice(token.start + token.length)];
    return (
        <div className={cn(pop.dictionaryContainer, 'text-sm leading-normal font-normal tracking-normal whitespace-normal break-words')}>
            <header className="flex shrink-0 items-center justify-between gap-2 px-5 pt-3 pb-2">
                <div className="flex min-w-0 items-baseline gap-2">
                    <span title={headword} className="min-w-0 truncate select-text text-xl font-semibold tracking-tight"><Playable>{headword}</Playable></span>
                    {phonetic && <span title={phonetic} className="max-w-[45%] truncate select-text text-[13px] text-muted-foreground">{phonetic}</span>}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    <button type="button" aria-label={favoriteLabel} title={favoriteLabel} aria-pressed={isFavorited}
                        disabled={isFavoriting || (busy && (enabled || (!card?.entry && !isFavorited)))}
                        onClick={() => onFavorite(card?.entry ?? null)}
                        className={cn(action, isFavorited && 'text-emerald-700 dark:text-emerald-400')}>
                        <Bookmark size={17} strokeWidth={1.7} fill={isFavorited ? 'currentColor' : 'none'} />
                    </button>
                    {(canGenerate || error) && <button type="button" className={action} disabled={busy}
                        onClick={refresh} title={t('forceRefresh')} aria-label={t('forceRefresh')}>
                        <RefreshCw size={15} strokeWidth={1.7} />
                    </button>}
                </div>
            </header>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain scrollbar-thin select-text px-5 pb-4">
                <div className="space-y-1">
                    {entry?.definitions.length ? entry.definitions.map((def, i) => (
                        <div key={i} className="flex items-baseline gap-2">
                            {def.partOfSpeech && <i className="min-w-6 shrink-0 text-[13px] text-muted-foreground">{def.partOfSpeech}</i>}
                            <span className="min-w-0">{def.meaning}</span>
                        </div>
                    )) : !error && <p className="text-muted-foreground">{t(busy ? 'wordLoading' : 'wordNeedModel')}</p>}
                </div>
                <div className="space-y-3 pt-1" aria-busy={enabled && busy}>
                    {(meaning || phrase) && (
                        <p className="flex flex-wrap items-baseline gap-x-2 text-[15px] leading-6">
                            <strong className="font-semibold text-emerald-700 dark:text-emerald-300">{phrase || token.text}</strong>
                            <span className="font-medium">{meaning}</span>
                        </p>
                    )}
                    {context?.explanation && <p className="leading-relaxed">{context.explanation}</p>}
                    {canGenerate && enabled && busy && !context && (
                        <p role="status" className="text-[13px] text-muted-foreground">{t('wordContextLoading')}</p>
                    )}
                    <div className="space-y-1">
                        <p>{before}<mark className="rounded-sm bg-primary/35 px-0.5 font-semibold text-inherit dark:bg-primary/25">{token.text}</mark>{after}</p>
                        {context?.translation && <p className="text-muted-foreground">{context.translation}</p>}
                    </div>
                </div>
                {card && !canGenerate && entry && !error && (
                    <p className="text-[13px] text-muted-foreground">{t('wordContextSetup')}</p>
                )}
                {canGenerate && !enabled && <>
                    <p className="text-[13px] leading-relaxed text-muted-foreground">{t(card.provider === 'local' ? 'wordConsentLocal' : 'wordConsentCloud')}</p>
                    <button type="button" className="text-sm font-medium text-emerald-800 hover:underline underline-offset-4 dark:text-emerald-300"
                        onClick={() => void save('player.dictionaryContext', 'true').catch(e => toast.error(String(e)))}>
                        {t('wordEnable')}
                    </button>
                </>}
                {error && <p role="alert" className="text-sm text-destructive">{t('wordError')}</p>}
            </div>
        </div>
    );
};

export default OpenAIWordPop;
