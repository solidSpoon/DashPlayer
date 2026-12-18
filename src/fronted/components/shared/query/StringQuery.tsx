import { Search } from 'lucide-react';
import { Input } from '@/fronted/components/ui/input';
import React from 'react';
import { Button } from '@/fronted/components/ui/button';
import { useTranslation } from 'react-i18next';

/** 输入关键词，并在收藏原句和完整上下文之间切换搜索范围。 */
const StringQuery = ({
                         query, setQuery, onKeywordRangeChange
                     }: {
                         query?: string,
                         setQuery?: (query: string) => void,
                         onKeywordRangeChange?: (keywordRange: 'clip' | 'context') => void
                     }
) => {
    const [keywordRange, setKeywordRange] = React.useState<'clip' | 'context'>('clip');
    const { t } = useTranslation('common');
    return (
        <div className="relative flex-1 min-w-[210px] max-w-xl">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
                type="search"
                placeholder={t('search')}
                className="w-full h-10 rounded-xl bg-muted/70 pl-9 pr-24 text-sm border-transparent shadow-none"
                value={query}
                onChange={(e) => setQuery?.(e.target.value)}
            />
            <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                    setKeywordRange(keywordRange === 'clip' ? 'context' : 'clip');
                    onKeywordRangeChange?.(keywordRange === 'clip' ? 'context' : 'clip');
                }}
                className="absolute right-1.5 top-1.5 h-7 bg-background px-2 text-xs font-medium rounded-lg text-muted-foreground hover:text-foreground"
            >
                {keywordRange === 'clip' ? t('clip') : t('context')}
            </Button>
        </div>
    );
};

export default StringQuery;
