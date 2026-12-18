import * as React from 'react';
import { SettingsLoadingSkeleton } from '@/fronted/features/settings/components/form';
import { Button } from '@/fronted/components/ui/button';
import { useRecordHotkeys } from 'react-hotkeys-hook';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from '@/fronted/components/ui/dialog';
import {
    Pencil,
    Plus,
    RotateCcw,
    Search,
    X,
    Keyboard,
} from 'lucide-react';
import { SettingKeyObj } from '@/common/types/store_schema';
import { useForm, Controller, useWatch } from 'react-hook-form';
import { SETTINGS_DETAIL_SWR_OPTIONS, settingsApi } from '@/fronted/features/settings/settingsApi';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import { Input } from '@/fronted/components/ui/input';
import { useAutoSaveSettingsForm } from '@/fronted/features/settings/useAutoSaveSettingsForm';
import useSWR from 'swr';
import type { ShortcutSettingDetailVO, ShortcutSettingSaveVO } from '@/common/types/vo/shortcut-setting-vo';

import './ShortcutSetting.css';

/** 快捷键表单使用接口定义的全部操作。 */
type ShortcutFormValues = ShortcutSettingSaveVO;
/** 可单独编辑的操作名。 */
type ShortcutKey = keyof ShortcutFormValues;
/** 默认绑定在设置仓库中的完整键名。 */
type ShortcutStoreKey = `shortcut.${ShortcutKey}`;

/**
 * 格式化单个按键为标准符号或名称。
 */
const formatKeySymbol = (key: string): string => {
    const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPod|iPad/i.test(navigator.platform);
    const lower = key.toLowerCase();

    switch (lower) {
        case 'meta':
        case 'cmd':
        case 'command':
            return isMac ? '⌘' : 'Win';
        case 'alt':
        case 'option':
            return isMac ? '⌥' : 'Alt';
        case 'shift':
            return isMac ? '⇧' : 'Shift';
        case 'ctrl':
        case 'control':
            return isMac ? '⌃' : 'Ctrl';
        case 'space':
        case ' ':
            return 'Space';
        case 'enter':
        case 'return':
            return isMac ? '↩' : 'Enter';
        case 'backspace':
            return isMac ? '⌫' : 'Backspace';
        case 'escape':
        case 'esc':
            return 'Esc';
        case 'arrowup':
        case 'up':
            return '↑';
        case 'arrowdown':
        case 'down':
            return '↓';
        case 'arrowleft':
        case 'left':
            return '←';
        case 'arrowright':
        case 'right':
            return '→';
        case 'slash':
            return '/';
        case 'tab':
            return '⇥';
        default:
            return key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1);
    }
};

/**
 * 解析快捷键字符串，规范化并去重。
 */
const parseShortcutList = (value: string): string[] => Array.from(new Set(
    value
        .split(',')
        .map((item) => item.trim().replaceAll(' ', ''))
        .filter((item) => item !== ''),
));

/**
 * 将快捷键数组转为配置存储的逗号分隔字符串。
 */
const stringifyShortcutList = (shortcuts: string[]): string => shortcuts.join(',');

/**
 * 将快捷键字段名转换为配置仓库里的 `shortcut.xxx` 键名。
 */
const toShortcutStoreKey = (key: ShortcutKey): ShortcutStoreKey => `shortcut.${key}`;

/** 每个组合内的按键用加号连接，多个可选组合以文字分隔。 */
function KeyBadge({ keys }: { keys: string }) {
    const { t } = useI18nTranslation('settings');
    const list = parseShortcutList(keys);
    if (!list.length) {
        return <span className="text-xs text-muted-foreground">{t('shortcut.unbound')}</span>;
    }
    return (
        <span className="shortcut-keys">
            {list.map((shortcut, index) => (
                <span className="inline-flex flex-wrap items-center gap-1" key={shortcut}>
                    {index > 0 && <span className="mx-1 text-xs text-muted-foreground">{t('shortcut.or')}</span>}
                    {shortcut.split('+').map((key, i) => (
                        <React.Fragment key={i}>
                            {i > 0 && <span className="text-xs text-muted-foreground">+</span>}
                            <kbd>{formatKeySymbol(key)}</kbd>
                        </React.Fragment>
                    ))}
                </span>
            ))}
        </span>
    );
}

/** 录制弹窗在本地维护草稿，只有确认保存才替换当前操作的绑定。 */
const RecordDialog = ({
    title, description, value, defaultValue, onChange,
}: {
    title: string;
    description: string;
    value: string;
    defaultValue: string;
    onChange: (value: string) => void;
}) => {
    const { t } = useI18nTranslation('settings');
    const [keys, { start, stop, isRecording }] = useRecordHotkeys();
    const [open, setOpen] = React.useState(false);
    const [shortcuts, setShortcuts] = React.useState<string[]>([]);
    const recordContainerRef = React.useRef<HTMLDivElement>(null);

    const recordedShortcut = React.useMemo(() => {
        return Array.from(keys).join('+').trim().replaceAll(' ', '');
    }, [keys]);

    /** 重新聚焦录制区，由聚焦事件清空上一轮按键。 */
    const rerecord = () => recordContainerRef.current?.focus();

    /** 将组合键加入草稿，重复录入同一组合只保留一份。 */
    const appendRecordedShortcut = () => {
        if (!recordedShortcut) return;
        setShortcuts(previous => Array.from(new Set([...previous, recordedShortcut])));
        rerecord();
    };

    /**
     * 从草稿列表移除指定快捷键。
     */
    const removeShortcut = React.useCallback((shortcut: string) => {
        setShortcuts((previous) => previous.filter((item) => item !== shortcut));
    }, []);

    /**
     * 保存弹窗内草稿并回写到表单字段。
     */
    const submitChanges = React.useCallback(() => {
        stop();
        onChange(stringifyShortcutList(shortcuts));
        setOpen(false);
    }, [onChange, shortcuts, stop]);

    /**
     * 重置为默认值。
     */
    const resetToDefault = React.useCallback(() => {
        setShortcuts(parseShortcutList(defaultValue));
    }, [defaultValue]);

    /**
     * 清空全部按键。
     */
    const clearAll = React.useCallback(() => {
        setShortcuts([]);
    }, []);

    // 退出设置页时也要释放快捷键监听。
    React.useEffect(() => stop, [stop]);

    /** 打开时读取最新绑定，关闭时停止监听，取消编辑不写回草稿。 */
    const handleOpen = (next: boolean) => {
        if (next) setShortcuts(parseShortcutList(value));
        else stop();
        setOpen(next);
    };

    return (
        <Dialog open={open} onOpenChange={handleOpen}>
            <DialogTrigger asChild>
                <button type="button" className="shortcut-edit" title={t('shortcut.edit')}>
                    <span className="min-w-0">
                        <span className="block text-sm font-medium">{title}</span>
                        <span className="mt-0.5 block text-[13px] leading-5 text-muted-foreground">{description}</span>
                    </span>
                    <KeyBadge keys={value} />
                    <Pencil aria-hidden="true" className="shortcut-pencil size-3.5" />
                </button>
            </DialogTrigger>
            <DialogContent
                className="sm:max-w-[490px] sm:rounded-2xl max-h-[90vh] overflow-y-auto gap-5"
                onOpenAutoFocus={event => {
                    event.preventDefault();
                    rerecord();
                }}
            >
                <DialogHeader>
                    <DialogTitle className="pr-6">{title}</DialogTitle>
                    <DialogDescription>{t('shortcut.dialogDescription')}</DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                    <div
                        ref={recordContainerRef}
                        data-keep-mouse-focus=""
                        role="button"
                        tabIndex={0}
                        aria-label={t('shortcut.dialogTitle')}
                        onFocus={start}
                        onBlur={stop}
                        className="shortcut-recorder"
                    >
                        <span className="flex items-center gap-2 text-[13px] font-medium">
                            <Keyboard className="size-4" />
                            {isRecording ? t('shortcut.listeningPrompt') : t('shortcut.clickToListen')}
                        </span>
                        {recordedShortcut ? (
                            <KeyBadge keys={recordedShortcut} />
                        ) : (
                            <span className="text-xs text-muted-foreground">{t('shortcut.listeningPromptHint')}</span>
                        )}
                    </div>
                    {recordedShortcut && (
                        <div className="flex justify-end gap-2">
                            <Button type="button" size="sm" variant="ghost" onClick={rerecord}>
                                <RotateCcw />{t('shortcut.rerecord')}
                            </Button>
                            <Button type="button" size="sm" variant="secondary" onClick={appendRecordedShortcut}>
                                <Plus />{t('shortcut.dialogAddRecorded')}
                            </Button>
                        </div>
                    )}
                </div>
                <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="text-sm font-medium">{t('shortcut.dialogCurrentShortcuts')}</span>
                        <div className="flex gap-1">
                            <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground" onClick={clearAll}>
                                {t('shortcut.clearAll')}
                            </Button>
                            <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground" onClick={resetToDefault}>
                                <RotateCcw />{t('shortcut.dialogResetDefault')}
                            </Button>
                        </div>
                    </div>
                    <div className="flex min-h-9 items-center flex-wrap gap-3">
                        {!shortcuts.length && <span className="text-xs text-muted-foreground">{t('shortcut.dialogNoShortcuts')}</span>}
                        {shortcuts.map(shortcut => (
                            <div key={shortcut} className="flex items-center gap-1 min-w-0">
                                <KeyBadge keys={shortcut} />
                                <button
                                    type="button"
                                    className="rounded-md p-1 text-muted-foreground hover:bg-destructive/10 hover:text-red-600"
                                    title={t('shortcut.dialogRemoveShortcut')}
                                    aria-label={`${t('shortcut.dialogRemoveShortcut')} ${shortcut}`}
                                    onClick={() => removeShortcut(shortcut)}
                                >
                                    <X className="size-3.5" />
                                </button>
                            </div>
                        ))}
                    </div>
                </div>
                <DialogFooter className="gap-2 sm:gap-0">
                    <Button type="button" variant="outline" onClick={() => handleOpen(false)}>
                        {t('shortcut.cancel')}
                    </Button>
                    <Button type="button" onClick={submitChanges}>
                        {t('shortcut.saveChanges')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

/** 可按名称或说明检索的操作。 */
interface ShortcutItemConfig {
    key: ShortcutKey;
    title: string;
    description: string;
}

/** 保持各个快捷键分类的展示顺序。 */
interface ShortcutGroupConfig {
    id: string;
    title: string;
    items: ShortcutItemConfig[];
}

/**
 * 快捷键设置页面：展示全部动作并支持自动保存。
 */
const ShortcutSetting = () => {
    const { t } = useI18nTranslation('settings');
    const [searchQuery, setSearchQuery] = React.useState('');

    const { data: shortcutValues } = useSWR<ShortcutSettingDetailVO>(
        'settings/shortcuts/detail',
        settingsApi.getShortcuts,
        SETTINGS_DETAIL_SWR_OPTIONS,
    );

    const form = useForm<ShortcutFormValues>();

    const { control } = form;
    const bindings = useWatch({ control });
    const { ready, status: autoSaveStatus, error: autoSaveError, initialize, flush } = useAutoSaveSettingsForm<ShortcutFormValues>({
        form,
        detailKey: 'settings/shortcuts/detail',
        onSave: async (values) => {
            await settingsApi.saveShortcuts(values);
        },
    });

    React.useEffect(() => {
        if (!shortcutValues) {
            return;
        }
        initialize(shortcutValues);
    }, [initialize, shortcutValues]);

    // 快捷键 4 大模块分组定义
    const groups: ShortcutGroupConfig[] = React.useMemo(() => [
        {
            id: 'playback',
            title: t('shortcut.groups.playback'),
            items: [
                { key: 'playPause', title: t('shortcut.items.playPause.title'), description: t('shortcut.items.playPause.description') },
                { key: 'previousSentence', title: t('shortcut.items.previousSentence.title'), description: t('shortcut.items.previousSentence.description') },
                { key: 'nextSentence', title: t('shortcut.items.nextSentence.title'), description: t('shortcut.items.nextSentence.description') },
                { key: 'repeatSentence', title: t('shortcut.items.repeatSentence.title'), description: t('shortcut.items.repeatSentence.description') },
                { key: 'repeatSingleSentence', title: t('shortcut.items.repeatSingleSentence.title'), description: t('shortcut.items.repeatSingleSentence.description') },
                { key: 'autoPause', title: t('shortcut.items.autoPause.title'), description: t('shortcut.items.autoPause.description') },
                { key: 'passThroughNextSentence', title: t('shortcut.items.passThroughNextSentence.title'), description: t('shortcut.items.passThroughNextSentence.description') },
                { key: 'nextPlaybackRate', title: t('shortcut.items.nextPlaybackRate.title'), description: t('shortcut.items.nextPlaybackRate.description') },
            ],
        },
        {
            id: 'subtitles',
            title: t('shortcut.groups.subtitles'),
            items: [
                { key: 'toggleEnglishDisplay', title: t('shortcut.items.toggleEnglishDisplay.title'), description: t('shortcut.items.toggleEnglishDisplay.description') },
                { key: 'toggleChineseDisplay', title: t('shortcut.items.toggleChineseDisplay.title'), description: t('shortcut.items.toggleChineseDisplay.description') },
                { key: 'toggleBilingualDisplay', title: t('shortcut.items.toggleBilingualDisplay.title'), description: t('shortcut.items.toggleBilingualDisplay.description') },
                { key: 'toggleWordLevelDisplay', title: t('shortcut.items.toggleWordLevelDisplay.title'), description: t('shortcut.items.toggleWordLevelDisplay.description') },
            ],
        },
        {
            id: 'timing',
            title: t('shortcut.groups.timing'),
            items: [
                { key: 'adjustBeginMinus', title: t('shortcut.items.adjustBeginMinus.title'), description: t('shortcut.items.adjustBeginMinus.description') },
                { key: 'adjustBeginPlus', title: t('shortcut.items.adjustBeginPlus.title'), description: t('shortcut.items.adjustBeginPlus.description') },
                { key: 'adjustEndMinus', title: t('shortcut.items.adjustEndMinus.title'), description: t('shortcut.items.adjustEndMinus.description') },
                { key: 'adjustEndPlus', title: t('shortcut.items.adjustEndPlus.title'), description: t('shortcut.items.adjustEndPlus.description') },
                { key: 'clearAdjust', title: t('shortcut.items.clearAdjust.title'), description: t('shortcut.items.clearAdjust.description') },
            ],
        },
        {
            id: 'tools',
            title: t('shortcut.groups.tools'),
            items: [
                { key: 'aiChat', title: t('shortcut.items.aiChat.title'), description: t('shortcut.items.aiChat.description') },
                { key: 'addClip', title: t('shortcut.items.addClip.title'), description: t('shortcut.items.addClip.description') },
                { key: 'dubbingRecord', title: t('shortcut.items.dubbingRecord.title'), description: t('shortcut.items.dubbingRecord.description') },
                { key: 'openControlPanel', title: t('shortcut.items.openControlPanel.title'), description: t('shortcut.items.openControlPanel.description') },
                { key: 'nextTheme', title: t('shortcut.items.nextTheme.title'), description: t('shortcut.items.nextTheme.description') },
            ],
        },
    ], [t]);

    // 过滤逻辑（支持按名称、描述或当前按键过滤）
    const filteredGroups = React.useMemo(() => {
        const query = searchQuery.trim().toLowerCase();
        if (!query) {
            return groups;
        }

        const keyQuery = query.replaceAll(' ', '');
        return groups
            .map((group) => ({
                ...group,
                items: group.items.filter((item) => {
                    const titleMatch = item.title.toLowerCase().includes(query);
                    const descMatch = item.description.toLowerCase().includes(query);
                    const keyValue = bindings[item.key];
                    const keyMatch = keyValue && (keyValue.toLowerCase().includes(keyQuery)
                        || parseShortcutList(keyValue).some(combo => combo.split('+').map(formatKeySymbol)
                            .join('+').toLowerCase().includes(keyQuery)));
                    return titleMatch || descMatch || keyMatch;
                }),
            }))
            .filter((group) => group.items.length > 0);
    }, [groups, searchQuery, bindings]);

    if (!ready) {
        return (
            <SettingsLoadingSkeleton
                title={t('shortcut.title')}
                description={t('shortcut.description')}
            />
        );
    }

    return (
        <form
            className="w-full h-full min-h-0"
            onSubmit={(event) => {
                event.preventDefault();
                flush().catch(() => null);
            }}
        >
            <div className="shortcut-settings">
                <h1 className="sr-only">{t('shortcut.title')}</h1>
                <div className="relative mx-2 mb-5">
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                    <Input
                        aria-label={t('shortcut.searchPlaceholder')}
                        value={searchQuery}
                        onChange={event => setSearchQuery(event.target.value)}
                        placeholder={t('shortcut.searchPlaceholder')}
                        className="h-10 rounded-xl border-transparent bg-muted/65 pl-10 pr-9 shadow-none"
                    />
                    {searchQuery && (
                        <button
                            type="button"
                            aria-label={t('shortcut.clearSearch')}
                            onClick={() => setSearchQuery('')}
                            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:text-foreground"
                        >
                            <X className="size-4" />
                        </button>
                    )}
                </div>
                {autoSaveStatus === 'error' && autoSaveError && (
                    <div role="alert" className="p-3 text-sm text-red-700 dark:text-red-400">{autoSaveError}</div>
                )}
                <div className="settings-scroll shortcut-list min-h-0 flex-1 overflow-y-auto pb-8">
                    {!filteredGroups.length && (
                        <p className="py-12 text-center text-muted-foreground text-sm">{t('shortcut.noMatches')}</p>
                    )}
                    {filteredGroups.map(group => (
                        <section key={group.id} className="shortcut-section" aria-labelledby={group.id}>
                            <h2 id={group.id}>{group.title}</h2>
                            {group.items.map(item => (
                                <Controller
                                    key={item.key}
                                    name={item.key}
                                    control={control}
                                    render={({ field }) => {
                                        const defaultValue = SettingKeyObj[toShortcutStoreKey(item.key)];
                                        return (
                                            <div className="shortcut-row">
                                                <RecordDialog
                                                    title={item.title}
                                                    description={item.description}
                                                    value={field.value}
                                                    defaultValue={defaultValue}
                                                    onChange={field.onChange}
                                                />
                                                {field.value !== defaultValue && (
                                                    <button
                                                        type="button"
                                                        className="shortcut-reset"
                                                        title={t('shortcut.resetDefault')}
                                                        aria-label={`${t('shortcut.resetDefault')} · ${item.title}`}
                                                        onClick={() => field.onChange(defaultValue)}
                                                    >
                                                        <RotateCcw className="size-4" />
                                                    </button>
                                                )}
                                            </div>
                                        );
                                    }}
                                />
                            ))}
                        </section>
                    ))}
                </div>
            </div>
        </form>
    );
};

export default ShortcutSetting;
