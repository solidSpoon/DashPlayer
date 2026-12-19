import useSWR from 'swr';
import { SWR_KEY } from '@/fronted/lib/swr-util';
import useFile from '@/fronted/features/file-browser/fileStore';
import { transcriptApi } from '@/fronted/features/transcript/transcriptApi';
import { isTaskPendingOrRunning, TranscriptTaskState } from '@/common/contracts/transcript/transcript-task';
import { useSubtitleSuspicion } from '@/fronted/features/player/subtitleSuspicion';

/**
 * 为生成按钮和字幕提示读取当前视频的同一份任务状态。
 * 首次加载或重新聚焦核对任务时暂不提示。仅加入列表但尚未启动的任务仍可手动启动。
 */
export function useCurrentVideoTranscription() {
    const hasSuspicion = useSubtitleSuspicion((s) => s.reasons.length > 0);
    const videoPath = useFile((s) => s.videoPath);
    const { data: tasks, error, isValidating } = useSWR(
        SWR_KEY.TRANSCRIPTION_TASKS,
        transcriptApi.listTasks,
        { focusThrottleInterval: 0 },
    );
    if (error) {
        throw error;
    }

    const task = tasks?.find((item) => item.file === videoPath);
    const isInProgress = task?.status === TranscriptTaskState.INIT || task?.status === TranscriptTaskState.IN_PROGRESS;
    const showSubtitleNudge = Boolean(videoPath && hasSuspicion && tasks && !isValidating
        && !(task && isTaskPendingOrRunning(task.status)));

    return { activeTask: isInProgress ? task : undefined, showSubtitleNudge };
}
