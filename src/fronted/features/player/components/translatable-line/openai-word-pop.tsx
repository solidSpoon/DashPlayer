import { Bookmark, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Skeleton } from '@/fronted/components/ui/skeleton';
import Playable from '@/fronted/components/shared/common/Playable';
import { cn } from '@/fronted/lib/utils';
import { formatPhonetic } from '@/fronted/lib/phonetic';
import useSetting from '@/fronted/features/settings/settingsStore';
import { useDictionaryCard } from '../../dictionaryStore';
import { useTransLineTheme } from './translatable-theme';
import type { WordSubParam } from './word-pop';

/** 只为尚未返回的段落留出行高，整段同步淡入淡出，读屏保留加载提示。 */
const DefinitionSkeleton = ({ label, context = false }: { label: string; context?: boolean }) => (
    <div role="status" className="motion-safe:animate-pulse">
        <span className="sr-only">{label}</span>
        {context ? (
            <div className="flex h-11 flex-col justify-around">
                <Skeleton aria-hidden="true" className="h-2 w-[88%] animate-none rounded-full bg-foreground/[0.08]" />
                <Skeleton aria-hidden="true" className="h-2 w-[55%] animate-none rounded-full bg-foreground/[0.08]" />
            </div>
        ) : (
            <div className="flex h-5 items-center gap-2">
                <Skeleton aria-hidden="true" className="h-2 w-6 animate-none rounded-full bg-foreground/[0.08]" />
                <Skeleton aria-hidden="true" className="h-2 w-2/5 animate-none rounded-full bg-foreground/[0.08]" />
            </div>
        )}
    </div>
);

/** 原句与译文齐备后展示引用，保留高亮并只朗读英文原句。 */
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
    const loadingContext = canGenerate && enabled && busy && !error;
    const favoriteLabel = t(isFavorited ? 'unfavoriteWord' : 'favoriteWord');
    const action = 'inline-flex size-7 items-center justify-center rounded-md text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground disabled:opacity-50';
    const headword = card?.context?.lemma ?? card?.entry?.word ?? token.lemma;
    const phrase = context?.expression?.toLowerCase() === headword.toLowerCase() ? null : context?.expression;
    const meaning = context?.meaning;
    const quote = context?.translation && context.sentence?.split(`【${token.text}】`);
    return (
        <div className={cn(pop.dictionaryContainer, 'text-sm leading-normal font-normal tracking-normal whitespace-normal break-words')}>
            <header className="flex shrink-0 items-center justify-between gap-2 px-5 pt-3 pb-2">
                <div className="flex min-w-0 flex-1 items-baseline gap-2">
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
                    )) : !error && (busy
                        ? <DefinitionSkeleton label={t('wordLoading')} />
                        : <p className="text-muted-foreground">{t('wordNeedModel')}</p>)}
                </div>
                {(context || loadingContext) && <div className="space-y-3 pt-1" aria-busy={loadingContext}>
                    {(meaning || phrase) && (
                        <p className="flex flex-wrap items-baseline gap-x-2 text-[15px] leading-6">
                            <strong className="font-semibold text-emerald-700 dark:text-emerald-300">{phrase || token.text}</strong>
                            <span className="font-medium">{meaning}</span>
                        </p>
                    )}
                    {context?.explanation
                        ? <p className="leading-relaxed">{context.explanation}</p>
                        : loadingContext && <DefinitionSkeleton context label={t('wordContextLoading')} />}
                    {quote && quote.length === 2 && (
                        <div className="space-y-1">
                            <p>
                                <Playable
                                    label={t('speakSentence')}
                                    display={<>{quote[0]}<mark className="rounded-sm bg-primary/35 px-0.5 font-semibold text-inherit dark:bg-primary/25">{token.text}</mark>{quote[1]}</>}
                                >
                                    {quote.join(token.text)}
                                </Playable>
                            </p>
                            <p className="text-muted-foreground">{context.translation}</p>
                        </div>
                    )}
                </div>}
                {card && !canGenerate && entry && !error && (
                    <p className="text-[13px] text-muted-foreground">{t('wordContextSetup')}</p>
                )}
                {canGenerate && !enabled && <>
                    <p className="text-[13px] leading-relaxed text-muted-foreground">{t('wordConsentCloud')}</p>
                    <button type="button" className="text-sm font-medium text-emerald-800 hover:underline underline-offset-4 dark:text-emerald-300"
                        onClick={() => void save('player.dictionaryContext', 'true').catch(e => toast.error(String(e)))}>
                        {t('wordEnable')}
                    </button>
                </>}
                {error && (enabled && entry ? (
                    <p role="alert" className="text-[13px] text-muted-foreground">
                        {t('wordContextError')}{' '}
                        <button type="button" onClick={refresh} className="font-medium text-foreground hover:underline">
                            {t('wordRetry')}
                        </button>
                    </p>
                ) : <p role="alert" className="text-sm text-destructive">{t('wordError')}</p>)}
            </div>
        </div>
    );
};

export default OpenAIWordPop;
