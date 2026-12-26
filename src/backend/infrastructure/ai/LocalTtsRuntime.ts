import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { utilityProcess, type UtilityProcess } from 'electron';
import { inject, injectable } from 'inversify';
import TYPES from '@/backend/ioc/types';
import type StorageDirectoryProvider from '@/backend/services/gateways/storage/StorageDirectoryProvider';
import type RendererGateway from '@/backend/services/gateways/renderer/RendererGateway';
import type { SettingsStore } from '@/backend/services/gateways/SettingsStore';
import type LocalTtsService from '@/backend/services/LocalTtsService';
import { TTS_FILES, TTS_MODEL_ID, TTS_SOURCES } from '@/common/contracts/local-tts';
import { FileModelRuntime } from './FileModelRuntime';

/** 在独立进程中复用离线发音会话，避免英语标注与原生推理阻塞主进程。 */
@injectable()
export class LocalTtsRuntime extends FileModelRuntime implements LocalTtsService {
    private child: UtilityProcess | null = null;

    /** 注入资源目录、进度通道与用户音色偏好。 */
    public constructor(
        @inject(TYPES.StorageDirectoryProvider) directories: StorageDirectoryProvider,
        @inject(TYPES.RendererGateway) renderer: RendererGateway,
        @inject(TYPES.SettingsStore) private readonly settings: SettingsStore,
    ) {
        super(directories, renderer, {
            id: TTS_MODEL_ID, files: TTS_FILES, sources: TTS_SOURCES,
            semaphore: 'tts', progress: 'settings/tts-model-download-progress',
        });
    }

    /** 是否有常驻的发音进程。 */
    protected get loaded(): boolean {
        return this.child !== null;
    }

    /** 退出进程后再允许删除模型文件。 */
    protected async disposePipeline(): Promise<void> {
        const child = this.child;
        if (!child) return;
        await new Promise<void>((resolve) => {
            child.once('exit', () => resolve());
            child.kill();
        });
    }

    /** 一次只处理一条消息，异常退出或超时均使当前请求失败。 */
    private async render(directory: string, voice: string, text: string): Promise<Uint8Array> {
        if (!this.child) {
            const child = utilityProcess.fork(path.join(__dirname, 'tts-worker.mjs'), [], { serviceName: 'DashPlayer TTS' });
            child.once('exit', (code) => {
                if (this.child === child) this.child = null;
                if (code !== 0) this.logger.warn('tts process exited', { code });
            });
            this.child = child;
        }
        const child = this.child;
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                this.child = null;
                child.kill();
                reject(new Error('发音超时'));
            }, 120_000);
            const onExit = () => {
                clearTimeout(timeout);
                reject(new Error('发音进程已退出'));
            };
            child.once('exit', onExit);
            child.once('message', (result: { wav: Uint8Array } | { error: string }) => {
                clearTimeout(timeout);
                child.off('exit', onExit);
                if ('error' in result) reject(new Error(result.error));
                else resolve(result.wav);
            });
            child.postMessage({ directory, voice, text });
        });
    }

    /** 按音色、版本和文本缓存完整音频，未安装时即使有缓存也提示下载。 */
    public async synthesize(input: string): Promise<string> {
        const text = input.trim();
        if (!text) throw new Error('发音文本不能为空');
        const voice = this.settings.get('player.ttsVoice');
        if (voice !== 'otis' && voice !== 'eleanor') throw new Error('发音音色设置无效');
        return this.runExclusive(async () => {
            const directory = await this.modelPath();
            if (!await this.isReady(directory)) throw new Error('请先在「设置 → 服务与资源」下载离线发音资源');
            const cache = path.join(os.tmpdir(), 'dp', 'tts', TTS_MODEL_ID, voice);
            const file = path.join(cache, createHash('sha256').update(text).digest('hex') + '.wav');
            if ((await fs.stat(file).catch((error) => {
                if (error.code !== 'ENOENT') throw error;
            }))?.isFile()) return file;
            const wav = await this.render(directory, voice, text);
            await fs.mkdir(cache, { recursive: true });
            const temp = file + '.' + randomUUID();
            try {
                await fs.writeFile(temp, wav);
                await fs.rename(temp, file);
            } finally {
                await fs.rm(temp, { force: true });
            }
            return file;
        });
    }
}
