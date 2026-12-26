import type {
    MobileDictionaryCard,
    MobileDownloadContext,
    MobileDownloadSessionDetail,
    MobileDownloadSessionSummary,
    MobileOpenDownloadedVideoResult,
    MobileRecentItem,
    MobileStartTranscriptionResult,
    MobileVideoTranscriptionStatus,
    MobileVocabularyWordItem,
    MobileWanderWordItem,
    MobileWatchDetail,
    MobileWordClipsDetail,
    MobileWordMasteredResult,
} from '@/common/contracts/mobile-web';
import type { PiDownloadSendMessageRequest } from '@/common/contracts/pi-download';
import type { PlaybackModeConfigSnapshot } from '@/common/contracts/playback-mode';
import type { DictionaryContext, OpenAIDictionaryResult } from '@/common/types/DictionaryResult';

/**
 * 请求手机页 JSON 接口。
 *
 * @param path 接口路径。
 * @param init fetch 选项。
 * @returns 解析后的 JSON。
 * @throws 非 2xx 或响应不是合法 JSON 时抛出。
 */
const fetchJson = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const response = await fetch(path, init);
    let payload: unknown = null;
    try {
        payload = await response.json();
    } catch {
        payload = null;
    }
    if (!response.ok) {
        const message = payload && typeof payload === 'object' && 'error' in payload
            ? String((payload as { error: unknown }).error)
            : `HTTP ${response.status}`;
        throw new Error(message);
    }
    return payload as T;
};

/**
 * 手机页调用的后端接口。
 */
export const mobileApi = {
    /**
     * 查询最近播放列表。
     *
     * @returns 最近播放条目。
     */
    listRecent: async (): Promise<MobileRecentItem[]> => {
        const payload = await fetchJson<{ items: MobileRecentItem[] }>('/api/recent');
        return payload.items;
    },

    /**
     * 查询播放详情与字幕。
     *
     * @param id 观看记录 ID。
     * @returns 播放详情。
     */
    getWatchDetail: (id: string): Promise<MobileWatchDetail> => {
        return fetchJson<MobileWatchDetail>(`/api/videos/${encodeURIComponent(id)}`);
    },

    /**
     * 查询单词释义。
     *
     * @param word 查询词。
     * @returns 词典结果；没有释义时为 null。
     */
    lookupWord: async (word: string): Promise<OpenAIDictionaryResult | null> => {
        const payload = await fetchJson<{ result: OpenAIDictionaryResult | null }>(
            `/api/dictionary?word=${encodeURIComponent(word)}`,
        );
        return payload.result;
    },

    /** 查字幕词时传递原句位置。预览只读本机，仅缺少内容时才请求生成。 */
    lookupSubtitle: (context: DictionaryContext, mode: 'preview' | 'generate') =>
        fetchJson<MobileDictionaryCard>('/api/dictionary', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ context, mode }),
        }),

    /**
     * 批量翻译字幕行。
     *
     * @param texts 待翻译的字幕文本。
     * @returns 与入参顺序一致的译文。
     */
    translateTexts: async (texts: string[]): Promise<string[]> => {
        const payload = await fetchJson<{ translations: string[] }>('/api/translate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ texts }),
        });
        return payload.translations;
    },

    /**
     * 读取服务端记录的最新播放进度（秒），用于切回前台时对齐电脑端进度。
     *
     * @param id 观看记录 ID。
     * @returns 播放位置（秒）。
     */
    getProgress: async (id: string): Promise<number> => {
        const payload = await fetchJson<{ position: number }>(`/api/videos/${encodeURIComponent(id)}/progress`);
        return payload.position;
    },

    /**
     * 写回播放进度。
     *
     * @param id 观看记录 ID。
     * @param position 播放位置，单位秒。
     * @param keepalive 页面即将隐藏时是否用 keepalive 发送。
     */
    saveProgress: (id: string, position: number, keepalive: boolean): Promise<{ ok: boolean }> => {
        return fetchJson<{ ok: boolean }>(`/api/videos/${encodeURIComponent(id)}/progress`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ position }),
            keepalive,
        });
    },

    /** 读取电脑端下载工作台就绪状态。 */
    getDownloadContext: (): Promise<MobileDownloadContext> => {
        return fetchJson<MobileDownloadContext>('/api/downloads/context');
    },

    /** 列出下载会话摘要。 */
    listDownloadSessions: async (): Promise<MobileDownloadSessionSummary[]> => {
        const payload = await fetchJson<{ items: MobileDownloadSessionSummary[] }>('/api/downloads');
        return payload.items;
    },

    /** 获取单个下载会话完整详情与时间线。 */
    getDownloadSession: (sessionId: string): Promise<MobileDownloadSessionDetail> => {
        return fetchJson<MobileDownloadSessionDetail>(`/api/downloads/${encodeURIComponent(sessionId)}`);
    },

    /** 发起新的远程下载会话。 */
    startDownload: (url: string): Promise<MobileDownloadSessionDetail> => {
        return fetchJson<MobileDownloadSessionDetail>('/api/downloads', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url }),
        });
    },

    /** 向指定下载会话发送追问或交互选择回复。 */
    sendDownloadMessage: (
        sessionId: string,
        message: string,
        choiceReply?: PiDownloadSendMessageRequest['choiceReply'],
    ): Promise<{ ok: boolean }> => {
        return fetchJson<{ ok: boolean }>(`/api/downloads/${encodeURIComponent(sessionId)}/messages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message, choiceReply }),
        });
    },

    /** 中止指定下载会话当前回合。 */
    abortDownloadSession: (sessionId: string): Promise<{ ok: boolean }> => {
        return fetchJson<{ ok: boolean }>(`/api/downloads/${encodeURIComponent(sessionId)}/abort`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
        });
    },

    /** 删除指定下载会话。 */
    deleteDownloadSession: (sessionId: string): Promise<{ ok: boolean }> => {
        return fetchJson<{ ok: boolean }>(`/api/downloads/${encodeURIComponent(sessionId)}`, {
            method: 'DELETE',
        });
    },

    /** 将下载完成的视频卡片关联为观看记录。 */
    openDownloadedVideo: (sessionId: string, itemId: string): Promise<MobileOpenDownloadedVideoResult> => {
        return fetchJson<MobileOpenDownloadedVideoResult>(`/api/downloads/${encodeURIComponent(sessionId)}/open-video`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ itemId }),
        });
    },

    /** 查询指定观看记录的字幕生成状态（附带当前播放位置可优先识别附近分片）。 */
    getVideoTranscriptionStatus: (id: string, currentPosition?: number): Promise<MobileVideoTranscriptionStatus> => {
        const query = typeof currentPosition === 'number' && Number.isFinite(currentPosition) && currentPosition >= 0
            ? `?position=${encodeURIComponent(String(currentPosition))}`
            : '';
        return fetchJson<MobileVideoTranscriptionStatus>(`/api/videos/${encodeURIComponent(id)}/transcription${query}`);
    },

    /** 达到有效观看阈值时请电脑端检查是否有生词待裁切。 */
    tryAutoClipOnWatch: (id: string): Promise<{ triggered: boolean }> => {
        return fetchJson(`/api/videos/${encodeURIComponent(id)}/auto-clip`, { method: 'POST' });
    },

    /** 触发电脑端本地字幕生成。 */
    startVideoTranscription: (id: string, currentPosition?: number): Promise<MobileStartTranscriptionResult> => {
        return fetchJson<MobileStartTranscriptionResult>(`/api/videos/${encodeURIComponent(id)}/transcription`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ currentPosition }),
        });
    },

    /** 取消电脑端字幕生成任务。 */
    cancelVideoTranscription: (id: string): Promise<{ cancelled: boolean }> => {
        return fetchJson<{ cancelled: boolean }>(`/api/videos/${encodeURIComponent(id)}/transcription/cancel`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
        });
    },

    /** 读取桌面端与手机端共享的播放模式预设列表。 */
    getPlaybackModes: (): Promise<PlaybackModeConfigSnapshot> => {
        return fetchJson<PlaybackModeConfigSnapshot>('/api/playback-modes');
    },

    /** 保存共享播放模式预设列表到电脑端配置。 */
    savePlaybackModes: (config: PlaybackModeConfigSnapshot): Promise<{ ok: boolean }> => {
        return fetchJson<{ ok: boolean }>('/api/playback-modes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(config),
        });
    },

    /** 获取可用于随机漫游的候选单词列表。 */
    listWanderWords: async (): Promise<MobileWanderWordItem[]> => {
        const payload = await fetchJson<{ items: MobileWanderWordItem[] }>('/api/vocabulary/wander-words');
        return payload.items;
    },

    /** 获取指定单词的词典释义与有效学习片段列表。 */
    getWordClips: (word: string): Promise<MobileWordClipsDetail> => {
        return fetchJson<MobileWordClipsDetail>(`/api/vocabulary/word-clips?word=${encodeURIComponent(word)}`);
    },

    /** 切换指定单词的“已熟悉”状态。 */
    setWordMastered: (word: string, mastered: boolean): Promise<MobileWordMasteredResult> => {
        return fetchJson<MobileWordMasteredResult>('/api/vocabulary/mastered', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ word, mastered }),
        });
    },

    /** 获取词表全部单词（含学习中与已掌握及片段数）。 */
    listAllWords: async (): Promise<MobileVocabularyWordItem[]> => {
        const payload = await fetchJson<{ items: MobileVocabularyWordItem[] }>('/api/vocabulary/words');
        return payload.items;
    },
};
