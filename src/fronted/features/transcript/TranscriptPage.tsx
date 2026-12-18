import React from 'react';
import TranscriptFile from './components/TranscriptFile';
import TranscriptTable from './components/TranscriptTable';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import useSWR from 'swr';
import { SWR_KEY } from '@/fronted/lib/swr-util';
import { transcriptApi } from './transcriptApi';
import '@/fronted/components/shared/common/MediaTasks.css';
import './TranscriptPage.css';

/** 展示转录文件浏览区与任务队列。 */
const TranscriptPage = () => {
    const { t } = useI18nTranslation('pages');
    const { data: tasks = [], error, mutate } = useSWR(
        SWR_KEY.TRANSCRIPTION_TASKS,
        transcriptApi.listTasks,
    );
    if (error) {
        throw error;
    }

    /**
     * 将视频加入后端任务表，并立即刷新列表。
     *
     * @param filePath 视频绝对路径。
     */
    const enqueue = async (filePath: string): Promise<void> => {
        await transcriptApi.enqueueTask(filePath);
        await mutate();
    };

    /**
     * 启动后端转录，并刷新任务状态。
     *
     * @param filePath 视频绝对路径。
     * @returns 后端启动结果。
     */
    const start = async (filePath: string): Promise<'started' | 'model_missing'> => {
        const result = await transcriptApi.startTranscription(filePath);
        await mutate();
        return result;
    };

    /**
     * 从后端任务表删除视频，并刷新列表。
     *
     * @param filePath 视频绝对路径。
     */
    const remove = async (filePath: string): Promise<void> => {
        await transcriptApi.removeTask(filePath);
        await mutate();
    };

    /**
     * 清空所有未在执行中的转录任务，并刷新列表。
     */
    const clearInactive = async (): Promise<void> => {
        await transcriptApi.clearTasks();
        await mutate();
    };

    return (
        <div className="w-full h-full flex flex-col overflow-hidden select-none bg-background text-foreground">
            <h1 className="sr-only">{t('subtitleWorkspace.title')}</h1>

            <div className="media-task-workspace flex-1 min-h-0 pt-10 pb-5">
                <div className="min-w-0 min-h-0 flex flex-col">
                    <TranscriptFile tasks={tasks} onEnqueue={enqueue} />
                </div>
                <div className="media-task-queue min-w-0 min-h-0 flex flex-col">
                    <TranscriptTable tasks={tasks} onStart={start} onDelete={remove} onClear={clearInactive} />
                </div>
            </div>
        </div>
    );
};

export default TranscriptPage;
