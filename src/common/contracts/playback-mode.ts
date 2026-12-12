/**
 * 跨桌面端与手机端共用的播放模式预设契约。
 *
 * 持久化在电脑端 `SettingsStore`（应用 JSON 配置文件）中，桌面端通过 IPC、
 * 手机端通过 HTTP 共同读写同一份预设配置。
 */

/** 播放模式倍速策略（固定倍速或按遍数递进倍速）。 */
export type PlaybackModeSpeedSpec =
    | { mode: 'fixed'; rate: number }
    | { mode: 'progressive'; rates: number[] };

/** 播放模式每句遍数策略（固定遍数或单句无限循环）。 */
export type PlaybackModeRepeatSpec =
    | { type: 'count'; times: number }
    | { type: 'infinite' };

/** 播放模式句末停顿策略（无、固定秒数、动态留白、手动继续）。 */
export type PlaybackModeGapSpec =
    | { mode: 'off' }
    | { mode: 'fixed'; seconds: number }
    | { mode: 'dynamic'; ratio: number }
    | { mode: 'manual' };

/** 单条完整播放模式预设。 */
export interface PlaybackModePresetDTO {
    /** 唯一标识（内置预设使用固定标识，自定义预设使用 custom-* 前缀）。 */
    id: string;
    /** 展示名称；内置预设留空时由各端按标识渲染默认名称。 */
    name: string;
    /** 是否为出厂内置预设。 */
    builtin?: boolean;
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
    /** 是否加入桌面端快捷键循环列表。 */
    inCycle: boolean;
}

/** 电脑端与手机端共用的播放模式配置快照。 */
export interface PlaybackModeConfigSnapshot {
    /** 全部预设列表（含内置与自定义）。 */
    presets: PlaybackModePresetDTO[];
    /** 当前选中的预设标识（可选）。 */
    activePresetId?: string;
    /** 标记该快照是否已由用户或桌面端初始化落盘。 */
    initialized?: boolean;
}

/**
 * 构建 6 套出厂内置播放模式预设（每次返回全新拷贝）。
 *
 * @returns 出厂内置预设列表。
 */
export function createDefaultPlaybackModePresets(): PlaybackModePresetDTO[] {
    return [
        {
            id: 'normal',
            name: '',
            builtin: true,
            speed: { mode: 'fixed', rate: 1.0 },
            repeat: { type: 'count', times: 1 },
            gap: { mode: 'off' },
            skipGap: false,
            rewindOnResume: false,
            inCycle: true,
        },
        {
            id: 'intensive-repeat',
            name: '',
            builtin: true,
            speed: { mode: 'fixed', rate: 1.0 },
            repeat: { type: 'count', times: 3 },
            gap: { mode: 'fixed', seconds: 2.0 },
            skipGap: false,
            rewindOnResume: false,
            inCycle: true,
        },
        {
            id: 'shadowing',
            name: '',
            builtin: true,
            speed: { mode: 'fixed', rate: 1.0 },
            repeat: { type: 'count', times: 3 },
            gap: { mode: 'dynamic', ratio: 1.5 },
            skipGap: false,
            rewindOnResume: false,
            inCycle: true,
        },
        {
            id: 'dictation',
            name: '',
            builtin: true,
            speed: { mode: 'fixed', rate: 0.85 },
            repeat: { type: 'count', times: 2 },
            gap: { mode: 'manual' },
            skipGap: false,
            rewindOnResume: true,
            inCycle: false,
        },
        {
            id: 'progressive-rates',
            name: '',
            builtin: true,
            speed: { mode: 'progressive', rates: [0.75, 1.0, 1.25] },
            repeat: { type: 'count', times: 3 },
            gap: { mode: 'fixed', seconds: 1.0 },
            skipGap: false,
            rewindOnResume: false,
            inCycle: false,
        },
        {
            id: 'binge-listening',
            name: '',
            builtin: true,
            speed: { mode: 'fixed', rate: 1.25 },
            repeat: { type: 'count', times: 1 },
            gap: { mode: 'off' },
            skipGap: true,
            rewindOnResume: false,
            inCycle: false,
        },
    ];
}

/**
 * 校验单条播放模式预设的结构完整性，防止残缺字段落盘导致客户端崩溃。
 *
 * @param raw 待校验对象。
 * @returns 结构合法的预设对象。
 * @throws 关键字段缺失或类型不合法时抛出。
 */
function assertValidPreset(raw: unknown): PlaybackModePresetDTO {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('播放模式预设条目必须是对象');
    }
    const preset = raw as Record<string, unknown>;
    if (typeof preset.id !== 'string' || preset.id.trim() === '') {
        throw new Error('播放模式预设缺少合法标识');
    }

    const speed = preset.speed as Record<string, unknown> | undefined;
    if (!speed || typeof speed !== 'object' || (speed.mode !== 'fixed' && speed.mode !== 'progressive')) {
        throw new Error(`播放模式预设 ${preset.id} 缺少合法的 speed 配置`);
    }
    const normalizedSpeed: PlaybackModeSpeedSpec = speed.mode === 'progressive'
        ? {
            mode: 'progressive',
            rates: Array.isArray(speed.rates) && speed.rates.length >= 2 && speed.rates.every((r) => typeof r === 'number' && Number.isFinite(r))
                ? (speed.rates as number[])
                : (() => { throw new Error(`播放模式预设 ${preset.id} 的递进倍速列表非法`); })(),
        }
        : {
            mode: 'fixed',
            rate: typeof speed.rate === 'number' && Number.isFinite(speed.rate)
                ? speed.rate
                : (() => { throw new Error(`播放模式预设 ${preset.id} 的固定倍速非法`); })(),
        };

    const repeat = preset.repeat as Record<string, unknown> | undefined;
    if (!repeat || typeof repeat !== 'object' || (repeat.type !== 'count' && repeat.type !== 'infinite')) {
        throw new Error(`播放模式预设 ${preset.id} 缺少合法的 repeat 配置`);
    }
    const normalizedRepeat: PlaybackModeRepeatSpec = repeat.type === 'infinite'
        ? { type: 'infinite' }
        : {
            type: 'count',
            times: typeof repeat.times === 'number' && Number.isInteger(repeat.times) && repeat.times >= 1
                ? repeat.times
                : (() => { throw new Error(`播放模式预设 ${preset.id} 的遍数非法`); })(),
        };

    const gap = preset.gap as Record<string, unknown> | undefined;
    if (
        !gap
        || typeof gap !== 'object'
        || (gap.mode !== 'off' && gap.mode !== 'fixed' && gap.mode !== 'dynamic' && gap.mode !== 'manual')
    ) {
        throw new Error(`播放模式预设 ${preset.id} 缺少合法的 gap 配置`);
    }
    let normalizedGap: PlaybackModeGapSpec;
    if (gap.mode === 'fixed') {
        if (typeof gap.seconds !== 'number' || !Number.isFinite(gap.seconds)) {
            throw new Error(`播放模式预设 ${preset.id} 的固定停顿秒数非法`);
        }
        normalizedGap = { mode: 'fixed', seconds: gap.seconds };
    } else if (gap.mode === 'dynamic') {
        if (typeof gap.ratio !== 'number' || !Number.isFinite(gap.ratio)) {
            throw new Error(`播放模式预设 ${preset.id} 的动态留白倍率非法`);
        }
        normalizedGap = { mode: 'dynamic', ratio: gap.ratio };
    } else if (gap.mode === 'manual') {
        normalizedGap = { mode: 'manual' };
    } else {
        normalizedGap = { mode: 'off' };
    }

    return {
        id: preset.id,
        name: typeof preset.name === 'string' ? preset.name : '',
        builtin: typeof preset.builtin === 'boolean' ? preset.builtin : undefined,
        speed: normalizedSpeed,
        repeat: normalizedRepeat,
        gap: normalizedGap,
        skipGap: Boolean(preset.skipGap),
        rewindOnResume: Boolean(preset.rewindOnResume),
        inCycle: typeof preset.inCycle === 'boolean' ? preset.inCycle : true,
    };
}

/**
 * 从 SettingsStore 持久化字符串解析播放模式预设快照。
 *
 * 未初始化（空字符串）时返回 6 套默认预设并将 `initialized` 置为 false，
 * 便于桌面端首次升级时把旧版浏览器本地缓存的自定义预设迁移进后端 JSON。
 *
 * @param raw 持久化 JSON 字符串。
 * @returns 播放模式配置快照。
 */
export function parsePlaybackModeConfig(raw: string): PlaybackModeConfigSnapshot {
    const trimmed = raw.trim();
    if (trimmed === '') {
        return {
            presets: createDefaultPlaybackModePresets(),
            activePresetId: 'normal',
            initialized: false,
        };
    }
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('播放模式预设配置格式非法');
    }
    const candidate = parsed as Partial<PlaybackModeConfigSnapshot>;
    if (!Array.isArray(candidate.presets) || candidate.presets.length === 0) {
        throw new Error('播放模式预设列表不能为空');
    }
    return {
        presets: candidate.presets.map((item) => assertValidPreset(item)),
        activePresetId: typeof candidate.activePresetId === 'string' && candidate.activePresetId.trim() !== ''
            ? candidate.activePresetId
            : 'normal',
        initialized: true,
    };
}

/**
 * 校验并序列化播放模式预设快照为 JSON 字符串。
 *
 * @param snapshot 待保存的播放模式快照。
 * @returns 序列化后的 JSON 字符串。
 */
export function serializePlaybackModeConfig(snapshot: PlaybackModeConfigSnapshot): string {
    if (!Array.isArray(snapshot.presets) || snapshot.presets.length === 0) {
        throw new Error('播放模式预设列表不能为空');
    }
    const normalized: PlaybackModeConfigSnapshot = {
        presets: snapshot.presets.map((item) => assertValidPreset(item)),
        activePresetId: typeof snapshot.activePresetId === 'string' && snapshot.activePresetId.trim() !== ''
            ? snapshot.activePresetId
            : 'normal',
        initialized: true,
    };
    return JSON.stringify(normalized);
}
