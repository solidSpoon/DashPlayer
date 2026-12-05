import toast from 'react-hot-toast';
import {
    type PlaybackRepairDiagnosis,
    type RepairReason,
    type RepairRecipe,
    RepairTaskState,
} from '@/common/contracts/playback-repair';
import { SWR_KEY, swrMutate } from '@/fronted/lib/swr-util';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import i18n from '@/fronted/i18n';
import useFile from '@/fronted/features/file-browser/fileStore';
import { usePlayer } from '@/fronted/features/player/playerStore';
import { playerApi } from '@/fronted/features/player/playerApi';
import { repairApi } from '@/fronted/features/repair/repairApi';
import { watchRepair } from '@/fronted/features/repair/repairEvents';
import { verifyRepairedPlayback } from '@/fronted/features/player/verifyRepairedPlayback';
import { probeClientMediaSupport } from '@/fronted/features/player/probeMediaCapability';
import { usePlayerRepairStore } from '@/fronted/features/player/playerRepairStore';

export { probeClientMediaSupport };

const logger = getRendererLogger('PlaybackRepair');

/**
 * 一键修复的最终状态。
 */
export type RepairOutcomeStatus = 'repaired' | 'not-needed' | 'failed' | 'already-running' | 'cancelled';

export interface PlaybackRepairOutcome {
    /** 最终状态。 */
    status: RepairOutcomeStatus;
    /** 本次诊断结论；启动阶段就失败时没有诊断结论。 */
    diagnosis?: PlaybackRepairDiagnosis;
}

/** 发起修复时的额外参数。 */
export interface RepairPlaybackOptions {
    /** 强制使用指定配方（用于按症状修复）。 */
    forceRecipe?: RepairRecipe;
    /** 显式指定目标音轨流索引（用于多音轨切换）。 */
    audioStreamIndex?: number;
}

/**
 * 诊断单个媒体文件是否需要修复。
 *
 * @param filePath 媒体绝对路径。
 * @returns 诊断结论。
 */
export async function diagnosePlayback(filePath: string): Promise<PlaybackRepairDiagnosis> {
    return repairApi.diagnose(filePath);
}

/** 正在修复的媒体路径，防止重复触发。 */
const repairingPaths = new Set<string>();

/**
 * 取消正在播放页内运行的修复任务。
 *
 * @param filePath 待取消修复的源媒体路径。
 */
export async function cancelActiveRepair(filePath: string): Promise<void> {
    usePlayerRepairStore.getState().markCancelling(filePath);
    try {
        await repairApi.cancel(filePath);
    } catch (error) {
        logger.error('cancel active repair failed', {
            filePath,
            error: error instanceof Error ? error.message : String(error),
        });
    }
}

/**
 * 丢弃受管缓存中的修复产物，让播放器切回原始媒体。
 *
 * @param filePath 源媒体绝对路径。
 * @param outputPath 受管缓存产物路径。
 */
export async function discardCachedRepair(filePath: string, outputPath: string): Promise<void> {
    try {
        await repairApi.discard({ filePath, outputPath });
        await swrMutate(SWR_KEY.PLAYER_P);
        if (usePlayerRepairStore.getState().filePath === filePath) {
            const refreshed = await diagnosePlayback(filePath);
            usePlayerRepairStore.getState().setDiagnosis(filePath, refreshed);
        }
        toast.success(i18n.t('player:repair.restoredOriginal'));
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error('discard cached repair failed', { filePath, outputPath, error: message });
        toast.error(i18n.t('player:repair.failed', { message }));
    }
}

/**
 * 在播放页内发起播放修复，并将进度与取消控制写入持久横幅状态。
 *
 * @param filePath 待修复源媒体绝对路径。
 * @param options 可选强制配方与目标音轨。
 * @returns 本次修复的最终状态；同一文件已有修复在跑时返回 `null`。
 */
export async function repairPlayback(
    filePath: string,
    options?: RepairPlaybackOptions,
): Promise<PlaybackRepairOutcome | null> {
    if (repairingPaths.has(filePath)) {
        return null;
    }
    repairingPaths.add(filePath);
    try {
        return await runRepair(filePath, options);
    } finally {
        repairingPaths.delete(filePath);
    }
}

/**
 * 执行一次完整的修复流程。
 */
async function runRepair(
    filePath: string,
    options?: RepairPlaybackOptions,
): Promise<PlaybackRepairOutcome> {
    const startedPath = useFile.getState().videoPath;
    const startedVideoId = useFile.getState().videoId;
    const startPosition = usePlayer.getState().getExactPlayTime();
    const store = usePlayerRepairStore.getState();

    // 先建立事件订阅再启动修复，避免极快的换容器修复在订阅建立前就发出终态事件。
    const watcher = watchRepair(filePath, (event) => {
        if (event.status === RepairTaskState.IN_PROGRESS && typeof event.progress === 'number') {
            usePlayerRepairStore.getState().updateRepairProgress(filePath, event.progress);
        }
    });

    let diagnosis: PlaybackRepairDiagnosis;
    let started: boolean;
    try {
        const result = await repairApi.startRepair({
            filePath,
            forceRecipe: options?.forceRecipe,
            audioStreamIndex: options?.audioStreamIndex,
        });
        started = result.started;
        diagnosis = result.diagnosis;
    } catch (error) {
        watcher.stop();
        const message = error instanceof Error ? error.message : String(error);
        logger.error('repair start failed', { filePath, error: message });
        toast.error(i18n.t('player:repair.failed', { message }));
        return { status: 'failed' };
    }

    if (!started) {
        watcher.stop();
        toast(describeNoRepair(diagnosis.reason));
        return { status: 'not-needed', diagnosis };
    }

    store.setActiveRepair({
        filePath,
        progress: 0,
        recipe: diagnosis.recipe,
        effortTier: diagnosis.effortTier,
        hardwareAccelerated: diagnosis.hardwareAccelerated,
        cancelling: false,
    });

    const finalEvent = await watcher.finished;
    usePlayerRepairStore.getState().setActiveRepair(null);

    if (finalEvent.status === RepairTaskState.CANCELLED) {
        toast(i18n.t('player:repair.cancelled'));
        return { status: 'cancelled', diagnosis };
    }

    if (finalEvent.status !== RepairTaskState.DONE) {
        const message = finalEvent.error ?? finalEvent.status;
        toast.error(i18n.t('player:repair.failed', { message }));
        return { status: 'failed', diagnosis };
    }

    const verified = await verifyOutput(diagnosis);
    if (!verified) {
        toast.error(i18n.t('player:repair.failed', { message: i18n.t('player:repair.verifyFailed') }));
        return { status: 'failed', diagnosis };
    }

    usePlayerRepairStore.getState().dismissBanner();
    await switchToRepairedMedia({
        startedPath,
        startedVideoId,
        startPosition,
    });
    if (usePlayerRepairStore.getState().filePath === filePath) {
        const refreshed = await diagnosePlayback(filePath).catch(() => null);
        if (refreshed) {
            usePlayerRepairStore.getState().setDiagnosis(filePath, refreshed);
        }
    }
    return { status: 'repaired', diagnosis };
}

/**
 * 修复完成后把当前进度写回源媒体记录并刷新播放器详情，让 `playbackPath` 无缝切到受管缓存。
 */
async function switchToRepairedMedia(args: {
    startedPath: string | null;
    startedVideoId: string | null;
    startPosition: number;
}): Promise<void> {
    const { startedPath, startedVideoId, startPosition } = args;
    if (!startedPath || !startedVideoId || useFile.getState().videoPath !== startedPath) {
        toast.success(i18n.t('player:repair.done'));
        return;
    }

    try {
        await playerApi.updateProgress({
            file: startedPath,
            currentPosition: startPosition,
        });
        await swrMutate(SWR_KEY.PLAYER_P);
        toast.success(i18n.t('player:repair.doneSwitched'));
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error('switch to repaired media failed', {
            filePath: startedPath,
            error: message,
        });
        toast.error(i18n.t('player:repair.failed', { message }));
    }
}

/**
 * 对修复产物做轻量化元数据与画面尺寸验收，未通过时删掉缓存产物。
 */
async function verifyOutput(diagnosis: PlaybackRepairDiagnosis): Promise<boolean> {
    const outputPath = diagnosis.outputPath;
    if (!outputPath) {
        logger.error('repair output path missing', { filePath: diagnosis.filePath });
        return false;
    }

    const result = await verifyRepairedPlayback(outputPath, {
        expectVideo: diagnosis.hasVideoStream,
        expectAudio: diagnosis.hasAudioStream,
    });
    if (result.ok) {
        return true;
    }

    logger.error('repaired media failed playback verification', {
        filePath: diagnosis.filePath,
        outputPath,
        conclusive: result.conclusive,
        detail: result.detail ?? 'unknown',
    });
    if (!result.conclusive) {
        return true;
    }

    try {
        await repairApi.discard({ filePath: diagnosis.filePath, outputPath });
    } catch (error) {
        logger.error('discard unplayable repair output failed', {
            outputPath,
            error: error instanceof Error ? error.message : String(error),
        });
    }
    return false;
}

/**
 * 把「无需修复」的诊断原因翻译成用户能看懂的提示。
 */
function describeNoRepair(reason: RepairReason): string {
    if (reason === 'already-repaired') {
        return i18n.t('player:repair.alreadyRepaired');
    }
    return i18n.t('player:repair.notNeeded');
}
