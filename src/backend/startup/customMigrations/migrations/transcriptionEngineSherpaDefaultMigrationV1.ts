import type { CustomMigration } from '../types';

const MIGRATION_ID = 'transcription-engine-sherpa-default-v1';

/**
 * 历史过渡迁移占位：`sherpa-onnx` 字幕识别引擎已随 `transcription-engine-drop-sherpa-v1` 整体下线，
 * 保留本账本条目与 id 以兼容已完成过该步骤的老安装记录，不再执行任何读写。
 */
export const transcriptionEngineSherpaDefaultMigrationV1: CustomMigration = {
    id: MIGRATION_ID,
    description: '未显式设置过识别引擎且已安装 sherpa CPU 模型的老用户，升级后沿用 sherpa-onnx 引擎（已废弃）',
    run: async () => undefined,
};
