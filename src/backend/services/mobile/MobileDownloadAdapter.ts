import fs from 'node:fs';
import type PiDownloadService from '@/backend/services/PiDownloadService';
import type WatchHistoryService from '@/backend/services/WatchHistoryService';
import type {
    PiDownloadSendMessageRequest,
    PiDownloadSessionDetailVO,
    PiDownloadSessionVO,
    PiDownloadTimelineItem,
} from '@/common/contracts/pi-download';
import type {
    MobileDownloadContext,
    MobileDownloadSessionDetail,
    MobileDownloadSessionSummary,
    MobileDownloadTimelineItem,
    MobileOpenDownloadedVideoResult,
} from '@/common/contracts/mobile-web';

/**
 * 手机端下载任务适配器。
 *
 * 复用来自主进程的下载会话服务，仅负责把会话与卡片数据脱敏为手机端契约，
 * 避免向局域网客户端暴露本机绝对目录或文件路径。
 */
export default class MobileDownloadAdapter {
    private readonly piDownloadService: PiDownloadService;
    private readonly watchHistoryService: WatchHistoryService;

    /**
     * 创建手机端下载适配器。
     *
     * @param piDownloadService 桌面端下载会话服务。
     * @param watchHistoryService 观看历史服务，用于把下载完成的视频关联为观看记录。
     */
    public constructor(
        piDownloadService: PiDownloadService,
        watchHistoryService: WatchHistoryService,
    ) {
        this.piDownloadService = piDownloadService;
        this.watchHistoryService = watchHistoryService;
    }

    /**
     * 读取下载工作台基础就绪状态（脱敏，不包含本地保存目录）。
     *
     * @returns 云端模型就绪状态与异常提示。
     */
    public async getContext(): Promise<MobileDownloadContext> {
        const context = await this.piDownloadService.getContext();
        return {
            aiReady: context.aiReady,
            aiIssue: context.aiIssue,
        };
    }

    /**
     * 列出所有下载会话摘要（按创建时间倒序）。
     *
     * @returns 脱敏后的下载会话摘要列表。
     */
    public async listSessions(): Promise<MobileDownloadSessionSummary[]> {
        const sessions = await this.piDownloadService.listSessions();
        return sessions.map((session) => this.toSummary(session));
    }

    /**
     * 获取指定下载会话的完整详情与时间线。
     *
     * @param sessionId 会话唯一标识。
     * @returns 脱敏后的会话详情。
     * @throws 会话不存在时抛出。
     */
    public async getSession(sessionId: string): Promise<MobileDownloadSessionDetail> {
        const detail = await this.piDownloadService.getSession(sessionId);
        if (detail === null) {
            throw new Error(`下载会话不存在：${sessionId}`);
        }
        return this.toDetail(detail);
    }

    /**
     * 使用默认视频存储目录发起新的下载会话。
     *
     * @param url 目标视频链接。
     * @returns 新建会话的脱敏详情。
     */
    public async startDownload(url: string): Promise<MobileDownloadSessionDetail> {
        const detail = await this.piDownloadService.startDownload(url);
        return this.toDetail(detail);
    }

    /**
     * 向指定下载会话发送追问消息或交互卡片选择结果。
     *
     * @param sessionId 会话唯一标识。
     * @param message 发送给下载助手的文本消息。
     * @param choiceReply 可选的交互选择卡片作答结果。
     */
    public async sendMessage(
        sessionId: string,
        message: string,
        choiceReply?: PiDownloadSendMessageRequest['choiceReply'],
    ): Promise<void> {
        await this.piDownloadService.sendMessage(sessionId, message, choiceReply);
    }

    /**
     * 中止指定下载会话当前正在执行的回合。
     *
     * @param sessionId 会话唯一标识。
     */
    public async abort(sessionId: string): Promise<void> {
        await this.piDownloadService.abort(sessionId);
    }

    /**
     * 删除指定下载会话及其持久化记录。
     *
     * @param sessionId 会话唯一标识。
     */
    public async deleteSession(sessionId: string): Promise<void> {
        await this.piDownloadService.deleteSession(sessionId);
    }

    /**
     * 将下载会话中的指定媒体卡片关联为观看记录，并返回观看记录标识。
     *
     * @param sessionId 会话唯一标识。
     * @param itemId 媒体卡片对应的时间线条目标识。
     * @returns 可直接用于手机端播放或触发字幕生成的观看记录标识。
     */
    public async openDownloadedVideo(
        sessionId: string,
        itemId: string,
    ): Promise<MobileOpenDownloadedVideoResult> {
        const detail = await this.piDownloadService.getSession(sessionId);
        if (detail === null) {
            throw new Error(`下载会话不存在：${sessionId}`);
        }
        const target = detail.items.find(
            (item) => item.kind === 'media_card' && item.id === itemId,
        );
        if (target === undefined || target.kind !== 'media_card') {
            throw new Error('未找到对应的下载视频卡片');
        }
        const videoPath = target.card.videoPath;
        if (!videoPath || !fs.existsSync(videoPath)) {
            throw new Error('下载的视频文件不存在或已被移除');
        }
        const ids = await this.watchHistoryService.create([videoPath]);
        const watchId = ids[0];
        if (!watchId) {
            throw new Error('无法为该视频创建观看记录');
        }
        return { watchId };
    }

    /**
     * 将桌面端下载会话摘要脱敏为手机端摘要。
     *
     * @param session 桌面端会话摘要。
     * @returns 手机端会话摘要。
     */
    private toSummary(session: PiDownloadSessionVO): MobileDownloadSessionSummary {
        return {
            sessionId: session.sessionId,
            title: session.title,
            url: session.url,
            status: session.status,
            progress: session.progress,
            createdAt: session.createdAt,
            updatedAt: session.updatedAt,
        };
    }

    /**
     * 将桌面端下载会话详情脱敏为手机端详情。
     *
     * @param detail 桌面端会话详情。
     * @returns 手机端会话详情。
     */
    private toDetail(detail: PiDownloadSessionDetailVO): MobileDownloadSessionDetail {
        return {
            session: this.toSummary(detail.session),
            items: detail.items.map((item) => this.toTimelineItem(item)),
            error: detail.error,
        };
    }

    /**
     * 将单条对话时间线条目脱敏为手机端结构。
     *
     * @param item 桌面端时间线条目。
     * @returns 手机端时间线条目。
     */
    private toTimelineItem(item: PiDownloadTimelineItem): MobileDownloadTimelineItem {
        switch (item.kind) {
            case 'media_card':
                return {
                    id: item.id,
                    kind: 'media_card',
                    card: {
                        state: item.card.state,
                        title: item.card.title,
                        hasVideo: Boolean(item.card.videoPath),
                        hasSubtitle: Boolean(item.card.subtitlePath),
                        resolution: item.card.resolution,
                        durationText: item.card.durationText,
                        percent: item.card.percent,
                        detail: item.card.detail,
                    },
                };
            case 'tool':
                return {
                    id: item.id,
                    kind: 'tool',
                    toolCallId: item.toolCallId,
                    toolName: item.toolName,
                    output: item.output,
                    status: item.status,
                };
            default:
                return item;
        }
    }
}
