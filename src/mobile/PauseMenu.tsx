import React from 'react';
import { ChevronLeft, Loader2, Settings } from 'lucide-react';
import { t } from './lib';

interface PauseMenuProps {
    /** 是否显示；视频暂停且没有播放错误时才展开。 */
    open: boolean;
    /** 当前播放模式按钮文案（如「常规」「精听复读」）。 */
    modeLabel?: string;
    /** 字幕生成中的紧凑提示文案（如「排队中」「45%」），为空时不展示。 */
    transcriptionBadge?: string | null;
    /** 打开播放设置面板（和长按字幕打开的是同一个）。 */
    onSettings: () => void;
    /** 点击字幕生成胶囊（查看或取消）。 */
    onTranscriptionClick?: () => void;
    /** 回到最近播放列表。 */
    onHome: () => void;
}

/**
 * 暂停时压在视频上沿的顶栏按钮：左边回最近播放、右边显示半透明描边模式按钮（及字幕生成进度胶囊）。
 */
const PauseMenu = ({
    open,
    modeLabel,
    transcriptionBadge,
    onSettings,
    onTranscriptionClick,
    onHome,
}: PauseMenuProps) => {
    if (!open) {
        return null;
    }

    return (
        <div className="pause-bar">
            <button
                type="button"
                className="pause-btn"
                aria-label={t('返回最近播放', 'Back to recent plays')}
                onClick={onHome}
            >
                <ChevronLeft size={24} strokeWidth={2.2} aria-hidden />
            </button>
            <div className="pause-right">
                {transcriptionBadge && (
                    <button
                        type="button"
                        className="pause-pill pause-pill-accent"
                        onClick={onTranscriptionClick ?? onSettings}
                    >
                        <Loader2 size={13} className="dl-spin" aria-hidden />
                        <span>{transcriptionBadge}</span>
                    </button>
                )}
                <button
                    type="button"
                    className="pause-pill"
                    aria-label={t('播放设置', 'Playback settings')}
                    onClick={onSettings}
                >
                    <Settings size={16} strokeWidth={1.9} aria-hidden />
                    <span>{modeLabel || t('常规', 'Normal')}</span>
                </button>
            </div>
        </div>
    );
};

export default PauseMenu;
