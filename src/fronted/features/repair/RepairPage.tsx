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
import { useTranslation as useI18nTranslation } from 'react-i18next';
import { ListChecks, Wrench } from 'lucide-react';
import useSWR from 'swr';
import { SWR_KEY, swrApiMutate } from '@/fronted/lib/swr-util';
import { probeClientMediaSupport } from '@/fronted/features/player/probeMediaCapability';
import toast from 'react-hot-toast';

import '@/fronted/components/shared/common/MediaTasks.css';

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
 * - 队列标题栏：修复说明与「清空已完成」。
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
            <h1 className="sr-only">{t('playbackRepair.title')}</h1>
            <div className="media-task-workspace flex-1 min-h-0 pt-10 pb-5">
                <div className="min-w-0 min-h-0 flex flex-col">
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
                    'media-task-queue min-w-0 min-h-0',
                    isAllEmpty
                        ? 'flex items-center justify-center'
                        : 'overflow-y-auto scrollbar-thin pr-1',
                )}>
                    {isAllEmpty ? (
                        <div className="flex flex-col items-center px-4 pb-10 text-center">
                            <div className="relative mb-5">
                                <svg viewBox="0 0 104 70" className="w-24" fill="none" aria-hidden="true">
                                    <path d="M72 58H17Q9 58 9 50V17Q9 9 17 9H81Q89 9 89 17V31" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
                                    <path d="M40 23Q40 20 43 22L61 32Q64 34 61 36L43 46Q40 48 40 45Z" fill="currentColor" />
                                </svg>
                                <Wrench className="absolute bottom-0 right-0 size-8 bg-background text-primary" aria-hidden="true" />
                            </div>
                            <h3 className="text-lg font-semibold tracking-tight mb-1.5">
                                {t('playbackRepair.empty.title')}
                            </h3>
                            <p className="text-sm text-muted-foreground max-w-xs leading-relaxed text-balance">
                                {t('playbackRepair.empty.guide')}
                            </p>
                            <p className="mt-3 max-w-sm text-xs text-muted-foreground text-balance">
                                {t('playbackRepair.description')}
                            </p>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-8">
                            {hasQueueGroups && (
                                <section className="flex flex-col gap-3">
                                    <div className="px-2">
                                        <div className="flex min-h-10 items-center justify-between gap-2 flex-wrap">
                                            <h2 className="text-base font-semibold tracking-tight">
                                                {t('playbackRepair.queueSectionTitle')}
                                            </h2>
                                            {hasClearableCompleted && (
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    disabled={clearingCompleted}
                                                    onClick={() => void handleClearCompleted()}
                                                    className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground gap-1 shrink-0"
                                                >
                                                    <ListChecks className="h-3.5 w-3.5" />
                                                    <span>{t('playbackRepair.clearCompleted')}</span>
                                                </Button>
                                            )}
                                        </div>
                                        <p className="text-xs leading-relaxed text-muted-foreground">
                                            {t('playbackRepair.description')}
                                        </p>
                                    </div>
                                    <div className="flex flex-col gap-4">
                                        {groups.map((group) => {
                                            const probing = group.tasks.some(isPendingProbe);
                                            const running = group.tasks.some(isRunning);
                                            const repairable = group.tasks.some((task) => task.status === RepairTaskState.TODO);
                                            return (
                                                <Eb key={group.key || 'ungrouped'}>
                                                    <div className="flex flex-col gap-1">
                                                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1">
                                                            <h3 className="text-sm font-semibold truncate min-w-0 max-w-full" title={groupTitle(group)}>
                                                                {groupTitle(group)}
                                                            </h3>
                                                            <span className="text-xs text-muted-foreground shrink-0">
                                                                {groupSummary(group)}
                                                            </span>
                                                            <div className="ml-auto flex flex-wrap justify-end items-center gap-1">
                                                                <Button
                                                                    variant="ghost"
                                                                    size="sm"
                                                                    className="h-7 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                                                                    onClick={() => void removeGroup(group)}
                                                                >
                                                                    {running ? t('playbackRepair.cancelGroup') : t('playbackRepair.removeGroup')}
                                                                </Button>
                                                                {(probing || repairable) && (
                                                                    <Button
                                                                        disabled={probing || !repairable}
                                                                        size="sm"
                                                                        className="h-8 rounded-lg px-3 text-xs font-medium"
                                                                        title={t('playbackRepair.fixNeededHint')}
                                                                        onClick={() => void repairGroup(group)}
                                                                    >
                                                                        {probing ? t('playbackRepair.probing') : t('playbackRepair.fixNeeded')}
                                                                    </Button>
                                                                )}
                                                            </div>
                                                        </div>

                                                        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,440px),1fr))] gap-1">
                                                            {group.tasks.map((task) => (
                                                                <Eb key={task.file}>
                                                                    <RepairItem
                                                                        id={buildTaskDomId(task.file)}
                                                                        task={task}
                                                                        highlighted={highlightedFile === task.file}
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
