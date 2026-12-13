import React from 'react';
import {
    Minus,
    Plus,
    RotateCcw,
    Save,
    Square,
    Subtitles,
    Trash2,
    X,
} from 'lucide-react';
import type { PlaybackModePresetDTO } from '@/common/contracts/playback-mode';
import type { AppTheme } from '../../shared/theme';
import { t } from '../../shared/lib';
import {
    type ActivePlaybackMode,
    formatPresetSummary,
    formatSpeedRate,
    getMobilePresetDisplayName,
    presetMatchesActive,
} from './playbackMode';

export { getMobilePresetDisplayName };

const QUICK_SPEED_OPTIONS = [0.5, 0.75, 0.85, 1.0, 1.25, 1.5, 2.0] as const;
const QUICK_REPEAT_OPTIONS = [1, 2, 3, 5] as const;
const QUICK_GAP_SECONDS = [1.0, 2.0, 3.0, 5.0] as const;
const QUICK_GAP_RATIOS = [1.0, 1.5, 2.0] as const;

/** 播放模式与设置抽屉入参（完整对齐原 Android `PlaybackModeScreen`）。 */
export interface SettingsSheetProps {
    /** 是否打开。 */
    open: boolean;
    /** 关闭面板。 */
    onClose: () => void;
    /** 后端共享的播放模式预设列表。 */
    presets: PlaybackModePresetDTO[];
    /** 当前实时生效的播放模式参数。 */
    activeMode: ActivePlaybackMode;
    /** 选择某个预设。 */
    onSelectPreset: (preset: PlaybackModePresetDTO) => void;
    /** 实时微调当前播放模式参数。 */
    onUpdateActiveMode: (updater: (cur: ActivePlaybackMode) => ActivePlaybackMode) => void;
    /** 将当前参数覆盖保存到指定预设。 */
    onUpdateCurrentPreset: (presetId: string) => void;
    /** 将当前参数存为新预设。 */
    onSaveAsNewPreset: (name: string) => void;
    /** 删除指定自定义或非默认预设。 */
    onDeletePreset: (presetId: string) => void;
    /** 还原出厂内置预设。 */
    onRestoreBuiltinPresets: () => void;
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
    /** 是否显示中文译文。 */
    showTranslation: boolean;
    /** 切换英文字幕。 */
    onToggleEnglish: () => void;
    /** 切换翻译显示。 */
    onToggleTranslation: () => void;
    /** 当前主题。 */
    theme: AppTheme;
    /** 切换主题。 */
    onChangeTheme: (theme: AppTheme) => void;
}

/** 开关设置行（带主标题、辅助说明与滑动开关）。 */
const SheetSwitchRow = ({
    title,
    subtitle,
    checked,
    onToggle,
}: {
    title: string;
    subtitle: string;
    checked: boolean;
    onToggle: () => void;
}) => (
    <button type="button" className="pm-switch-row" onClick={onToggle}>
        <span className="pm-switch-text">
            <span className="pm-switch-title">{title}</span>
            <span className="pm-switch-sub">{subtitle}</span>
        </span>
        <span className={`drawer-switch${checked ? ' on' : ''}`}>
            <span className="drawer-switch-thumb" />
        </span>
    </button>
);

/**
 * 播放模式与设置抽屉（完整对齐原 Android 端 `PlaybackModeScreen`）。
 *
 * - 预设芯片选中不改尺寸，长按弹窗确认删除；
 * - 「更新当前预设 / 存为新预设」固定常驻，防止布局跳动；
 * - 每句遍数与句末停顿子选项预留固定最小高度，切换模式时下方设置不上下跳动。
 */
const SettingsSheet = ({
    open,
    onClose,
    presets,
    activeMode,
    onSelectPreset,
    onUpdateActiveMode,
    onUpdateCurrentPreset,
    onSaveAsNewPreset,
    onDeletePreset,
    onRestoreBuiltinPresets,
    isTranscribing,
    hasSubtitles,
    onStartTranscription,
    onCancelTranscription,
    showEnglish,
    showTranslation,
    onToggleEnglish,
    onToggleTranslation,
    theme,
    onChangeTheme,
}: SettingsSheetProps) => {
    const [showSaveDialog, setShowSaveDialog] = React.useState(false);
    const [newPresetName, setNewPresetName] = React.useState('');
    const [pendingDeletePreset, setPendingDeletePreset] = React.useState<PlaybackModePresetDTO | null>(null);
    const longPressTimerRef = React.useRef<number | null>(null);
    const longPressedRef = React.useRef(false);

    const activePreset = React.useMemo(
        () => presets.find((p) => p.id === activeMode.activePresetId) ?? null,
        [activeMode.activePresetId, presets],
    );
    const isTweaked = activePreset !== null && !presetMatchesActive(activePreset, activeMode);

    const clearLongPress = (): void => {
        if (longPressTimerRef.current !== null) {
            window.clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
    };

    React.useEffect(() => clearLongPress, []);

    const handlePresetPointerDown = (preset: PlaybackModePresetDTO): void => {
        longPressedRef.current = false;
        clearLongPress();
        if (preset.id === 'normal') {
            return;
        }
        longPressTimerRef.current = window.setTimeout(() => {
            longPressedRef.current = true;
            setPendingDeletePreset(preset);
        }, 520);
    };

    const progressiveRates = activeMode.speed.mode === 'progressive' && activeMode.speed.rates.length > 0
        ? activeMode.speed.rates
        : [0.75, 1.0, 1.25];

    return (
        <div className={`sheet-layer pm-screen-layer${open ? ' open' : ''}`} aria-hidden={!open}>
            <div className="pm-screen" role="dialog" aria-modal={open} aria-label={t('播放模式与设置', 'Playback mode & settings')}>
                {/* 顶栏：右上角关闭按钮与播放页右上角设置入口原位对齐 */}
                <div className="pm-head">
                    <div className="pm-head-text">
                        <div className="sheet-title">{t('播放模式与设置', 'Playback mode & settings')}</div>
                        <div className={`pm-head-sub${isTweaked ? ' tweaked' : ''}`}>
                            {isTweaked
                                ? t('已基于预设微调，实时生效', 'Tweaked from preset · live')
                                : t('所有调整实时生效 · 与电脑端同步', 'Live changes · synced with desktop')}
                        </div>
                    </div>
                    <button
                        type="button"
                        className="mobile-icon-btn"
                        aria-label={t('返回播放页', 'Close')}
                        onClick={onClose}
                    >
                        <X size={20} />
                    </button>
                </div>

                <div className="pm-divider" />

                <div className="pm-scroll">
                    {/* 1. 预设方案列表（双行卡片，长按删除） */}
                    <section className="pm-section">
                        <div className="pm-section-head">
                            <div className="pm-section-title-group">
                                <span className="pm-section-label">{t('预设方案', 'Presets')}</span>
                                <span className="pm-section-hint">{t('长按可删除', 'Long-press to delete')}</span>
                            </div>
                            <button
                                type="button"
                                className="pm-restore-btn"
                                onClick={onRestoreBuiltinPresets}
                            >
                                <RotateCcw size={13} aria-hidden />
                                <span>{t('还原预设', 'Restore')}</span>
                            </button>
                        </div>

                        <div className="pm-preset-grid">
                            {presets.map((preset) => {
                                const selected = preset.id === activeMode.activePresetId;
                                return (
                                    <button
                                        key={preset.id}
                                        type="button"
                                        className={`pm-preset-card${selected ? ' active' : ''}`}
                                        onPointerDown={() => handlePresetPointerDown(preset)}
                                        onPointerUp={clearLongPress}
                                        onPointerLeave={clearLongPress}
                                        onPointerCancel={clearLongPress}
                                        onContextMenu={(e) => {
                                            if (preset.id !== 'normal') {
                                                e.preventDefault();
                                                setPendingDeletePreset(preset);
                                            }
                                        }}
                                        onClick={() => {
                                            if (longPressedRef.current) {
                                                longPressedRef.current = false;
                                                return;
                                            }
                                            onSelectPreset(preset);
                                        }}
                                    >
                                        <span className="pm-preset-name">{getMobilePresetDisplayName(preset)}</span>
                                        <span className="pm-preset-summary">{formatPresetSummary(preset)}</span>
                                    </button>
                                );
                            })}
                        </div>

                        {/* 固定常驻保存操作栏 */}
                        <div className="pm-save-bar">
                            <button
                                type="button"
                                className="pm-outline-btn"
                                disabled={!isTweaked || !activePreset}
                                onClick={() => {
                                    if (activePreset) {
                                        onUpdateCurrentPreset(activePreset.id);
                                    }
                                }}
                            >
                                <Save size={14} aria-hidden />
                                <span>{t('更新当前预设', 'Update preset')}</span>
                            </button>
                            <button
                                type="button"
                                className="pm-outline-btn accent"
                                onClick={() => {
                                    setNewPresetName('');
                                    setShowSaveDialog(true);
                                }}
                            >
                                <Plus size={14} aria-hidden />
                                <span>{t('存为新预设', 'Save as new')}</span>
                            </button>
                        </div>
                    </section>

                    <div className="pm-divider" />

                    {/* 2. 倍速策略（固定 / 递进） */}
                    <section className="pm-section">
                        <div className="pm-section-head">
                            <span className="pm-section-label">{t('倍速', 'Speed')}</span>
                            <div className="pm-segment-row">
                                <button
                                    type="button"
                                    className={`pm-segment-chip${activeMode.speed.mode === 'fixed' ? ' active' : ''}`}
                                    onClick={() => onUpdateActiveMode((cur) => ({
                                        ...cur,
                                        speed: {
                                            mode: 'fixed',
                                            rate: cur.speed.mode === 'fixed' ? cur.speed.rate : (cur.speed.rates[0] ?? 1.0),
                                        },
                                    }))}
                                >
                                    {t('固定倍速', 'Fixed')}
                                </button>
                                <button
                                    type="button"
                                    className={`pm-segment-chip${activeMode.speed.mode === 'progressive' ? ' active' : ''}`}
                                    onClick={() => onUpdateActiveMode((cur) => {
                                        const rates = cur.speed.mode === 'progressive' && cur.speed.rates.length >= 2
                                            ? cur.speed.rates
                                            : [0.75, 1.0, 1.25];
                                        return {
                                            ...cur,
                                            speed: { mode: 'progressive', rates },
                                            repeat: { type: 'count', times: rates.length },
                                        };
                                    })}
                                >
                                    {t('递进倍速', 'Progressive')}
                                </button>
                            </div>
                        </div>

                        {activeMode.speed.mode === 'fixed' ? (
                            <div className="pm-chip-flow">
                                {QUICK_SPEED_OPTIONS.map((rate) => {
                                    const selected = Math.round(activeMode.speed.mode === 'fixed' ? activeMode.speed.rate * 100 : 100) === Math.round(rate * 100);
                                    return (
                                        <button
                                            key={rate}
                                            type="button"
                                            className={`pm-chip${selected ? ' active' : ''}`}
                                            onClick={() => onUpdateActiveMode((cur) => ({
                                                ...cur,
                                                speed: { mode: 'fixed', rate },
                                            }))}
                                        >
                                            {formatSpeedRate(rate)}
                                        </button>
                                    );
                                })}
                            </div>
                        ) : (
                            <div className="pm-prog-list">
                                <div className="pm-slot-note">
                                    {t(
                                        `每句按以下倍速依次播放（共 ${progressiveRates.length} 遍）`,
                                        `Plays each line across these rates (${progressiveRates.length} passes)`,
                                    )}
                                </div>
                                {progressiveRates.map((stepRate, idx) => (
                                    <div key={idx} className="pm-prog-row">
                                        <span className="pm-prog-step">
                                            {t(`第 ${idx + 1} 遍`, `Pass ${idx + 1}`)}
                                        </span>
                                        <div className="pm-prog-controls">
                                            <button
                                                type="button"
                                                className="pm-step-btn"
                                                aria-label={t('减速', 'Slower')}
                                                onClick={() => {
                                                    const next = Math.round((stepRate - 0.05) * 100) / 100;
                                                    if (next < 0.25) {
                                                        return;
                                                    }
                                                    onUpdateActiveMode((cur) => {
                                                        const base = cur.speed.mode === 'progressive' ? [...cur.speed.rates] : [...progressiveRates];
                                                        base[idx] = next;
                                                        return { ...cur, speed: { mode: 'progressive', rates: base } };
                                                    });
                                                }}
                                            >
                                                <Minus size={15} />
                                            </button>
                                            <span className="pm-prog-rate">{formatSpeedRate(stepRate)}</span>
                                            <button
                                                type="button"
                                                className="pm-step-btn"
                                                aria-label={t('加速', 'Faster')}
                                                onClick={() => {
                                                    const next = Math.round((stepRate + 0.05) * 100) / 100;
                                                    if (next > 4.0) {
                                                        return;
                                                    }
                                                    onUpdateActiveMode((cur) => {
                                                        const base = cur.speed.mode === 'progressive' ? [...cur.speed.rates] : [...progressiveRates];
                                                        base[idx] = next;
                                                        return { ...cur, speed: { mode: 'progressive', rates: base } };
                                                    });
                                                }}
                                            >
                                                <Plus size={15} />
                                            </button>
                                            {progressiveRates.length > 2 && (
                                                <button
                                                    type="button"
                                                    className="pm-step-btn muted"
                                                    aria-label={t('移除', 'Remove')}
                                                    onClick={() => onUpdateActiveMode((cur) => {
                                                        const base = (cur.speed.mode === 'progressive' ? [...cur.speed.rates] : [...progressiveRates])
                                                            .filter((_, i) => i !== idx);
                                                        return {
                                                            ...cur,
                                                            speed: { mode: 'progressive', rates: base },
                                                            repeat: { type: 'count', times: base.length },
                                                        };
                                                    })}
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                ))}
                                {progressiveRates.length < 6 && (
                                    <button
                                        type="button"
                                        className="pm-add-step-btn"
                                        onClick={() => onUpdateActiveMode((cur) => {
                                            const base = cur.speed.mode === 'progressive' ? [...cur.speed.rates] : [...progressiveRates];
                                            const nextRate = Math.min(4.0, Math.round(((base[base.length - 1] ?? 1.0) + 0.25) * 100) / 100);
                                            const updated = [...base, nextRate];
                                            return {
                                                ...cur,
                                                speed: { mode: 'progressive', rates: updated },
                                                repeat: { type: 'count', times: updated.length },
                                            };
                                        })}
                                    >
                                        <Plus size={14} aria-hidden />
                                        <span>{t('添加一步倍速', 'Add speed step')}</span>
                                    </button>
                                )}
                            </div>
                        )}
                    </section>

                    {/* 3. 每句遍数（固定高度槽位，防止切换倍速模式跳动） */}
                    <section className="pm-section">
                        <span className="pm-section-label">{t('每句遍数', 'Repeats per line')}</span>
                        <div className="pm-fixed-slot">
                            {activeMode.speed.mode === 'progressive' ? (
                                <div className="pm-slot-note">
                                    {t(
                                        `由递进倍速序列决定（共 ${progressiveRates.length} 遍）`,
                                        `Controlled by progressive speed (${progressiveRates.length} passes)`,
                                    )}
                                </div>
                            ) : (
                                <div className="pm-chip-flow">
                                    {QUICK_REPEAT_OPTIONS.map((times) => {
                                        const selected = activeMode.repeat.type === 'count' && activeMode.repeat.times === times;
                                        return (
                                            <button
                                                key={times}
                                                type="button"
                                                className={`pm-chip${selected ? ' active' : ''}`}
                                                onClick={() => onUpdateActiveMode((cur) => ({
                                                    ...cur,
                                                    repeat: { type: 'count', times },
                                                }))}
                                            >
                                                {t(`${times} 遍`, `${times}×`)}
                                            </button>
                                        );
                                    })}
                                    <button
                                        type="button"
                                        className={`pm-chip${activeMode.repeat.type === 'infinite' ? ' active' : ''}`}
                                        onClick={() => onUpdateActiveMode((cur) => ({
                                            ...cur,
                                            repeat: { type: 'infinite' },
                                        }))}
                                    >
                                        {t('无限循环', 'Infinite')}
                                    </button>
                                </div>
                            )}
                        </div>
                    </section>

                    {/* 4. 句末停顿（子选项预留固定最小高度） */}
                    <section className="pm-section">
                        <span className="pm-section-label">{t('句末停顿', 'End-of-line pause')}</span>
                        <div className="pm-chip-flow">
                            {([
                                ['off', t('无停顿', 'None')],
                                ['fixed', t('固定秒数', 'Fixed')],
                                ['dynamic', t('跟读留白', 'Dynamic')],
                                ['manual', t('手动继续', 'Manual')],
                            ] as const).map(([mode, label]) => (
                                <button
                                    key={mode}
                                    type="button"
                                    className={`pm-chip${activeMode.gap.mode === mode ? ' active' : ''}`}
                                    onClick={() => onUpdateActiveMode((cur) => {
                                        if (mode === 'fixed') {
                                            return { ...cur, gap: { mode: 'fixed', seconds: cur.gap.mode === 'fixed' ? cur.gap.seconds : 2.0 } };
                                        }
                                        if (mode === 'dynamic') {
                                            return { ...cur, gap: { mode: 'dynamic', ratio: cur.gap.mode === 'dynamic' ? cur.gap.ratio : 1.5 } };
                                        }
                                        return { ...cur, gap: { mode } };
                                    })}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>

                        <div className="pm-fixed-slot">
                            {activeMode.gap.mode === 'fixed' ? (
                                <div className="pm-chip-flow">
                                    {QUICK_GAP_SECONDS.map((sec) => {
                                        const selected = activeMode.gap.mode === 'fixed'
                                            && Math.round(activeMode.gap.seconds * 10) === Math.round(sec * 10);
                                        return (
                                            <button
                                                key={sec}
                                                type="button"
                                                className={`pm-chip${selected ? ' active' : ''}`}
                                                onClick={() => onUpdateActiveMode((cur) => ({
                                                    ...cur,
                                                    gap: { mode: 'fixed', seconds: sec },
                                                }))}
                                            >
                                                {`${sec}s`}
                                            </button>
                                        );
                                    })}
                                </div>
                            ) : activeMode.gap.mode === 'dynamic' ? (
                                <div className="pm-chip-flow">
                                    {QUICK_GAP_RATIOS.map((ratio) => {
                                        const selected = activeMode.gap.mode === 'dynamic'
                                            && Math.round(activeMode.gap.ratio * 10) === Math.round(ratio * 10);
                                        return (
                                            <button
                                                key={ratio}
                                                type="button"
                                                className={`pm-chip${selected ? ' active' : ''}`}
                                                onClick={() => onUpdateActiveMode((cur) => ({
                                                    ...cur,
                                                    gap: { mode: 'dynamic', ratio },
                                                }))}
                                            >
                                                {t(`句长 × ${ratio}x`, `Line × ${ratio}x`)}
                                            </button>
                                        );
                                    })}
                                </div>
                            ) : activeMode.gap.mode === 'manual' ? (
                                <div className="pm-slot-note">
                                    {t('每遍播完后自动暂停，点播放或重播继续', 'Auto-pauses after each pass; tap play or replay to continue')}
                                </div>
                            ) : (
                                <div className="pm-slot-note">
                                    {t('播完当前遍后直接重播或进入下一句', 'Immediately replays or advances to the next line')}
                                </div>
                            )}
                        </div>
                    </section>

                    <div className="pm-divider" />

                    {/* 5. 辅助行为与字幕外观开关 */}
                    <section className="pm-section pm-switches">
                        <SheetSwitchRow
                            title={t('跳过句间空隙', 'Skip silent gaps')}
                            subtitle={t('两句之间无字幕留白过长时自动快进到下一句', 'Fast-forward long silent gaps between lines')}
                            checked={activeMode.skipGap}
                            onToggle={() => onUpdateActiveMode((cur) => ({ ...cur, skipGap: !cur.skipGap }))}
                        />
                        <SheetSwitchRow
                            title={t('暂停后回退句首', 'Rewind on resume')}
                            subtitle={t('暂停再继续播放时，从当前句开头重新听', 'Restart current line from the beginning after pausing')}
                            checked={activeMode.rewindOnResume}
                            onToggle={() => onUpdateActiveMode((cur) => ({ ...cur, rewindOnResume: !cur.rewindOnResume }))}
                        />
                        <SheetSwitchRow
                            title={t('显示英文字幕', 'Show English subtitles')}
                            subtitle={t('在主字幕区显示英文原文', 'Display English text in the main subtitle area')}
                            checked={showEnglish}
                            onToggle={onToggleEnglish}
                        />
                        <SheetSwitchRow
                            title={t('显示中文译文', 'Show Chinese translation')}
                            subtitle={t('在主字幕区显示中文翻译', 'Display Chinese translation below English')}
                            checked={showTranslation}
                            onToggle={onToggleTranslation}
                        />
                        <SheetSwitchRow
                            title={t('深色外观', 'Dark theme')}
                            subtitle={t('关闭后切换为暖白浅色主题', 'Turn off for warm light theme')}
                            checked={theme === 'dark'}
                            onToggle={() => onChangeTheme(theme === 'dark' ? 'light' : 'dark')}
                        />
                    </section>

                    <div className="pm-divider" />

                    {/* 6. 电脑端生成字幕入口 */}
                    <section className="pm-section">
                        {isTranscribing ? (
                            <button
                                type="button"
                                className="pm-full-outline-btn"
                                onClick={onCancelTranscription}
                            >
                                <Square size={16} aria-hidden />
                                <span>{t('取消电脑端字幕生成', 'Cancel subtitle generation')}</span>
                            </button>
                        ) : (
                            <button
                                type="button"
                                className="pm-full-outline-btn accent-icon"
                                onClick={() => {
                                    onClose();
                                    onStartTranscription();
                                }}
                            >
                                <Subtitles size={17} aria-hidden />
                                <span>
                                    {hasSubtitles
                                        ? t('重新在电脑端生成字幕', 'Regenerate subtitles on desktop')
                                        : t('在电脑端生成字幕', 'Generate subtitles on desktop')}
                                </span>
                            </button>
                        )}
                    </section>
                </div>
            </div>

            {/* 存为新预设弹窗 */}
            {showSaveDialog && (
                <div className="wander-modal-layer" role="dialog" aria-modal="true" aria-label={t('存为新预设', 'Save as new preset')}>
                    <button
                        type="button"
                        className="wander-modal-backdrop"
                        aria-label={t('关闭', 'Close')}
                        onClick={() => setShowSaveDialog(false)}
                    />
                    <div className="wander-modal-card">
                        <h2 className="wander-modal-title">{t('存为新预设', 'Save as new preset')}</h2>
                        <input
                            type="text"
                            className="pm-dialog-input"
                            value={newPresetName}
                            placeholder={t('留空则按当前参数自动命名', 'Leave blank for auto name')}
                            onChange={(e) => setNewPresetName(e.target.value)}
                        />
                        <div className="wander-modal-actions">
                            <button
                                type="button"
                                className="wander-modal-btn"
                                onClick={() => setShowSaveDialog(false)}
                            >
                                {t('取消', 'Cancel')}
                            </button>
                            <button
                                type="button"
                                className="wander-modal-btn accent"
                                onClick={() => {
                                    onSaveAsNewPreset(newPresetName);
                                    setShowSaveDialog(false);
                                }}
                            >
                                {t('保存', 'Save')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 长按删除预设确认弹窗 */}
            {pendingDeletePreset && (
                <div className="wander-modal-layer" role="dialog" aria-modal="true" aria-label={t('删除预设', 'Delete preset')}>
                    <button
                        type="button"
                        className="wander-modal-backdrop"
                        aria-label={t('关闭', 'Close')}
                        onClick={() => setPendingDeletePreset(null)}
                    />
                    <div className="wander-modal-card">
                        <h2 className="wander-modal-title">{t('删除预设', 'Delete preset')}</h2>
                        <p className="wander-modal-hint">
                            {t(
                                `确定删除预设「${getMobilePresetDisplayName(pendingDeletePreset)}」吗？`,
                                `Delete preset "${getMobilePresetDisplayName(pendingDeletePreset)}"?`,
                            )}
                        </p>
                        <div className="wander-modal-actions">
                            <button
                                type="button"
                                className="wander-modal-btn"
                                onClick={() => setPendingDeletePreset(null)}
                            >
                                {t('取消', 'Cancel')}
                            </button>
                            <button
                                type="button"
                                className="wander-modal-btn danger"
                                onClick={() => {
                                    onDeletePreset(pendingDeletePreset.id);
                                    setPendingDeletePreset(null);
                                }}
                            >
                                {t('删除', 'Delete')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default SettingsSheet;
