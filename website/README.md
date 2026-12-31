# DashPlayer 官网

独立的 Next.js App Router 单页项目，使用 TypeScript、Tailwind CSS 和 Lucide。建议使用 Node.js 22 或更新的长期支持版本和 npm。在本目录运行以下命令。

```sh
npm ci
npm run dev
```

打开 http://localhost:3000 。生产环境可按顺序运行以下命令。

```sh
npm run typecheck
npm run build
npm start
```

## 内容与素材

- 官网文案和布局位于 `app/content.ts` 和 `app/page.tsx`。播放器和静态语境词卡分别位于 `app/playback.tsx` 与 `app/closeups.tsx`。首屏可点击放大，按退出键关闭。
- 导航标识、视线帧、眨眼和笑脸来自应用的 `assets/brand/star` 目录。GitHub 标志由 Simple Icons 提供。
- 首屏取自 Hans Zimmer 录音室访谈 16:10。整句学习示例采用《When the system makes things worse for everyone》15:56 的字幕，中文解释为人工编写。
- `app/wander.tsx` 参照移动端词汇漫游页实现。静音片段按顺序取自录音室访谈 38:07、《When the system makes things worse for everyone》16:00 和《I tried remodelling my kitchen in 3 days》01:06。画面进入视野后静音播放，片段结束自动上滑切词，不拦截页面滚动。系统开启减少动态效果时展示静态画面。
- 画面含第三方视频片段，对外发布前请确认使用授权。

## 安装包推荐

由 Next.js 服务端的 `/api/installers` 查询 GitHub 最新正式版，发布信息缓存十分钟。部署需保留服务端路由并允许访问 GitHub API。安装包直接从项目的 GitHub Releases 下载。浏览器未提供足够的芯片信息时，下载窗口列出实际发布的文件，缺包时不会自动改用其他架构。

## 页面预览

[桌面端首屏](docs/desktop.png) · [手机端首屏](docs/mobile.png)
