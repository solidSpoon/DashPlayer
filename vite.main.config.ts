import { defineConfig } from 'vite';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * 主进程不打进 bundle、运行期从 `node_modules` 加载的外部依赖根清单。
 *
 * 与 `forge.config.ts` 的运行时依赖白名单推导共用这同一份来源，
 * 避免 Vite 与 Forge 两边清单漂移导致打包后缺少模块。
 */
export const MAIN_RUNTIME_EXTERNALS: readonly string[] = [
    // 原生模块与不支持打包的运行时依赖（随安装包 `node_modules` 分发）
    'better-sqlite3',
    // 轻量翻译引擎：transformers.js 内部动态 require onnxruntime 平台二进制，
    // 不能被打包器处理，必须整体 external 由 node_modules 运行时加载。
    '@huggingface/transformers',
    'onnxruntime-node',
    'misaki-js',
    'fflate',
    // 代理栈：运行期从 `node_modules` 加载
    'undici',
    'fetch-socks',
    'ipaddr.js',
];

// https://vitejs.dev/config
export default defineConfig({
    plugins: [{
        name: 'offline-tts',
        /** 发音子进程保留原生动态导入；词典在独立构建进程中生成并随应用分发。 */
        generateBundle() {
            const worker = path.resolve(__dirname, 'src/backend/infrastructure/ai/tts-worker.mjs');
            const dictionary = path.resolve(__dirname, 'resources/dictionary.v2.jsonl');
            this.addWatchFile(worker);
            this.addWatchFile(dictionary);
            this.emitFile({ type: 'asset', fileName: 'tts-worker.mjs', source: readFileSync(worker) });
            this.emitFile({
                type: 'asset', fileName: 'tts-dictionary.json',
                source: execFileSync(process.execPath, [path.resolve(__dirname, 'scripts/tts-dictionary.mjs')], { maxBuffer: 4194304 }),
            });
        },
    }],
    build: {
        // https://github.com/electron/forge/issues/3398
        sourcemap: true,
        target: 'node22',
        rollupOptions: {
            external: [...MAIN_RUNTIME_EXTERNALS],
            output: {
                strict: false,
            },
        },
    },
    resolve: {
        alias: {
            '@': path.resolve(__dirname, './src'),
        },
    },
});
