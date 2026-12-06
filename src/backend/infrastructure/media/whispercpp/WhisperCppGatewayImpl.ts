import { inject, injectable } from 'inversify';
import * as fs from 'fs';
import * as path from 'path';
import type SpeechRecognitionGateway from '@/backend/services/gateways/media/SpeechRecognitionGateway';
import {
    type SpeechRecognitionBatchRequest,
    type SpeechRecognitionRequest,
    type SpeechRecognitionResult,
} from '@/backend/services/gateways/media/SpeechRecognitionGateway';
import TYPES from '@/backend/ioc/types';
import { WhisperCppCli } from '@/backend/infrastructure/media/whispercpp/WhisperCppCli';
import { WHISPER_CPP_MODEL_DIRECTORY, WHISPER_CPP_REQUIRED_FILES } from '@/backend/services/models/whisperCppModel';

/**
 * whisper.cpp 识别线程数。
 *
 * 实测（Intel Ultra 5 228V）：核显模式下线程数几乎不影响耗时（瓶颈在 GPU），
 * CPU 模式下 4 线程最优，故固定为 4。
 */
const WHISPER_CPP_NUM_THREADS = 4;

/**
 * 基于 whisper.cpp parakeet-cli 与 Parakeet v3 GGUF 的本地识别网关。
 *
 * 相比 sherpa-onnx CPU 方案：核显（Vulkan/Metal）加速后 RTF 约 0.02，
 * 为 sherpa-onnx CPU 的 1/4 左右，且进程内存显著更低。
 */
@injectable()
export default class WhisperCppGatewayImpl implements SpeechRecognitionGateway {
    constructor(@inject(TYPES.WhisperCppCli) private readonly cli: WhisperCppCli) {}

    /**
     * 校验并返回 Parakeet v3 GGUF 主模型文件绝对路径。
     * @param modelsRoot 模型根目录。
     * @returns GGUF 模型文件绝对路径。
     */
    private resolveModelPath(modelsRoot: string): string {
        const modelDir = path.join(modelsRoot, WHISPER_CPP_MODEL_DIRECTORY);
        for (const fileName of WHISPER_CPP_REQUIRED_FILES) {
            const filePath = path.join(modelDir, fileName);
            if (!fs.existsSync(filePath)) {
                throw new Error(`whisper.cpp 模型文件缺失：${filePath}，请先在设置中心下载模型`);
            }
        }
        return path.join(modelDir, WHISPER_CPP_REQUIRED_FILES[0]);
    }

    /**
     * 使用 Parakeet v3 GGUF（q8_0）模型识别音频。
     * @param request 音频路径、模型目录与生命周期回调。
     * @returns 完整文本及带起止时间的子词时间轴。
     */
    public async transcribe(request: SpeechRecognitionRequest): Promise<SpeechRecognitionResult> {
        const modelPath = this.resolveModelPath(request.modelsRoot);

        const output = await this.cli.run({
            modelPath,
            audioPath: request.audioPath,
            numThreads: WHISPER_CPP_NUM_THREADS,
            job: request.job,
            isCancelled: request.isCancelled,
            onHeartbeat: request.onHeartbeat,
        });
        return {
            text: output.text,
            tokens: output.tokens,
        };
    }

    /**
     * 单进程批量识别多个音频文件，单文件解码完成后立即通过 `onItemResult` 回调。
     * @param request 音频路径列表、模型目录、心跳与单项回调。
     * @returns 与 `audioPaths` 顺序对应的识别结果数组。
     */
    public async transcribeBatch(request: SpeechRecognitionBatchRequest): Promise<SpeechRecognitionResult[]> {
        if (request.audioPaths.length === 0) {
            return [];
        }
        const modelPath = this.resolveModelPath(request.modelsRoot);

        const outputs = await this.cli.runBatch({
            modelPath,
            audioPaths: request.audioPaths,
            numThreads: WHISPER_CPP_NUM_THREADS,
            job: request.job,
            isCancelled: request.isCancelled,
            onHeartbeat: request.onHeartbeat,
            onFileResult: request.onItemResult
                ? (index, output) => request.onItemResult?.(index, { text: output.text, tokens: output.tokens })
                : undefined,
        });
        return outputs.map((output) => ({
            text: output.text,
            tokens: output.tokens,
        }));
    }

    /** 终止当前 whisper.cpp 识别进程。 */
    public cancelActive(): void {
        this.cli.killActive();
    }
}
