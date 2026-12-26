import { z } from 'zod';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Stats } from 'node:fs';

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
import { getMainLogger } from '@/backend/infrastructure/logger';

/** 限制语境输入规模并核实选中的词确实位于原句对应位置。 */
const subtitleLookup = z.object({
    mode: z.enum(['preview', 'generate']),
    context: z.object({
        sentence: z.string().min(1).max(4096),
        previous: z.string().max(12290).optional(),
        next: z.string().max(12290).optional(),
        start: z.number().int().nonnegative(),
        surface: z.string().min(1).max(64).regex(/^[A-Za-z]+(?:['’-][A-Za-z]+)*$/),
    }).refine(({ sentence, start, surface }) => sentence.startsWith(surface, start)),
});

/**
 * 手机页 HTTP 服务需要的数据来源。
 *
 * 服务只负责协议与静态资源，业务数据全部由外部提供，避免把媒体库、
 * 字幕解析和查词逻辑塞进 HTTP 层。
 */
export interface MobileWebDataSource {
    /** 返回当前电脑端应用版本。 */
    getVersion(): string;
    /** 读取最近播放列表。 */
    listRecent(): Promise<MobileRecentItem[]>;
    /** 读取一条播放详情（含字幕）。 */
    getWatchDetail(id: string): Promise<MobileWatchDetail>;
    /** 按观看记录和电脑端设置尝试自动裁切生词片段。 */
    tryAutoClipOnWatch(id: string): Promise<boolean>;
    /** 解析观看记录对应的视频文件绝对路径。 */
    resolveVideoFile(id: string): Promise<string>;
    /** 生成或读取观看记录的大图，返回图片文件的绝对路径。 */
    getThumbnail(id: string, time: number): Promise<string>;
    /** 读取观看记录的最新播放位置（单位秒）。 */
    getProgress(id: string): Promise<number>;
    /** 保存播放进度。 */
    saveProgress(id: string, position: number): Promise<void>;
    /** 查询单词释义。 */
    lookupWord(word: string): Promise<OpenAIDictionaryResult | null>;
    /** 根据选中位置读取或生成字幕词卡。 */
    lookupSubtitle(context: DictionaryContext, mode: 'preview' | 'generate'): Promise<MobileDictionaryCard>;
    /** 批量翻译字幕行，返回与入参顺序一致的结果。 */
    translateTexts(texts: string[]): Promise<string[]>;
    /** 列出可用于随机漫游的词汇列表（仅包含有效片段）。 */
    listWanderWords(): Promise<MobileWanderWordItem[]>;
    /** 查询指定单词的词典释义及有效学习片段列表。 */
    getWordClips(word: string): Promise<MobileWordClipsDetail>;
    /** 解析词汇学习片段对应的视频文件绝对路径。 */
    resolveClipVideoFile(key: string): Promise<string>;
    /** 生成或读取词汇学习片段的封面图文件绝对路径；可传入精确截帧秒数。 */
    getClipThumbnail(key: string, timestamp?: number): Promise<string>;
    /** 切换指定单词的“已熟悉”状态。 */
    setWordMastered(word: string, mastered: boolean): Promise<MobileWordMasteredResult>;
    /** 列出词表全部单词（含学习中与已掌握及片段数）。 */
    listAllWords(): Promise<MobileVocabularyWordItem[]>;
    /** 读取下载工作台就绪状态。 */
    getDownloadContext(): Promise<MobileDownloadContext>;
    /** 列出下载会话摘要。 */
    listDownloadSessions(): Promise<MobileDownloadSessionSummary[]>;
    /** 读取单个下载会话完整详情与时间线。 */
    getDownloadSession(sessionId: string): Promise<MobileDownloadSessionDetail>;
    /** 发起新的下载会话。 */
    startDownload(url: string): Promise<MobileDownloadSessionDetail>;
    /** 向指定下载会话发送追问消息或交互卡片选择。 */
    sendDownloadMessage(
        sessionId: string,
        message: string,
        choiceReply?: PiDownloadSendMessageRequest['choiceReply'],
    ): Promise<void>;
    /** 中止指定下载会话当前回合。 */
    abortDownloadSession(sessionId: string): Promise<void>;
    /** 删除指定下载会话及其历史记录。 */
    deleteDownloadSession(sessionId: string): Promise<void>;
    /** 将下载完成的视频卡片关联为观看记录。 */
    openDownloadedVideo(sessionId: string, itemId: string): Promise<MobileOpenDownloadedVideoResult>;
    /** 查询指定观看记录的字幕生成状态（可选上报当前播放位置以优先识别附近分片）。 */
    getVideoTranscriptionStatus(id: string, currentPosition?: number): Promise<MobileVideoTranscriptionStatus>;
    /** 为指定观看记录启动字幕生成。 */
    startVideoTranscription(id: string, currentPosition?: number): Promise<MobileStartTranscriptionResult>;
    /** 取消指定观看记录的字幕生成任务。 */
    cancelVideoTranscription(id: string): Promise<{ cancelled: boolean }>;
    /** 读取桌面端与手机端共用的播放模式预设配置。 */
    getPlaybackModeConfig(): Promise<PlaybackModeConfigSnapshot>;
    /** 保存播放模式预设配置到后端配置文件。 */
    savePlaybackModeConfig(config: PlaybackModeConfigSnapshot): Promise<void>;
}

/**
 * 创建手机页 HTTP 服务的参数。
 */
export interface MobileWebServerOptions {
    /** 存放 index.html / app.css / app.js 的目录。 */
    staticDirectory: string;
    /** 业务数据来源。 */
    source: MobileWebDataSource;
}

/** 静态构建产物的扩展名到 Content-Type 映射。 */
const STATIC_CONTENT_TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.map': 'application/json; charset=utf-8',
};

/**
 * 把静态文件扩展名转换为 Content-Type。
 *
 * @param filePath 文件路径。
 * @returns Content-Type；未知扩展名返回 application/octet-stream。
 */
const staticContentType = (filePath: string): string => {
    return STATIC_CONTENT_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
};

/** 媒体扩展名到 Content-Type 的映射；未知类型交给浏览器按八位流处理。 */
const MEDIA_CONTENT_TYPES: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
    '.ts': 'video/mp2t',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.wav': 'audio/wav',
    '.flac': 'audio/flac',
    '.ogg': 'audio/ogg',
};

/** 进度请求体允许的最大字节数。 */
const MAX_JSON_BODY_BYTES = 16 * 1024;

/**
 * 把文件扩展名转换为浏览器可识别的 Content-Type。
 *
 * @param filePath 媒体文件路径。
 * @returns Content-Type；未知扩展名返回 application/octet-stream。
 */
const mediaContentType = (filePath: string): string => {
    return MEDIA_CONTENT_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
};

/**
 * 解析 Range 请求头。
 *
 * 只支持单段范围（浏览器播放视频时实际只发单段）。返回值中的 end 已根据文件大小收敛，
 * 无法解析或范围越界时返回 null，由调用方回 416。
 *
 * @param header Range 请求头原文。
 * @param size 文件总字节数。
 * @returns 起始与结束字节（闭区间）；不合法时为 null。
 */
const parseRange = (header: string, size: number): { start: number; end: number } | null => {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
    if (!match) {
        return null;
    }
    if (size <= 0) {
        return null;
    }

    const startText = match[1];
    const endText = match[2];
    if (startText === '' && endText === '') {
        return null;
    }

    let start: number;
    let end: number;
    if (startText === '') {
        // bytes=-N 表示最后 N 个字节
        const suffixLength = Number.parseInt(endText, 10);
        if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
            return null;
        }
        start = Math.max(0, size - suffixLength);
        end = size - 1;
    } else {
        start = Number.parseInt(startText, 10);
        end = endText === '' ? size - 1 : Number.parseInt(endText, 10);
    }

    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || end < start) {
        return null;
    }
    return { start, end: Math.min(end, size - 1) };
};

/**
 * 读取 JSON 请求体。
 *
 * @param request HTTP 请求。
 * @returns 解析后的对象。
 * @throws 请求体过大或不是合法 JSON 时抛出。
 */
const readJsonBody = (request: IncomingMessage): Promise<Record<string, unknown>> => {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let total = 0;
        let settled = false;

        const fail = (error: Error): void => {
            if (settled) {
                return;
            }
            settled = true;
            reject(error);
        };

        request.on('data', (chunk: Buffer) => {
            if (settled) {
                return;
            }
            total += chunk.length;
            if (total > MAX_JSON_BODY_BYTES) {
                // 不立刻 destroy 连接：让调用方能正常回一个 JSON 错误，浏览器也拿得到原因。
                fail(new Error('请求体过大'));
                return;
            }
            chunks.push(chunk);
        });
        request.on('end', () => {
            if (settled) {
                return;
            }
            settled = true;
            const text = Buffer.concat(chunks).toString('utf8');
            if (text.trim() === '') {
                resolve({});
                return;
            }
            try {
                const parsed: unknown = JSON.parse(text);
                if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    reject(new Error('请求体必须是 JSON 对象'));
                    return;
                }
                resolve(parsed as Record<string, unknown>);
            } catch {
                reject(new Error('请求体不是合法 JSON'));
            }
        });
        request.on('error', (error) => fail(error));
    });
};

/**
 * 手机版页面的 HTTP 服务。
 *
 * 对外只提供五个只读/轻量写接口：最近播放、播放详情、视频流、进度写回和查词。
 * 视频流按 Range 响应，满足 iOS Safari 的拖动与分段加载要求。
 */
export default class MobileWebServer {
    private readonly logger = getMainLogger('MobileWebServer');
    private readonly staticDirectory: string;
    private readonly source: MobileWebDataSource;
    private server: http.Server | null = null;

    /**
     * 创建服务实例；此时还没有开始监听。
     *
     * @param options 静态目录与业务数据来源。
     */
    public constructor(options: MobileWebServerOptions) {
        this.staticDirectory = options.staticDirectory;
        this.source = options.source;
    }

    /**
     * 在指定端口启动监听。
     *
     * 不指定 host，由 Node 按双栈监听所有网卡，同时覆盖局域网直连和
     * IPv4/IPv6 回环，方便配合异地组网工具使用。
     *
     * @param port 监听端口，调用方需提前校验范围。
     */
    public async start(port: number): Promise<void> {
        if (this.server !== null) {
            throw new Error('手机访问服务已经在运行');
        }

        const server = http.createServer((request, response) => {
            void this.handle(request, response);
        });
        server.keepAliveTimeout = 5_000;
        server.on('clientError', (_error, socket) => {
            socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
        });

        await new Promise<void>((resolve, reject) => {
            const onError = (error: Error): void => {
                server.off('listening', onListening);
                reject(error);
            };
            const onListening = (): void => {
                server.off('error', onError);
                resolve();
            };
            server.once('error', onError);
            server.once('listening', onListening);
            server.listen(port);
        });

        this.server = server;
        this.logger.info('mobile web server started', { port });
    }

    /**
     * 停止监听并断开所有连接。
     *
     * 视频流是长连接，必须主动 closeAllConnections，否则关闭端口时旧连接会拖着服务不退出。
     */
    public async stop(): Promise<void> {
        const server = this.server;
        if (server === null) {
            return;
        }
        this.server = null;

        await new Promise<void>((resolve) => {
            server.close(() => resolve());
            server.closeAllConnections();
        });
        this.logger.info('mobile web server stopped');
    }

    /**
     * 判断服务当前是否正在监听。
     *
     * @returns 已启动时为 true。
     */
    public isRunning(): boolean {
        return this.server !== null;
    }

    /**
     * 处理手机端请求，版本查询只允许读取。
     *
     * @param request HTTP 请求。
     * @param response HTTP 响应。
     */
    private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
        response.setHeader('X-Content-Type-Options', 'nosniff');

        const origin = request.headers.origin;
        if (typeof origin === 'string' && origin.length > 0) {
            // 允许 Capacitor 等本地 WebView 客户端跨域访问局域网手机端接口。
            response.setHeader('Access-Control-Allow-Origin', origin);
            response.setHeader('Vary', 'Origin');
            response.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
            response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
            response.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
        }

        if (request.method === 'OPTIONS') {
            response.writeHead(204);
            response.end();
            return;
        }

        try {
            const url = new URL(request.url ?? '/', 'http://127.0.0.1');
            const pathname = decodeURIComponent(url.pathname);

            if (pathname === '/favicon.ico') {
                // 手机页的图标由 index.html 里的 <link rel="icon"> 指定为 /favicon-32.png；
                // 这里只是兜住仍然按老规矩探测根路径的浏览器，回 204 而不是 404，免得刷错误日志。
                response.writeHead(204);
                response.end();
                return;
            }

            if (pathname === '/api/version') {
                if (request.method !== 'GET') {
                    this.sendJson(response, 405, { error: '只支持 GET' });
                    return;
                }
                this.sendJson(response, 200, { version: this.source.getVersion() });
                return;
            }

            if (pathname === '/api/capabilities') {
                if (request.method !== 'GET') {
                    this.sendJson(response, 405, { error: '只支持 GET' });
                    return;
                }
                this.sendJson(response, 200, {
                    capabilities: ['recent', 'watch', 'vocabulary', 'download', 'transcription', 'playback-modes'],
                });
                return;
            }

            if (pathname === '/api/playback-modes') {
                if (request.method === 'GET') {
                    const config = await this.source.getPlaybackModeConfig();
                    this.sendJson(response, 200, config);
                    return;
                }
                if (request.method === 'POST') {
                    const body = await readJsonBody(request);
                    if (!Array.isArray(body.presets) || body.presets.length === 0) {
                        this.sendJson(response, 400, { error: '播放模式预设列表不能为空' });
                        return;
                    }
                    await this.source.savePlaybackModeConfig(body as unknown as PlaybackModeConfigSnapshot);
                    this.sendJson(response, 200, { ok: true });
                    return;
                }
                this.sendJson(response, 405, { error: '只支持 GET 或 POST' });
                return;
            }

            if (pathname === '/api/recent') {
                if (request.method !== 'GET') {
                    this.sendJson(response, 405, { error: '只支持 GET' });
                    return;
                }
                const items = await this.source.listRecent();
                this.sendJson(response, 200, { items });
                return;
            }

            if (pathname === '/api/dictionary') {
                if (request.method === 'POST') {
                    const parsed = subtitleLookup.safeParse(await readJsonBody(request));
                    if (!parsed.success) {
                        this.sendJson(response, 400, { error: '查词位置或字幕内容无效' });
                        return;
                    }
                    const { context, mode } = parsed.data;
                    this.sendJson(response, 200, await this.source.lookupSubtitle(context, mode));
                    return;
                }
                if (request.method !== 'GET') {
                    this.sendJson(response, 405, { error: '只支持 GET 或 POST' });
                    return;
                }
                const word = (url.searchParams.get('word') ?? '').trim();
                if (word === '' || word.length > 64) {
                    this.sendJson(response, 400, { error: '缺少合法的查询单词' });
                    return;
                }
                const result = await this.source.lookupWord(word);
                this.sendJson(response, 200, { result });
                return;
            }

            if (pathname === '/api/translate') {
                if (request.method !== 'POST') {
                    this.sendJson(response, 405, { error: '只支持 POST' });
                    return;
                }
                const body = await readJsonBody(request);
                if (!Array.isArray(body.texts) || body.texts.length === 0 || body.texts.length > 50) {
                    this.sendJson(response, 400, { error: '一次最多翻译 50 行' });
                    return;
                }
                if (!body.texts.every((text) => typeof text === 'string')) {
                    this.sendJson(response, 400, { error: '待翻译内容必须是字符串' });
                    return;
                }
                const texts = body.texts as string[];
                const totalLength = texts.reduce((sum, text) => sum + text.length, 0);
                if (totalLength > 10_000) {
                    this.sendJson(response, 400, { error: '待翻译内容过长' });
                    return;
                }
                const translations = await this.source.translateTexts(texts);
                this.sendJson(response, 200, { translations });
                return;
            }

            if (pathname === '/api/vocabulary/words') {
                if (request.method !== 'GET') {
                    this.sendJson(response, 405, { error: '只支持 GET' });
                    return;
                }
                const items = await this.source.listAllWords();
                this.sendJson(response, 200, { items });
                return;
            }

            if (pathname === '/api/vocabulary/wander-words') {
                if (request.method !== 'GET') {
                    this.sendJson(response, 405, { error: '只支持 GET' });
                    return;
                }
                const items = await this.source.listWanderWords();
                this.sendJson(response, 200, { items });
                return;
            }

            if (pathname === '/api/vocabulary/word-clips') {
                if (request.method !== 'GET') {
                    this.sendJson(response, 405, { error: '只支持 GET' });
                    return;
                }
                const word = (url.searchParams.get('word') ?? '').trim();
                if (word === '' || word.length > 64) {
                    this.sendJson(response, 400, { error: '缺少合法的查询单词' });
                    return;
                }
                const detail = await this.source.getWordClips(word);
                this.sendJson(response, 200, detail);
                return;
            }

            if (pathname === '/api/vocabulary/mastered') {
                if (request.method !== 'POST') {
                    this.sendJson(response, 405, { error: '只支持 POST' });
                    return;
                }
                const body = await readJsonBody(request);
                const word = typeof body.word === 'string' ? body.word.trim() : '';
                if (word === '' || word.length > 64) {
                    this.sendJson(response, 400, { error: '缺少合法的单词' });
                    return;
                }
                if (typeof body.mastered !== 'boolean') {
                    this.sendJson(response, 400, { error: 'mastered 必须是布尔值' });
                    return;
                }
                const result = await this.source.setWordMastered(word, body.mastered);
                this.sendJson(response, 200, result);
                return;
            }

            const clipMatch = /^\/api\/vocabulary\/clips\/([^/]+)\/(stream|thumb)$/.exec(pathname);
            if (clipMatch !== null) {
                if (request.method !== 'GET' && request.method !== 'HEAD') {
                    this.sendJson(response, 405, { error: '只支持 GET' });
                    return;
                }
                const clipKey = decodeURIComponent(clipMatch[1]);
                if (clipMatch[2] === 'thumb') {
                    const rawT = url.searchParams.get('t');
                    let timestamp: number | undefined;
                    if (rawT !== null && rawT !== '') {
                        const parsed = Number(rawT);
                        if (!Number.isFinite(parsed) || parsed < 0) {
                            this.sendJson(response, 400, { error: '缩略图时间参数非法' });
                            return;
                        }
                        timestamp = parsed;
                    }
                    await this.serveClipThumbnail(request, response, clipKey, timestamp);
                } else {
                    await this.serveVocabularyClip(request, response, clipKey);
                }
                return;
            }

            if (pathname === '/api/downloads/context') {
                if (request.method !== 'GET') {
                    this.sendJson(response, 405, { error: '只支持 GET' });
                    return;
                }
                const context = await this.source.getDownloadContext();
                this.sendJson(response, 200, context);
                return;
            }

            if (pathname === '/api/downloads') {
                if (request.method === 'GET') {
                    const items = await this.source.listDownloadSessions();
                    this.sendJson(response, 200, { items });
                    return;
                }
                if (request.method === 'POST') {
                    const body = await readJsonBody(request);
                    const targetUrl = typeof body.url === 'string' ? body.url.trim() : '';
                    if (targetUrl === '' || targetUrl.length > 4096) {
                        this.sendJson(response, 400, { error: '请输入有效的视频链接' });
                        return;
                    }
                    const detail = await this.source.startDownload(targetUrl);
                    this.sendJson(response, 200, detail);
                    return;
                }
                this.sendJson(response, 405, { error: '只支持 GET 或 POST' });
                return;
            }

            const downloadMatch = /^\/api\/downloads\/([^/]+)(\/messages|\/abort|\/open-video)?$/.exec(pathname);
            if (downloadMatch !== null) {
                const sessionId = downloadMatch[1];
                const action = downloadMatch[2];
                if (action === '/messages') {
                    if (request.method !== 'POST') {
                        this.sendJson(response, 405, { error: '只支持 POST' });
                        return;
                    }
                    const body = await readJsonBody(request);
                    const message = typeof body.message === 'string' ? body.message.trim() : '';
                    if (message === '' || message.length > 8000) {
                        this.sendJson(response, 400, { error: '消息内容不能为空或过长' });
                        return;
                    }
                    let choiceReply: PiDownloadSendMessageRequest['choiceReply'];
                    if (body.choiceReply !== undefined && body.choiceReply !== null) {
                        if (typeof body.choiceReply !== 'object' || Array.isArray(body.choiceReply)) {
                            this.sendJson(response, 400, { error: '选项回复格式无效' });
                            return;
                        }
                        const rawReply = body.choiceReply as Record<string, unknown>;
                        const choiceId = typeof rawReply.choiceId === 'string' ? rawReply.choiceId.trim() : '';
                        const selectedValues = Array.isArray(rawReply.selectedValues)
                            && rawReply.selectedValues.every((value) => typeof value === 'string')
                            ? (rawReply.selectedValues as string[])
                            : null;
                        if (choiceId === '' || selectedValues === null || selectedValues.length === 0) {
                            this.sendJson(response, 400, { error: '选项回复缺少合法标识或选项值' });
                            return;
                        }
                        choiceReply = { choiceId, selectedValues };
                    }
                    await this.source.sendDownloadMessage(sessionId, message, choiceReply);
                    this.sendJson(response, 200, { ok: true });
                    return;
                }
                if (action === '/abort') {
                    if (request.method !== 'POST') {
                        this.sendJson(response, 405, { error: '只支持 POST' });
                        return;
                    }
                    await this.source.abortDownloadSession(sessionId);
                    this.sendJson(response, 200, { ok: true });
                    return;
                }
                if (action === '/open-video') {
                    if (request.method !== 'POST') {
                        this.sendJson(response, 405, { error: '只支持 POST' });
                        return;
                    }
                    const body = await readJsonBody(request);
                    const itemId = typeof body.itemId === 'string' ? body.itemId.trim() : '';
                    if (itemId === '') {
                        this.sendJson(response, 400, { error: '缺少视频卡片标识' });
                        return;
                    }
                    const result = await this.source.openDownloadedVideo(sessionId, itemId);
                    this.sendJson(response, 200, result);
                    return;
                }
                if (request.method === 'GET') {
                    const detail = await this.source.getDownloadSession(sessionId);
                    this.sendJson(response, 200, detail);
                    return;
                }
                if (request.method === 'DELETE') {
                    await this.source.deleteDownloadSession(sessionId);
                    this.sendJson(response, 200, { ok: true });
                    return;
                }
                this.sendJson(response, 405, { error: '只支持 GET 或 DELETE' });
                return;
            }

            const videoMatch = /^\/api\/videos\/([^/]+)(\/stream|\/auto-clip|\/progress|\/thumb|\/transcription|\/transcription\/cancel)?$/.exec(pathname);
            if (videoMatch !== null) {
                const id = videoMatch[1];
                const action = videoMatch[2];
                if (action === '/auto-clip') {
                    if (request.method !== 'POST') {
                        this.sendJson(response, 405, { error: '只支持 POST' });
                        return;
                    }
                    this.sendJson(response, 200, { triggered: await this.source.tryAutoClipOnWatch(id) });
                    return;
                }
                if (action === '/transcription') {
                    if (request.method === 'GET') {
                        const rawPos = url.searchParams.get('position');
                        const parsedPos = rawPos !== null && rawPos.trim() !== '' ? Number(rawPos) : undefined;
                        const currentPosition = parsedPos !== undefined && Number.isFinite(parsedPos) && parsedPos >= 0
                            ? parsedPos
                            : undefined;
                        const status = await this.source.getVideoTranscriptionStatus(id, currentPosition);
                        this.sendJson(response, 200, status);
                        return;
                    }
                    if (request.method === 'POST') {
                        const body = await readJsonBody(request);
                        const currentPosition = body.currentPosition === undefined
                            ? undefined
                            : Number(body.currentPosition);
                        if (currentPosition !== undefined && (!Number.isFinite(currentPosition) || currentPosition < 0)) {
                            this.sendJson(response, 400, { error: '播放位置无效' });
                            return;
                        }
                        const result = await this.source.startVideoTranscription(id, currentPosition);
                        this.sendJson(response, 200, result);
                        return;
                    }
                    this.sendJson(response, 405, { error: '只支持 GET 或 POST' });
                    return;
                }
                if (action === '/transcription/cancel') {
                    if (request.method !== 'POST') {
                        this.sendJson(response, 405, { error: '只支持 POST' });
                        return;
                    }
                    const result = await this.source.cancelVideoTranscription(id);
                    this.sendJson(response, 200, result);
                    return;
                }
                if (action === '/stream') {
                    if (request.method !== 'GET' && request.method !== 'HEAD') {
                        this.sendJson(response, 405, { error: '只支持 GET' });
                        return;
                    }
                    await this.serveVideo(request, response, id);
                    return;
                }
                if (action === '/thumb') {
                    if (request.method !== 'GET' && request.method !== 'HEAD') {
                        this.sendJson(response, 405, { error: '只支持 GET' });
                        return;
                    }
                    const time = url.searchParams.get('t');
                    if (time === null || !/^\d+$/.test(time) || !Number.isSafeInteger(Number(time))) {
                        this.sendJson(response, 400, { error: '缺少合法的封面时间' });
                        return;
                    }
                    await this.serveThumbnail(request, response, id, Number(time));
                    return;
                }
                if (action === '/progress') {
                    if (request.method === 'GET') {
                        const position = await this.source.getProgress(id);
                        this.sendJson(response, 200, { position });
                        return;
                    }
                    if (request.method !== 'POST') {
                        this.sendJson(response, 405, { error: '只支持 GET 或 POST' });
                        return;
                    }
                    const body = await readJsonBody(request);
                    const position = Number(body.position);
                    if (!Number.isFinite(position) || position < 0) {
                        this.sendJson(response, 400, { error: '播放位置无效' });
                        return;
                    }
                    await this.source.saveProgress(id, position);
                    this.sendJson(response, 200, { ok: true });
                    return;
                }
                if (request.method !== 'GET') {
                    this.sendJson(response, 405, { error: '只支持 GET' });
                    return;
                }
                const video = await this.source.getWatchDetail(id);
                this.sendJson(response, 200, video);
                return;
            }

            if (request.method === 'GET' || request.method === 'HEAD') {
                await this.serveStatic(response, pathname, request.method === 'HEAD');
                return;
            }

            this.sendJson(response, 404, { error: '页面不存在' });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.logger.warn('mobile web request failed', {
                method: request.method,
                path: (request.url ?? '').split('?')[0],
                error: message,
            });
            if (!response.headersSent && !response.destroyed) {
                try {
                    this.sendJson(response, 500, { error: message });
                    return;
                } catch {
                    // 连接已断时继续走 destroy，避免抛回上层变成未处理异常。
                }
            }
            response.destroy();
        }
    }

    /**
     * 返回 React 构建产物的静态文件。
     *
     * 只允许读取静态目录内部的普通文件，拒绝 `..`、绝对路径和目录穿越。
     * 缓存分三档：带内容哈希的 assets 长期不可变；index.html 每次重新校验；
     * 其余非哈希文件（favicon-16/32.png、apple-touch-icon.png）短缓存，改图标后不用等一年。
     *
     * @param response HTTP 响应。
     * @param pathname 请求路径。
     * @param headOnly 是否为 HEAD 请求（只回头不回包体）。
     */
    private async serveStatic(
        response: ServerResponse,
        pathname: string,
        headOnly: boolean,
    ): Promise<void> {
        const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const normalized = path.normalize(relativePath);
        if (normalized === '' || normalized === '.' || normalized.startsWith('..')
            || path.isAbsolute(normalized) || normalized.includes('\0')) {
            this.sendJson(response, 404, { error: '页面不存在' });
            return;
        }

        const root = path.resolve(this.staticDirectory);
        const filePath = path.resolve(root, normalized);
        if (filePath !== root && !filePath.startsWith(root + path.sep)) {
            this.sendJson(response, 404, { error: '页面不存在' });
            return;
        }

        let stat: Stats;
        try {
            stat = await fs.promises.stat(filePath);
        } catch {
            this.sendJson(response, 404, { error: '页面不存在' });
            return;
        }
        if (!stat.isFile()) {
            this.sendJson(response, 404, { error: '页面不存在' });
            return;
        }

        const content = await fs.promises.readFile(filePath);
        // Vite 的构建产物都落在 assets/ 下且文件名带内容哈希，可以放心 immutable；
        // normalized 在 Windows 上是反斜杠分隔，比较时沿用 path.sep。
        const hasHashedName = normalized.startsWith(`assets${path.sep}`);
        const isIndex = normalized === 'index.html';
        response.writeHead(200, {
            'Content-Type': staticContentType(filePath),
            'Content-Length': content.byteLength,
            'Cache-Control': isIndex
                ? 'no-cache'
                : hasHashedName
                    ? 'public, max-age=31536000, immutable'
                    : 'public, max-age=3600',
        });
        response.end(headOnly ? undefined : content);
    }

    /**
     * 输出最近播放列表的大图。
     *
     * @param request HTTP 请求。
     * @param response HTTP 响应。
     * @param id 观看记录 ID。
     * @param time 封面参考位置，单位为秒。
     */
    private async serveThumbnail(
        request: IncomingMessage,
        response: ServerResponse,
        id: string,
        time: number,
    ): Promise<void> {
        const filePath = await this.source.getThumbnail(id, time);
        const stat = await fs.promises.stat(filePath);
        if (!stat.isFile()) {
            this.sendJson(response, 404, { error: '缩略图不存在' });
            return;
        }

        response.writeHead(200, {
            'Content-Type': 'image/jpeg',
            'Content-Length': stat.size,
            'Cache-Control': 'public, max-age=3600',
        });
        if (request.method === 'HEAD') {
            response.end();
            return;
        }
        this.pipeFile(response, filePath, undefined, undefined);
    }

    /**
     * 输出词汇学习片段的封面图（JPEG）。
     *
     * @param request HTTP 请求。
     * @param response HTTP 响应。
     * @param key 片段唯一键。
     * @param timestamp 可选的精确截帧时间（秒）。
     */
    private async serveClipThumbnail(
        request: IncomingMessage,
        response: ServerResponse,
        key: string,
        timestamp?: number,
    ): Promise<void> {
        const filePath = await this.source.getClipThumbnail(key, timestamp);
        const stat = await fs.promises.stat(filePath);
        if (!stat.isFile()) {
            this.sendJson(response, 404, { error: '片段封面不存在' });
            return;
        }

        response.writeHead(200, {
            'Content-Type': 'image/jpeg',
            'Content-Length': stat.size,
            'Cache-Control': 'public, max-age=86400',
        });
        if (request.method === 'HEAD') {
            response.end();
            return;
        }
        this.pipeFile(response, filePath, undefined, undefined);
    }

    /**
     * 输出视频文件，支持 Range 请求。
     *
     * @param request HTTP 请求。
     * @param response HTTP 响应。
     * @param id 观看记录 ID。
     */
    private async serveVideo(
        request: IncomingMessage,
        response: ServerResponse,
        id: string,
    ): Promise<void> {
        const filePath = await this.source.resolveVideoFile(id);
        await this.serveMediaFile(request, response, filePath, '视频文件不存在');
    }

    /**
     * 输出词汇学习片段视频，支持 Range 请求。
     *
     * @param request HTTP 请求。
     * @param response HTTP 响应。
     * @param key 片段唯一键。
     */
    private async serveVocabularyClip(
        request: IncomingMessage,
        response: ServerResponse,
        key: string,
    ): Promise<void> {
        const filePath = await this.source.resolveClipVideoFile(key);
        await this.serveMediaFile(request, response, filePath, '学习片段视频不存在');
    }

    /**
     * 以支持 Range 的方式输出本地媒体文件。
     *
     * @param request HTTP 请求。
     * @param response HTTP 响应。
     * @param filePath 本地媒体文件绝对路径。
     * @param missingMessage 文件不存在时的错误提示。
     */
    private async serveMediaFile(
        request: IncomingMessage,
        response: ServerResponse,
        filePath: string,
        missingMessage: string,
    ): Promise<void> {
        const stat = await fs.promises.stat(filePath);
        if (!stat.isFile()) {
            this.sendJson(response, 404, { error: missingMessage });
            return;
        }

        const size = stat.size;
        response.setHeader('Accept-Ranges', 'bytes');
        response.setHeader('Content-Type', mediaContentType(filePath));
        response.setHeader('Cache-Control', 'no-store');

        const rangeHeader = request.headers.range;
        if (rangeHeader === undefined) {
            response.writeHead(200, { 'Content-Length': size });
            if (request.method === 'HEAD') {
                response.end();
                return;
            }
            this.pipeFile(response, filePath, undefined, undefined);
            return;
        }

        const range = parseRange(rangeHeader, size);
        if (range === null) {
            response.writeHead(416, { 'Content-Range': `bytes */${size}` });
            response.end();
            return;
        }

        response.writeHead(206, {
            'Content-Length': range.end - range.start + 1,
            'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
        });
        if (request.method === 'HEAD') {
            response.end();
            return;
        }
        this.pipeFile(response, filePath, range.start, range.end);
    }

    /**
     * 把文件片段写入响应，并在连接提前断开时释放读流。
     *
     * @param response HTTP 响应。
     * @param filePath 视频文件路径。
     * @param start 起始字节；未提供时从头读。
     * @param end 结束字节（含）；未提供时读到文件尾。
     */
    private pipeFile(
        response: ServerResponse,
        filePath: string,
        start: number | undefined,
        end: number | undefined,
    ): void {
        const stream = fs.createReadStream(filePath, { start, end });
        stream.on('error', (error) => {
            this.logger.warn('video stream failed', { error });
            response.destroy(error);
        });
        response.on('close', () => {
            stream.destroy();
        });
        stream.pipe(response);
    }

    /**
     * 输出 JSON 响应。
     *
     * @param response HTTP 响应。
     * @param status HTTP 状态码。
     * @param payload 可序列化对象。
     */
    private sendJson(response: ServerResponse, status: number, payload: unknown): void {
        const body = Buffer.from(JSON.stringify(payload), 'utf8');
        response.writeHead(status, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': body.byteLength,
            'Cache-Control': 'no-store',
        });
        response.end(body);
    }
}
