/** 支持自动回退的功能。 */
export type FallbackFeature = 'subtitleTranslation';

/** 回退时落到的基础资源。 */
export type FallbackTarget = 'local-mt';

/** 某个功能当前的回退状态。 */
export interface ResourceFallbackState {
    /** 功能标识。 */
    feature: FallbackFeature;
    /** 出问题的一档资源：`openai`、`local` 或具体模型标识。 */
    from: string;
    /** 实际落到的基础资源。 */
    to: FallbackTarget;
    /** 失败原因，用于排查，不直接展示给用户。 */
    reason: string;
    /** 回退发生时间（毫秒时间戳）。 */
    at: number;
    /** 设置页提示的过期时间（毫秒时间戳），不影响下一批字幕翻译。 */
    until: number;
}

/** 按功能索引的回退状态；未回退的功能为 null。 */
export type ResourceFallbackSnapshot = Record<FallbackFeature, ResourceFallbackState | null>;
