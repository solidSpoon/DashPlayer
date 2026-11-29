import { defineConfig } from 'vite';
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
    // 代理栈：运行期从 `node_modules` 加载
    'undici',
    'fetch-socks',
    'ipaddr.js',
];

// https://vitejs.dev/config
export default defineConfig({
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
