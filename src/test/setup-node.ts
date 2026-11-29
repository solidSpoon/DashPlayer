import 'reflect-metadata';
import os from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';

/**
 * Node 环境（backend / common）测试的全局默认边界替身：
 * - `electron`：Vitest 跑在 `ELECTRON_RUN_AS_NODE=1` 下，直接加载 `electron` 只会得到可执行文件路径，
 *   因此统一提供最小 app/shell 替身，并把 userData 指向临时目录，避免污染真实用户数据；
 * - `@/backend/infrastructure/logger`：测试期间静音主进程日志，避免产生日志文件落盘及对 Electron 的间接依赖。
 *
 * 单个测试文件如有特殊需求，可在文件顶部通过 `vi.mock(...)` 自行覆盖。
 */
vi.mock('electron', () => ({
    app: {
        isPackaged: false,
        getPath: () => path.join(os.tmpdir(), 'dashplayer-vitest-userdata'),
        getVersion: () => 'test',
    },
    ipcMain: undefined,
    ipcRenderer: undefined,
    shell: { openPath: vi.fn() },
}));

vi.mock('@/backend/infrastructure/logger', () => ({
    getMainLogger: () => ({
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    }),
}));
