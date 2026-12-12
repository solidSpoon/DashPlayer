import React from 'react';
import type { PlaybackModePresetDTO } from '@/common/contracts/playback-mode';
import type { AppTheme } from './theme';
import { SPEED_OPTIONS, t } from './lib';

const BUILTIN_PRESET_NAMES: Record<string, string> = {
    normal: '常规观看',
    'intensive-repeat': '精听复读',
    shadowing: '影子跟读',
    dictation: '逐句听写',
    'progressive-rates': '递进倍速',
    'binge-listening': '紧凑泛听',
};

/** 解析预设展示名称。 */
export const getMobilePresetDisplayName = (preset: PlaybackModePresetDTO): string => {
    return preset.name.trim() || BUILTIN_PRESET_NAMES[preset.id] || preset.id;
};

interface SettingsSheetProps {
    /** 是否打开。 */
    open: boolean;
    /** 关闭面板。 */
    onClose: () => void;
    /** 后端共享的播放模式预设列表。 */
    presets: PlaybackModePresetDTO[];
    /** 当前选中的预设标识。 */
    activePresetId: string | null;
    /** 选择某个共享预设。 */
    onSelectPreset: (preset: PlaybackModePresetDTO) => void;
    /** 是否正在电脑端生成字幕。 */
    isTranscribing: boolean;
    /** 是否已有字幕。 */
    hasSubtitles: boolean;
    /** 启动电脑端生成字幕。 */
    onStartTranscription: () => void;
    /** 取消电脑端生成字幕。 */
    onCancelTranscription: () => void;
    /** 是否显示英文字幕。 */
    showEnglish: boolean;
    /** 是否在英文下面显示翻译。 */
    showTranslation: boolean;
    /** 切换英文字幕。 */
    onToggleEnglish: () => void;
    /** 切换翻译显示。 */
    onToggleTranslation: () => void;
    /** 是否循环当前句。 */
    repeatOn: boolean;
    /** 切换循环当前句。 */
    onToggleRepeat: () => void;
    /** 是否每句自动暂停。 */
    autoPauseOn: boolean;
    /** 切换每句自动暂停。 */
    onToggleAutoPause: () => void;
    /** 当前倍速。 */
    speed: number;
    /** 切换倍速。 */
    onChangeSpeed: (rate: number) => void;
    /** 当前主题。 */
    theme: AppTheme;
    /** 切换主题。 */
    onChangeTheme: (theme: AppTheme) => void;
}

/**
 * 播放设置面板。
 *
 * 默认隐藏，从字幕区右上角的“设置”打开；不做入场动画。
 */
const SettingsSheet = ({
    open,
    onClose,
    presets,
    activePresetId,
    onSelectPreset,
    isTranscribing,
    hasSubtitles,
    onStartTranscription,
    onCancelTranscription,
    showEnglish,
    showTranslation,
    onToggleEnglish,
    onToggleTranslation,
    repeatOn,
    onToggleRepeat,
    autoPauseOn,
    onToggleAutoPause,
    speed,
    onChangeSpeed,
    theme,
    onChangeTheme,
}: SettingsSheetProps) => {
    return (
        <div className="sheet-layer" hidden={!open}>
            <button type="button" className="sheet-backdrop" aria-label={t('关闭', 'Close')} onClick={onClose} />
            <div className="sheet">
                <div className="sheet-grabber" aria-hidden="true" />
                <div className="sheet-head">
                    <div className="sheet-title">{t('播放模式与设置', 'Playback settings')}</div>
                    <button type="button" className="sheet-done" onClick={onClose}>
                        {t('完成', 'Done')}
                    </button>
                </div>

                {presets.length > 0 && (
                    <div className="sheet-block">
                        <div className="sheet-label">{t('共享播放模式（与电脑端同步）', 'Shared playback presets')}</div>
                        <div className="pill-group preset-group">
                            {presets.map((preset) => (
                                <button
                                    key={preset.id}
                                    type="button"
                                    className="pill"
                                    aria-pressed={activePresetId === preset.id}
                                    onClick={() => onSelectPreset(preset)}
                                >
                                    {getMobilePresetDisplayName(preset)}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                <div className="sheet-row">
                    <div className="sheet-label">{t('主题', 'Theme')}</div>
                    <div className="pill-group">
                        <button
                            type="button"
                            className="pill"
                            aria-pressed={theme === 'light'}
                            onClick={() => onChangeTheme('light')}
                        >
                            {t('浅色', 'Light')}
                        </button>
                        <button
                            type="button"
                            className="pill"
                            aria-pressed={theme === 'dark'}
                            onClick={() => onChangeTheme('dark')}
                        >
                            {t('深色', 'Dark')}
                        </button>
                    </div>
                </div>

                <div className="sheet-row">
                    <div className="sheet-label">{t('字幕', 'Subtitles')}</div>
                    <div className="pill-group">
                        <button
                            type="button"
                            className="pill"
                            aria-pressed={showEnglish}
                            onClick={onToggleEnglish}
                        >
                            {t('英文', 'English')}
                        </button>
                    </div>
                </div>

                <div className="sheet-row">
                    <div className="sheet-label">{t('翻译', 'Translation')}</div>
                    <button
                        type="button"
                        className="pill"
                        aria-pressed={showTranslation}
                        onClick={onToggleTranslation}
                    >
                        {showTranslation ? t('开', 'On') : t('关', 'Off')}
                    </button>
                </div>

                <div className="sheet-row">
                    <div className="sheet-label">{t('循环当前句', 'Repeat current line')}</div>
                    <button
                        type="button"
                        className="pill"
                        aria-pressed={repeatOn}
                        onClick={onToggleRepeat}
                    >
                        {repeatOn ? t('开', 'On') : t('关', 'Off')}
                    </button>
                </div>

                <div className="sheet-row">
                    <div className="sheet-label">{t('每句自动暂停', 'Auto pause each line')}</div>
                    <button
                        type="button"
                        className="pill"
                        aria-pressed={autoPauseOn}
                        onClick={onToggleAutoPause}
                    >
                        {autoPauseOn ? t('开', 'On') : t('关', 'Off')}
                    </button>
                </div>

                <div className="sheet-row">
                    <div className="sheet-label">{t('倍速', 'Speed')}</div>
                    <div className="pill-group">
                        {SPEED_OPTIONS.map((rate) => (
                            <button
                                key={rate}
                                type="button"
                                className="pill pill-speed"
                                aria-pressed={speed === rate}
                                onClick={() => onChangeSpeed(rate)}
                            >
                                {rate}×
                            </button>
                        ))}
                    </div>
                </div>

                <div className="sheet-row">
                    <div className="sheet-label">{t('电脑端字幕生成', 'Subtitle generation')}</div>
                    {isTranscribing ? (
                        <button
                            type="button"
                            className="pill"
                            onClick={onCancelTranscription}
                        >
                            {t('取消生成', 'Cancel')}
                        </button>
                    ) : (
                        <button
                            type="button"
                            className="pill"
                            onClick={() => {
                                onClose();
                                onStartTranscription();
                            }}
                        >
                            {hasSubtitles ? t('重新生成字幕', 'Regenerate') : t('生成字幕', 'Generate')}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};

export default SettingsSheet;
