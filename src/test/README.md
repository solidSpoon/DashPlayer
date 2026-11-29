# 测试辅助目录

本目录存放测试基建，规约见 `docs/testing-guidelines.md`。

Vitest（`vitest.config.mts`）拆分为 `node`（`src/backend/**`、`src/common/**`）与 `jsdom`（`src/fronted/**`、`src/__tests__/**`）两个 project：

- `setup-node.ts`：`node` 环境的全局 setup，加载 `reflect-metadata` 并提供 `electron` 与主进程 `logger` 的默认边界替身；后端单测无需重复手写基础 `vi.mock('electron')`。
- `setup.ts`：`jsdom` 环境的全局 setup（DOM globals、Electron 渲染层 IPC mock 等）。
- `database.ts`：`createMemoryDb()` 内存 SQLite 工厂，跑完全部 drizzle 迁移，服务层测试的统一数据层方案，禁止在服务测试中 mock 仓储。
- `memory-file-system-gateway.ts`：内存版 `FileSystemGateway` 替身，供本地文件流转与存储服务测试复用。
- `builtinDictionaryFixture.ts`：预置词典 SQLite 夹具工厂，用于词典查询与翻译链路测试。
- `aiSdkTestConfig.ts`：AI SDK 真实连接测试的环境变量与本地配置读取，默认跳过 live 测试。

运行方式见项目根 `package.json` scripts（`yarn test:run` / `yarn test:watch` / `yarn test:coverage`）。
