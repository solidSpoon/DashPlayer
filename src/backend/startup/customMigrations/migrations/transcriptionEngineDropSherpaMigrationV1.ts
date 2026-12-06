import fs from 'fs';
import path from 'path';

import {
    resolveStorageDirectory,
    resolveStorageRootPath,
} from '@/backend/infrastructure/storage/StorageDirectorySupport';
import { StorageDirectoryTarget } from '@/backend/services/gateways/storage/StorageDirectoryProvider';

import type { CustomMigration } from '../types';

const MIGRATION_ID = 'transcription-engine-drop-sherpa-v1';
const TRANSCRIPTION_ENGINE_KEY = 'transcription.engine';
const TRANSCRIPTION_GROUP_KEY = 'transcription';
const STORAGE_PATH_KEY = 'storage.path';

/** 历史 sherpa-onnx 字幕识别模型目录名与断点续传工作目录名。 */
const LEGACY_SHERPA_MODEL_DIRS = [
    'parakeet-tdt-0.6b-v3-int8',
    '.parakeet-download',
] as const;

/**
 * 移除已废弃的 `sherpa-onnx` 字幕识别引擎配置并清理旧 ONNX 模型目录。
 *
 * `sherpa-onnx-offline` 已下线，本地字幕识别统一走 `whisper.cpp`（支持 GPU 与 CPU 自动回退）：
 * - 先删除配置中残留的 `transcription.engine`（及空父节点 `transcription`）；
 * - 再按当前存储根目录清理已无用的旧 ONNX 模型目录与下载临时目录，释放约 670 MB 空间；
 * - 若外接存储未挂载或文件被占用导致删除失败，仅记 warn 不阻塞应用启动。
 */
export const transcriptionEngineDropSherpaMigrationV1: CustomMigration = {
    id: MIGRATION_ID,
    description: '移除已废弃的 sherpa-onnx 字幕识别引擎配置并清理旧 ONNX 模型目录',
    run: async (ctx) => {
        const hadEngineKey = ctx.settings.hasPersisted(TRANSCRIPTION_ENGINE_KEY);
        if (hadEngineKey) {
            ctx.settings.delete(TRANSCRIPTION_ENGINE_KEY);
        }
        ctx.settings.delete(TRANSCRIPTION_GROUP_KEY);

        const modelsRoot = resolveStorageDirectory(
            resolveStorageRootPath(ctx.settings.getPersisted(STORAGE_PATH_KEY) ?? ''),
            StorageDirectoryTarget.MODELS,
        );

        const removedDirs: string[] = [];
        for (const dirName of LEGACY_SHERPA_MODEL_DIRS) {
            const targetPath = path.join(modelsRoot, dirName);
            try {
                if (fs.existsSync(targetPath)) {
                    await fs.promises.rm(targetPath, { recursive: true, force: true });
                    removedDirs.push(targetPath);
                }
            } catch (error) {
                ctx.logger.warn('failed to remove legacy sherpa transcription directory', {
                    targetPath,
                    error: error instanceof Error ? error.message : String(error),
                });
            }
        }

        ctx.logger.info('dropped legacy sherpa transcription engine', {
            hadEngineKey,
            removedDirs,
        });
    },
};
