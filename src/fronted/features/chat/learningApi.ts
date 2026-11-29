import { backendClient } from '@/fronted/infrastructure/electron/backendClient';
import type {
    PiLearningContextVO,
    PiLearningSendMessageRequest,
    PiLearningSendMessageResponse,
    PiLearningSessionDetailVO,
    PiLearningSessionVO,
} from '@/common/contracts/pi-learning';

/**
 * Pi 视频学习工作台后端 IPC 封装。
 */
export const learningApi = {
    /** 查询当前 Pi 运行环境与云端模型配置状态。 */
    getContext: (): Promise<PiLearningContextVO> => backendClient.call('pi-learning/context'),

    /** 列出全部历史与活跃视频学习会话（按最近更新时间倒序）。 */
    listSessions: (): Promise<PiLearningSessionVO[]> => backendClient.call('pi-learning/list-sessions'),

    /** 获取指定学习会话详情与历史时间线。 */
    getSession: (sessionId: string): Promise<PiLearningSessionDetailVO | null> =>
        backendClient.call('pi-learning/get-session', { sessionId }),

    /** 向指定会话发送消息（不传 sessionId 时自动新建会话）。 */
    sendMessage: (params: PiLearningSendMessageRequest): Promise<PiLearningSendMessageResponse> =>
        backendClient.call('pi-learning/send-message', params),

    /** 中止指定会话当前正在进行的 Agent 回合。 */
    abort: (sessionId: string): Promise<void> =>
        backendClient.call('pi-learning/abort', { sessionId }),

    /** 删除指定学习会话及其持久化数据。 */
    deleteSession: (sessionId: string): Promise<void> =>
        backendClient.call('pi-learning/delete-session', { sessionId }),
};
