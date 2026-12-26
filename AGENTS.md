# 仓库约定

## 注释规范
- 注释一律使用中文，避免中英混杂。
- 新增/修改的 function/method 在顶部写 JSDoc：说明意图、关键入参/出参、不直观的行为与边界条件。
- 新增/修改的 `type`/`interface`/`class` 写顶部 JSDoc；含义/单位/约束不直观的字段写字段级注释，含义一眼可懂的变量不用注释。

## 界面布局稳定性
- 桌面端、移动网页和原生应用都要保持整页布局稳定。局部状态变化只更新对应区域的内容，页面各区块的位置、尺寸、对齐和间距保持稳定，用户正在看的内容留在原来的屏幕位置。
- 加载、刷新、提示显隐、文案换行和动画都要在预留空间内完成，避免挤动周围内容、整组重新居中或滚动位置跳变。动画只移动设计中需要运动的部分。
- 用户主动展开、收起、调整窗口或设备可用空间变化时，只重排必要区域，尽量保留阅读位置。
- 修改界面后，在受影响的平台实际走一遍相关交互（可用 [交互式界面预览](docs/ui-preview.md)），对照整页在切换前、过渡中和切换后的布局。发现意外位移就修复并复验，无法运行时说明未验证的场景。

## 测试规范
写或改测试前，先读 `docs/testing-guidelines.md`（测试规约：分层策略、依赖注入约定、内存库基建、mock 边界）。e2e 用例集中在 `qa/`（由 QA 团队维护，开发只读）：要读或改用例先看 `qa/README.md`（运行方式、fixtures 用法、页面用例写法、已知坑与维护边界）。核心红线：

- 测试必须断言真实业务行为（返回值、数据库状态、DOM），禁止以 mock 调用断言为主；服务层测试一律使用内存 SQLite（`createMemoryDb()`），禁止 mock 仓储层。
- 服务类依赖一律构造函数注入，禁止属性注入后测试强转私有字段。
- `src/fronted/components/ui/`（shadcn 生成）等第三方代码不写测试；删除模块时同步删除对应测试，不留孤儿测试与死配置。
- 禁止用 `.skip`、删断言、放宽期望值让测试变绿；测试挂了先修根因。
- 修改公开行为时必须同步更新对应测试；`describe` / `it` 文案统一使用中文白话，表达真实业务行为，避免过度技术术语。
- 未明确要求编写或修改测试时，不要新增测试文件，也不要因默认流程补测试。

## 提交与发版
- 提交信息使用 Conventional Commits（`feat:` / `fix:` / `chore:` / `docs:` / `refactor:` / `test:` / `build:` / `ci:`）。**这条是硬约束**：Release Please 靠提交类型决定版本号和 changelog，无类型的提交会被直接忽略，等于白做了不发版。
- 每个提交只做一件事，不捆绑无关改动。
- 发版流程已全自动化：合并到 main 的提交由 Release Please 自动攒发版 PR（含版本号和 changelog）；合并该 PR 会自动打 tag 并创建 Release，tag 推送触发 `.github/workflows/release.yml` 四平台构建，产物自动挂到 Release。**不要手动改 `package.json` 的 version 或手动打 tag**。
- CI 中没有 lint / 测试质量门，发版前质量靠本地把关（`yarn lint`、`yarn test:run`）。
- PR 应说明背景、验证步骤，UI 流程变化时附截图；涉及 `drizzle/` 迁移或要求重新执行 `yarn run download` 时必须注明。

## 安全
- 外部服务密钥（有道、腾讯、OpenAI、Sherpa ONNX）只能通过应用内设置或本地安全存储配置，严禁提交密钥或生成数据到仓库。

## Agent 注意事项
- 这是个人开源项目，偏好简单务实的方案，避免过度设计。
- 实现新功能或重构前，先读 `docs/architecture-guidelines.md` 并遵守其文件摆放与分层规则。
- 涉及并发控制、限流、让步调度、锁顺序或重入（如 ffmpeg/whisper 任务并发、gpt/tts 请求限流）时，先读 `docs/concurrency-kernel-usage.md` 按其约定实现。
- 涉及日志产出、崩溃归因、`job`/`traceId`/`module` 等检索键时，先读 `docs/observability.md`：故障排查由 AI 只读 JSONL 日志完成，日志形状与检索键是契约的一部分。
- Drizzle 迁移（`drizzle/migrations/`）是自动生成的，禁止手改；改 `src/backend/infrastructure/db/tables/` 下的 schema 后执行 `yarn drizzle-kit generate`。
- 禁止编写 fallback 掩盖配置或数据问题（含前端默认值兜底、静默回退、隐式纠偏）；数据异常必须尽早失败并显式暴露。
- 问题一律根因修复，不以“最小改动”为决策依据；允许为从根源解决而重构，并主动删除旧方案的遗留、兼容分支和死代码。
- 播放器渲染性能红线：禁止在包裹 `<video>` 的祖先容器上使用 CSS `filter`（尤其是 Tailwind 的 `drop-shadow-*`），也避免在非必要时给视频容器常驻恒等 `transform` 或在隐藏态浮层保留 `backdrop-blur-*`；在 Windows 下会迫使整棵视频子树每帧走离屏 RenderPass、破坏 DirectComposition 硬件 Video Overlay 并堵死 GPU 主线程，导致硬解跳转慢 3~5 倍（Apple Silicon Mac 上往往无感，极易漏测）。容器阴影一律用 `shadow-*`（`box-shadow`）。
- 如果发现值得新增的约定，先询问再写入本文件。
