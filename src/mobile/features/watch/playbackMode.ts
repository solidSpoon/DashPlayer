import type {
    PlaybackModeGapSpec,
    PlaybackModePresetDTO,
    PlaybackModeRepeatSpec,
    PlaybackModeSpeedSpec,
} from '@/common/contracts/playback-mode';
import { t } from '../../shared/lib';

/** 当前生效的实时播放模式参数（允许基于某个预设临时微调）。 */
export interface ActivePlaybackMode {
    /** 当前关联的预设 ID。 */
    activePresetId: string;
    /** 倍速策略。 */
    speed: PlaybackModeSpeedSpec;
    /** 每句遍数策略。 */
    repeat: PlaybackModeRepeatSpec;
    /** 句末停顿策略。 */
    gap: PlaybackModeGapSpec;
    /** 跳过句间空隙。 */
    skipGap: boolean;
    /** 暂停后回退句首。 */
    rewindOnResume: boolean;
}

/** 默认实时播放模式（常规观看）。 */
export const DEFAULT_ACTIVE_PLAYBACK_MODE: ActivePlaybackMode = {
    activePresetId: 'normal',
    speed: { mode: 'fixed', rate: 1.0 },
    repeat: { type: 'count', times: 1 },
    gap: { mode: 'off' },
    skipGap: false,
    rewindOnResume: false,
};

const BUILTIN_PRESET_NAMES: Record<string, [string, string]> = {
    normal: ['常规观看', 'Normal'],
    'intensive-repeat': ['精听复读', 'Intensive repeat'],
    shadowing: ['影子跟读', 'Shadowing'],
    dictation: ['逐句听写', 'Dictation'],
    'progressive-rates': ['递进倍速', 'Progressive rates'],
    'binge-listening': ['紧凑泛听', 'Binge listening'],
};

/**
 * 格式化倍速展示文本（例如 `1x`、`0.75x`、`1.25x`）。
 *
 * @param rate 倍速数值。
 * @returns 规范化倍速文本。
 */
export const formatSpeedRate = (rate: number): string => {
    const rounded = Math.round(rate * 100) / 100;
    return `${rounded}×`;
};

/**
 * 解析播放模式预设的本地化展示名称。
 *
 * @param preset 预设对象。
 * @returns 展示名称。
 */
export const getMobilePresetDisplayName = (preset: PlaybackModePresetDTO): string => {
    const builtin = BUILTIN_PRESET_NAMES[preset.id];
    if (builtin && (!preset.name.trim() || preset.name.trim() === builtin[0])) {
        return t(builtin[0], builtin[1]);
    }
    return preset.name.trim() || preset.id;
};

/**
 * 生成预设卡片下方的一行精简参数摘要。
 *
 * @param preset 预设对象。
 * @returns 摘要文案（如 `1× · 3遍 · 2s停顿`）。
 */
export const formatPresetSummary = (preset: PlaybackModePresetDTO): string => {
    const parts: string[] = [];
    if (preset.speed.mode === 'progressive') {
        const rates = preset.speed.rates.map(formatSpeedRate).join('→');
        parts.push(rates);
    } else {
        parts.push(formatSpeedRate(preset.speed.rate));
        if (preset.repeat.type === 'infinite') {
            parts.push(t('无限循环', 'Loop'));
        } else if (preset.repeat.times > 1) {
            parts.push(t(`${preset.repeat.times}遍`, `${preset.repeat.times}x`));
        }
    }

    if (preset.gap.mode === 'fixed') {
        parts.push(t(`${preset.gap.seconds}s停顿`, `${preset.gap.seconds}s gap`));
    } else if (preset.gap.mode === 'dynamic') {
        parts.push(t(`留白${preset.gap.ratio}×`, `Gap ${preset.gap.ratio}×`));
    } else if (preset.gap.mode === 'manual') {
        parts.push(t('手动继续', 'Manual'));
    }

    if (preset.skipGap) {
        parts.push(t('跳空隙', 'Skip gap'));
    }
    return parts.join(' · ');
};

/**
 * 将预设对象转换为当前实时生效的播放模式。
 *
 * @param preset 目标预设。
 * @returns 拷贝后的实时播放模式。
 */
export const presetToActiveMode = (preset: PlaybackModePresetDTO): ActivePlaybackMode => ({
    activePresetId: preset.id,
    speed: preset.speed.mode === 'progressive'
        ? { mode: 'progressive', rates: [...preset.speed.rates] }
        : { mode: 'fixed', rate: preset.speed.rate },
    repeat: preset.repeat.type === 'infinite'
        ? { type: 'infinite' }
        : { type: 'count', times: preset.repeat.times },
    gap: preset.gap.mode === 'fixed'
        ? { mode: 'fixed', seconds: preset.gap.seconds }
        : preset.gap.mode === 'dynamic'
            ? { mode: 'dynamic', ratio: preset.gap.ratio }
            : { mode: preset.gap.mode },
    skipGap: preset.skipGap,
    rewindOnResume: preset.rewindOnResume,
});

/**
 * 判断某个预设的参数与当前实时模式是否完全一致（用于判定是否处于“已微调”状态）。
 *
 * @param preset 预设对象。
 * @param active 当前实时模式。
 * @returns 完全一致返回 true。
 */
export const presetMatchesActive = (preset: PlaybackModePresetDTO, active: ActivePlaybackMode): boolean => {
    if (preset.skipGap !== active.skipGap || preset.rewindOnResume !== active.rewindOnResume) {
        return false;
    }
    if (preset.speed.mode !== active.speed.mode) {
        return false;
    }
    if (preset.speed.mode === 'fixed' && active.speed.mode === 'fixed') {
        if (Math.round(preset.speed.rate * 100) !== Math.round(active.speed.rate * 100)) {
            return false;
        }
    } else if (preset.speed.mode === 'progressive' && active.speed.mode === 'progressive') {
        if (preset.speed.rates.length !== active.speed.rates.length) {
            return false;
        }
        for (let i = 0; i < preset.speed.rates.length; i += 1) {
            if (Math.round(preset.speed.rates[i] * 100) !== Math.round(active.speed.rates[i] * 100)) {
                return false;
            }
        }
    }
    if (preset.repeat.type !== active.repeat.type) {
        return false;
    }
    if (preset.repeat.type === 'count' && active.repeat.type === 'count' && preset.repeat.times !== active.repeat.times) {
        return false;
    }
    if (preset.gap.mode !== active.gap.mode) {
        return false;
    }
    if (preset.gap.mode === 'fixed' && active.gap.mode === 'fixed') {
        if (Math.round(preset.gap.seconds * 10) !== Math.round(active.gap.seconds * 10)) {
            return false;
        }
    }
    if (preset.gap.mode === 'dynamic' && active.gap.mode === 'dynamic') {
        if (Math.round(preset.gap.ratio * 10) !== Math.round(active.gap.ratio * 10)) {
            return false;
        }
    }
    return true;
};

/**
 * 用户未填预设名时，按当前参数自动生成可读名称。
 *
 * @param active 当前实时模式。
 * @returns 自动生成的预设名称。
 */
export const generateAutoPresetName = (active: ActivePlaybackMode): string => {
    const parts: string[] = [];
    if (active.speed.mode === 'progressive') {
        parts.push(t(`递进${active.speed.rates.length}遍`, `Prog ${active.speed.rates.length}x`));
    } else {
        parts.push(formatSpeedRate(active.speed.rate));
        if (active.repeat.type === 'infinite') {
            parts.push(t('循环', 'Loop'));
        } else if (active.repeat.times > 1) {
            parts.push(t(`${active.repeat.times}遍`, `${active.repeat.times}x`));
        }
    }
    if (active.gap.mode === 'manual') {
        parts.push(t('手动停', 'Manual'));
    } else if (active.gap.mode === 'fixed') {
        parts.push(`${active.gap.seconds}s`);
    } else if (active.gap.mode === 'dynamic') {
        parts.push(`${active.gap.ratio}×`);
    }
    return parts.join(' ');
};
