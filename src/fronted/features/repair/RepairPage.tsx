import { cn } from '@/fronted/lib/utils';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import RepairItem from './components/RepairItem';
import RepairFilePanel from './components/RepairFilePanel';
import RepairedMediaList from './components/RepairedMediaList';
import { Button } from '@/fronted/components/ui/button';
import {
    type RepairGroup,
    type RepairRecipe,
    type RepairTask,
    type RepairedMediaItem,
    RepairTaskState,
} from '@/common/contracts/playback-repair';
import Eb from '@/fronted/components/shared/common/Eb';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import { repairApi } from './repairApi';
import PageHeader from '@/fronted/components/shared/common/PageHeader';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import { Trash2, Wrench } from 'lucide-react';
import useSWR from 'swr';
import { SWR_KEY, swrApiMutate } from '@/fronted/lib/swr-util';
import { probeClientMediaSupport } from '@/fronted/features/player/probeMediaCapability';
import toast from 'react-hot-toast';

const logger = getRendererLogger('RepairPage');

/** 有任务在跑或还在探测时的轮询间隔。 */
const RUNNING_POLL_INTERVAL_MS = 2000;

/** 判断记录是否还在修复。 */
const isRunning = (task: RepairTask): boolean => task.status === RepairTaskState.IN_PROGRESS;

/** 判断记录是否还没探测出结论。 */
const isPendingProbe = (task: RepairTask): boolean => task.status === RepairTaskState.INIT;

/** 生成稳定的 DOM 锚点 ID，用于左栏点击已入队文件时平滑滚动定位。 */
function buildTaskDomId(filePath: string): string {
    let hash = 0;
    for (let i = 0; i < filePath.length; i += 1) {
        hash = ((hash << 5) - hash + filePath.charCodeAt(i)) | 0;
    }
    return `repair-task-${Math.abs(hash)}`;
}

/**
 * 探测一条记录：先让后端按完整流信息判定，再对「看起来能播」的文件跑 1ms 原生 MediaCapabilities 验证。
 */
const probeTask = async (file: string): Promise<void> => {
    const diagnosis = await repairApi.probe(file);
    if (diagnosis.reason !== 'playable') {
        return;
    }
    const unsupportedReason = await probeClientMediaSupport(diagnosis);
    if (unsupportedReason !== null) {
        await repairApi.probe(file);
    }
};

/**
 * 播放修复双栏工作台：
 * - 左栏：本地导入 + 最近浏览快速选择（直接标识「已优化」缓存态，支持整文件夹一键入队）；
 * - 右栏：分组队列管理、症状化重修、单条缓存清理与去播放跳转；
 * - 顶栏：受管缓存占汇总览与「清空已完成」。
 */
const RepairPage = () => {
    const { t } = useI18nTranslation('pages');
    const navigate = useNavigate();

    const { data: groups = [], error, mutate } = useSWR(
        SWR_KEY.REPAIR_GROUPS,
        repairApi.listGroups,
        {
            refreshInterval: (latest) => (latest ?? []).some((group) => group.tasks.some(
                (task) => isRunning(task) || isPendingProbe(task),
            )) ? RUNNING_POLL_INTERVAL_MS : 0,
        },
    );
    if (error) {
        throw error;
    }

    const { data: repairedItems = [], mutate: mutateRepaired } = useSWR(
        SWR_KEY.REPAIR_REPAIRED,
        repairApi.listRepaired,
        { revalidateOnFocus: false },
    );

    const [cacheRevision, setCacheRevision] = useState(0);
    const [clearingCompleted, setClearingCompleted] = useState(false);
    const [highlightedFile, setHighlightedFile] = useState<string | null>(null);
    const highlightTimerRef = useRef<NodeJS.Timeout | null>(null);

    /** 正在探测的文件，避免并发探测。 */
    const probingRef = useRef(new Set<string>());
    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            if (highlightTimerRef.current) {
                clearTimeout(highlightTimerRef.current);
            }
        };
    }, []);

    // 追踪是否有任务从 IN_PROGRESS 结束，及时刷新左栏标记、已修复总账与播放器最近列表。
    const hadRunningRef = useRef(false);
    const anyRunning = groups.some((group) => group.tasks.some(isRunning));
    useEffect(() => {
        if (hadRunningRef.current && !anyRunning) {
            setCacheRevision((v) => v + 1);
            void mutateRepaired();
            void swrApiMutate('watch-history/list');
        }
        hadRunningRef.current = anyRunning;
    }, [anyRunning, mutateRepaired]);

    const pendingFiles = [...new Set(
        groups.flatMap((group) => group.tasks.filter(isPendingProbe).map((task) => task.file)),
    )];
    const pendingKey = pendingFiles.join('|');

    useEffect(() => {
        const targets = pendingFiles.filter((file) => !probingRef.current.has(file));
        if (targets.length === 0) {
            return;
        }
        void (async () => {
            for (const file of targets) {
                if (!mountedRef.current) {
                    return;
                }
                probingRef.current.add(file);
                try {
                    await probeTask(file);
                } catch (probeError) {
                    logger.error('probe repair task failed', {
                        file,
                        error: probeError instanceof Error ? probeError.message : String(probeError),
                    });
                } finally {
                    probingRef.current.delete(file);
                    if (mountedRef.current) {
                        await mutate();
                    }
                }
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pendingKey]);

    const queuedFiles = useMemo(
        () => new Set(groups.flatMap((group) => group.tasks.map((task) => task.file))),
        [groups],
    );

    const hasClearableCompleted = useMemo(
        () => groups.some((group) => group.tasks.some(
            (task) => task.status !== RepairTaskState.INIT
                && task.status !== RepairTaskState.TODO
                && task.status !== RepairTaskState.IN_PROGRESS,
        )),
        [groups],
    );

    /** 高亮并滚动定位到右侧某条任务卡片。 */
    const focusTask = useCallback((filePath: string) => {
        setHighlightedFile(filePath);
        const element = document.getElementById(buildTaskDomId(filePath));
        element?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        if (highlightTimerRef.current) {
            clearTimeout(highlightTimerRef.current);
        }
        highlightTimerRef.current = setTimeout(() => {
            setHighlightedFile((current) => (current === filePath ? null : current));
        }, 1600);
    }, []);

    /** 通过弹窗导入文件，或整文件夹入队。 */
    const enqueue = useCallback(async (
        filePaths: string[],
        group?: { source: 'folder' | 'files'; path?: string; mergeIntoUngrouped?: boolean },
    ): Promise<void> => {
        if (filePaths.length === 0) {
            return;
        }
        const result = await repairApi.enqueueTasks({
            source: group?.source ?? 'files',
            path: group?.path,
            filePaths,
            mergeIntoUngrouped: group?.mergeIntoUngrouped,
        });
        if (result.addedFiles.length === 0 && !group?.mergeIntoUngrouped) {
            toast(t('playbackRepair.group.duplicate'));
        }
        await mutate();
    }, [mutate, t]);

    /** 左栏点击单个文件：未入队则并入单文件队列，已入队则定位到右侧卡片。 */
    const handleSelectRecentFile = useCallback(async (filePath: string): Promise<void> => {
        if (queuedFiles.has(filePath)) {
            window.setTimeout(() => focusTask(filePath), 40);
            return;
        }
        await enqueue([filePath], { source: 'files', mergeIntoUngrouped: true });
        window.setTimeout(() => focusTask(filePath), 80);
    }, [enqueue, focusTask, queuedFiles]);

    /** 扫描文件夹列表并入队。 */
    const handleEnqueueFolders = useCallback(async (folders: string[]): Promise<void> => {
        const folderList = await repairApi.listFolderVideos(folders);
        for (const folder of folderList) {
            await enqueue(folder.videos, {
                source: 'folder',
                path: folder.folder,
            });
        }
    }, [enqueue]);

    const repair = async (file: string): Promise<void> => {
        const { diagnosis } = await repairApi.startRepair({ filePath: file });
        logger.debug('repair started', { file, reason: diagnosis.reason, recipe: diagnosis.recipe });
        await mutate();
    };

    const forceRepair = async (file: string, recipe: RepairRecipe, audioStreamIndex?: number): Promise<void> => {
        const { diagnosis } = await repairApi.startRepair({
            filePath: file,
            forceRecipe: recipe,
            audioStreamIndex,
        });
        logger.debug('forced repair started', { file, recipe: diagnosis.recipe, audioStreamIndex });
        await mutate();
    };

    const repairGroup = async (group: RepairGroup): Promise<void> => {
        for (const task of group.tasks) {
            if (task.status !== RepairTaskState.TODO) {
                continue;
            }
            await repair(task.file);
        }
        await mutate();
    };

    const removeGroup = async (group: RepairGroup): Promise<void> => {
        for (const task of group.tasks) {
            if (isRunning(task)) {
                await repairApi.cancel(task.file);
            }
        }
        if (group.key === '') {
            for (const task of group.tasks) {
                await repairApi.removeTask(task.file);
            }
        } else {
            await repairApi.removeGroup(group.key);
        }
        await mutate();
    };

    const removeTask = async (task: RepairTask): Promise<void> => {
        if (isRunning(task)) {
            await repairApi.cancel(task.file);
            await mutate();
            return;
        }
        await repairApi.removeTask(task.file);
        await mutate();
    };

    const handleClearItemCache = async (task: RepairTask): Promise<void> => {
        if (!task.outputPath) {
            return;
        }
        try {
            await repairApi.discard({ filePath: task.file, outputPath: task.outputPath });
            toast.success(t('playbackRepair.itemCacheCleared'));
            setCacheRevision((v) => v + 1);
            await Promise.all([mutate(), mutateRepaired(), swrApiMutate('watch-history/list')]);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
        }
    };

    const handleDiscardRepairedItem = async (item: RepairedMediaItem): Promise<void> => {
        try {
            await repairApi.discard({ filePath: item.filePath, outputPath: item.outputPath });
            toast.success(t('playbackRepair.itemCacheCleared'));
            setCacheRevision((v) => v + 1);
            await Promise.all([mutate(), mutateRepaired(), swrApiMutate('watch-history/list')]);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
        }
    };

    const handleReRepairFromRepaired = async (
        filePath: string,
        recipe: RepairRecipe,
        audioStreamIndex?: number,
    ): Promise<void> => {
        if (!queuedFiles.has(filePath)) {
            await enqueue([filePath], { source: 'files', mergeIntoUngrouped: true });
        }
        await forceRepair(filePath, recipe, audioStreamIndex);
        window.setTimeout(() => focusTask(filePath), 80);
    };

    const handlePlay = async (filePath: string): Promise<void> => {
        try {
            const ids = await repairApi.createWatchHistory([filePath]);
            if (ids.length > 0) {
                navigate(`/player/${ids[0]}`);
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
        }
    };

    const handleClearCompleted = async (): Promise<void> => {
        if (!hasClearableCompleted || clearingCompleted) {
            return;
        }
        setClearingCompleted(true);
        try {
            await repairApi.clearCompleted();
            await mutate();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
        } finally {
            setClearingCompleted(false);
        }
    };

    const groupTitle = (group: RepairGroup): string => {
        if (group.key === '') {
            return t('playbackRepair.group.ungrouped');
        }
        if (group.source === 'folder' && group.path) {
            return group.path;
        }
        return t('playbackRepair.group.manual', { count: group.tasks.length });
    };

    const groupSummary = (group: RepairGroup): string => {
        const pending = group.tasks.filter(isPendingProbe).length;
        if (pending > 0) {
            return t('playbackRepair.group.probing', {
                done: group.tasks.length - pending,
                total: group.tasks.length,
            });
        }
        const todo = group.tasks.filter((task) => task.status === RepairTaskState.TODO).length;
        const running = group.tasks.filter(isRunning).length;
        if (running > 0) {
            return t('playbackRepair.group.running', { count: running });
        }
        if (todo > 0) {
            return t('playbackRepair.group.todo', { count: todo });
        }
        return t('playbackRepair.group.settled');
    };

    const hasQueueGroups = groups.length > 0;
    const isAllEmpty = !hasQueueGroups && repairedItems.length === 0;

    return (
        <div className="w-full h-full flex flex-col overflow-hidden select-none bg-background text-foreground">
            {/* 顶栏：仅保留整理队列用的「清空已完成」，避免把删除修复版放到显眼入口诱导误清 */}
            <div className="px-6 pt-5 pb-2">
                <PageHeader
                    title={t('playbackRepair.title')}
                    description={t('playbackRepair.description')}
                    rightSlot={
                        hasClearableCompleted ? (
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={clearingCompleted}
                                onClick={() => void handleClearCompleted()}
                                className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground gap-1 shrink-0"
                            >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>{t('playbackRepair.clearCompleted')}</span>
                            </Button>
                        ) : undefined
                    }
                />
            </div>

            {/* 双栏工作台主体：左栏最近浏览与导入，右栏上下一屏排布「待处理任务」与「已修复视频」 */}
            <div className="flex-1 min-h-0 flex gap-5 px-6 pb-5 pt-1 overflow-hidden">
                <div className="w-[400px] xl:w-[440px] 2xl:w-[480px] shrink-0 min-h-0 flex flex-col">
                    <RepairFilePanel
                        queuedFiles={queuedFiles}
                        cacheRevision={cacheRevision}
                        onImportFiles={async (ps) => {
                            await enqueue(ps, { source: 'files', mergeIntoUngrouped: ps.length === 1 });
                        }}
                        onEnqueueFolders={handleEnqueueFolders}
                        onSelectRecentFile={handleSelectRecentFile}
                    />
                </div>

                <div className={cn(
                    'flex-1 min-w-0 min-h-0',
                    isAllEmpty
                        ? 'flex items-center justify-center'
                        : 'overflow-y-auto scrollbar-thin pr-1',
                )}>
                    {isAllEmpty ? (
                        <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center rounded-2xl border border-dashed border-border/70 bg-card/40">
                            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-muted/60 text-muted-foreground border border-border/60 mb-3 shadow-2xs">
                                <Wrench className="h-7 w-7 stroke-1 text-muted-foreground/80" />
                            </div>
                            <h3 className="text-sm font-medium text-foreground mb-1">
                                {t('playbackRepair.empty.title')}
                            </h3>
                            <p className="text-xs text-muted-foreground max-w-sm leading-relaxed">
                                {t('playbackRepair.empty.guide')}
                            </p>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-6">
                            {hasQueueGroups && (
                                <section className="flex flex-col gap-3">
                                    <h2 className="px-0.5 text-xs font-semibold text-foreground tracking-wide">
                                        {t('playbackRepair.queueSectionTitle')}
                                    </h2>
                                    <div className="flex flex-col gap-4">
                                        {groups.map((group) => {
                                            const probing = group.tasks.some(isPendingProbe);
                                            const running = group.tasks.some(isRunning);
                                            const repairable = group.tasks.some((task) => task.status === RepairTaskState.TODO);
                                            return (
                                                <Eb key={group.key || 'ungrouped'}>
                                                    <div className="flex flex-col gap-3 border border-border/70 p-4 rounded-2xl bg-card shadow-2xs">
                                                        <div className="flex items-center gap-2 pb-1.5 border-b border-border/40">
                                                            <h3 className="text-xs font-semibold text-foreground truncate min-w-0 tracking-wide">
                                                                {groupTitle(group)}
                                                            </h3>
                                                            <span className="text-[11px] text-muted-foreground shrink-0">
                                                                {groupSummary(group)}
                                                            </span>
                                                            <div className="flex-1 min-w-0" />
                                                            <Button
                                                                variant="ghost"
                                                                size="sm"
                                                                className="h-7 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                                                                onClick={() => void removeGroup(group)}
                                                            >
                                                                {running ? t('playbackRepair.cancel') : t('playbackRepair.removeGroup')}
                                                            </Button>
                                                            {(probing || repairable) && (
                                                                <Button
                                                                    disabled={probing || !repairable}
                                                                    size="sm"
                                                                    className="h-7 px-3 text-xs font-medium"
                                                                    title={t('playbackRepair.fixNeededHint')}
                                                                    onClick={() => void repairGroup(group)}
                                                                >
                                                                    {probing ? t('playbackRepair.probing') : t('playbackRepair.fixNeeded')}
                                                                </Button>
                                                            )}
                                                        </div>

                                                        <div className="grid grid-cols-1 2xl:grid-cols-2 gap-2.5">
                                                            {group.tasks.map((task) => (
                                                                <Eb key={task.file}>
                                                                    <RepairItem
                                                                        id={buildTaskDomId(task.file)}
                                                                        task={task}
                                                                        highlighted={highlightedFile === task.file}
                                                                        className="border border-border/50 bg-muted/20 hover:bg-muted/35 transition-colors"
                                                                        onRepair={() => void repair(task.file)}
                                                                        onForceRepair={(recipe, audioStreamIndex) => void forceRepair(task.file, recipe, audioStreamIndex)}
                                                                        onRemove={() => void removeTask(task)}
                                                                        onClearCache={() => void handleClearItemCache(task)}
                                                                        onPlay={() => void handlePlay(task.file)}
                                                                    />
                                                                </Eb>
                                                            ))}
                                                        </div>
                                                    </div>
                                                </Eb>
                                            );
                                        })}
                                    </div>
                                </section>
                            )}

                            <RepairedMediaList
                                items={repairedItems}
                                onPlay={handlePlay}
                                onReRepair={handleReRepairFromRepaired}
                                onDiscard={handleDiscardRepairedItem}
                            />
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default RepairPage;
