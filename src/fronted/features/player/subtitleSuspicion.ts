/**
 * 字幕可疑状态：当前视频的字幕“看起来不对”时收集原因，用于引导用户生成字幕。
 */
import { create } from 'zustand';

/** 字幕可疑原因。 */
export type SubtitleSuspicionReason =
    | 'no-subtitle'
    | 'name-mismatch'
    | 'chinese-only';

type SubtitleSuspicionState = {
    reasons: SubtitleSuspicionReason[];
};

type SubtitleSuspicionActions = {
    setReasons: (reasons: SubtitleSuspicionReason[]) => void;
};

export const useSubtitleSuspicion = create<SubtitleSuspicionState & SubtitleSuspicionActions>((set) => ({
    reasons: [],
    setReasons: (reasons) => set({ reasons }),
}));

/**
 * 把“纯中文字幕”的检测结论合并进当前可疑原因集合。
 *
 * 字幕解析完成晚于 player-subtitle 返回，chinese-only 只能事后增删合并，
 * 不能整体覆盖已写入的 no-subtitle / name-mismatch。
 *
 * @param detected 是否检测为纯中文字幕。
 */
export function mergeChineseOnlySuspicion(detected: boolean): void {
    const { reasons, setReasons } = useSubtitleSuspicion.getState();
    const has = reasons.includes('chinese-only');
    if (detected === has) {
        return;
    }
    setReasons(detected ? [...reasons, 'chinese-only'] : reasons.filter((r) => r !== 'chinese-only'));
}
