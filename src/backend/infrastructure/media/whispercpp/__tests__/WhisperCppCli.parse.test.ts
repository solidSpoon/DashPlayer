import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    describeAbnormalExit,
    detectGpuFallback,
    parseWhisperCppOutput,
    WhisperCppBatchStreamParser,
} from '@/backend/infrastructure/media/whispercpp/WhisperCppCli';

// 日志与运行时路径是系统边界：模块加载期会触达 Electron app，测试中静音并替换。
vi.mock('@/backend/infrastructure/logger', () => ({
    getMainLogger: () => ({
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    }),
}));
vi.mock('@/backend/utils/runtimeEnv', () => ({
    getRuntimeResourcePath: vi.fn(() => '/fake/parakeet-cli'),
}));

/** jfk.wav 真实识别输出的节选（stdout 文本 + stderr 混合日志），随二进制版本固定作为解析契约。 */
const JFK_STDOUT = 'And so, my fellow Americans, ask not what your country can do for you, ask what you can do for your country.\n';

const JFK_STDERR = [
    'Loading Parakeet model from: /models/ggml-parakeet-tdt-0.6b-v3-q8_0.bin',
    'parakeet_init_with_params_no_state: use gpu    = 1',
    'parakeet_model_load: arch                   = Parakeet TDT',
    'parakeet_decode: starting decode with n_frames=138',
    'Segments (1):',
    'Segment 0: [0 -> 1101] "And so, my fellow Americans, ask not what your country can do for you, ask what you can do for your country."',
    '  [ 0] id= 1976 frame=  3 dur_idx= 4 dur_val= 4 p=0.9996 plog=-0.0004 t0=  24 t1=  56 word_start=true "▁And"',
    '  [ 1] id=  547 frame=  7 dur_idx= 4 dur_val= 4 p=0.9999 plog=-0.0001 t0=  56 t1=  88 word_start=true "▁so"',
    '  [ 2] id= 7877 frame= 11 dur_idx= 2 dur_val= 2 p=0.8520 plog=-0.1601 t0=  88 t1=  88 word_start=false ","',
    'parakeet_print_timings:   encode time =   860.05 ms /     1 runs',
].join('\n');

describe('whisper.cpp 输出解析', () => {
    it('从 stdout 与 stderr 中解析出识别文本与子词时间轴', () => {
        const result = parseWhisperCppOutput(JFK_STDOUT, JFK_STDERR);

        expect(result.text).toBe(JFK_STDOUT.trim());
        expect(result.tokens).toEqual([
            { text: ' And', start: 0.24, end: 0.56 },
            { text: ' so', start: 0.56, end: 0.88 },
            { text: ',', start: 0.88, end: 0.88 },
        ]);
    });

    it('时间戳按 10ms 单位换算为秒', () => {
        const result = parseWhisperCppOutput('text', '  [37] id= 7883 frame=132 dur_idx= 4 dur_val= 4 p=0.9600 plog=-0.0408 t0=1056 t1=1056 word_start=false "."');

        expect(result.tokens[0].start).toBe(10.56);
        expect(result.tokens[0].end).toBe(10.56);
    });

    it('没有识别文本时抛错并带出日志尾部', () => {
        expect(() => parseWhisperCppOutput('\n', JFK_STDERR)).toThrow('whisper.cpp 未返回识别文本');
    });

    it('无声或纯背景音分片输出 Segments (0) 时返回空结果而不抛错', () => {
        const stderr = [
            'parakeet_decode: starting decode with n_frames=1200',
            'parakeet_print_timings: total time = 402.47 ms',
            '',
            'Segments (0):',
        ].join('\n');

        expect(parseWhisperCppOutput('\n', stderr)).toEqual({ text: '', tokens: [] });
    });

    it('仅含占位空格 token 且无识别文本时返回空结果', () => {
        const stderr = [
            'Segments (0):',
            '  [ 0] id= 7863 frame=  2 dur_idx= 1 dur_val= 1 p=0.9900 plog=-0.0100 t0=  10 t1=  20 word_start=true "▁"',
        ].join('\n');

        expect(parseWhisperCppOutput('   \n', stderr)).toEqual({ text: '', tokens: [] });
    });

    it('缺少 Segments 汇总行（如读取音频失败）时仍抛错', () => {
        const stderr = "error: failed to read the frames of the audio data (Invalid argument)\nerror: failed to read audio file '/tmp/empty.wav'";

        expect(() => parseWhisperCppOutput('', stderr)).toThrow('whisper.cpp 未返回识别文本');
    });

    it('没有任何 token 时间轴时抛错', () => {
        expect(() => parseWhisperCppOutput(JFK_STDOUT, 'parakeet_decode: starting decode')).toThrow('whisper.cpp 未返回 token 时间轴');
    });

    it('token 时间戳非法（结束早于开始）时抛错', () => {
        const stderr = '  [ 0] id= 1976 frame=  3 dur_idx= 4 dur_val= 4 p=1.0000 plog=-0.0000 t0=  56 t1=  24 word_start=true "▁And"';

        expect(() => parseWhisperCppOutput('text', stderr)).toThrow('非法时间戳');
    });

    it('token 时间轴不是单调递增时抛错', () => {
        const stderr = [
            '  [ 0] id= 1976 frame=  3 dur_idx= 4 dur_val= 4 p=1.0000 plog=-0.0000 t0=  56 t1=  88 word_start=true "▁And"',
            '  [ 1] id=  547 frame=  7 dur_idx= 4 dur_val= 4 p=0.9999 plog=-0.0001 t0=  24 t1=  56 word_start=true "▁so"',
        ].join('\n');

        expect(() => parseWhisperCppOutput('text', stderr)).toThrow('单调递增');
    });

    it('token 文本去掉子词前缀符号并保留词间空格', () => {
        const stderr = '  [ 0] id=  100 frame=  3 dur_idx= 1 dur_val= 1 p=1.0000 plog=-0.0000 t0=   0 t1=  10 word_start=true "▁hello"';

        const result = parseWhisperCppOutput('hello', stderr);

        expect(result.tokens[0].text).toBe(' hello');
    });

    it('单独成 token 的空格标记被跳过，不影响整段解析', () => {
        const stderr = [
            '  [357] id= 1234 frame=670 dur_idx= 1 dur_val= 1 p=0.9900 plog=-1.0000 t0=5368 t1=5376 word_start=true "▁He"',
            '  [358] id= 7863 frame=672 dur_idx= 1 dur_val= 1 p=0.9934 plog=-10.2057 t0=5376 t1=5384 word_start=true "▁"',
            '  [359] id=  547 frame=674 dur_idx= 1 dur_val= 1 p=0.9800 plog=-0.2000 t0=5384 t1=5400 word_start=true "▁said"',
        ].join('\n');

        const result = parseWhisperCppOutput('He said', stderr);

        expect(result.tokens).toEqual([
            { text: ' He', start: 53.68, end: 53.76 },
            { text: ' said', start: 53.84, end: 54.0 },
        ]);
    });
});

describe('核显回退检测', () => {
    it('stderr 含 no GPU found 标记时判定为 CPU 回退', () => {
        const stderr = [
            'parakeet_init_with_params_no_state: use gpu    = 1',
            'parakeet_backend_init_gpu: device 0: CPU (type: 0)',
            'parakeet_backend_init_gpu: no GPU found',
        ].join('\n');

        expect(detectGpuFallback(stderr)).toBe(true);
    });

    it('stderr 含设备初始化失败标记时判定为 CPU 回退', () => {
        const stderr = 'parakeet_backend_init_gpu: failed to initialize Vulkan0 backend';

        expect(detectGpuFallback(stderr)).toBe(true);
    });

    it('正常核显运行的 stderr 不误判', () => {
        // 摘自真实核显运行（Intel 核显 + Mesa Vulkan）的初始化日志
        const stderr = [
            'ggml_vulkan: Found 1 Vulkan devices:',
            'ggml_vulkan: 0 = Intel(R) Graphics (LNL) (Intel open-source Mesa driver) | uma: 1 | fp16: 1',
            'parakeet_init_with_params_no_state: devices    = 2',
            'parakeet_backend_init_gpu: found GPU device 0: Vulkan0 (type: 2, cnt: 0)',
            'parakeet_backend_init_gpu: using Vulkan0 backend',
        ].join('\n');

        expect(detectGpuFallback(stderr)).toBe(false);
    });

    it('其他模块的初始化失败日志不误判为核显回退', () => {
        const stderr = 'parakeet_backend_init: failed to initialize ACCEL backend';

        expect(detectGpuFallback(stderr)).toBe(false);
    });
});

describe('异常退出诊断', () => {
    let engineDir: string;

    beforeEach(() => {
        engineDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whisper-exit-'));
    });

    afterEach(() => {
        fs.rmSync(engineDir, { recursive: true, force: true });
    });

    it('引擎目录缺少随包 DLL 时点名缺失文件并给出修复指引', () => {
        const diagnosis = describeAbnormalExit(3221225781, engineDir);

        expect(diagnosis).toContain('0xC0000135');
        expect(diagnosis).toContain('引擎目录缺少 vulkan-1.dll、vcomp140.dll');
        expect(diagnosis).toContain('请重新安装应用');
    });

    it('随包 DLL 齐全时不误报缺失，提示文件可能损坏', () => {
        fs.writeFileSync(path.join(engineDir, 'vulkan-1.dll'), 'stub');
        fs.writeFileSync(path.join(engineDir, 'vcomp140.dll'), 'stub');

        const diagnosis = describeAbnormalExit(3221225781, engineDir);

        expect(diagnosis).toContain('运行库文件齐全');
        expect(diagnosis).not.toContain('引擎目录缺少');
    });

    it('有符号表示的退出码同样能识别', () => {
        // Node 在 Windows 上可能给有符号表示：-1073741515 即 0xC0000135
        fs.writeFileSync(path.join(engineDir, 'vulkan-1.dll'), 'stub');
        fs.writeFileSync(path.join(engineDir, 'vcomp140.dll'), 'stub');

        expect(describeAbnormalExit(-1073741515, engineDir)).toContain('0xC0000135');
    });

    it('内存访问冲突等其他 NTSTATUS 退出码翻译为可读原因', () => {
        expect(describeAbnormalExit(3221225477, engineDir)).toContain('内存访问冲突');
        expect(describeAbnormalExit(3221225794, engineDir)).toContain('DLL 初始化失败');
    });

    it('普通退出码与信号终止不编造诊断', () => {
        expect(describeAbnormalExit(134, engineDir)).toBeNull();
        expect(describeAbnormalExit(null, engineDir)).toBeNull();
    });
});

describe('whisper.cpp 批量流式解析', () => {
    it('多文件依次解码时每片完成立刻触发回调，且包含无声分片', () => {
        const events: Array<{ index: number; text: string; tokenCount: number }> = [];
        const parser = new WhisperCppBatchStreamParser(3, (index, output) => {
            events.push({ index, text: output.text, tokenCount: output.tokens.length });
        });

        parser.push([
            'Loading Parakeet model from: /models/parakeet.bin',
            'Processing file: /tmp/chunk-0.wav',
            'Segments (1):',
            'Segment 0: [0 -> 300] "Hello world."',
            'Tokens [2]:',
            '  [ 0] id=  100 frame=  2 dur_idx= 2 dur_val= 2 p=0.9900 plog=-0.0100 t0=  10 t1=  30 word_start=true "▁Hello"',
            '  [ 1] id=  200 frame=  5 dur_idx= 2 dur_val= 2 p=0.9800 plog=-0.0200 t0=  30 t1=  60 word_start=true "▁world."',
        ].join('\n') + '\n');

        // 第 0 片刚收齐全部 token 就应立刻回调，无需等后续分片或进程结束
        expect(events).toEqual([{ index: 0, text: 'Hello world.', tokenCount: 2 }]);

        parser.push([
            'Processing file: /tmp/chunk-1.wav',
            'Segments (0):',
            'Processing file: /tmp/chunk-2.wav',
            'Segments (1):',
            'Segment 0: [0 -> 200] "Next."',
            'Tokens [1]:',
            '  [ 0] id=  300 frame=  1 dur_idx= 2 dur_val= 2 p=0.9700 plog=-0.0300 t0=  20 t1=  50 word_start=true "▁Next."',
        ].join('\n'));

        const results = parser.finish();
        expect(events).toEqual([
            { index: 0, text: 'Hello world.', tokenCount: 2 },
            { index: 1, text: '', tokenCount: 0 },
            { index: 2, text: 'Next.', tokenCount: 1 },
        ]);
        expect(results).toEqual([
            {
                text: 'Hello world.',
                tokens: [
                    { text: ' Hello', start: 0.1, end: 0.3 },
                    { text: ' world.', start: 0.3, end: 0.6 },
                ],
            },
            { text: '', tokens: [] },
            {
                text: 'Next.',
                tokens: [{ text: ' Next.', start: 0.2, end: 0.5 }],
            },
        ]);
    });

    it('独立空格占位 token 计入总数，不漏掉或卡住后续分片回调', () => {
        const events: number[] = [];
        const parser = new WhisperCppBatchStreamParser(1, (index) => events.push(index));

        parser.push([
            'Processing file: /tmp/chunk-0.wav',
            'Segments (1):',
            'Segment 0: [0 -> 400] "He said"',
            'Tokens [3]:',
            '  [ 0] id= 1234 frame=  1 dur_idx= 1 dur_val= 1 p=0.9900 plog=-0.0100 t0=  10 t1=  20 word_start=true "▁He"',
            '  [ 1] id= 7863 frame=  2 dur_idx= 1 dur_val= 1 p=0.9934 plog=-0.0066 t0=  20 t1=  30 word_start=true "▁"',
            '  [ 2] id=  547 frame=  3 dur_idx= 1 dur_val= 1 p=0.9800 plog=-0.0200 t0=  30 t1=  50 word_start=true "▁said"',
            '',
        ].join('\n'));

        expect(events).toEqual([0]);
        expect(parser.finish()).toEqual([
            {
                text: 'He said',
                tokens: [
                    { text: ' He', start: 0.1, end: 0.2 },
                    { text: ' said', start: 0.3, end: 0.5 },
                ],
            },
        ]);
    });

    it('UTF-8 多字节词首符号跨 Buffer 切片不会乱码或丢词', () => {
        const parser = new WhisperCppBatchStreamParser(1);
        const raw = Buffer.from([
            'Processing file: /tmp/chunk-0.wav',
            'Segments (1):',
            'Segment 0: [0 -> 200] "Hello"',
            'Tokens [1]:',
            '  [ 0] id=  100 frame=  2 dur_idx= 2 dur_val= 2 p=0.9900 plog=-0.0100 t0=  10 t1=  30 word_start=true "▁Hello"',
            '',
        ].join('\n'), 'utf8');

        // 故意在多字节字符 "▁"（\xE2\x96\x81）中间截断成两块喂入
        const markerIndex = raw.indexOf(Buffer.from('▁', 'utf8'));
        parser.push(raw.subarray(0, markerIndex + 1));
        parser.push(raw.subarray(markerIndex + 1));

        expect(parser.finish()).toEqual([
            {
                text: 'Hello',
                tokens: [{ text: ' Hello', start: 0.1, end: 0.3 }],
            },
        ]);
    });

    it('前一个分片未输出 Segments 就切到下一个文件时立即抛错', () => {
        const parser = new WhisperCppBatchStreamParser(2);
        parser.push('Processing file: /tmp/bad.wav\nerror: failed to read audio\n');

        expect(() => parser.push('Processing file: /tmp/next.wav\n')).toThrow('未返回第 1 个分片的识别结果');
    });

    it('进程结束时实际产出分片数少于预期数量时抛错', () => {
        const parser = new WhisperCppBatchStreamParser(2);
        parser.push([
            'Processing file: /tmp/chunk-0.wav',
            'Segments (0):',
            '',
        ].join('\n'));

        expect(() => parser.finish()).toThrow('仅完成 1/2 个音频分片识别');
    });

    it('流式解析遇到非法或非单调时间戳时立即抛错', () => {
        const invalidParser = new WhisperCppBatchStreamParser(1);
        expect(() => invalidParser.push([
            'Processing file: /tmp/chunk-0.wav',
            'Segments (1):',
            'Segment 0: [0 -> 100] "Hi"',
            'Tokens [1]:',
            '  [ 0] id=  100 frame=  1 dur_idx= 1 dur_val= 1 p=1.0000 plog=0.0000 t0=  50 t1=  20 word_start=true "▁Hi"',
            '',
        ].join('\n'))).toThrow('非法时间戳');

        const nonMonotonicParser = new WhisperCppBatchStreamParser(1);
        expect(() => nonMonotonicParser.push([
            'Processing file: /tmp/chunk-0.wav',
            'Segments (1):',
            'Segment 0: [0 -> 100] "Hi there"',
            'Tokens [2]:',
            '  [ 0] id=  100 frame=  2 dur_idx= 1 dur_val= 1 p=1.0000 plog=0.0000 t0=  50 t1=  60 word_start=true "▁Hi"',
            '  [ 1] id=  101 frame=  1 dur_idx= 1 dur_val= 1 p=1.0000 plog=0.0000 t0=  20 t1=  40 word_start=true "▁there"',
            '',
        ].join('\n'))).toThrow('单调递增');
    });
});
