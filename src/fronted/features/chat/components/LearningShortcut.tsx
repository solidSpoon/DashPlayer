import { ArrowUpRight, Keyboard } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Popover, PopoverContent, PopoverTrigger } from '@/fronted/components/ui/popover';
import LearningInputSwitch from '@/fronted/features/settings/components/LearningInputSwitch';
import { formatKeySymbol, parseShortcutList } from '@/fronted/features/settings/shortcutFormat';
import useSetting from '@/fronted/features/settings/settingsStore';

/** 输入栏显示首个绑定，展开后列出开关学习页的组合键和固定的返回键，并提供输入设置和改键入口。 */
export default function LearningShortcut({ onEdit }: { onEdit: () => void }) {
    const { t } = useTranslation('settings');
    const binding = useSetting((s) => s.setting('shortcut.aiChat'));
    const keys = parseShortcutList(binding).map(combo => combo.split('+').map(formatKeySymbol).join('+'));
    const title = t('shortcut.items.aiChat.shortcutLabel');
    return (
        <Popover>
            <PopoverTrigger asChild>
                <button type="button" title={title} aria-label={title}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2 text-muted-foreground hover:bg-muted hover:text-foreground data-[state=open]:bg-muted">
                    <Keyboard size={16} />
                    {keys.length > 0 && <kbd className="max-w-24 truncate rounded border px-1.5 font-sans text-xs">{keys[0]}</kbd>}
                </button>
            </PopoverTrigger>
            <PopoverContent side="top" align="start" sideOffset={8} className="rounded-2xl p-2"
                onEscapeKeyDown={event => event.stopPropagation()}>
                <div className="ui-control flex flex-wrap items-center justify-between gap-2 px-2.5 pb-1 pt-2">
                    {t('shortcut.items.aiChat.toggleLearning')}
                    <kbd className="font-sans text-muted-foreground">{keys.length ? keys.join(' / ') : t('shortcut.unbound')}</kbd>
                </div>
                <div className="ui-control flex items-center justify-between gap-2 px-2.5 pb-2 pt-1">
                    {t('shortcut.items.aiChat.returnToPlayer')}
                    <kbd className="font-sans text-muted-foreground">Esc</kbd>
                </div>
                <LearningInputSwitch />
                <button type="button" className="ui-control flex w-full items-center justify-between rounded-lg px-2.5 py-2 hover:bg-muted" onClick={onEdit}>
                    {t('shortcut.items.aiChat.editShortcut')}<ArrowUpRight size={15} />
                </button>
            </PopoverContent>
        </Popover>
    );
}
