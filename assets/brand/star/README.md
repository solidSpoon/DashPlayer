# DashPlayer 小星星

沿用 [应用图标](../../icons/icon.svg) 中的星形轮廓，五官居中，保留柔和的立体明暗。下方两个星角直接落地，无独立的脚。

![常态](idle.png) ![笑脸](smile.png)

| 素材 | 透明画布 | 建议用途 |
| --- | --- | --- |
| [idle.png](idle.png) | 512 × 512 | 空列表、静态标识 |
| [smile.png](smile.png) | 512 × 512 | 学习完成、静态成功提示 |
| [blink.webp](blink.webp) | 160 × 160，间隔约 5.5 秒 | 空列表等待时眨眼 |
| [refresh.webp](refresh.webp) | 448 × 448，1.32 秒 | 下拉触发刷新时点头一次 |
| [mastered.webp](mastered.webp) | 160 × 160，1.20 秒 | 标记已熟悉成功后轻跳一次 |

## 安卓连接页

电脑固定在左侧，星星的最低点与显示器底座对齐。进入时[探头](connection-welcome-frames.webp)，[待机](connection-rest-frames.webp)时眨眼并看向电脑，[等待](connection-waiting-frames.webp)时屏幕指示灯交替闪烁。当前轮次结束后，按实际结果[歪头](connection-error-frames.webp)或[微笑起跳](connection-success-frames.webp)，落稳后再淡出。

运行 `node scripts/brand/render-star.mjs --connection-only` 导出五张八列四行的透明帧图，每格 468 × 288 像素。安卓构建只打包连接页使用的这组素材。

## 整句学习

学习页使用三张八列四行的透明帧图，每格 192 × 192 像素。新对话时[轻跳招呼](hello-frames.webp)，开始输入时[低头阅读](read-frames.webp)，等待回答时循环[抬眼思考](think-frames.webp)。玩偶常驻对话栏顶部，回复时[微笑](smile.png)点头，回复结束后回到[眨眼待机](blink.webp)。开启减少动态效果时使用[常态静图](idle.png)。仅重新导出这三个动作可运行 `node scripts/brand/render-star.mjs --study-only`。

## 侧栏搭档

小写字母 d 直接沿用[应用图标](../../icons/icon.svg)的原始路径与填色。两种背景共用同一份素材，字母外侧留有细亮边。打开侧栏或切换外观时，星星向字母轻跳，字母稍后回弹。[帧图](duet-frames.webp)按八列四行排列，每帧 240 × 240 像素，共 32 帧、1.28 秒。开启减少动态效果时使用[末帧静图](duet.png)。

## 桌面侧栏

[合体帧图](dock-frames.webp)从并肩站立开始，星星跳进字母后恢复原图标的纯黄色星形，跳出来时重新变回立体玩偶。字母保持原尺寸，透明画布向两侧展开。每帧 320 × 240 像素，按八列四行排列。点击时沿当前帧前进或后退，开启减少动态效果时直接切换首尾姿势。

[视线帧图](gaze-frames.webp)与并肩首帧对齐，每格 80 × 60 像素。前二十五格是五行五列的视线方向，最后七格是眨眼。合体、跳跃或减少动态效果时不叠加眼睛。

## 初始化引导

选路径、下载资源和手动下载共用[并肩动画](onboarding.webp)。星星沿用桌面侧栏的角度，靠近字母并对齐底边。画布为 400 × 300 像素，每轮六秒。开启减少动态效果时显示[首帧](onboarding.png)。运行 `node scripts/brand/render-star.mjs --onboarding-only` 可单独导出。

## 安装动画

[安装窗口](../../icons/install.gif)沿用侧栏搭档的造型，星星从字母旁起跳，碰肩落地后眨眼，循环衔接。以 1920 × 1920 像素渲染，缩采样为 480 × 480 像素，每帧 40 毫秒，56 帧共 2.24 秒。深灰色字母采用带白色包边和浅灰侧面的立体贴纸造型，哑光字面用柔和明暗表现厚度。星星沿用侧栏的哑光材质，不加描边，靠近时在贴纸上留下投影。两者站在同一片暖灰色地面上。星星起跳时脚下的接触阴影淡出，保留随高度散开的投影。此造型仅用于 Windows 安装窗口，可单独运行 `node scripts/brand/render-star.mjs --install-only` 重新导出。

## 安装窗口背景

[安装窗口绘图代码](../../../scripts/brand/installers.mjs) 与动画共用 [星星模型及字母路径绘制代码](../../../scripts/brand/star.mjs)。安装包直接引用导出的文件，修改造型后需分别导出动画和背景。

| 场景 | 输出文件 | 构图 |
| --- | --- | --- |
| macOS 拖放安装 | [原图](../../dmg/background.png)、[双倍图](../../dmg/background@2x.png) | 640 × 500，箭头中心（320，194），图标由 Finder 绘制，坐标见 [打包配置](../../../forge.config.ts)。底部为路径栏预留空间。 |
| Windows 安装向导欢迎及完成页 | [背景](../../wix/background.bmp) | 493 × 312，左侧使用[正式图标](../../icons/icon.png)和探头搭档，右侧留给系统文字。 |
| Windows 安装步骤 | [顶部横幅](../../wix/banner.bmp) | 493 × 58，右侧星星看向左下方。 |

在仓库根目录执行 `node scripts/brand/render-star.mjs --backgrounds-only` 可单独生成以上四个文件，不需要已有背景或预览图。欢迎页使用系统字体，在不同系统上重新导出时字形可能略有差别。

## 在界面中使用

移动端和桌面端可以按需直接导入图片。同一组素材共用相同的构图，按正方形等比显示，保留动作留白。装饰图用空的替代文本，操作结果由界面文字说明。

除学习页思考、安装动画与待机眨眼外，动图每次只播放一遍，结束时回到常态。刷新仍在进行时，继续用实际任务状态显示进度。系统开启减少动态效果时，分别用常态和笑脸静图。不要在字幕列表上方增加常驻区域。

## 重新导出

[三维模型与动作](../../../scripts/brand/star.mjs) 仅供导出，应用无需引入三维引擎。先安装仓库依赖、本机 Chrome、FFmpeg 和提供 `img2webp` 和 `cwebp` 的 WebP 工具，然后在仓库根目录运行以下命令。

```sh
npm install --prefix scripts/brand --no-save --package-lock=false three@0.180.0 esbuild@0.25.12
node scripts/brand/render-star.mjs
node scripts/brand/render-star.mjs --backgrounds-only
```

[导出脚本](../../../scripts/brand/render-star.mjs) 不带参数时会覆盖本目录的十二份图片及安装动画。调整图标路径或动作后，检查浅色和深色背景上的边缘，并确认起跳和落地时没有裁切。
