import * as React from 'react';
import useSWR from 'swr';
import SettingsPageShell from '@/fronted/features/settings/components/form/SettingsPageShell';
import { SettingCard, SettingRow, SettingsLoadingSkeleton } from '@/fronted/features/settings/components/form';
import { Input } from '@/fronted/components/ui/input';
import { Textarea } from '@/fronted/components/ui/textarea';
import { Globe } from 'lucide-react';
import { useForm, useWatch } from 'react-hook-form';
import { useAutoSaveSettingsForm } from '@/fronted/features/settings/useAutoSaveSettingsForm';
import { SETTINGS_DETAIL_SWR_OPTIONS, settingsApi } from '@/fronted/features/settings/settingsApi';
import type { ProxySettingDetailVO } from '@/common/contracts/proxy-setting-vo';
import { useTranslation as useI18nTranslation } from 'react-i18next';

type ProxyFormValues = {
    mode: ProxySettingDetailVO['mode'];
    url: string;
    bypassRules: string;
};

const normalizeMode = (value: string | undefined): ProxyFormValues['mode'] => {
    if (value === 'custom' || value === 'none') {
        return value;
    }
    return 'system';
};

/** 直接切换代理模式，仅在自定义时显示地址和直连规则。 */
const ProxySetting = () => {
    const { t } = useI18nTranslation('settings');

    // 与 EngineSelectionSetting / ShortcutSetting 等页面一致：通过 detail 接口取服务端数据。
    const { data: settings } = useSWR<ProxySettingDetailVO>(
        'settings/proxy/detail',
        () => settingsApi.getProxy(),
        SETTINGS_DETAIL_SWR_OPTIONS,
    );

    const form = useForm<ProxyFormValues>();
    const { setValue } = form;
    const currentMode = normalizeMode(useWatch({ control: form.control, name: 'mode' }));
    const [url, bypassRules] = useWatch({ control: form.control, name: ['url', 'bypassRules'] });

    const { ready, status: autoSaveStatus, error: autoSaveError, initialize, flush } = useAutoSaveSettingsForm<ProxyFormValues>({
        form,
        detailKey: 'settings/proxy/detail',
        onSave: async (values) => {
            await settingsApi.saveProxy({
                mode: values.mode,
                url: values.url,
                bypassRules: values.bypassRules,
            });
        },
    });

    React.useEffect(() => {
        if (!settings) {
            return;
        }
        initialize({
            mode: normalizeMode(settings.mode),
            url: settings.url,
            bypassRules: settings.bypassRules,
        });
    }, [initialize, settings]);

    if (!ready) {
        return (
            <SettingsLoadingSkeleton
                title={t('proxy.title')}
                description={t('proxy.description')}
            />
        );
    }

    return (
        <form
            className="w-full h-full min-h-0"
            onSubmit={(event) => {
                event.preventDefault();
                flush().catch(() => undefined);
            }}
        >
            <SettingsPageShell
                title={t('proxy.title')}
                description={t('proxy.description')}
            >
                {autoSaveStatus === 'error' && autoSaveError && (
                    <div
                        role="alert"
                        className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
                    >
                        {autoSaveError}
                    </div>
                )}

                <SettingCard title={t('proxy.modeTitle')} icon={Globe}>
                    <div className="space-y-3">
                        <div className="proxy-modes" role="radiogroup" aria-label={t('proxy.modeTitle')}>
                            {([
                                ['system', t('proxy.modeSystem')],
                                ['custom', t('proxy.modeCustom')],
                                ['none', t('proxy.modeNone')],
                            ] as const).map(([mode, label]) => (
                                <label key={mode}>
                                    <input
                                        type="radio"
                                        className="sr-only"
                                        name="proxy-mode"
                                        value={mode}
                                        checked={currentMode === mode}
                                        onChange={() => setValue('mode', mode, { shouldDirty: true, shouldTouch: true })}
                                    />
                                    {label}
                                </label>
                            ))}
                        </div>
                        <p className="settings-caption">{t('proxy.modeDescription')}</p>
                    </div>
                    {currentMode === 'custom' && (
                        <div className="proxy-fields">
                            <SettingRow
                                title={t('proxy.urlTitle')}
                                description={t('proxy.urlDescription')}
                            >
                                <Input
                                    value={url ?? ''}
                                    placeholder="http://127.0.0.1:7890"
                                    onChange={(event) => {
                                        setValue('url', event.target.value, {
                                            shouldDirty: true,
                                            shouldTouch: true,
                                        });
                                    }}
                                    aria-label={t('proxy.urlTitle')}
                                    className="w-full font-mono text-[13px]"
                                />
                            </SettingRow>
                            <SettingRow
                                title={t('proxy.bypassRulesTitle')}
                                description={t('proxy.bypassRulesDescription')}
                                alignTop
                            >
                                <Textarea
                                    value={bypassRules ?? ''}
                                    placeholder="localhost,127.0.0.1"
                                    rows={2}
                                    onChange={(event) => {
                                        setValue('bypassRules', event.target.value, {
                                            shouldDirty: true,
                                            shouldTouch: true,
                                        });
                                    }}
                                    aria-label={t('proxy.bypassRulesTitle')}
                                    className="w-full resize-y font-mono text-[13px]"
                                />
                            </SettingRow>
                        </div>
                    )}
                </SettingCard>
            </SettingsPageShell>
        </form>
    );
};

export default ProxySetting;
