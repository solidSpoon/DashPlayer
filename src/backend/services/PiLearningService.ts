import { randomUUID } from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { inject, injectable } from 'inversify';
import TYPES from '@/backend/ioc/types';
import { getMainLogger } from '@/backend/infrastructure/logger';
import { storeGet } from '@/backend/infrastructure/settings/store';
import { PiRpcClient } from '@/backend/infrastructure/agent/PiRpcClient';
import { getRuntimeResourcePath } from '@/backend/utils/runtimeEnv';
import { ensurePiLearningExtension } from '@/backend/services/learning/piLearningExtension';
import {
    buildPiLearningSystemPrompt,
    buildPiLearningUserMessage,
    formatSubtitlesFile,
} from '@/backend/services/learning/piLearningPrompt';
import {
    parseCiteSubtitlesToolArgs,
    parseLearningAskUserToolArgs,
} from '@/backend/services/learning/piLearningToolParser';
import type CacheService from '@/backend/services/CacheService';
import type PiRuntimeService from '@/backend/services/PiRuntimeService';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import { AI_API_FORMATS, type AiApiFormat } from '@/common/utils/cloud-ai-api-format';
import StrUtil from '@/common/utils/str-util';
import type { Sentence } from '@/common/types/SentenceC';
import type {
    PiLearningAnchor,
    PiLearningContextVO,
    PiLearningSendMessageRequest,
    PiLearningSendMessageResponse,
    PiLearningSessionDetailVO,
    PiLearningSessionStatus,
    PiLearningSessionVO,
    PiLearningStreamEvent,
    PiLearningTimelineItem,
} from '@/common/contracts/pi-learning';

const DASHPLAYER_PROVIDER_ID = 'dashplayer';
const SESSIONS_DIR_NAME = 'sessions';
const SESSION_FILE_NAME = 'session.json';
const WORKSPACE_DIR_NAME = 'workspace';
const PI_SESSIONS_DIR_NAME = 'pi-sessions';
const SUBTITLES_FILE_NAME = 'subtitles.txt';
const SYSTEM_PROMPT_FILE_NAME = 'system-prompt.md';
const RPC_LOG_FILE_NAME = 'rpc-events.jsonl';
const MAX_PERSISTED_SESSIONS = 100;
const MAX_ACTIVE_PROCESSES = 2;

interface ActiveLearningSession {
    vo: PiLearningSessionVO;
    items: PiLearningTimelineItem[];
    error: string | null;
    sessionDir: string;
    workspaceDir: string;
    piSessionsDir: string;
    systemPromptPath: string;
    rpcLogPath: string;
    client: PiRpcClient | null;
    disposed: boolean;
    itemSeq: number;
    persistTimer: NodeJS.Timeout | null;
    /** 当前工作区 subtitles.txt 已写入的字幕哈希，用于检测是否需要重写。 */
    syncedSubtitleHash?: string;
}

/**
 * Pi 视频学习 Agent 会话服务接口。
 */
export default interface PiLearningService {
    /** 获取学习工作台基础上下文（Pi 运行环境安装状态与云端模型就绪状态）。 */
    getContext(): Promise<PiLearningContextVO>;
    /** 列出所有视频学习会话摘要（按最近更新时间倒序）。 */
    listSessions(): Promise<PiLearningSessionVO[]>;
    /** 获取指定会话的完整详情与历史时间线。 */
    getSession(sessionId: string): Promise<PiLearningSessionDetailVO | null>;
    /** 向会话发送消息（sessionId 为空时自动创建会话，历史会话按需拉起 Pi 进程续接）。 */
    sendMessage(request: PiLearningSendMessageRequest): Promise<PiLearningSendMessageResponse>;
    /** 中止指定会话当前正在执行的回合。 */
    abort(sessionId: string): Promise<void>;
    /** 删除指定学习会话及其持久化目录。 */
    deleteSession(sessionId: string): Promise<void>;
    /** 应用退出时关闭并落盘全部活跃学习会话及其子进程树。 */
    shutdown(): Promise<void>;
}

/**
 * 基于 `pi --mode rpc` 的视频维度学习对话服务实现。
 *
 * 会话工作区、前端展示时间线与 Pi 原生 session 文件按会话 ID 持久化到
 * `<storage.path>/learning_workspace/sessions/`，支持跨视频历史回看、
 * 重启后通过 `--session-dir` + `--continue` 续接上下文，并按 `subtitleHash`
 * 动态刷新工作区内的 `subtitles.txt`。
 */
@injectable()
export class PiLearningServiceImpl implements PiLearningService {
    private readonly logger = getMainLogger('PiLearningService');
    private readonly sessions = new Map<string, ActiveLearningSession>();

    constructor(
        @inject(TYPES.PiRuntimeService) private readonly piRuntimeService: PiRuntimeService,
        @inject(TYPES.StorageDirectoryProvider) private readonly storageDirectoryProvider: StorageDirectoryProvider,
        @inject(TYPES.RendererGateway) private readonly rendererGateway: RendererGateway,
        @inject(TYPES.CacheService) private readonly cacheService: CacheService,
    ) {}

    /**
     * 获取当前 Pi 运行环境与视频学习云端模型配置状态。
     */
    public async getContext(): Promise<PiLearningContextVO> {
        const runtimeStatus = await this.piRuntimeService.getStatus();
        const aiConfig = this.resolveAiModelConfig();

        if (!runtimeStatus.installed) {
            return {
                piInstalled: false,
                aiReady: false,
                aiIssue: 'Pi 运行环境尚未安装，请先到「设置 → 服务与资源」中下载安装。',
                modelId: aiConfig.ok ? aiConfig.modelId : undefined,
            };
        }

        return {
            piInstalled: true,
            aiReady: aiConfig.ok,
            aiIssue: aiConfig.ok ? undefined : aiConfig.issue,
            modelId: aiConfig.ok ? aiConfig.modelId : undefined,
        };
    }

    /**
     * 列出全部历史与活跃学习会话，按最近更新时间倒序排列。
     */
    public async listSessions(): Promise<PiLearningSessionVO[]> {
        const result = new Map<string, PiLearningSessionVO>();

        for (const active of this.sessions.values()) {
            result.set(active.vo.sessionId, { ...active.vo });
        }

        const sessionDirs = await this.listPersistedSessionDirs();
        for (const dir of sessionDirs) {
            const detail = await this.readPersistedSessionFile(path.join(dir, SESSION_FILE_NAME));
            if (!detail) {
                continue;
            }
            if (!result.has(detail.session.sessionId)) {
                result.set(detail.session.sessionId, this.normalizeDetachedSession(detail.session));
            }
        }

        return Array.from(result.values()).sort((a, b) => b.updatedAt - a.updatedAt);
    }

    /**
     * 获取指定学习会话详情；不主动启动 Pi 子进程。
     */
    public async getSession(sessionId: string): Promise<PiLearningSessionDetailVO | null> {
        const active = this.sessions.get(sessionId);
        if (active) {
            return this.toDetailVO(active);
        }

        const sessionDir = await this.findPersistedSessionDir(sessionId);
        if (!sessionDir) {
            return null;
        }
        const detail = await this.readPersistedSessionFile(path.join(sessionDir, SESSION_FILE_NAME));
        if (!detail) {
            return null;
        }
        return {
            ...detail,
            session: this.normalizeDetachedSession(detail.session),
            items: this.normalizeDetachedItems(detail.items),
        };
    }

    /**
     * 向指定会话发送消息；若未传 `sessionId` 则自动新建会话，若进程未启动则按需拉起并续接。
     */
    public async sendMessage(request: PiLearningSendMessageRequest): Promise<PiLearningSendMessageResponse> {
        const message = request.message.trim();
        if (message.length === 0) {
            throw new Error('请输入要提问的内容');
        }
        if (request.videoId.trim().length === 0) {
            throw new Error('当前视频标识缺失，无法创建学习会话');
        }

        const executablePath = await this.piRuntimeService.requireExecutablePath();
        const agentDir = await this.piRuntimeService.getIsolatedAgentDir('learning');
        await ensurePiLearningExtension(agentDir);
        const modelId = await this.syncIsolatedModelsConfig(agentDir);

        let session: ActiveLearningSession;
        if (request.sessionId) {
            session = await this.loadOrActivateSession(request.sessionId, request);
        } else {
            session = await this.createNewSession(request);
        }

        // 若当前会话正在运行中发送消息，走 steer 插话；否则按需确保子进程已启动
        const subtitleUpdated = await this.syncSubtitleContext(session, request.subtitleHash);
        const isActive = session.vo.status === 'running' || session.vo.status === 'starting';
        if (!session.client) {
            await this.ensureProcessStarted(session, executablePath, agentDir, modelId);
        }

        if (request.choiceReply) {
            const matched = session.items.find(
                (item) => item.kind === 'choice_card' && item.card.choiceId === request.choiceReply?.choiceId,
            );
            if (matched && matched.kind === 'choice_card') {
                this.applyAndEmitEvent(session.vo.sessionId, {
                    sessionId: session.vo.sessionId,
                    kind: 'choice_card',
                    card: {
                        ...matched.card,
                        selectedValues: request.choiceReply.selectedValues,
                    },
                });
            }
        }

        const surroundingLines = this.collectSurroundingLines(request.subtitleHash, request.anchor);
        const promptText = buildPiLearningUserMessage({
            message,
            anchor: request.anchor,
            surroundingLines,
            playbackProgress: request.playbackProgress,
            subtitleUpdated,
        });

        this.applyAndEmitEvent(session.vo.sessionId, {
            sessionId: session.vo.sessionId,
            kind: 'user_message',
            text: message,
            anchor: request.anchor,
            timestamp: Date.now(),
        });
        this.updateStatus(session.vo.sessionId, 'running');
        await this.persistSessionNow(session);

        session.client!.prompt(promptText, isActive ? 'steer' : undefined);

        return {
            sessionId: session.vo.sessionId,
            detail: this.toDetailVO(session),
        };
    }

    /**
     * 中止指定会话当前回合。
     */
    public async abort(sessionId: string): Promise<void> {
        const session = this.sessions.get(sessionId);
        if (!session?.client) {
            return;
        }
        session.client.abort();
    }

    /**
     * 删除指定会话及其持久化目录；若进程仍在运行则先优雅关闭。
     */
    public async deleteSession(sessionId: string): Promise<void> {
        const active = this.sessions.get(sessionId);
        if (active) {
            if (active.persistTimer) {
                clearTimeout(active.persistTimer);
                active.persistTimer = null;
            }
            active.disposed = true;
            if (active.client) {
                await active.client.disposeAndWait(1000);
                active.client = null;
            }
            this.sessions.delete(sessionId);
            await fsp.rm(active.sessionDir, { recursive: true, force: true });
            return;
        }

        const sessionDir = await this.findPersistedSessionDir(sessionId);
        if (sessionDir) {
            await fsp.rm(sessionDir, { recursive: true, force: true });
        }
    }

    /**
     * 应用退出前关闭全部活跃学习子进程并落盘。
     */
    public async shutdown(): Promise<void> {
        const entries = Array.from(this.sessions.values());
        if (entries.length === 0) {
            return;
        }
        this.logger.info('shutting down pi learning sessions', { count: entries.length });
        await Promise.allSettled(entries.map(async (session) => {
            if (session.persistTimer) {
                clearTimeout(session.persistTimer);
                session.persistTimer = null;
            }
            session.disposed = true;
            if (session.client) {
                await session.client.disposeAndWait(1500);
                session.client = null;
            }
            if (session.vo.status === 'running' || session.vo.status === 'starting') {
                session.vo.status = 'idle';
            }
            for (const item of session.items) {
                if (item.kind === 'assistant' && item.streaming) {
                    item.streaming = false;
                }
            }
            await this.persistSessionNow(session);
        }));
        this.sessions.clear();
    }

    private async createNewSession(request: PiLearningSendMessageRequest): Promise<ActiveLearningSession> {
        const learningRoot = await this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.LEARNING_WORKSPACE);
        const sessionId = randomUUID();
        const sessionDir = path.join(learningRoot, SESSIONS_DIR_NAME, `${Date.now()}-${sessionId.slice(0, 8)}`);
        const workspaceDir = path.join(sessionDir, WORKSPACE_DIR_NAME);
        const piSessionsDir = path.join(sessionDir, PI_SESSIONS_DIR_NAME);
        const systemPromptPath = path.join(sessionDir, SYSTEM_PROMPT_FILE_NAME);
        const rpcLogPath = path.join(sessionDir, RPC_LOG_FILE_NAME);

        await fsp.mkdir(workspaceDir, { recursive: true });
        await fsp.mkdir(piSessionsDir, { recursive: true });

        const now = Date.now();
        const vo: PiLearningSessionVO = {
            sessionId,
            videoId: request.videoId,
            videoTitle: request.videoTitle,
            videoPath: request.videoPath,
            title: this.deriveSessionTitle(request.message),
            subtitleHash: request.subtitleHash,
            status: 'idle',
            createdAt: now,
            updatedAt: now,
        };

        const active: ActiveLearningSession = {
            vo,
            items: [],
            error: null,
            sessionDir,
            workspaceDir,
            piSessionsDir,
            systemPromptPath,
            rpcLogPath,
            client: null,
            disposed: false,
            itemSeq: 0,
            persistTimer: null,
        };

        this.sessions.set(sessionId, active);
        await this.persistSessionNow(active);
        void this.pruneOldPersistedSessions();
        return active;
    }

    private async loadOrActivateSession(
        sessionId: string,
        request: PiLearningSendMessageRequest,
    ): Promise<ActiveLearningSession> {
        const existing = this.sessions.get(sessionId);
        if (existing) {
            if (request.subtitleHash) {
                existing.vo.subtitleHash = request.subtitleHash;
            }
            return existing;
        }

        const sessionDir = await this.findPersistedSessionDir(sessionId);
        if (!sessionDir) {
            throw new Error(`未找到视频学习会话：${sessionId}`);
        }
        const detail = await this.readPersistedSessionFile(path.join(sessionDir, SESSION_FILE_NAME));
        if (!detail) {
            throw new Error(`学习会话数据损坏或不存在：${sessionId}`);
        }

        const workspaceDir = path.join(sessionDir, WORKSPACE_DIR_NAME);
        const piSessionsDir = path.join(sessionDir, PI_SESSIONS_DIR_NAME);
        await fsp.mkdir(workspaceDir, { recursive: true });
        await fsp.mkdir(piSessionsDir, { recursive: true });

        const normalizedItems = this.normalizeDetachedItems(detail.items);
        const active: ActiveLearningSession = {
            vo: {
                ...this.normalizeDetachedSession(detail.session),
                subtitleHash: request.subtitleHash ?? detail.session.subtitleHash,
            },
            items: normalizedItems,
            error: detail.error,
            sessionDir,
            workspaceDir,
            piSessionsDir,
            systemPromptPath: path.join(sessionDir, SYSTEM_PROMPT_FILE_NAME),
            rpcLogPath: path.join(sessionDir, RPC_LOG_FILE_NAME),
            client: null,
            disposed: false,
            itemSeq: this.computeMaxItemSeq(normalizedItems),
            persistTimer: null,
            syncedSubtitleHash: detail.session.subtitleHash,
        };
        this.sessions.set(sessionId, active);
        return active;
    }

    private async syncSubtitleContext(
        session: ActiveLearningSession,
        subtitleHash?: string,
    ): Promise<boolean> {
        const targetHash = subtitleHash ?? session.vo.subtitleHash;
        const subtitlesPath = path.join(session.workspaceDir, SUBTITLES_FILE_NAME);
        const hasExistingFile = fs.existsSync(subtitlesPath);
        const cached = targetHash ? this.cacheService.get('cache:srt', targetHash) : null;
        const sentences = cached?.sentences ?? [];

        let updated = false;
        if (cached && (session.syncedSubtitleHash !== targetHash || !hasExistingFile)) {
            const content = formatSubtitlesFile(sentences);
            await fsp.writeFile(subtitlesPath, content, 'utf8');
            updated = Boolean(session.syncedSubtitleHash && session.syncedSubtitleHash !== targetHash);
            session.syncedSubtitleHash = targetHash;
            session.vo.subtitleHash = targetHash;
        }

        const systemPrompt = buildPiLearningSystemPrompt({
            videoTitle: session.vo.videoTitle,
            workspaceDir: session.workspaceDir,
            hasSubtitles: sentences.length > 0 || fs.existsSync(subtitlesPath),
            totalLines: sentences.length,
        });
        await fsp.writeFile(session.systemPromptPath, systemPrompt, 'utf8');
        return updated;
    }

    private async ensureProcessStarted(
        session: ActiveLearningSession,
        executablePath: string,
        agentDir: string,
        modelId: string,
    ): Promise<void> {
        if (session.client) {
            return;
        }
        await this.evictProcessIfNeeded(session.vo.sessionId);

        const continueSession = await this.hasPersistedPiSessionFiles(session.piSessionsDir);
        const env = this.buildProcessEnv(agentDir);
        const sessionId = session.vo.sessionId;
        session.disposed = false;

        const client = new PiRpcClient({
            executablePath,
            cwd: session.workspaceDir,
            provider: DASHPLAYER_PROVIDER_ID,
            modelId,
            appendSystemPrompt: session.systemPromptPath,
            sessionDir: session.piSessionsDir,
            continueSession,
            env,
            onRecord: (record) => this.handleRpcRecord(sessionId, record),
            onStderr: (text) => {
                this.appendRpcLog(sessionId, { source: 'stderr', text });
                this.applyAndEmitEvent(sessionId, { sessionId, kind: 'stderr', text });
            },
            onExit: (code, signal) => {
                this.handleProcessExit(sessionId, code, signal);
            },
            onError: (error) => {
                this.updateStatus(sessionId, 'error', error.message);
            },
        });

        session.client = client;
        this.logger.info('started pi learning process', {
            sessionId,
            videoId: session.vo.videoId,
            continueSession,
            modelId,
        });
    }

    /**
     * 限制同时存活的 Pi 学习子进程数量：超出上限时优先关闭最早的空闲进程。
     */
    private async evictProcessIfNeeded(excludeSessionId: string): Promise<void> {
        const runningClients = Array.from(this.sessions.values()).filter(
            (item) => item.vo.sessionId !== excludeSessionId && item.client !== null,
        );
        if (runningClients.length < MAX_ACTIVE_PROCESSES) {
            return;
        }

        const idleCandidates = runningClients
            .filter((item) => item.vo.status !== 'running' && item.vo.status !== 'starting')
            .sort((a, b) => a.vo.updatedAt - b.vo.updatedAt);

        const target = idleCandidates[0];
        if (!target) {
            throw new Error('当前同时进行的学习对话已达上限，请等待上一条回答完成或点击停止后再试');
        }

        target.disposed = true;
        if (target.client) {
            await target.client.disposeAndWait(1000);
            target.client = null;
        }
        await this.persistSessionNow(target);
        this.sessions.delete(target.vo.sessionId);
    }

    private async hasPersistedPiSessionFiles(piSessionsDir: string): Promise<boolean> {
        try {
            const entries = await fsp.readdir(piSessionsDir, { withFileTypes: true });
            for (const entry of entries) {
                const fullPath = path.join(piSessionsDir, entry.name);
                if (entry.isFile() && entry.name.endsWith('.jsonl')) {
                    return true;
                }
                if (entry.isDirectory() && await this.hasPersistedPiSessionFiles(fullPath)) {
                    return true;
                }
            }
            return false;
        } catch {
            return false;
        }
    }

    private collectSurroundingLines(
        subtitleHash?: string,
        anchor?: PiLearningAnchor,
    ): Array<{
        index: number;
        startTime: number;
        endTime: number;
        text: string;
        translation?: string;
    }> {
        if (!subtitleHash || !anchor) {
            return [];
        }
        const cached = this.cacheService.get('cache:srt', subtitleHash);
        if (!cached || cached.sentences.length === 0) {
            return [];
        }
        const startPos = cached.sentences.findIndex((item) => item.index === anchor.startIndex);
        if (startPos < 0) {
            return [];
        }
        const endPosRaw = cached.sentences.findIndex((item) => item.index === anchor.endIndex);
        const endPos = endPosRaw >= startPos ? endPosRaw : startPos;
        const sliceStart = Math.max(0, startPos - 5);
        const sliceEnd = Math.min(cached.sentences.length, endPos + 6);
        return cached.sentences.slice(sliceStart, sliceEnd).map((item) => ({
            index: item.index,
            startTime: item.start,
            endTime: item.end,
            text: item.text,
            translation: item.textZH?.trim() || undefined,
        }));
    }

    private deriveSessionTitle(message: string): string {
        const singleLine = message.replace(/\s+/g, ' ').trim();
        if (singleLine.length <= 32) {
            return singleLine;
        }
        return `${singleLine.slice(0, 32)}...`;
    }

    /**
     * 校验视频学习 Agent 所需的云端 AI 凭据与模型开关，不做隐式回退。
     */
    private resolveAiModelConfig():
        | { ok: true; apiKey: string; endpoint: string; apiFormat: AiApiFormat; modelId: string }
        | { ok: false; issue: string } {
        const apiKey = storeGet('apiKeys.openAi.key');
        const endpoint = storeGet('apiKeys.openAi.endpoint');
        const apiFormat = storeGet('apiKeys.openAi.apiFormat');

        if (StrUtil.hasBlank(apiKey, endpoint)) {
            return {
                ok: false,
                issue: '云端 AI 尚未配置密钥或接口地址，请先到「设置 → 服务与资源」填写',
            };
        }
        if (!AI_API_FORMATS.includes(apiFormat as AiApiFormat)) {
            return {
                ok: false,
                issue: `不支持的 AI 接口格式: ${apiFormat}`,
            };
        }

        const availableRaw = storeGet('models.openai.available');
        const availableModels = availableRaw
            .split(/[\n,]/)
            .map((item) => item.trim())
            .filter((item) => item.length > 0);
        if (availableModels.length === 0) {
            return {
                ok: false,
                issue: '可用云端模型列表为空，请先到「设置 → 服务与资源」添加模型',
            };
        }

        if (storeGet('features.openai.enableSentenceLearning') !== 'true') {
            return {
                ok: false,
                issue: '整句/视频学习功能尚未开启，请先到「设置 → 服务与资源」选择学习模型',
            };
        }

        const modelId = storeGet('models.openai.sentenceLearning').trim();
        if (modelId.length === 0) {
            return {
                ok: false,
                issue: '视频学习尚未选择云端模型，请先到「设置 → 服务与资源」选择模型',
            };
        }
        if (!availableModels.includes(modelId)) {
            return {
                ok: false,
                issue: `视频学习选中的模型「${modelId}」已不在可用列表中，请重新选择`,
            };
        }

        return {
            ok: true,
            apiKey: apiKey.trim(),
            endpoint: endpoint.trim(),
            apiFormat: apiFormat as AiApiFormat,
            modelId,
        };
    }

    private async syncIsolatedModelsConfig(agentDir: string): Promise<string> {
        const resolved = this.resolveAiModelConfig();
        if (!resolved.ok) {
            throw new Error(resolved.issue);
        }

        const modelsConfig = {
            providers: {
                [DASHPLAYER_PROVIDER_ID]: {
                    baseUrl: resolved.endpoint,
                    apiKey: resolved.apiKey,
                    api: this.mapApiFormatToPiApi(resolved.apiFormat),
                    models: [{ id: resolved.modelId }],
                },
            },
        };
        await fsp.writeFile(path.join(agentDir, 'models.json'), JSON.stringify(modelsConfig, null, 2), 'utf8');
        return resolved.modelId;
    }

    private mapApiFormatToPiApi(format: AiApiFormat): string {
        if (format === 'anthropic') {
            return 'anthropic-messages';
        }
        if (format === 'gemini') {
            return 'google-generative-ai';
        }
        return 'openai-completions';
    }

    private buildProcessEnv(agentDir: string): NodeJS.ProcessEnv {
        const existingPath = process.env.PATH ?? '';
        const bundledLibDir = getRuntimeResourcePath('lib');
        const pathEntries = fs.existsSync(bundledLibDir) ? [bundledLibDir] : [];
        pathEntries.push(...existingPath.split(path.delimiter).filter((item) => item.length > 0));
        const mergedPath = Array.from(new Set(pathEntries)).join(path.delimiter);

        const env: NodeJS.ProcessEnv = {
            PI_CODING_AGENT_DIR: agentDir,
            PATH: mergedPath,
        };

        const proxyMode = storeGet('proxy.mode');
        const proxyUrl = storeGet('proxy.url').trim();
        if (proxyMode === 'custom' && proxyUrl.length > 0) {
            env.HTTP_PROXY = proxyUrl;
            env.HTTPS_PROXY = proxyUrl;
            env.ALL_PROXY = proxyUrl;
            env.http_proxy = proxyUrl;
            env.https_proxy = proxyUrl;
            env.all_proxy = proxyUrl;
        } else if (proxyMode === 'none') {
            env.HTTP_PROXY = '';
            env.HTTPS_PROXY = '';
            env.ALL_PROXY = '';
            env.http_proxy = '';
            env.https_proxy = '';
            env.all_proxy = '';
        }
        return env;
    }

    private handleRpcRecord(sessionId: string, record: Record<string, unknown>): void {
        this.appendRpcLog(sessionId, record);
        const type = record.type;

        if (type === 'response') {
            if (record.success === false) {
                const errorText = typeof record.error === 'string' ? record.error : 'Pi RPC 指令执行失败';
                this.updateStatus(sessionId, 'error', errorText);
            }
            return;
        }

        if (type === 'agent_start') {
            this.updateStatus(sessionId, 'running');
            return;
        }

        if (type === 'agent_settled') {
            const aborted = record.aborted === true;
            this.updateStatus(sessionId, aborted ? 'aborted' : 'idle');
            const session = this.sessions.get(sessionId);
            if (session) {
                void this.persistSessionNow(session);
            }
            return;
        }

        if (type === 'message_start') {
            const message = record.message as { role?: unknown } | undefined;
            if (message?.role === 'assistant') {
                this.applyAndEmitEvent(sessionId, { sessionId, kind: 'assistant_start' });
            }
            return;
        }

        if (type === 'message_update') {
            const nested = record.assistantMessageEvent as { type?: unknown; delta?: unknown; error?: unknown } | undefined;
            if (!nested) {
                return;
            }
            if (nested.type === 'text_delta' && typeof nested.delta === 'string') {
                this.applyAndEmitEvent(sessionId, { sessionId, kind: 'assistant_text_delta', delta: nested.delta });
            } else if (nested.type === 'thinking_delta' && typeof nested.delta === 'string') {
                this.applyAndEmitEvent(sessionId, { sessionId, kind: 'assistant_thinking_delta', delta: nested.delta });
            } else if (nested.type === 'error' && nested.error) {
                const message = typeof nested.error === 'string' ? nested.error : JSON.stringify(nested.error);
                this.updateStatus(sessionId, 'error', message);
            }
            return;
        }

        if (type === 'message_end') {
            const message = record.message as { role?: unknown } | undefined;
            if (message?.role === 'assistant') {
                this.applyAndEmitEvent(sessionId, { sessionId, kind: 'assistant_end' });
            }
            return;
        }

        if (type === 'tool_execution_start') {
            const toolName = String(record.toolName ?? 'tool');
            const toolCallId = String(record.toolCallId ?? '');
            if (toolName === 'cite_subtitles') {
                const sentences = this.getSessionSentences(sessionId);
                const card = parseCiteSubtitlesToolArgs(toolCallId, record.args, sentences);
                if (card) {
                    this.applyAndEmitEvent(sessionId, { sessionId, kind: 'citation_card', card });
                }
                return;
            }
            if (toolName === 'ask_user') {
                const card = parseLearningAskUserToolArgs(toolCallId, record.args);
                if (card) {
                    this.applyAndEmitEvent(sessionId, { sessionId, kind: 'choice_card', card });
                }
                return;
            }
            this.applyAndEmitEvent(sessionId, {
                sessionId,
                kind: 'tool_start',
                toolCallId,
                toolName,
                args: record.args,
            });
            return;
        }

        if (type === 'tool_execution_update') {
            const toolName = String(record.toolName ?? 'tool');
            if (toolName === 'cite_subtitles' || toolName === 'ask_user') {
                return;
            }
            const output = this.extractToolText(record.partialResult);
            this.applyAndEmitEvent(sessionId, {
                sessionId,
                kind: 'tool_update',
                toolCallId: String(record.toolCallId ?? ''),
                toolName,
                output,
            });
            return;
        }

        if (type === 'tool_execution_end') {
            const toolName = String(record.toolName ?? 'tool');
            if (toolName === 'cite_subtitles' || toolName === 'ask_user') {
                return;
            }
            const output = this.extractToolText(record.result);
            this.applyAndEmitEvent(sessionId, {
                sessionId,
                kind: 'tool_end',
                toolCallId: String(record.toolCallId ?? ''),
                toolName,
                output,
                isError: record.isError === true,
            });
        }
    }

    private getSessionSentences(sessionId: string): Sentence[] {
        const session = this.sessions.get(sessionId);
        const hash = session?.vo.subtitleHash;
        if (!hash) {
            return [];
        }
        return this.cacheService.get('cache:srt', hash)?.sentences ?? [];
    }

    private extractToolText(result: unknown): string {
        if (!result || typeof result !== 'object') {
            return '';
        }
        const content = (result as { content?: unknown }).content;
        if (!Array.isArray(content)) {
            return '';
        }
        return content
            .map((part) => {
                if (part && typeof part === 'object' && (part as { type?: unknown }).type === 'text') {
                    return String((part as { text?: unknown }).text ?? '');
                }
                return '';
            })
            .filter((text) => text.length > 0)
            .join('\n');
    }

    private handleProcessExit(sessionId: string, code: number | null, signal: NodeJS.Signals | null): void {
        const session = this.sessions.get(sessionId);
        if (!session) {
            return;
        }
        session.client = null;
        if (session.disposed) {
            return;
        }
        if (code !== 0 && code !== null) {
            this.updateStatus(sessionId, 'error', `Pi 进程异常退出 (code=${code}, signal=${signal ?? 'none'})`);
        } else {
            this.updateStatus(sessionId, 'idle');
        }
        void this.persistSessionNow(session);
    }

    private updateStatus(sessionId: string, status: PiLearningSessionStatus, error?: string): void {
        this.applyAndEmitEvent(sessionId, { sessionId, kind: 'status', status, error });
    }

    private applyAndEmitEvent(sessionId: string, event: PiLearningStreamEvent): void {
        const session = this.sessions.get(sessionId);
        if (session) {
            session.vo.updatedAt = Date.now();
            this.reduceSessionState(session, event);
            this.schedulePersist(session);
        }
        this.rendererGateway.fireAndForget('learning/pi-event', event);
    }

    private reduceSessionState(session: ActiveLearningSession, event: PiLearningStreamEvent): void {
        const nextItemId = () => {
            session.itemSeq += 1;
            return `persisted-${session.itemSeq}`;
        };

        if (event.kind === 'status') {
            session.vo.status = event.status;
            if (event.error) {
                session.error = event.error;
            } else if (event.status === 'running') {
                session.error = null;
            }
            if (event.status !== 'running' && event.status !== 'starting') {
                for (const item of session.items) {
                    if (item.kind === 'assistant' && item.streaming) {
                        item.streaming = false;
                    }
                }
            }
            return;
        }

        if (event.kind === 'user_message') {
            session.items.push({
                id: nextItemId(),
                kind: 'user',
                text: event.text,
                anchor: event.anchor,
                timestamp: event.timestamp,
            });
            return;
        }

        if (event.kind === 'assistant_start') {
            session.items.push({
                id: nextItemId(),
                kind: 'assistant',
                text: '',
                thinking: '',
                streaming: true,
            });
            return;
        }

        if (event.kind === 'assistant_text_delta' || event.kind === 'assistant_thinking_delta') {
            for (let i = session.items.length - 1; i >= 0; i -= 1) {
                const target = session.items[i];
                if (target.kind === 'assistant') {
                    if (event.kind === 'assistant_text_delta') {
                        target.text += event.delta;
                    } else {
                        target.thinking += event.delta;
                    }
                    return;
                }
            }
            session.items.push({
                id: nextItemId(),
                kind: 'assistant',
                text: event.kind === 'assistant_text_delta' ? event.delta : '',
                thinking: event.kind === 'assistant_thinking_delta' ? event.delta : '',
                streaming: true,
            });
            return;
        }

        if (event.kind === 'assistant_end') {
            for (let i = session.items.length - 1; i >= 0; i -= 1) {
                const target = session.items[i];
                if (target.kind === 'assistant' && target.streaming) {
                    target.streaming = false;
                    return;
                }
            }
            return;
        }

        if (event.kind === 'tool_start') {
            session.items.push({
                id: nextItemId(),
                kind: 'tool',
                toolCallId: event.toolCallId,
                toolName: event.toolName,
                args: event.args,
                output: '',
                status: 'running',
            });
            return;
        }

        if (event.kind === 'tool_update') {
            for (const item of session.items) {
                if (item.kind === 'tool' && item.toolCallId === event.toolCallId) {
                    item.output = event.output;
                }
            }
            return;
        }

        if (event.kind === 'tool_end') {
            for (const item of session.items) {
                if (item.kind === 'tool' && item.toolCallId === event.toolCallId) {
                    item.output = event.output || item.output;
                    item.status = event.isError ? 'error' : 'success';
                }
            }
            return;
        }

        if (event.kind === 'citation_card') {
            const existing = session.items.find(
                (item) => item.kind === 'citation_card' && item.card.citationId === event.card.citationId,
            );
            if (existing && existing.kind === 'citation_card') {
                existing.card = event.card;
                return;
            }
            session.items.push({
                id: nextItemId(),
                kind: 'citation_card',
                card: event.card,
            });
            return;
        }

        if (event.kind === 'choice_card') {
            const existing = session.items.find(
                (item) => item.kind === 'choice_card' && item.card.choiceId === event.card.choiceId,
            );
            if (existing && existing.kind === 'choice_card') {
                existing.card = event.card;
                return;
            }
            session.items.push({
                id: nextItemId(),
                kind: 'choice_card',
                card: event.card,
            });
            return;
        }

        if (event.kind === 'stderr') {
            const last = session.items[session.items.length - 1];
            if (last && last.kind === 'stderr') {
                last.text += event.text;
            } else {
                session.items.push({
                    id: nextItemId(),
                    kind: 'stderr',
                    text: event.text,
                });
            }
        }
    }

    private toDetailVO(session: ActiveLearningSession): PiLearningSessionDetailVO {
        return {
            session: { ...session.vo },
            items: session.items.map((item) => ({ ...item })),
            error: session.error,
        };
    }

    private schedulePersist(session: ActiveLearningSession): void {
        if (session.persistTimer) {
            return;
        }
        session.persistTimer = setTimeout(() => {
            session.persistTimer = null;
            void this.persistSessionNow(session);
        }, 400);
        session.persistTimer.unref?.();
    }

    private async persistSessionNow(session: ActiveLearningSession): Promise<void> {
        if (session.persistTimer) {
            clearTimeout(session.persistTimer);
            session.persistTimer = null;
        }
        try {
            const detail = this.toDetailVO(session);
            await fsp.writeFile(
                path.join(session.sessionDir, SESSION_FILE_NAME),
                JSON.stringify(detail, null, 2),
                'utf8',
            );
        } catch (error) {
            this.logger.warn('failed to persist pi learning session', {
                sessionId: session.vo.sessionId,
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }

    private appendRpcLog(sessionId: string, payload: unknown): void {
        const session = this.sessions.get(sessionId);
        if (!session) {
            return;
        }
        const line = `${JSON.stringify({ timestamp: Date.now(), payload })}\n`;
        void fsp.appendFile(session.rpcLogPath, line, 'utf8').catch(() => undefined);
    }

    private async listPersistedSessionDirs(): Promise<string[]> {
        try {
            const learningRoot = await this.storageDirectoryProvider.provideDirectory(StorageDirectoryTarget.LEARNING_WORKSPACE);
            const sessionsDir = path.join(learningRoot, SESSIONS_DIR_NAME);
            const entries = await fsp.readdir(sessionsDir, { withFileTypes: true });
            return entries
                .filter((entry) => entry.isDirectory())
                .map((entry) => path.join(sessionsDir, entry.name));
        } catch {
            return [];
        }
    }

    private async findPersistedSessionDir(sessionId: string): Promise<string | null> {
        const dirs = await this.listPersistedSessionDirs();
        for (const dir of dirs) {
            const detail = await this.readPersistedSessionFile(path.join(dir, SESSION_FILE_NAME));
            if (detail?.session.sessionId === sessionId) {
                return dir;
            }
        }
        return null;
    }

    private async readPersistedSessionFile(filePath: string): Promise<PiLearningSessionDetailVO | null> {
        try {
            const raw = await fsp.readFile(filePath, 'utf8');
            const parsed = JSON.parse(raw) as PiLearningSessionDetailVO;
            if (!parsed?.session?.sessionId || !Array.isArray(parsed.items)) {
                return null;
            }
            return parsed;
        } catch {
            return null;
        }
    }

    private normalizeDetachedSession(session: PiLearningSessionVO): PiLearningSessionVO {
        if (session.status === 'running' || session.status === 'starting') {
            return { ...session, status: 'idle' };
        }
        return { ...session };
    }

    private normalizeDetachedItems(items: PiLearningTimelineItem[]): PiLearningTimelineItem[] {
        return items.map((item) => {
            if (item.kind === 'assistant' && item.streaming) {
                return { ...item, streaming: false };
            }
            if (item.kind === 'tool' && item.status === 'running') {
                return { ...item, status: 'error', output: item.output || '会话已中断' };
            }
            return item;
        });
    }

    private computeMaxItemSeq(items: PiLearningTimelineItem[]): number {
        let maxSeq = items.length;
        for (const item of items) {
            const matched = item.id.match(/^persisted-(\d+)$/);
            if (matched) {
                const value = Number(matched[1]);
                if (Number.isFinite(value) && value > maxSeq) {
                    maxSeq = value;
                }
            }
        }
        return maxSeq;
    }

    private async pruneOldPersistedSessions(): Promise<void> {
        const dirs = await this.listPersistedSessionDirs();
        if (dirs.length <= MAX_PERSISTED_SESSIONS) {
            return;
        }
        const entries: Array<{ dir: string; sessionId: string; updatedAt: number }> = [];
        for (const dir of dirs) {
            const detail = await this.readPersistedSessionFile(path.join(dir, SESSION_FILE_NAME));
            if (detail) {
                entries.push({
                    dir,
                    sessionId: detail.session.sessionId,
                    updatedAt: detail.session.updatedAt,
                });
            }
        }
        entries.sort((a, b) => b.updatedAt - a.updatedAt);
        const expired = entries.slice(MAX_PERSISTED_SESSIONS);
        for (const item of expired) {
            if (this.sessions.has(item.sessionId)) {
                continue;
            }
            await fsp.rm(item.dir, { recursive: true, force: true }).catch(() => undefined);
        }
    }
}
