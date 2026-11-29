import { inject, injectable } from 'inversify';
import type Controller from '@/backend/controllers/Controller';
import registerRoute from '@/backend/controllers/ipc/registerRoute';
import TYPES from '@/backend/ioc/types';
import type PiLearningService from '@/backend/services/PiLearningService';

/**
 * Pi 视频学习 Agent 会话 IPC 控制器。
 */
@injectable()
export default class PiLearningController implements Controller {
    constructor(
        @inject(TYPES.PiLearningService) private readonly piLearningService: PiLearningService,
    ) {}

    /**
     * 注册视频学习上下文查询、历史列表、详情读取、发消息、中止与删除路由。
     */
    public registerRoutes(): void {
        registerRoute('pi-learning/context', () => this.piLearningService.getContext());
        registerRoute('pi-learning/list-sessions', () => this.piLearningService.listSessions());
        registerRoute('pi-learning/get-session', (req) => this.piLearningService.getSession(req.sessionId));
        registerRoute('pi-learning/send-message', (req) => this.piLearningService.sendMessage(req));
        registerRoute('pi-learning/abort', (req) => this.piLearningService.abort(req.sessionId));
        registerRoute('pi-learning/delete-session', (req) => this.piLearningService.deleteSession(req.sessionId));
    }
}
