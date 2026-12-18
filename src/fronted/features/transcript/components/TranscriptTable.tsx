import { Button } from '@/fronted/components/ui/button';
import TranscriptItem from './TranscriptItem';
import React from 'react';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import { type TranscriptTask, TranscriptTaskState } from '@/common/contracts/transcript/transcript-task';
import { Play, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';

/** 转录任务列表属性。 */
export interface TranscriptTableProps {
    /** 后端返回的全部转录任务。 */
    tasks: TranscriptTask[];
    /** 启动指定任务。 */
    onStart: (filePath: string) => Promise<'started' | 'model_missing'>;
    /** 删除指定任务。 */
    onDelete: (filePath: string) => Promise<void>;
    /** 清空所有非运行中的任务。 */
    onClear: () => Promise<void>;
}

/** 展示后端持久化的转录任务列表。 */
const TranscriptTable = ({ tasks, onStart, onDelete, onClear }: TranscriptTableProps) => {
    const { t } = useI18nTranslation('pages');
    const [clearing, setClearing] = React.useState(false);
    const [startingAll, setStartingAll] = React.useState(false);

    const pendingTasks = tasks.filter((task) => !task.status);
    const hasClearable = tasks.some(
        (task) => task.status !== TranscriptTaskState.INIT && task.status !== TranscriptTaskState.IN_PROGRESS
    );

    /**
     * 触发一键清空非活动任务，并在异常时提示错误。
     */
    const handleClear = async () => {
        if (!hasClearable || clearing) return;
        setClearing(true);
        try {
            await onClear();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        } finally {
            setClearing(false);
        }
    };

    /**
     * 批量启动队列中尚未开始的任务；若模型缺失则提示并中止剩余启动。
     */
    const handleStartAll = async () => {
        if (pendingTasks.length === 0 || startingAll) return;
        setStartingAll(true);
        try {
            for (const task of pendingTasks) {
                const result = await onStart(task.file);
                if (result === 'model_missing') {
                    toast.error(t('subtitleWorkspace.modelMissing'));
                    break;
                }
            }
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        } finally {
            setStartingAll(false);
        }
    };

    if (tasks.length === 0) {
        return (
            <div className="flex-1 flex flex-col items-center justify-center px-4 pb-10 text-center">
                <svg viewBox="0 0 104 70" className="w-24 mb-5 text-foreground" fill="none" aria-hidden="true">
                    <g strokeLinecap="round" strokeWidth="5">
                        <path stroke="currentColor" d="M4 23v4 M12 19v12 M20 13v24 M28 20v10 M36 9v32 M44 4v42 M52 16v18 M60 21v8" />
                        <path stroke="hsl(var(--primary))" d="M68 14v22 M76 8v34 M84 15v20 M92 19v12 M100 23v4" />
                        <path stroke="currentColor" opacity=".32" d="M20 57h18 M48 57h36 M30 67h30 M70 67h5" />
                    </g>
                </svg>
                <h3 className="text-lg font-semibold tracking-tight mb-1.5">
                    {t('subtitleWorkspace.table.empty')}
                </h3>
                <p className="text-sm text-muted-foreground max-w-xs leading-relaxed text-balance">
                    {t('subtitleWorkspace.table.emptyDesc')}
                </p>
            </div>
        );
    }

    return (
        <div className="flex-1 min-h-0 flex flex-col">
            {/* 顶部队列工具栏：展示队列摘要与轻量级批量操作 */}
            <div className="flex flex-wrap items-center justify-between gap-2 min-h-10 mb-3 px-2 select-none shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                    <span className="text-base font-semibold tracking-tight">
                        {t('subtitleWorkspace.queueSectionTitle')}
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                        {t('subtitleWorkspace.queueSummary', { count: tasks.length })}
                    </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                    {pendingTasks.length > 0 && (
                        <Button
                            type="button"
                            variant="default"
                            size="sm"
                            onClick={() => void handleStartAll()}
                            disabled={startingAll}
                            className="h-8 rounded-lg px-3 text-xs font-medium gap-1.5"
                        >
                            {startingAll ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="fill-current" />}
                            <span>{t('subtitleWorkspace.actions.startAll')}</span>
                        </Button>
                    )}
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleClear()}
                        disabled={!hasClearable || clearing}
                        className="h-7 px-2 text-xs font-medium text-muted-foreground hover:text-destructive hover:bg-destructive/10 gap-1"
                    >
                        {clearing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        <span>{t('subtitleWorkspace.actions.clear')}</span>
                    </Button>
                </div>
            </div>

            {/* 任务按队列顺序展示 */}
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden scrollbar-thin flex flex-col gap-1 pr-1">
                {tasks.map((task) => (
                    <TranscriptItem
                        key={task.file}
                        task={task}
                        onStart={() => onStart(task.file)}
                        onDelete={() => onDelete(task.file)}
                    />
                ))}
            </div>
        </div>
    );
};
export default TranscriptTable;
