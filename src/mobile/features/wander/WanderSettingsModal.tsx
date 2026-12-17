import React from 'react';
import { t } from '../../shared/lib';
import type { WanderPlan } from './wanderSession';

/** 漫游会话统计展示快照。 */
export interface WanderSessionStats {
    /** 已浏览去重单词数。 */
    seenCount: number;
    /** 本次标记已熟悉单词数。 */
    masteredCount: number;
    /** 已实际播放过的片段数。 */
    playedCount: number;
    /** 实际播放累计时长（毫秒）。 */
    elapsedMs: number;
}

/** 漫游设置与统计弹窗入参。 */
export interface WanderSettingsModalProps {
    /** 是否展示弹窗。 */
    open: boolean;
    /** 当前自动漫游规则。 */
    plan: WanderPlan;
    /** 当前会话统计快照。 */
    stats: WanderSessionStats;
    /** 是否正在加载或切换单词。 */
    busy: boolean;
    /** 更新自动漫游规则。 */
    onUpdatePlan: (nextPlan: WanderPlan) => void;
    /** 刷新可用词库。 */
    onRefresh: () => void;
    /** 关闭弹窗。 */
    onClose: () => void;
}

/**
 * 词汇漫游设置与本次学习统计弹窗。
 */
const WanderSettingsModal = ({
    open,
    plan,
    stats,
    busy,
    onUpdatePlan,
    onRefresh,
    onClose,
}: WanderSettingsModalProps) => {
    if (!open) {
        return null;
    }

    const totalSeconds = Math.floor(stats.elapsedMs / 1000);

    return (
        <div
            className="wander-modal-layer"
            role="dialog"
            aria-modal="true"
            aria-label={t('漫游设置', 'Wander settings')}
        >
            <button
                type="button"
                className="wander-modal-backdrop"
                aria-label={t('关闭弹窗', 'Close dialog')}
                onClick={onClose}
            />
            <div className="wander-modal-card">
                <h2 className="wander-modal-title">{t('漫游设置', 'Wander settings')}</h2>

                <div className="wander-modal-body">
                    <button
                        type="button"
                        className="wander-switch-row"
                        role="switch"
                        aria-checked={plan.enabled}
                        onClick={() => onUpdatePlan({ ...plan, enabled: !plan.enabled })}
                    >
                        <span className="wander-switch-label">{t('自动漫游', 'Auto wander')}</span>
                        <span className={`drawer-switch${plan.enabled ? ' on' : ''}`}>
                            <span className="drawer-switch-thumb" />
                        </span>
                    </button>

                    {plan.enabled && (
                        <>
                            <p className="wander-modal-hint">
                                {t('按当前循环模式播放，达到次数后切换。', 'Follows current loop mode and switches after repeats.')}
                            </p>

                            <div className="wander-choice-group">
                                <div className="wander-choice-label">{t('每个片段播放次数', 'Repeats per clip')}</div>
                                <div className="wander-choice-row">
                                    {[1, 2, 3].map((value) => (
                                        <button
                                            key={value}
                                            type="button"
                                            className={`wander-choice-chip${plan.repeats === value ? ' active' : ''}`}
                                            onClick={() => onUpdatePlan({ ...plan, repeats: value })}
                                        >
                                            {value}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="wander-choice-group">
                                <div className="wander-choice-label">{t('每个单词的片段数', 'Clips per word')}</div>
                                <div className="wander-choice-row">
                                    {([1, 3, null] as const).map((value) => (
                                        <button
                                            key={value === null ? 'all' : value}
                                            type="button"
                                            className={`wander-choice-chip${plan.clips === value ? ' active' : ''}`}
                                            onClick={() => onUpdatePlan({ ...plan, clips: value })}
                                        >
                                            {value === null ? t('全部', 'All') : value}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="wander-choice-group">
                                <div className="wander-choice-label">{t('切换前停顿（秒）', 'Pause before switch (s)')}</div>
                                <div className="wander-choice-row">
                                    {[0, 2, 5].map((value) => (
                                        <button
                                            key={value}
                                            type="button"
                                            className={`wander-choice-chip${plan.pauseSeconds === value ? ' active' : ''}`}
                                            onClick={() => onUpdatePlan({ ...plan, pauseSeconds: value })}
                                        >
                                            {value}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </>
                    )}

                    <div className="wander-modal-divider" />

                    <div className="wander-stats-section">
                        <div className="wander-stats-title">{t('本次漫游', 'This session')}</div>
                        <div className="wander-stats-primary">
                            {t(
                                `已浏览 ${stats.seenCount} 词 · 已熟悉 ${stats.masteredCount} 词`,
                                `Seen ${stats.seenCount} · Mastered ${stats.masteredCount}`,
                            )}
                        </div>
                        <div className="wander-stats-secondary">
                            {t(
                                `已播放 ${stats.playedCount} 个片段 · ${Math.floor(totalSeconds / 60)} 分 ${totalSeconds % 60} 秒`,
                                `${stats.playedCount} clips played · ${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`,
                            )}
                        </div>
                    </div>
                </div>

                <div className="wander-modal-actions">
                    <button
                        type="button"
                        className="wander-modal-btn"
                        disabled={busy}
                        onClick={() => {
                            onClose();
                            onRefresh();
                        }}
                    >
                        {t('刷新词库', 'Refresh')}
                    </button>
                    <button
                        type="button"
                        className="wander-modal-btn accent"
                        onClick={onClose}
                    >
                        {t('完成', 'Done')}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default WanderSettingsModal;
