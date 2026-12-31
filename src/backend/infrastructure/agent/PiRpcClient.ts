import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { getRuntimeResourcePath } from '@/backend/utils/runtimeEnv';
import { maskSensitiveValues } from '@/common/log/mask';
import { getMainLogger } from '@/backend/infrastructure/logger';

/**
 * Pi RPC 进程启动配置。
 */
export interface PiRpcClientOptions {
    /** 受管 Pi 可执行文件绝对路径。 */
    executablePath: string;
    /** 进程工作目录（本次下载任务的临时文件夹）。 */
    cwd: string;
    /** 模型提供方标识（如 dashplayer）。 */
    provider: string;
    /** 模型 ID。 */
    modelId: string;
    /** 附加系统提示词文本或文件路径（传给 --append-system-prompt）。 */
    appendSystemPrompt?: string;
    /** 每个会话独享的原生记录目录，代理变化后从这里续接。 */
    sessionDir: string;
    /** 精确指定要打开的原生会话文件，优先于按目录续接。 */
    sessionFile?: string;
    continueSession?: boolean;
    agentDir: string;
    toolsDir?: string;
    /** 保留原始记录，只有回合最终结算时才附带重试后的错误。 */
    onRecord: (record: Record<string, unknown>, finalError?: string) => void;
    /** 收到 stderr 日志输出时的回调。 */
    onStderr?: (text: string) => void;
    /** 进程退出回调。 */
    onExit?: (code: number | null, signal: NodeJS.Signals | null) => void;
    /** 进程启动或管道异常回调。 */
    onError?: (error: Error) => void;
}

/** 进程创建后环境不会再跟随主进程变动，比较时同时考虑直连规则。 */
function proxyFingerprint(): string {
    return JSON.stringify([process.env.HTTP_PROXY, process.env.HTTPS_PROXY, process.env.ALL_PROXY, process.env.NO_PROXY]);
}

/** 提取模型错误，避免把完整响应、鉴权信息或过长的错误栈推到界面。 */
function modelError(value: unknown): string {
    if (value && typeof value === 'object') {
        const detail = value as { errorMessage?: unknown; message?: unknown };
        value = detail.errorMessage ?? detail.message;
    }
    if (typeof value !== 'string' || !value.trim()) return '模型请求失败，请检查模型配置和网络连接。';
    if (/ECONNREFUSED/i.test(value)) return '连接被拒绝，请检查网络代理和模型服务地址后重试。';
    return maskSensitiveValues(value.trim()).slice(0, 500);
}

/**
 * Pi `--mode rpc` 子进程通信客户端。
 *
 * 按照 Pi RPC 协议要求：
 * - 通过 stdin/stdout 以严格 LF（`\n`）分隔的 JSONL 通信；
 * - 不使用 Node `readline`（避免把字符串内的 `U+2028`/`U+2029` 误判为分隔符）。
 */
export class PiRpcClient {
    private readonly logger = getMainLogger('PiRpcClient');
    private readonly child: ChildProcessWithoutNullStreams;
    private stdoutBuffer = '';
    private reqCounter = 0;
    private disposed = false;
    private exited = false;
    private resolveExit!: () => void;
    private readonly exitPromise: Promise<void>;

    private readonly proxy = proxyFingerprint();
    private pendingError?: string;

    /** 下载和学习共用主进程最新代理环境，只额外设置工具目录和运行目录。 */
    constructor(private readonly options: PiRpcClientOptions) {
        this.exitPromise = new Promise<void>((resolve) => {
            this.resolveExit = resolve;
        });
        const args = [
            '--mode', 'rpc',
            '--provider', options.provider,
            '--model', options.modelId,
        ];
        args.push('--session-dir', options.sessionDir);
        if (options.sessionFile) args.push('--session', options.sessionFile);
        else if (options.continueSession) args.push('--continue');
        const lib = getRuntimeResourcePath('lib');
        const paths = [options.toolsDir, existsSync(lib) ? lib : undefined, process.env.PATH].filter(Boolean);
        if (options.appendSystemPrompt) {
            args.push('--append-system-prompt', options.appendSystemPrompt);
        }

        this.child = spawn(options.executablePath, args, {
            cwd: options.cwd,
            env: {
                ...process.env,
                PI_CODING_AGENT_DIR: options.agentDir,
                PATH: paths.join(path.delimiter),
            },
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
        });

        this.child.stdout.setEncoding('utf8');
        this.child.stderr.setEncoding('utf8');

        this.child.stdout.on('data', (chunk: string) => {
            this.handleStdoutChunk(chunk);
        });

        this.child.stderr.on('data', (chunk: string) => {
            if (!this.disposed && chunk.length > 0) {
                this.options.onStderr?.(chunk);
            }
        });

        this.child.on('error', (error) => {
            this.exited = true;
            this.resolveExit();
            if (this.disposed) return;
            this.logger.error('pi rpc process error', { error: error.message });
            this.options.onError?.(error);
        });

        this.child.on('exit', (code, signal) => {
            this.exited = true;
            this.resolveExit();
            if (this.disposed) return;
            if (this.stdoutBuffer.trim().length > 0) {
                this.parseAndEmitLine(this.stdoutBuffer);
                this.stdoutBuffer = '';
            }
            this.options.onExit?.(code, signal);
        });
    }

    /** 只在空闲回合边界调用。进程已退出或代理变化时隔离旧回调，接续原会话而不重放请求。 */
    public forNextTurn(): PiRpcClient {
        if (!this.exited && this.proxy === proxyFingerprint()) return this;
        const replacement = new PiRpcClient({ ...this.options, continueSession: true });
        this.dispose();
        return replacement;
    }

    /**
     * 发送一条 prompt 指令；若 Agent 正在运行可通过 streamingBehavior 排队或插话。
     * @param message 要发送给 Agent 的提示词或用户指令。
     * @param streamingBehavior 运行中发送时的行为（steer 或 followUp）。
     */
    public prompt(message: string, streamingBehavior?: 'steer' | 'followUp'): void {
        const payload: Record<string, unknown> = {
            id: this.nextRequestId(),
            type: 'prompt',
            message,
        };
        if (streamingBehavior) {
            payload.streamingBehavior = streamingBehavior;
        }
        this.writeCommand(payload);
    }

    /**
     * 请求中止当前正在进行的 Agent 回合。
     */
    public abort(): void {
        this.writeCommand({
            id: this.nextRequestId(),
            type: 'abort',
        });
    }

    /**
     * 优雅关闭 Pi RPC 子进程（先关闭 stdin，超时后终止进程树）。
     */
    public dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.closeStdin();

        const timer = setTimeout(() => {
            this.killProcessTree();
        }, 1500);
        timer.unref?.();
    }

    /**
     * 优雅关闭 Pi RPC 子进程并等待退出，超时后强制终止整棵子进程树（用于应用退出收尾）。
     *
     * @param timeoutMs 等待优雅退出的最大毫秒数。
     */
    public async disposeAndWait(timeoutMs = 1500): Promise<void> {
        if (!this.disposed) {
            this.disposed = true;
            this.closeStdin();
        }
        if (this.exited) {
            return;
        }

        await this.waitForExitOrTimeout(timeoutMs);
        if (!this.exited) {
            this.killProcessTree();
            await this.waitForExitOrTimeout(400);
        }
    }

    private closeStdin(): void {
        try {
            if (!this.child.stdin.destroyed) {
                this.child.stdin.end();
            }
        } catch {
            // 忽略关闭流异常
        }
    }

    private waitForExitOrTimeout(ms: number): Promise<void> {
        return Promise.race([
            this.exitPromise,
            new Promise<void>((resolve) => {
                const timer = setTimeout(resolve, ms);
                timer.unref?.();
            }),
        ]);
    }

    private killProcessTree(): void {
        if (this.exited) {
            return;
        }
        if (process.platform === 'win32' && this.child.pid) {
            try {
                const killer = spawn('taskkill', ['/pid', String(this.child.pid), '/T', '/F'], {
                    windowsHide: true,
                    stdio: 'ignore',
                });
                killer.unref();
                return;
            } catch {
                // 回退到基础 kill
            }
        }
        if (!this.child.killed) {
            this.child.kill('SIGTERM');
        }
    }

    private nextRequestId(): string {
        this.reqCounter += 1;
        return `dp-rpc-${this.reqCounter}`;
    }

    private writeCommand(command: Record<string, unknown>): void {
        if (this.disposed || this.child.stdin.destroyed) {
            throw new Error('Pi RPC 会话已关闭，无法发送指令');
        }
        this.child.stdin.write(`${JSON.stringify(command)}\n`, 'utf8');
    }

    private handleStdoutChunk(chunk: string): void {
        this.stdoutBuffer += chunk;
        let newlineIndex = this.stdoutBuffer.indexOf('\n');
        while (newlineIndex !== -1) {
            const rawLine = this.stdoutBuffer.slice(0, newlineIndex);
            this.stdoutBuffer = this.stdoutBuffer.slice(newlineIndex + 1);
            this.parseAndEmitLine(rawLine);
            newlineIndex = this.stdoutBuffer.indexOf('\n');
        }
    }

    /** 单次失败可能触发自动重试，只有最终结算才能把错误交给业务层。 */
    private observeTurn(record: Record<string, unknown>): string | undefined {
        if (record.type === 'agent_start') {
            this.pendingError = undefined;
        } else if (record.type === 'message_update') {
            const event = record.assistantMessageEvent as { type?: string; error?: unknown } | undefined;
            if (event?.type === 'error') this.pendingError = modelError(event.error);
        } else if (record.type === 'message_end') {
            const message = record.message as { role?: string; stopReason?: string; errorMessage?: unknown } | undefined;
            if (message?.role === 'assistant' && message.stopReason === 'error') {
                this.pendingError = modelError(message.errorMessage ?? this.pendingError);
            }
        } else if (record.type === 'auto_retry_end') {
            if (record.success === false) this.pendingError = modelError(record.finalError ?? this.pendingError);
            if (record.success === true) this.pendingError = undefined;
        } else if (record.type === 'agent_settled') {
            const error = this.pendingError;
            this.pendingError = undefined;
            if (!record.aborted) return error;
        }
        return undefined;
    }

    /** 按行解析并保留原始协议记录，已替换进程的迟到事件不进入新会话。 */
    private parseAndEmitLine(rawLine: string): void {
        if (this.disposed) return;
        const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
        if (line.trim().length === 0) {
            return;
        }
        try {
            const parsed = JSON.parse(line) as Record<string, unknown>;
            this.options.onRecord(parsed, this.observeTurn(parsed));
        } catch (error) {
            this.logger.warn('failed to parse pi rpc jsonl line', {
                line: line.slice(0, 200),
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }
}
