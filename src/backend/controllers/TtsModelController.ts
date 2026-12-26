import { inject, injectable } from 'inversify';
import type Controller from '@/backend/controllers/Controller';
import registerRoute from '@/backend/controllers/ipc/registerRoute';
import TYPES from '@/backend/ioc/types';
import type LocalTtsService from '@/backend/services/LocalTtsService';

/**
 * 暴露离线发音模型管理 IPC。
 */
@injectable()
export class TtsModelController implements Controller {
    constructor(@inject(TYPES.LocalTtsService) private readonly modelService: LocalTtsService) {}

    /** 注册模型状态、下载、取消下载与删除路由。 */
    public registerRoutes(): void {
        registerRoute('tts/models/status', () => this.modelService.getStatus());
        registerRoute('tts/models/download', () => this.modelService.download());
        registerRoute('tts/models/cancel-download', () => this.modelService.cancelDownload());
        registerRoute('tts/models/delete', () => this.modelService.deleteModel());
    }
}
