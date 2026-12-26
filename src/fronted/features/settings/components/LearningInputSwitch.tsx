import { useId, useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { Switch } from '@/fronted/components/ui/switch';
import { parseShortcutList } from '../shortcutFormat';
import useSetting from '../settingsStore';

/** 两个入口直接读写同一个运行时开关，避免快捷键表单保存时覆盖学习页的选择。 */
export default function LearningInputSwitch() {
    const { t } = useTranslation('settings');
    const descriptionId = useId();
    const binding = useSetting((s) => s.setting('shortcut.aiChat'));
    const keys = parseShortcutList(binding);
    const hasSlash = keys.some(key => ['slash', '/'].includes(key.toLowerCase()));
    const enabled = useSetting((s) => s.setting('player.aiChatInInputs') === 'true');
    const setSetting = useSetting((s) => s.setSetting);
    const [saving, setSaving] = useState(false);

    /** 保存成功后由设置仓库更新显示，失败时保留原值并提示。 */
    const change = async (checked: boolean) => {
        setSaving(true);
        try {
            await setSetting('player.aiChatInInputs', String(checked));
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        } finally {
            setSaving(false);
        }
    };

    return (
        <label className="settings-option block cursor-pointer px-2.5 pb-3 pt-1">
            <span className="settings-option-heading flex items-center justify-between gap-4">
                <span className="settings-option-title ui-control">{t('shortcut.items.aiChat.inInputs')}</span>
                <Switch checked={enabled} disabled={saving} onCheckedChange={change}
                    aria-label={t('shortcut.items.aiChat.inInputs')} aria-describedby={descriptionId} />
            </span>
            <span id={descriptionId} className="ui-caption mt-1 block whitespace-pre-line">
                {keys.length === 0
                    ? t('shortcut.items.aiChat.unboundHint')
                    : hasSlash
                        ? t('shortcut.items.aiChat.slashHint')
                        : t('shortcut.items.aiChat.inputHint')}
            </span>
        </label>
    );
}
