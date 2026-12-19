import { injectable } from 'inversify';
import { getMainLogger } from '@/backend/infrastructure/logger';
import type {
    FallbackFeature,
    FallbackTarget,
    ResourceFallbackSnapshot,
    ResourceFallbackState,
} from '@/common/contracts/resource-fallback';

/** 字幕回退提示在设置页保留十分钟，不参与翻译请求的调度。 */
const FALLBACK_NOTICE_MS = 10 * 60 * 1000;

/** 仅记录字幕翻译的临时回退提示，不改变用户配置。 */
export default interface ResourceFallbackService {
    /** 读取全部功能的回退状态，供设置页展示。 */
    getSnapshot(): ResourceFallbackSnapshot;
    /**
     * 登记一次字幕翻译回退。
     *
     * @param feature 功能标识。
     * @param from 出问题的资源档位（引擎名或模型标识）。
     * @param to 实际落到的基础资源。
     * @param reason 失败原因，仅用于排查。
     */
    markFallback(feature: FallbackFeature, from: string, to: FallbackTarget, reason: string): void;
    /** 原资源恢复正常时清除该功能的回退状态。 */
    clear(feature: FallbackFeature): void;
}

/** 保留最近的字幕回退状态，资源恢复或提示到期时清除。 */
@injectable()
export class ResourceFallbackServiceImpl implements ResourceFallbackService {
    private readonly logger = getMainLogger('ResourceFallback');
    private readonly states = new Map<FallbackFeature, ResourceFallbackState>();

    /** 读取设置页提示，过期后清除，不干预下一次请求。 */
    public getSnapshot(): ResourceFallbackSnapshot {
        const state = this.states.get('subtitleTranslation');
        if (state && state.until <= Date.now()) this.states.delete('subtitleTranslation');
        return { subtitleTranslation: this.states.get('subtitleTranslation') ?? null };
    }

    /** 同一资源连续失败时，保留首次回退的原因和提示时间。 */
    public markFallback(feature: FallbackFeature, from: string, to: FallbackTarget, reason: string): void {
        const now = Date.now();
        const previous = this.states.get(feature);
        if (previous && previous.from === from && previous.until > now) {
            return;
        }
        this.states.set(feature, {
            feature,
            from,
            to,
            reason,
            at: now,
            until: now + FALLBACK_NOTICE_MS,
        });
        this.logger.warn('资源不可用，已回退到基础资源', { feature, from, to, reason });
    }

    public clear(feature: FallbackFeature): void {
        if (this.states.delete(feature)) {
            this.logger.info('原资源恢复正常，清除回退状态', { feature });
        }
    }
}
