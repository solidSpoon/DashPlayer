import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import ort from 'onnxruntime-node';
import { unzipSync } from 'fflate';

const dictionary = JSON.parse(fs.readFileSync(new URL('./tts-dictionary.json', import.meta.url), 'utf8'));

const sampleRate = 24000;
let engine;
let phonemize;

/** 从已校验的模型目录加载音色矩阵、音素编号和单个推理会话。 */
async function load(directory) {
    const vocab = JSON.parse(fs.readFileSync(path.join(directory, 'vocab.json'), 'utf8'));
    const voices = unzipSync(fs.readFileSync(path.join(directory, 'voices_en.npz')), {
        filter: file => ['otis.npy', 'eleanor.npy'].includes(file.name),
    });
    const session = await ort.InferenceSession.create(path.join(directory, 'kitten_tts_2_mini.onnx'), {
        intraOpNumThreads: Math.max(1, Math.min(3, Math.floor(os.availableParallelism() / 2))),
        interOpNumThreads: 1,
        extra: { session: { intra_op: { allow_spinning: '0' }, inter_op: { allow_spinning: '0' } } },
    });
    return { session, voices, vocab };
}

/** 仅独立词条使用预编译读音，句子交给标注器按上下文消歧。 */
async function phonesFor(text) {
    if (Object.hasOwn(dictionary, text)) return dictionary[text];
    phonemize ??= await (await import('misaki-js')).fromDir()('us');
    return phonemize(text);
}

/** 长段落优先在句末、其次在词间切分，避免音素序列超出模型上下文。 */
function splitPhones(phones) {
    const parts = [];
    let rest = phones.trim();
    if (!rest) throw new Error('没有可朗读的英文内容');
    while (rest.length > 350) {
        const head = rest.slice(0, 350);
        const boundary = Math.max(...Array.from(head.matchAll(/[.!?]\s/g), match => match.index + 1), 0);
        const end = boundary || head.lastIndexOf(' ');
        if (end <= 0) throw new Error('单个词的音素序列过长');
        parts.push(rest.slice(0, end));
        rest = rest.slice(end).trimStart();
    }
    if (rest) parts.push(rest);
    return parts;
}

/** 按序列长度选取音色向量，返回保留首尾缓冲的单声道采样。 */
async function render(phones, voice) {
    const { session, vocab, voices } = engine;
    const ids = [0, ...Array.from(phones, symbol => vocab[symbol]), 10, 0];
    if (!ids.every(Number.isInteger)) throw new Error('存在不支持的音素');
    const pack = voices[voice + '.npy'];
    // 固定版本采用 NPY 1.0，小端浮点矩阵每行 256 个值。
    const offset = 10 + new DataView(pack.buffer, pack.byteOffset).getUint16(8, true);
    const style = new Float32Array(pack.buffer, pack.byteOffset + offset + (ids.length - 1) * 1024, 256);
    const output = await session.run({
        input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
        style: new ort.Tensor('float32', style, [1, 256]),
        speed: new ort.Tensor('float32', [1], [1]),
    });
    const samples = output[session.outputNames[0]].data;
    const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    if (!Number.isFinite(peak) || peak === 0) throw new Error('发音采样异常');
    const start = samples.findIndex(x => Math.abs(x) > peak * 0.005);
    const end = samples.findLastIndex(x => Math.abs(x) > peak * 0.005);
    return samples.subarray(Math.max(0, start - 1920), end + 2400);
}

/** 编码为十六位单声道波形，分段之间留出 150 毫秒的自然停顿。 */
function encode(clips) {
    const pause = Math.round(sampleRate * 0.15);
    const length = clips.reduce((sum, clip) => sum + clip.length, (clips.length - 1) * pause);
    const buf = Buffer.alloc(44 + 2 * length);
    buf.write('RIFF');
    buf.writeUInt32LE(buf.length - 8, 4);
    buf.write('WAVEfmt ', 8);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(sampleRate * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(length * 2, 40);
    let offset = 44;
    for (const clip of clips) {
        for (const sample of clip) {
            buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), offset);
            offset += 2;
        }
        offset += pause * 2;
    }
    return buf;
}

// 主进程串行派发任务，合成结果由主进程负责落盘。
process.parentPort.on('message', async ({ data: { directory, voice, text } }) => {
    try {
        engine ??= await load(directory);
        const clips = [];
        for (const part of splitPhones(await phonesFor(text))) clips.push(await render(part, voice));
        process.parentPort.postMessage({ wav: encode(clips) });
    } catch (error) {
        process.parentPort.postMessage({ error: String(error) });
    }
});
