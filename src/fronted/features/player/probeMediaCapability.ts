import type { PlaybackRepairDiagnosis, RepairReason } from '@/common/contracts/playback-repair';
import { repairApi } from '@/fronted/features/repair/repairApi';
import { getRendererLogger } from '@/fronted/log/simple-logger';

const logger = getRendererLogger('ProbeMediaCapability');

/** 能力预检可能识别出的不可播原因。 */
export type ProbedUnsupportedReason = Extract<RepairReason, 'undecodable-video' | 'unsupported-audio'>;

/**
 * 使用浏览器原生 `navigator.mediaCapabilities.decodingInfo` 在 ~1ms 内验证当前客户端是否能解码该流。
 *
 * 相比旧方案的 1.6s 离屏静音试播 + 裸编码名缓存，本方法能直接识别 High 10 / 4:2:2 等
 * 浏览器不支持的档位，并且仅在当前完整能力签名不支持时才写入学习缓存，不会投毒其它片源。
 *
 * @param diagnosis 后端诊断结论（包含 `videoContentType`/`audioContentType` 与完整签名）。
 * @returns 实测明确不支持时返回建议原因，否则返回 `null`。
 */
export async function probeClientMediaSupport(
    diagnosis: PlaybackRepairDiagnosis,
): Promise<ProbedUnsupportedReason | null> {
    if (diagnosis.reason !== 'playable') {
        return null;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaCapabilities?.decodingInfo) {
        return null;
    }

    try {
        if (diagnosis.hasVideoStream && diagnosis.videoContentType && diagnosis.videoSignature) {
            const videoResult = await navigator.mediaCapabilities.decodingInfo({
                type: 'file',
                video: {
                    contentType: diagnosis.videoContentType,
                    width: diagnosis.videoWidth && diagnosis.videoWidth > 0 ? diagnosis.videoWidth : 1920,
                    height: diagnosis.videoHeight && diagnosis.videoHeight > 0 ? diagnosis.videoHeight : 1080,
                    bitrate: 2_000_000,
                    framerate: 30,
                },
            });
            if (!videoResult.supported) {
                await repairApi.recordPlaybackEvidence({
                    signature: diagnosis.videoSignature,
                    kind: 'video',
                    playable: false,
                    conclusive: true,
                    sourceFile: diagnosis.filePath,
                });
                return 'undecodable-video';
            }
        }

        if (diagnosis.hasAudioStream && diagnosis.audioContentType && diagnosis.audioSignature) {
            const audioResult = await navigator.mediaCapabilities.decodingInfo({
                type: 'file',
                audio: {
                    contentType: diagnosis.audioContentType,
                },
            });
            if (!audioResult.supported) {
                await repairApi.recordPlaybackEvidence({
                    signature: diagnosis.audioSignature,
                    kind: 'audio',
                    playable: false,
                    conclusive: true,
                    sourceFile: diagnosis.filePath,
                });
                return 'unsupported-audio';
            }
        }
    } catch (error) {
        logger.debug('客户端 MediaCapabilities 探测失败，按未得出否定结论处理', {
            filePath: diagnosis.filePath,
            error: error instanceof Error ? error.message : String(error),
        });
    }

    return null;
}
