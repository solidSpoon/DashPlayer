import { create } from 'zustand';
import type {
    PlaybackRepairDiagnosis,
    RepairEffortTier,
    RepairReason,
    RepairRecipe,
} from '@/common/contracts/playback-repair';

/**
 * 播放页修复横幅的提示场景。
 */
export type RepairBannerReason = 'stall' | RepairReason;

/**
 * 当前正在进行中的修复状态。
 */
export interface ActiveRepairStatus {
    /** 正在修复的源媒体绝对路径。 */
    filePath: string;
    /** 当前进度（0~100）。 */
    progress: number;
    /** 本次采用的配方。 */
    recipe?: RepairRecipe;
    /** 工作量分级。 */
    effortTier?: RepairEffortTier;
    /** 是否启用了硬件加速。 */
    hardwareAccelerated?: boolean;
    /** 用户是否已点击取消、正等待进程退出。 */
    cancelling: boolean;
}

interface PlayerRepairState {
    /** 当前正在查看的源媒体绝对路径。 */
    filePath: string | null;
    /** 当前源媒体的最新诊断结论。 */
    diagnosis: PlaybackRepairDiagnosis | null;
    /** 当前展示的持久提示原因；为空时不显示提示条。 */
    bannerReason: RepairBannerReason | null;
    /** 用户在当前文件会话中主动忽略提示的状态标记。 */
    dismissed: boolean;
    /** 当前正在进行中的修复进度（支持跨文件切出后保留或在本页取消）。 */
    activeRepair: ActiveRepairStatus | null;
}

interface PlayerRepairActions {
    /** 切换播放源时重置诊断与提示状态。 */
    resetForFile: (filePath: string | null) => void;
    /** 更新诊断结论（仅当仍属于当前文件时生效）。 */
    setDiagnosis: (filePath: string, diagnosis: PlaybackRepairDiagnosis) => void;
    /** 展示持久修复提示条。 */
    showBanner: (filePath: string, reason: RepairBannerReason) => void;
    /** 用户主动关闭当前提示条。 */
    dismissBanner: () => void;
    /** 写入或清理正在进行的修复状态。 */
    setActiveRepair: (status: ActiveRepairStatus | null) => void;
    /** 更新进行中修复的进度百分比。 */
    updateRepairProgress: (filePath: string, progress: number) => void;
    /** 标记当前修复正在取消中。 */
    markCancelling: (filePath: string) => void;
}

/**
 * 管理播放页内的媒体自愈诊断结论、持久提示条与可取消进度状态。
 */
export const usePlayerRepairStore = create<PlayerRepairState & PlayerRepairActions>((set) => ({
    filePath: null,
    diagnosis: null,
    bannerReason: null,
    dismissed: false,
    activeRepair: null,

    resetForFile: (filePath) =>
        set((state) => {
            if (state.filePath === filePath) {
                return state;
            }
            return {
                filePath,
                diagnosis: null,
                bannerReason: null,
                dismissed: false,
            };
        }),

    setDiagnosis: (filePath, diagnosis) =>
        set((state) => (state.filePath === filePath ? { diagnosis } : state)),

    showBanner: (filePath, reason) =>
        set((state) => {
            if (state.filePath !== filePath || state.dismissed) {
                return state;
            }
            return { bannerReason: reason };
        }),

    dismissBanner: () =>
        set({ bannerReason: null, dismissed: true }),

    setActiveRepair: (activeRepair) =>
        set({ activeRepair }),

    updateRepairProgress: (filePath, progress) =>
        set((state) => {
            if (!state.activeRepair || state.activeRepair.filePath !== filePath) {
                return state;
            }
            return {
                activeRepair: {
                    ...state.activeRepair,
                    progress: Math.max(state.activeRepair.progress, Math.round(progress)),
                },
            };
        }),

    markCancelling: (filePath) =>
        set((state) => {
            if (!state.activeRepair || state.activeRepair.filePath !== filePath) {
                return state;
            }
            return {
                activeRepair: {
                    ...state.activeRepair,
                    cancelling: true,
                },
            };
        }),
}));
