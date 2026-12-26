# 交互式界面预览

在仓库根目录用项目指定的 Node 版本运行。保留终端会话，在 `preview>` 后逐条执行操作，看到结果后再决定下一步。也可以直接在打开的窗口里点击。这里运行的是本地代码，控制台可执行任意本机 JavaScript，只输入可信指令。

| 入口 | 适用场景 |
| --- | --- |
| `yarn preview:ui desktop /settings/appearance` | 打开真实开发版设置页。省略路径进入首页，点击双语预览可播放示例。未配置外部服务时可能看到相应提示 |
| `yarn preview:ui mobile /watch/1` | Chrome 手机视口，支持前端热更新。也可打开 `/`、`/vocabulary`、`/download` |
| `yarn preview:ui android /setup` | 体验首次连接。用 `connect()` 填入本机预览地址并提交 |
| `yarn preview:ui android /` | 自动连接后进入手机主页。设置 `PREVIEW_WINDOW=1` 可显示模拟器窗口 |

## 边操作边看

```js
await tree()
await shot()
await record()
await tap(160, 210)
await shot()
```

坐标按当前截图像素填写。截图和录屏保留在 `out/preview/` 下，命令输出绝对路径。用 `.exit` 结束会话，关闭本次打开的应用并清理临时数据。

- 桌面和移动网页可用 `await tap('打开文件')` 点击唯一匹配的文字，或通过 `page` 使用 Playwright，例如 `await page.getByRole('button', {name:'打开菜单'}).click()`。用 `await go('/')` 返回首页，`await stop()` 保存录屏。移动网页还可以用 `await page.setViewportSize({width:844,height:390})` 检查横屏。
- 安卓用 `back()` 返回、`rotate(true)` 横屏、`rotate(false)` 竖屏、`swipe(500,1500,500,500,400)` 滑动。用 `record(10)` 开始十秒录屏，继续操作，等提示保存后再退出。安卓的 `go('/watch/1')` 会重启应用。
- 观察布局时，在操作前开始录屏，覆盖等待、成功或失败、重试全过程。保留一个视口尺寸比较画面中的页面分区与阅读位置，再换窄屏或横屏查看。

## 切换数据和连接状态

首页使用 `await scene('empty')`、`await scene('long')`、`await scene('many')` 或 `await scene('normal')` 查看空列表、长标题、80 条记录和默认示例。桌面与移动网页会刷新，安卓只改变服务响应，手动刷新或运行 `restart()`。

移动端额外提供 `slow` 和 `offline`。例如在已连接的安卓会话中运行 `scene('slow'); restart()`，检查超时后运行 `scene('normal')` 并点击重试。手机网页可在首页用 `await scene('offline')` 查看接口失败提示。

## 范围与依赖

- 桌面复用现有开发构建和隔离启动流程，独立配置、数据库、媒体库。默认重建共享的 `.vite/`，避免与开发服务器或其他构建同时执行。仅当构建已是最新时可加 `--reuse`。媒体夹具缺失时需要本机 ffmpeg 和 ffprobe。录屏需要 Playwright 的 ffmpeg，可用 `npx playwright install ffmpeg` 安装。
- 手机端运行真实前端和本机模拟接口，支持示例媒体、字幕、列表和空状态。未接入真实账号、下载、转录、翻译或个人媒体库，不能用来确认这些服务是否工作。开发服务仅监听本机回环地址。
- 安卓需要 JDK 21、Android SDK 和已配置的模拟器。默认取第一个设备配置，可用 `PREVIEW_AVD` 指定。只复制硬件配置，在临时目录冷启动全新设备，所有操作指定本次模拟器，端口 27182 仅在模拟器内映射。首次启动可能需要一两分钟。
