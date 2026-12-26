import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'path';
import * as runtimeEnv from '@/backend/utils/runtimeEnv';
import fs from 'fs';
import os from 'os';
import { PassThrough } from 'stream';
import axios, { type AxiosResponse } from 'axios';
import { LocalAiRuntime } from '@/backend/infrastructure/ai/LocalAiRuntime';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import type { SettingsStore } from '@/backend/services/gateways/SettingsStore';
import type { LocalAiModelDefinition } from '@/common/contracts/local-ai';

// LocalAiRuntime 的 import 链经 runtimeEnv 依赖 electron（读取 isPackaged），
// vitest 下必须 mock，与其他基础设施测试约定一致。
vi.mock('electron', () => ({
    app: { isPackaged: false, getVersion: () => 'test', getPath: () => '/tmp/dashplayer-local-ai-mirror-test-userdata' },
    shell: { openPath: vi.fn() },
}));

// 字符串常量供 mock 工厂与测试断言共用；vi.mock 工厂会被提升，无法引用普通顶层变量。
const { PRIMARY_URL, BACKUP_URL, MODEL_BODY } = vi.hoisted(() => ({
    PRIMARY_URL: 'https://modelscope.example.com/test.gguf',
    BACKUP_URL: 'https://official.example.com/test.gguf',
    MODEL_BODY: 'gguf-model-content',
}));

// emitProgress 等链路依赖真实模型目录查找；替换目录为单条测试模型，
// 字节数与 SHA256 与预置内容严格一致，模拟真实条目的完整性约束。
vi.mock('@/common/contracts/local-ai', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/common/contracts/local-ai')>();
    const { createHash } = await import('node:crypto');
    const testModel: LocalAiModelDefinition = {
        id: 'test-model',
        name: '测试模型',
        file: 'test.gguf',
        bytes: Buffer.byteLength(MODEL_BODY),
        sizeLabel: '~9 B',
        urls: [PRIMARY_URL, BACKUP_URL],
        sha256: createHash('sha256').update(MODEL_BODY).digest('hex'),
        source: 'catalog',
    };
    return {
        ...actual,
        // 目录导出替换为测试条目，供 import 侧取用；
        // requireLocalAiModel 读取的是模块内部绑定，覆盖导出的 LOCAL_AI_MODELS 对它无效，
        // 必须直接替换查找函数，emitProgress 等链路才能解析测试模型。
        LOCAL_AI_MODELS: [testModel],
        requireLocalAiModel: (modelId: string) =>
            (modelId === testModel.id ? testModel : actual.requireLocalAiModel(modelId)),
    };
});

import { LOCAL_AI_MODELS } from '@/common/contracts/local-ai';

/** 与 mock 目录中一致的测试模型条目。 */
const TEST_MODEL: LocalAiModelDefinition = LOCAL_AI_MODELS[0];

/** 目录提供器测试替身：固定返回临时模型根目录。 */
class FixedStorageDirectoryProvider implements StorageDirectoryProvider {
    constructor(private readonly rootPath: string) {}

    public async provideDirectory(): Promise<string> {
        return this.rootPath;
    }

    /** 返回测试根目录，不创建磁盘文件。 */
    public resolveDirectory(): string {
        return this.rootPath;
    }

    public async getRootStatus(): Promise<never> {
        throw new Error('测试替身不提供目录状态');
    }
}

/** 渲染层网关测试替身：忽略进度广播。 */
class NoopRendererGateway implements RendererGateway {
    public async call(): Promise<void> {
        throw new Error('测试替身不处理后端调用前端');
    }

    public fireAndForget(): void {}
}

/** 暴露受保护 install 方法的运行时子类，便于直接测试下载选源与安装链路。 */
class ExposedLocalAiRuntime extends LocalAiRuntime {
    public installForTest(model: LocalAiModelDefinition, signal: AbortSignal): Promise<void> {
        return this.install(model, signal);
    }
}

/** 将 axios.head 打桩为按清单决定地址可达性。 */
function mockHead(reachableUrls: string[]): void {
    vi.spyOn(axios, 'head').mockImplementation(async (url: string) => {
        if (!reachableUrls.includes(url)) throw new Error('connection refused');
        return { status: 200, statusText: 'OK', headers: {}, data: undefined, config: {} } as unknown as AxiosResponse;
    });
}

/** 将 axios.get 打桩为返回一次性写完的流式响应。 */
function mockDownloadBody(): ReturnType<typeof vi.spyOn> {
    return vi.spyOn(axios, 'get').mockImplementation(async () => {
        const stream = new PassThrough();
        // 宏任务时序：install 在 await 后同步挂载 data 监听与 pipeline，数据必须在此之后写入
        setTimeout(() => {
            stream.write(MODEL_BODY);
            stream.end();
        }, 0);
        return { status: 200, statusText: 'OK', headers: {}, data: stream, config: {} } as unknown as AxiosResponse;
    });
}

describe('本地模型下载的镜像回退', () => {
    let tmpRoot: string;
    let runtime: ExposedLocalAiRuntime;

    beforeEach(() => {
        tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dashplayer-local-ai-'));
        runtime = new ExposedLocalAiRuntime(
            new FixedStorageDirectoryProvider(tmpRoot),
            new NoopRendererGateway(),
            {} as unknown as SettingsStore,
        );
    });

    afterEach(() => {
        vi.restoreAllMocks();
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    /** 已安装模型文件的真实路径：媒体库 models 目录下的 <模型 id>/<文件>。 */
    function installedModelPath(): string {
        return path.join(tmpRoot, TEST_MODEL.id, TEST_MODEL.file);
    }

    it('两个下载源都可达时优先使用声明的第一个源', async () => {
        mockHead([PRIMARY_URL, BACKUP_URL]);
        const getSpy = mockDownloadBody();

        await runtime.installForTest(TEST_MODEL, new AbortController().signal);

        expect(getSpy.mock.calls[0][0]).toBe(PRIMARY_URL);
        expect(fs.readFileSync(installedModelPath(), 'utf-8')).toBe(MODEL_BODY);
    });

    it('第一个源不可达时自动改用备用源下载且通过 SHA256 校验', async () => {
        mockHead([BACKUP_URL]);
        const getSpy = mockDownloadBody();

        await runtime.installForTest(TEST_MODEL, new AbortController().signal);

        expect(getSpy.mock.calls[0][0]).toBe(BACKUP_URL);
        expect(fs.readFileSync(installedModelPath(), 'utf-8')).toBe(MODEL_BODY);
    });

    it('全部地址不可达时下载报错且不静默成功', async () => {
        mockHead([]);
        vi.spyOn(axios, 'get').mockRejectedValue(new Error('ECONNREFUSED: 网络不可达'));

        await expect(runtime.installForTest(TEST_MODEL, new AbortController().signal))
            .rejects.toThrow('ECONNREFUSED');
        expect(fs.existsSync(installedModelPath())).toBe(false);
    });

    it('只有一个下载源时不发起探测，直接使用该地址', async () => {
        const headSpy = vi.spyOn(axios, 'head').mockRejectedValue(new Error('单候选不应发起探测'));
        const getSpy = mockDownloadBody();
        const singleSourceModel: LocalAiModelDefinition = { ...TEST_MODEL, urls: [BACKUP_URL] };

        await runtime.installForTest(singleSourceModel, new AbortController().signal);

        expect(headSpy).not.toHaveBeenCalled();
        expect(getSpy.mock.calls[0][0]).toBe(BACKUP_URL);
        expect(fs.readFileSync(installedModelPath(), 'utf-8')).toBe(MODEL_BODY);
    });
});

/** 模拟子进程退出通知，不依赖当前设备的显卡、模型权重或可执行文件。 */
vi.mock('node:child_process', async importOriginal => {
    const actual = await importOriginal<typeof import('node:child_process')>();
    return {
        ...actual,
        /** 保留真实的进程事件接口，终止后异步释放资源。 */
        spawn() {
            const child = new actual.ChildProcess();
            child.kill = () => {
                queueMicrotask(() => child.emit('close', 0, null));
                return true;
            };
            return child;
        },
    };
});


describe('本地推理的请求与进程恢复', () => {
    let root: string;
    let runtime: LocalAiRuntime;
    const ready = { data: { status: 'ok' } };
    const complete = { data: { choices: [{ message: { content: '成功' }, finish_reason: 'stop' }] } };

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'dashplayer-inference-'));
        fs.mkdirSync(path.join(root, TEST_MODEL.id));
        fs.writeFileSync(path.join(root, TEST_MODEL.id, TEST_MODEL.file), MODEL_BODY);
        fs.writeFileSync(path.join(root, '.complete'), '');
        const executable = path.join(root, 'server');
        fs.writeFileSync(executable, 'server');
        vi.spyOn(runtimeEnv, 'getRuntimeResourcePath').mockReturnValue(executable);
        runtime = new LocalAiRuntime(new FixedStorageDirectoryProvider(root), new NoopRendererGateway(),
            { get: () => TEST_MODEL.id } as unknown as SettingsStore);
        vi.spyOn(axios, 'get').mockResolvedValue(ready);
    });

    afterEach(async () => {
        await runtime.shutdown();
        vi.restoreAllMocks();
        fs.rmSync(root, { recursive: true, force: true });
    });

    it('参数错误和偶发超时不会卸载健康模型，下一条字幕仍能完成', async () => {
        vi.mocked(axios.get).mockResolvedValueOnce(ready).mockRejectedValueOnce(new Error('繁忙'));
        vi.spyOn(axios, 'post')
            .mockRejectedValueOnce({ isAxiosError: true, response: { status: 400 } })
            .mockRejectedValueOnce({ isAxiosError: true, code: 'ECONNABORTED' })
            .mockResolvedValue(complete);
        await expect(runtime.generateText('过长', TEST_MODEL.id)).rejects.toMatchObject({ response: { status: 400 } });
        expect((await runtime.getStatus()).running).toBe(true);
        await expect(runtime.generateText('超时', TEST_MODEL.id)).rejects.toMatchObject({ code: 'ECONNABORTED' });
        expect((await runtime.getStatus()).running).toBe(true);
        expect(await runtime.generateText('下一条', TEST_MODEL.id)).toBe('成功');
    });

    it('连续探测失败后回收卡死进程，下次请求自动重新加载', async () => {
        vi.mocked(axios.get).mockResolvedValueOnce(ready)
            .mockRejectedValueOnce(new Error('无响应')).mockRejectedValueOnce(new Error('仍无响应'));
        vi.spyOn(axios, 'post').mockRejectedValueOnce({ isAxiosError: true, response: { status: 503 } })
            .mockResolvedValue(complete);
        await expect(runtime.generateText('失败', TEST_MODEL.id)).rejects.toMatchObject({ response: { status: 503 } });
        expect((await runtime.getStatus()).running).toBe(false);
        expect(await runtime.generateText('重试', TEST_MODEL.id)).toBe('成功');
        expect((await runtime.getStatus()).running).toBe(true);
    });

    it('旧模型还在生成时，新模型可以取消等待，待旧请求完成后才能切换', async () => {
        fs.writeFileSync(path.join(root, 'other.gguf'), MODEL_BODY);
        const stream = new PassThrough();
        vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: stream }).mockResolvedValue(complete);
        const started = Promise.withResolvers<void>();
        const first = runtime.generate('词典', {}, TEST_MODEL.id, { onProgress: () => started.resolve() });
        /** 模拟一个生成速度较慢的模型，先发出部分字段并保留连接。 */
        const frame = (content: string, finish: string | null) =>
            'data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason: finish }] }) + '\n\n';
        stream.write(frame('{"meaning":"主', null));
        await started.promise;
        const waiting = runtime.generateText('切换', 'custom:other.gguf', AbortSignal.timeout(100));
        await expect(waiting).rejects.toThrow();
        const next = runtime.generateText('切换', 'custom:other.gguf');
        stream.end(frame('意"}', 'stop') + 'data: [DONE]\n\n');
        expect(await first).toEqual({ meaning: '主意' });
        expect(await next).toBe('成功');
    });

    it('本地词典能跨数据块预览中文，流意外结束时拒绝把预览当成结果', async () => {
        const stream = new PassThrough();
        vi.spyOn(axios, 'post').mockResolvedValue({ data: stream });
        const previews: unknown[] = [];
        const pending = runtime.generate('词典', {}, TEST_MODEL.id, { onProgress: value => previews.push(value) });
        const frame = Buffer.from('data: ' + JSON.stringify({
            choices: [{ delta: { content: '{"meaning":"主意' }, finish_reason: null }],
        }) + '\r\n\r\n');
        const cut = frame.indexOf('主') + 1;
        stream.write(frame.subarray(0, cut));
        stream.write(frame.subarray(cut));
        await vi.waitFor(() => expect(previews).toEqual([{ meaning: '主意' }]));
        stream.end();
        await expect(pending).rejects.toThrow('未正常结束');
        expect((await runtime.getStatus()).running).toBe(true);
    });
});
