import React from 'react';
import {
    BookOpen,
    Captions,
    Languages,
    Moon,
    SkipForward,
    Rewind,
    PictureInPicture2,
    Minus,
    Plus,
    RotateCcw,
    Save,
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

const QUICK_SPEED_OPTIONS = [0.5, 0.75, 0.8, 0.85, 1.0, 1.25, 1.5, 1.75, 2.0] as const;
const QUICK_REPEAT_OPTIONS = [1, 2, 3, 5] as const;
const QUICK_GAP_SECONDS = [1.0, 2.0, 3.0, 5.0] as const;
const QUICK_GAP_RATIOS = [1.0, 1.5, 2.0] as const;

/** 手指移动超过此距离才判断拖动方向，单位为页面像素。 */
const DRAG_THRESHOLD = 8;

/** 滑杆按下时暂存原生控件给出的数值，轻点松手或确认横拖后才提交，纵向滚动不改设置。 */
const FineTune = ({ label, value, min, max, step, display, onChange }: {
    label: string;
    value: number;
    min: number;
    max: number;
    step: number;
    display: string;
    onChange: (value: number) => void;
}) => {
    const touch = React.useRef<{ x: number; y: number; pending: number | null; cancelled?: boolean } | null>(null);
    return (
        <div className="pm-fine">
            <button type="button" className="pm-step-btn" disabled={value <= min}
                aria-label={t(`降低${label}`, `Decrease ${label}`)}
                onClick={() => onChange(Math.max(min, Number((value - step).toFixed(2))))}>
                <Minus size={17} />
            </button>
            <input type="range" min={min} max={max} step={step} value={value}
                aria-label={label} aria-valuetext={display}
                style={{ backgroundSize: `${100 * (value - min) / (max - min)}% 5px, 100% 5px` }}
                onPointerDown={(event) => {
                    if (event.pointerType !== 'touch') return;
                    touch.current = { x: event.clientX, y: event.clientY, pending: null };
                }}
                onPointerMove={(event) => {
                    const start = touch.current;
                    if (!start || start.cancelled) return;
                    const dx = Math.abs(event.clientX - start.x);
                    const dy = Math.abs(event.clientY - start.y);
                    if (dx >= DRAG_THRESHOLD && dx > dy * 1.5) {
                        touch.current = null;
                        if (start.pending !== null) onChange(start.pending);
                    } else if (dy >= DRAG_THRESHOLD) {
                        start.cancelled = true;
                    }
                }}
                onPointerCancel={() => { touch.current = null; }}
                onPointerUp={() => {
                    const start = touch.current;
                    touch.current = null;
                    if (start && !start.cancelled && start.pending !== null) onChange(start.pending);
                }}
                onChange={(event) => {
                    const next = event.currentTarget.valueAsNumber;
                    if (touch.current) touch.current.pending = next;
                    else onChange(next);
                }} />
            <button type="button" className="pm-step-btn" disabled={value >= max}
                aria-label={t(`提高${label}`, `Increase ${label}`)}
                onClick={() => onChange(Math.min(max, Number((value + step).toFixed(2))))}>
                <Plus size={17} />
            </button>
            <output>{display}</output>
        </div>
    );
};

/** 播放模式与设置抽屉入参，播客视图独立于训练预设。 */
export interface SettingsSheetProps {
    podcast: boolean;
    showFloating: boolean;
    /** 可在任何文件中修改，只有视频播客实际显示小窗。 */
    onToggleFloating: () => void;
    /** 媒体加载失败时禁用切换，字幕生成不影响播客模式。 */
    onTogglePodcast?: () => void;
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
    /** 字幕任务状态文案，空值表示没有运行中的任务。 */
    transcriptionBadge: string | null;
    /** 仅在分块识别阶段显示实际百分比，其他阶段使用呼吸动效。 */
    transcriptionProgress: number | null;
    /** 查询、启动或取消尚未返回时禁止重复操作。 */
    transcriptionPending: boolean;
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

/** 仅开关本身响应点按，标题和图标可用于滚动，读屏仍可获取名称与说明。 */
const SheetSwitchRow = ({
    title,
    subtitle,
    icon,
    checked,
    onToggle,
}: {
    title: string;
    subtitle?: string;
    icon: React.ReactNode;
    checked: boolean;
    onToggle?: () => void;
}) => {
    const descriptionId = React.useId();
    return (
        <div className="pm-switch-row">
            {icon}
            <span className="pm-switch-title">{title}</span>
            {subtitle && <span id={descriptionId} hidden>{subtitle}</span>}
            <button type="button" role="switch" disabled={!onToggle} aria-checked={checked} aria-label={title}
                aria-describedby={subtitle ? descriptionId : undefined}
                className={`drawer-switch${checked ? ' on' : ''}`} onClick={onToggle}>
                <span className="drawer-switch-thumb" />
            </button>
        </div>
    );
};

/**
 * 播放模式与设置抽屉，当前文件的视图开关不写入共享训练预设。
 *
 * - 启动字幕生成后保留设置面板，在原位展示进度，点按原按钮即可停止任务；
 * - 预设芯片选中不改尺寸，长按弹窗确认删除；
 * - 「更新当前预设 / 存为新预设」固定常驻，防止布局跳动；
 * - 每句遍数与句末停顿子选项预留固定最小高度，切换模式时下方设置不上下跳动。
 */
const SettingsSheet = ({
    podcast,
    showFloating,
    onToggleFloating,
    onTogglePodcast,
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
    transcriptionBadge,
    transcriptionProgress,
    transcriptionPending,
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
            <div className="pm-screen" role="dialog" aria-modal={open} aria-label={t('播放设置', 'Playback settings')}>
                {/* 顶栏：右上角关闭按钮与播放页右上角设置入口原位对齐 */}
                <div className="pm-head">
                    <div className="sheet-title">{t('播放设置', 'Playback settings')}</div>
                    <button
                        type="button"
                        className="mobile-icon-btn"
                        aria-label={t('返回播放页', 'Close')}
                        onClick={onClose}
                    >
                        <X size={20} />
                    </button>
                </div>

                <div className="pm-scroll">
                    <section className="pm-options" aria-label={t('播放选项', 'Playback options')}>
                        <SheetSwitchRow
                            icon={<BookOpen size={18} aria-hidden />}
                            title={t('播客模式', 'Podcast')}
                            checked={podcast}
                            onToggle={onTogglePodcast}
                        />
                        <SheetSwitchRow
                            icon={<PictureInPicture2 size={18} aria-hidden />}
                            title={t('播客小窗', 'Mini player')}
                            checked={showFloating}
                            onToggle={onToggleFloating}
                        />
                        <SheetSwitchRow
                            icon={<Captions size={18} aria-hidden />}
                            title={t('显示英文字幕', 'English text')}
                            subtitle={t('在字幕和播客中显示英文原文', 'Show English in subtitles and podcasts')}
                            checked={showEnglish}
                            onToggle={onToggleEnglish}
                        />
                        <SheetSwitchRow
                            icon={<Languages size={18} aria-hidden />}
                            title={t('显示中文译文', 'Chinese text')}
                            subtitle={t('在字幕和播客中显示中文翻译', 'Show Chinese in subtitles and podcasts')}
                            checked={showTranslation}
                            onToggle={onToggleTranslation}
                        />
                        <SheetSwitchRow
                            icon={<SkipForward size={18} aria-hidden />}
                            title={t('跳过句间空隙', 'Skip silent gaps')}
                            subtitle={t('两句之间无字幕留白过长时自动快进到下一句', 'Fast-forward long silent gaps between lines')}
                            checked={activeMode.skipGap}
                            onToggle={() => onUpdateActiveMode((cur) => ({ ...cur, skipGap: !cur.skipGap }))}
                        />
                        <SheetSwitchRow
                            icon={<Rewind size={18} aria-hidden />}
                            title={t('暂停回句首', 'Rewind on resume')}
                            subtitle={t('暂停再继续播放时，从当前句开头重新听', 'Restart current line from the beginning after pausing')}
                            checked={activeMode.rewindOnResume}
                            onToggle={() => onUpdateActiveMode((cur) => ({ ...cur, rewindOnResume: !cur.rewindOnResume }))}
                        />
                        <SheetSwitchRow
                            icon={<Moon size={18} aria-hidden />}
                            title={t('深色外观', 'Dark theme')}
                            subtitle={t('关闭后切换为暖白浅色主题', 'Turn off for warm light theme')}
                            checked={theme === 'dark'}
                            onToggle={() => onChangeTheme(theme === 'dark' ? 'light' : 'dark')}
                        />
                        {transcriptionBadge ? (
                            <button type="button" className="pm-transcription-status"
                                disabled={transcriptionPending} onClick={onCancelTranscription}
                                aria-label={transcriptionPending ? transcriptionBadge
                                    : t(`取消字幕生成，${transcriptionBadge}`, `Cancel subtitle generation, ${transcriptionBadge}`)}
                                data-progress={transcriptionProgress ?? undefined}>
                                {/* 切换阶段时重建填充层，避免从整条呼吸底色倒退到首次进度。 */}
                                <span key={transcriptionProgress === null ? 'waiting' : 'progress'}
                                    aria-hidden className="pm-transcription-fill"
                                    style={transcriptionProgress === null ? undefined : { width: `${transcriptionProgress}%` }} />
                                <Captions size={18} aria-hidden />
                                <span>{transcriptionBadge}</span>
                            </button>
                        ) : (
                            <button type="button" className="pm-subtitle-action"
                                disabled={transcriptionPending} onClick={onStartTranscription}>
                                <Captions size={18} aria-hidden />
                                <span>
                                    {hasSubtitles
                                        ? t('重新生成字幕', 'Redo subtitles')
                                        : t('生成字幕', 'Generate subtitles')}
                                </span>
                            </button>
                        )}
                    </section>

                    <section className="pm-mode" aria-label={t('播放模式', 'Playback mode')}>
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
                                <>
                                    <FineTune label={t('固定倍速', 'Fixed speed')} min={0.25} max={4} step={0.05}
                                        value={activeMode.speed.rate} display={formatSpeedRate(activeMode.speed.rate)}
                                        onChange={(rate) => onUpdateActiveMode((cur) => ({ ...cur, speed: { mode: 'fixed', rate } }))} />
                                    <div className="pm-speed-options">
                                        {QUICK_SPEED_OPTIONS.map((rate) => (
                                            <button key={rate} type="button"
                                                aria-pressed={activeMode.speed.mode === 'fixed' && activeMode.speed.rate === rate}
                                                onClick={() => onUpdateActiveMode((cur) => ({ ...cur, speed: { mode: 'fixed', rate } }))}>
                                                {formatSpeedRate(rate)}
                                            </button>
                                        ))}
                                    </div>
                                </>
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
                                            <FineTune label={t(`第 ${idx + 1} 遍倍速`, `Pass ${idx + 1} speed`)}
                                                min={0.25} max={4} step={0.05} value={stepRate} display={formatSpeedRate(stepRate)}
                                                onChange={(rate) => onUpdateActiveMode((cur) => {
                                                    if (cur.speed.mode !== 'progressive') return cur;
                                                    const rates = [...cur.speed.rates];
                                                    rates[idx] = rate;
                                                    return { ...cur, speed: { mode: 'progressive', rates } };
                                                })} />
                                            <div className="pm-prog-controls">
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
                            {activeMode.speed.mode === 'fixed' && activeMode.repeat.type === 'count' && (
                                <FineTune label={t('每句遍数', 'Repeats per line')} min={1} max={20} step={1}
                                    value={activeMode.repeat.times} display={t(`${activeMode.repeat.times} 遍`, `${activeMode.repeat.times}×`)}
                                    onChange={(times) => onUpdateActiveMode((cur) => ({ ...cur, repeat: { type: 'count', times } }))} />
                            )}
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

                            {activeMode.gap.mode === 'fixed' && (
                                <FineTune label={t('固定停顿', 'Pause duration')} min={0.5} max={30} step={0.5}
                                    value={activeMode.gap.seconds} display={`${activeMode.gap.seconds}s`}
                                    onChange={(seconds) => onUpdateActiveMode((cur) => ({ ...cur, gap: { mode: 'fixed', seconds } }))} />
                            )}
                            {activeMode.gap.mode === 'dynamic' && (
                                <FineTune label={t('跟读留白', 'Pause ratio')} min={0.5} max={3} step={0.1}
                                    value={activeMode.gap.ratio} display={formatSpeedRate(activeMode.gap.ratio)}
                                    onChange={(ratio) => onUpdateActiveMode((cur) => ({ ...cur, gap: { mode: 'dynamic', ratio } }))} />
                            )}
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
