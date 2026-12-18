import React from 'react';
import {
    SliderInput,
    SettingsLoadingSkeleton,
} from '@/fronted/features/settings/components/form';
import ThemePreview from './components/ThemePreview';
import { FONT_SIZE } from '@/fronted/styles/style';
import { cn } from '@/fronted/lib/utils';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import { useForm, useWatch } from 'react-hook-form';
import { SETTINGS_DETAIL_SWR_OPTIONS, settingsApi } from '@/fronted/features/settings/settingsApi';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/fronted/components/ui/select';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import { applyLanguageSetting } from '@/fronted/i18n';
import { useAutoSaveSettingsForm } from '@/fronted/features/settings/useAutoSaveSettingsForm';
import useSWR from 'swr';
import type { AppearanceSettingVO } from '@/common/contracts/appearance-setting-vo';
import { Check } from 'lucide-react';
import './AppearanceSetting.css';

const logger = getRendererLogger('AppearanceSetting');
/** 表单与保存接口使用相同的主题、语言和字幕字号。 */
type AppearanceFormValues = AppearanceSettingVO;

/** 主字幕复用播放器字号，侧栏字号与侧边字幕的两行文字保持一致。 */
const previewSizes = {
    main: {
        fontSizeSmall: [FONT_SIZE['ms1-small'], FONT_SIZE['ms2-small']],
        fontSizeMedium: [FONT_SIZE['ms1-medium'], FONT_SIZE['ms2-medium']],
        fontSizeLarge: [FONT_SIZE['ms1-large'], FONT_SIZE['ms2-large']],
    },
    side: {
        fontSizeSmall: ['text-[14.5px]', 'text-[12.5px]'],
        fontSizeMedium: ['text-[16px]', 'text-[14px]'],
        fontSizeLarge: ['text-[18px]', 'text-[15.5px]'],
    },
};

/**
 * 外观设置页按界面与字幕分组。字号即时预览，预览位置只在当前页面生效。
 */
const AppearanceSetting = () => {
    const { t } = useI18nTranslation('settings');

    const { data: settings } = useSWR<AppearanceSettingVO>(
        'settings/appearance/detail',
        () => settingsApi.getAppearance(),
        SETTINGS_DETAIL_SWR_OPTIONS,
    );

    const form = useForm<AppearanceFormValues>();
    const { setValue } = form;
    const [currentTheme, currentFontSize, currentLanguage] = useWatch({
        control: form.control,
        name: ['theme', 'fontSize', 'language'],
    });

    const { ready, initialize, flush } = useAutoSaveSettingsForm<AppearanceFormValues>({
        form,
        detailKey: 'settings/appearance/detail',
        onSave: async (values) => {
            logger.debug('saving appearance settings', { values });
            await settingsApi.saveAppearance(values);
        },
    });

    const [previewMode, setPreviewMode] = React.useState<'main' | 'side'>('main');

    React.useEffect(() => {
        if (!settings) {
            return;
        }
        initialize(settings);
    }, [initialize, settings]);

    if (!ready) {
        return (
            <SettingsLoadingSkeleton
                title={t('appearance.title')}
                description={t('appearance.description')}
            />
        );
    }

    if (currentTheme === undefined || currentFontSize === undefined || currentLanguage === undefined) {
        throw new Error('外观设置表单未初始化');
    }

    const fontSizeOptions: Record<AppearanceFormValues['fontSize'], string> = {
        fontSizeSmall: t('appearance.fontSizeSmall'),
        fontSizeMedium: t('appearance.fontSizeMedium'),
        fontSizeLarge: t('appearance.fontSizeLarge'),
    };

    const [primarySize, translationSize] = previewSizes[previewMode][currentFontSize];

    return (
        <form className="settings-scroll appearance-settings" onSubmit={(event) => {
            event.preventDefault();
            flush().catch((error) => {
                logger.error('flush appearance settings failed', { error });
            });
        }}>
            <h1 className="sr-only">{t('appearance.title')}</h1>
            <section className="appearance-section" aria-labelledby="appearance-interface">
                <h2 id="appearance-interface">{t('appearance.interface')}</h2>
                <div className="appearance-row">
                    <div>
                        <h3 id="appearance-theme">{t('appearance.themeTitle')}</h3>
                        <p>{t('appearance.themeDescription')}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-5" role="group" aria-labelledby="appearance-theme">
                        {(['light', 'dark'] as const).map(theme => (
                            <button
                                key={theme}
                                type="button"
                                className="appearance-theme cursor-pointer rounded-xl"
                                aria-pressed={currentTheme === theme}
                                onClick={() => setValue('theme', theme, { shouldDirty: true, shouldTouch: true })}
                            >
                                <ThemePreview theme={theme} />
                                <span className="mt-2.5 flex items-center justify-center gap-1.5 text-sm">
                                    <span className={cn('grid size-4 place-items-center rounded-full',
                                        currentTheme === theme ? 'bg-primary text-primary-foreground' : 'border border-foreground/25')}>
                                        {currentTheme === theme && <Check size={12} strokeWidth={3} aria-hidden="true" />}
                                    </span>
                                    {t(theme === 'light' ? 'appearance.themeLight' : 'appearance.themeDark')}
                                </span>
                            </button>
                        ))}
                    </div>
                </div>
                <div className="appearance-row">
                    <div>
                        <h3 id="appearance-language">{t('appearance.languageTitle')}</h3>
                        <p>{t('appearance.languageDescription')}</p>
                    </div>
                    <Select
                        value={currentLanguage}
                        onValueChange={(value) => {
                            setValue('language', value as AppearanceFormValues['language'], {
                                shouldDirty: true,
                                shouldTouch: true,
                            });
                            applyLanguageSetting(value).catch(() => undefined);
                        }}
                    >
                        <SelectTrigger aria-labelledby="appearance-language" className="w-56 justify-self-end h-9 rounded-lg">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="system">{t('appearance.languageSystem')}</SelectItem>
                            <SelectItem value="zh-CN">{t('appearance.languageZhCN')}</SelectItem>
                            <SelectItem value="en-US">{t('appearance.languageEnUS')}</SelectItem>
                        </SelectContent>
                    </Select>
                </div>
            </section>
            <section className="appearance-section" aria-labelledby="appearance-subtitles">
                <h2 id="appearance-subtitles">{t('appearance.subtitles')}</h2>
                <div className="appearance-row" role="group" aria-labelledby="appearance-size">
                    <div>
                        <h3 id="appearance-size">{t('appearance.fontSizeTitle')}</h3>
                        <p>{t('appearance.fontSizeDescription')}</p>
                    </div>
                    <SliderInput
                        values={['fontSizeSmall', 'fontSizeMedium', 'fontSizeLarge']}
                        valueLabelMap={fontSizeOptions}
                        value={currentFontSize}
                        inputWidth="appearance-size w-56 justify-self-end"
                        setValue={(v) => {
                            if (v === 'fontSizeSmall' || v === 'fontSizeMedium' || v === 'fontSizeLarge') {
                                setValue('fontSize', v, { shouldDirty: true, shouldTouch: true });
                            }
                        }}
                    />
                </div>
                <div>
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-[15px] font-medium" id="appearance-preview">{t('appearance.subtitlePreviewTitle')}</h3>
                        <div className="flex gap-4" role="group" aria-labelledby="appearance-preview">
                            {(['main', 'side'] as const).map(mode => (
                                <button
                                    key={mode}
                                    type="button"
                                    aria-pressed={previewMode === mode}
                                    onClick={() => setPreviewMode(mode)}
                                    className="cursor-pointer border-b-2 border-transparent py-1 text-[13px] font-medium text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:text-foreground"
                                >
                                    {t(mode === 'main' ? 'appearance.subtitlePreviewMain' : 'appearance.subtitlePreviewSide')}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="appearance-sample">
                        <div className={cn('mx-auto', previewMode === 'side' && 'max-w-sm')}>
                            <div className={cn('leading-snug', primarySize, previewMode === 'main' && 'font-medium')}>
                                {t('appearance.subtitlePreviewSampleEn')}
                            </div>
                            <div className={cn('mt-2 text-stone-600 dark:text-neutral-300 leading-relaxed', translationSize)}>
                                {t('appearance.subtitlePreviewSampleZh')}
                            </div>
                        </div>
                    </div>
                </div>
            </section>
        </form>
    );
};

export default AppearanceSetting;
