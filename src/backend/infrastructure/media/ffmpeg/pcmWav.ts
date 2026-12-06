import * as fs from 'fs';

/** 语音识别统一使用的 PCM 采样率（Hz）。 */
export const RECOGNITION_SAMPLE_RATE = 16000;

/** 语音识别统一使用的声道数（单声道）。 */
export const RECOGNITION_CHANNELS = 1;

/** 语音识别统一使用的采样位深（16-bit 有符号整数 PCM）。 */
export const RECOGNITION_BITS_PER_SAMPLE = 16;

/** 单声道 16kHz 16-bit PCM 每秒字节数。 */
export const RECOGNITION_BYTES_PER_SECOND =
    RECOGNITION_SAMPLE_RATE * RECOGNITION_CHANNELS * (RECOGNITION_BITS_PER_SAMPLE / 8);

/** 标准 PCM WAV 文件头固定长度（字节）。 */
const WAV_HEADER_BYTES = 44;

/** 单个采样帧的字节对齐粒度（字节）。 */
const SAMPLE_FRAME_BYTES = RECOGNITION_CHANNELS * (RECOGNITION_BITS_PER_SAMPLE / 8);

/** PCM 静音能量扫描的时间窗口步长（秒）。 */
export const PCM_ENERGY_WINDOW_SECONDS = 0.1;

/** 单个能量窗口对应的采样帧数与字节数（100ms = 1600 帧 = 3200 字节）。 */
const ENERGY_WINDOW_FRAMES = Math.round(RECOGNITION_SAMPLE_RATE * PCM_ENERGY_WINDOW_SECONDS);
const ENERGY_WINDOW_BYTES = ENERGY_WINDOW_FRAMES * SAMPLE_FRAME_BYTES;

/** 顺序扫描 PCM 文件时复用的读缓冲区大小（约 800 KiB，窗口字节的整数倍）。 */
const ENERGY_SCAN_BUFFER_BYTES = 256 * ENERGY_WINDOW_BYTES;

/**
 * 整轨 PCM 的分窗均方根能量轮廓。
 */
export interface PcmEnergyProfile {
    /** 对齐采样帧后的音频实际总时长（秒）。 */
    durationSeconds: number;
    /** 按固定时间窗顺序排列的归一化均方根能量（取值 0～1）。 */
    energies: Float32Array;
    /** 单个能量窗口对应的时长（秒）。 */
    windowSeconds: number;
}

/**
 * 静音对齐后的单个识别分段计划。
 */
export interface PlannedAudioChunk {
    /** 不含重叠区的归属起始边界（秒），用于字幕时间轴归并。 */
    cutStart: number;
    /** 不含重叠区的归属结束边界（秒），用于字幕时间轴归并。 */
    cutEnd: number;
    /** 实际切出音频的起始时间（秒，非首片向左扩展重叠上下文）。 */
    audioStart: number;
    /** 实际切出音频的结束时间（秒，非尾片向右扩展重叠上下文）。 */
    audioEnd: number;
}

/**
 * 静音对齐短片规划的可选参数。
 */
export interface PlanSilenceChunksOptions {
    /** 单片最短归属时长（秒），默认 15。 */
    minSeconds?: number;
    /** 单片最长归属时长（秒），默认 28。 */
    maxSeconds?: number;
    /** 相邻切点两侧各自保留的上下文重叠时长（秒），默认 1。 */
    overlapSeconds?: number;
    /** 能量数组每项对应的时间窗时长（秒），默认 0.1。 */
    windowSeconds?: number;
    /** 评估静音时滑动平均的连续窗口数（3 × 0.1s = 300ms），默认 3。 */
    silenceSpanWindows?: number;
}

/**
 * 计算单段 PCM 缓冲中指定采样帧范围的归一化均方根能量（0～1）。
 */
function computeWindowRms(buffer: Buffer, byteOffset: number, frameCount: number): number {
    let sumSq = 0;
    for (let i = 0; i < frameCount; i++) {
        const sample = buffer.readInt16LE(byteOffset + i * SAMPLE_FRAME_BYTES);
        sumSq += sample * sample;
    }
    return Math.sqrt(sumSq / frameCount) / 32768;
}

/**
 * 流式扫描 16kHz 单声道 16-bit PCM 文件，输出每 100ms 窗口的均方根能量轮廓。
 *
 * 复用固定大小读缓冲区顺序扫描，3 小时音频峰值内存低于 1 MiB；
 * 文件为空或不足 1 个采样帧时返回时长 0 与空数组。
 *
 * @param pcmPath 原始 PCM 文件路径。
 * @returns 实际时长与归一化能量序列。
 */
export async function scanPcmRmsEnergies(pcmPath: string): Promise<PcmEnergyProfile> {
    const handle = await fs.promises.open(pcmPath, 'r');
    try {
        const { size: fileSize } = await handle.stat();
        const alignedFileSize = fileSize - (fileSize % SAMPLE_FRAME_BYTES);
        if (alignedFileSize <= 0) {
            return {
                durationSeconds: 0,
                energies: new Float32Array(0),
                windowSeconds: PCM_ENERGY_WINDOW_SECONDS,
            };
        }

        const windowCount = Math.ceil(alignedFileSize / ENERGY_WINDOW_BYTES);
        const energies = new Float32Array(windowCount);
        const buffer = Buffer.allocUnsafe(ENERGY_SCAN_BUFFER_BYTES);
        let fileOffset = 0;
        let pendingBytes = 0;
        let processedBytes = 0;
        let windowIndex = 0;

        while (fileOffset < alignedFileSize) {
            const maxToRead = Math.min(buffer.length - pendingBytes, alignedFileSize - fileOffset);
            const { bytesRead } = await handle.read(buffer, pendingBytes, maxToRead, fileOffset);
            if (bytesRead === 0) {
                break;
            }
            fileOffset += bytesRead;
            pendingBytes += bytesRead;

            const fullWindows = Math.floor(pendingBytes / ENERGY_WINDOW_BYTES);
            for (let w = 0; w < fullWindows && windowIndex < windowCount; w++) {
                const offset = w * ENERGY_WINDOW_BYTES;
                energies[windowIndex++] = computeWindowRms(buffer, offset, ENERGY_WINDOW_FRAMES);
                processedBytes += ENERGY_WINDOW_BYTES;
            }
            const consumed = fullWindows * ENERGY_WINDOW_BYTES;
            const leftover = pendingBytes - consumed;
            if (leftover > 0 && consumed > 0) {
                buffer.copy(buffer, 0, consumed, pendingBytes);
            }
            pendingBytes = leftover;
        }

        const tailAlignedBytes = pendingBytes - (pendingBytes % SAMPLE_FRAME_BYTES);
        if (tailAlignedBytes > 0 && windowIndex < windowCount) {
            const tailFrames = tailAlignedBytes / SAMPLE_FRAME_BYTES;
            energies[windowIndex++] = computeWindowRms(buffer, 0, tailFrames);
            processedBytes += tailAlignedBytes;
        }

        return {
            durationSeconds: pcmDurationSeconds(processedBytes),
            energies: windowIndex === windowCount ? energies : energies.subarray(0, windowIndex),
            windowSeconds: PCM_ENERGY_WINDOW_SECONDS,
        };
    } finally {
        await handle.close();
    }
}

/**
 * 基于能量序列在自然停顿处切出 15～28 秒识别短片，并在切点两侧各保留 1 秒重叠。
 *
 * 切分避开单词内部或句中强音，同时控制每片送入模型的时长不超过 30 秒，
 * 从源头避免 Parakeet TDT 在长音频停顿后出现连续 blank 跳句。
 *
 * @param energies 按固定时间窗排列的归一化能量序列。
 * @param durationSeconds 音频实际总时长（秒）。
 * @param options 切片时长与重叠参数。
 * @returns 按时间升序排列的短片计划数组；非正时长返回空数组。
 */
export function planSilenceAlignedChunks(
    energies: Float32Array,
    durationSeconds: number,
    options: PlanSilenceChunksOptions = {},
): PlannedAudioChunk[] {
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        return [];
    }

    const minSeconds = options.minSeconds ?? 15;
    const maxSeconds = options.maxSeconds ?? 28;
    const overlapSeconds = options.overlapSeconds ?? 1;
    const windowSeconds = options.windowSeconds ?? PCM_ENERGY_WINDOW_SECONDS;
    const silenceSpanWindows = Math.max(1, options.silenceSpanWindows ?? 3);

    if (durationSeconds <= maxSeconds) {
        return [{
            cutStart: 0,
            cutEnd: durationSeconds,
            audioStart: 0,
            audioEnd: durationSeconds,
        }];
    }

    const cuts: number[] = [0];
    let cursor = 0;

    while (cursor + maxSeconds < durationSeconds) {
        const loSeconds = cursor + minSeconds;
        const remaining = durationSeconds - cursor;
        // 剩余长度刚好落在最后两片区间内时，避免切出不足几秒的尾片碎片。
        const tailGuard = Math.min(minSeconds * 0.5, 5);
        const hiSeconds = remaining <= maxSeconds + minSeconds
            ? Math.max(loSeconds, Math.min(cursor + maxSeconds, durationSeconds - tailGuard))
            : cursor + maxSeconds;

        let cut: number;
        if (energies.length === 0) {
            cut = Math.min(durationSeconds, hiSeconds);
        } else {
            const maxStartIdx = Math.max(0, energies.length - silenceSpanWindows);
            const loIdx = Math.max(0, Math.min(maxStartIdx, Math.floor(loSeconds / windowSeconds)));
            const hiIdx = Math.max(loIdx, Math.min(maxStartIdx, Math.floor(hiSeconds / windowSeconds)));

            let bestIdx = hiIdx;
            let bestEnergy = Number.POSITIVE_INFINITY;
            for (let i = loIdx; i <= hiIdx; i++) {
                const span = Math.min(silenceSpanWindows, energies.length - i);
                let sum = 0;
                for (let k = 0; k < span; k++) {
                    sum += energies[i + k];
                }
                const avg = sum / span;
                if (avg < bestEnergy) {
                    bestEnergy = avg;
                    bestIdx = i;
                }
            }

            const rawCut = (bestIdx + silenceSpanWindows / 2) * windowSeconds;
            cut = Math.max(loSeconds, Math.min(durationSeconds, hiSeconds, rawCut));
        }

        if (cut <= cursor) {
            break;
        }
        cuts.push(cut);
        cursor = cut;
    }

    cuts.push(durationSeconds);

    const planned: PlannedAudioChunk[] = [];
    for (let i = 0; i < cuts.length - 1; i++) {
        const cutStart = cuts[i];
        const cutEnd = cuts[i + 1];
        const audioStart = i === 0 ? 0 : Math.max(0, cutStart - overlapSeconds);
        const audioEnd = i === cuts.length - 2 ? durationSeconds : Math.min(durationSeconds, cutEnd + overlapSeconds);
        planned.push({ cutStart, cutEnd, audioStart, audioEnd });
    }
    return planned;
}

/**
 * 依据 PCM 字节长度计算真实音频时长（秒）。
 *
 * @param byteLength 16kHz 单声道 16-bit PCM 文件总字节数。
 * @returns 音频时长（秒）；非正字节数返回 0。
 */
export function pcmDurationSeconds(byteLength: number): number {
    if (!Number.isFinite(byteLength) || byteLength <= 0) {
        return 0;
    }
    return byteLength / RECOGNITION_BYTES_PER_SECOND;
}

/**
 * 构造标准 44 字节 RIFF/WAVE PCM 文件头。
 *
 * @param dataByteLength PCM 音频负载字节长度。
 * @param sampleRate 采样率（Hz），默认 16000。
 * @param channels 声道数，默认 1。
 * @param bitsPerSample 位深，默认 16。
 * @returns 包含 RIFF/fmt/data 块的 44 字节缓冲。
 */
export function buildWavHeader(
    dataByteLength: number,
    sampleRate = RECOGNITION_SAMPLE_RATE,
    channels = RECOGNITION_CHANNELS,
    bitsPerSample = RECOGNITION_BITS_PER_SAMPLE,
): Buffer {
    const byteRate = sampleRate * channels * (bitsPerSample / 8);
    const blockAlign = channels * (bitsPerSample / 8);
    const header = Buffer.alloc(WAV_HEADER_BYTES);

    header.write('RIFF', 0, 'ascii');
    header.writeUInt32LE(36 + dataByteLength, 4);
    header.write('WAVE', 8, 'ascii');
    header.write('fmt ', 12, 'ascii');
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(channels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write('data', 36, 'ascii');
    header.writeUInt32LE(dataByteLength, 40);

    return header;
}

/**
 * 从整轨 PCM 文件中按时间区间切出单个 16kHz 单声道 WAV 文件。
 *
 * 读取字节按采样帧边界对齐；当区间超出实际音轨末尾或区间为空时返回 false 且不写出空文件。
 *
 * @param args PCM 源路径、WAV 输出路径与起止时间（秒）。
 * @returns 实际写出有效音频切片时返回 true；区间无可用音频数据时返回 false。
 */
export async function slicePcmFileToWav(args: {
    pcmPath: string;
    outputWavPath: string;
    startSecond: number;
    endSecond: number;
}): Promise<boolean> {
    const { pcmPath, outputWavPath, startSecond, endSecond } = args;
    if (!Number.isFinite(startSecond) || !Number.isFinite(endSecond) || endSecond <= startSecond) {
        throw new Error(`PCM 切片时间区间非法：${startSecond} -> ${endSecond}`);
    }

    const handle = await fs.promises.open(pcmPath, 'r');
    try {
        const { size: fileSize } = await handle.stat();
        const alignedFileSize = fileSize - (fileSize % SAMPLE_FRAME_BYTES);
        const startByte = Math.max(0, Math.floor(startSecond * RECOGNITION_SAMPLE_RATE) * SAMPLE_FRAME_BYTES);
        const endByte = Math.min(alignedFileSize, Math.ceil(endSecond * RECOGNITION_SAMPLE_RATE) * SAMPLE_FRAME_BYTES);
        const dataLength = endByte - startByte;
        if (dataLength <= 0) {
            return false;
        }

        const pcmBuffer = Buffer.allocUnsafe(dataLength);
        let totalRead = 0;
        while (totalRead < dataLength) {
            const { bytesRead } = await handle.read(
                pcmBuffer,
                totalRead,
                dataLength - totalRead,
                startByte + totalRead,
            );
            if (bytesRead === 0) {
                break;
            }
            totalRead += bytesRead;
        }

        const actualLength = totalRead - (totalRead % SAMPLE_FRAME_BYTES);
        if (actualLength <= 0) {
            return false;
        }

        const header = buildWavHeader(actualLength);
        const payload = actualLength === dataLength ? pcmBuffer : pcmBuffer.subarray(0, actualLength);
        await fs.promises.writeFile(outputWavPath, Buffer.concat([header, payload], WAV_HEADER_BYTES + actualLength));
        return true;
    } finally {
        await handle.close();
    }
}
