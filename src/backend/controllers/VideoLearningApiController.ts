import type { VideoLearningService } from '@/backend/services/VideoLearningService';
import registerRoute from '@/backend/controllers/ipc/registerRoute';
import { inject, injectable } from 'inversify';
import TYPES from '@/backend/ioc/types';
import type Controller from '@/backend/controllers/Controller';

/**
 * 注册视频学习（词汇工坊）相关 IPC 路由。
 */
@injectable()
export default class VideoLearningApiController implements Controller {
    public constructor(
        @inject(TYPES.VideoLearningService)
        private readonly videoLearningService: VideoLearningService,
    ) {}

    registerRoutes(): void {
        registerRoute('video-learning/detect-clip-status', async (params) => {
            const { videoPath, srtKey, srtPath } = params;
            return await this.videoLearningService.detectClipStatus(videoPath, srtKey, srtPath);
        });

        registerRoute('video-learning/clip-queue-status', async () => {
            return await this.videoLearningService.getGlobalClipQueueStatus();
        });

        registerRoute('video-learning/auto-clip', async (params) => {
            const { videoPath, srtKey, srtPath } = params;
            await this.videoLearningService.autoClip(videoPath, srtKey, srtPath);
            return { success: true };
        });

        registerRoute('video-learning/cancel-auto-clip-all', async () => {
            const clearedCount = await this.videoLearningService.cancelAllAutoClipTasks();
            return { success: true, clearedCount };
        });

        registerRoute('video-learning/delete', async (params) => {
            const { key } = params;
            await this.videoLearningService.deleteLearningClip(key);
            return { success: true };
        });

        registerRoute('video-learning/search', async (params) => {
            const result = await this.videoLearningService.search(params);
            return { success: true, data: result };
        });

        registerRoute('video-learning/resolve-clip-vocabulary', async (params) => {
            const data = await this.videoLearningService.resolveClipVocabulary(params.lines, params.words);
            return { success: true, data };
        });

        registerRoute('video-learning/sync-from-oss', async () => {
            await this.videoLearningService.syncFromOss();
            return { success: true };
        });

        registerRoute('video-learning/word-clip-stats', async () => {
            const data = await this.videoLearningService.getWordClipStats();
            return { success: true, data };
        });

        registerRoute('video-learning/set-disliked', async (params) => {
            const success = await this.videoLearningService.setClipDisliked(params.key, params.disliked);
            return { success };
        });

        registerRoute('video-learning/source-videos', async () => {
            const data = await this.videoLearningService.listSourceVideos();
            return { success: true, data };
        });

        registerRoute('video-learning/delete-by-video', async (params) => {
            const deletedCount = await this.videoLearningService.deleteClipsByVideoName(params.videoName);
            return { success: true, deletedCount };
        });

        registerRoute('video-learning/try-auto-clip-on-watch', async (params) => {
            return await this.videoLearningService.tryAutoClipOnWatch(params.videoPath, params.srtKey, params.srtPath);
        });

        registerRoute('video-learning/preview-prune-clips', async (params) => {
            const data = await this.videoLearningService.previewPruneClips(params.maxClipsPerWord);
            return { success: true, data };
        });

        registerRoute('video-learning/prune-clips', async (params) => {
            const data = await this.videoLearningService.pruneClips(params.maxClipsPerWord);
            return { success: true, data };
        });
    }
}
