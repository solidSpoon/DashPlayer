# Changelog

All notable changes to this project are documented in this file.

## [7.8.2](https://github.com/solidSpoon/DashPlayer/compare/v7.8.1...v7.8.2) (2027-01-01)


### Bug Fixes

* 内置字幕翻译保留同批有效译文，空译文不再触发重试 ([fb596ef](https://github.com/solidSpoon/DashPlayer/commit/fb596ef2f363f673584ffa6a1f8b6be78fd8240f))
* 内置字幕翻译遇到空译文时保留同批有效结果 ([b626231](https://github.com/solidSpoon/DashPlayer/commit/b626231f87706c9a4155b0635cc075bd6219b2c9))

## [7.8.1](https://github.com/solidSpoon/DashPlayer/compare/v7.8.0...v7.8.1) (2027-01-01)


### Bug Fixes

* 修复 Windows 发版时 TinyTranslate 文件检出失败 ([cc86a7b](https://github.com/solidSpoon/DashPlayer/commit/cc86a7b8173b447ae887c578f1b073703ab64adb))
* 显式拉取 TinyTranslate 文件对象，修复 Windows 发布构建 ([7db589b](https://github.com/solidSpoon/DashPlayer/commit/7db589b978ddb7f67f39d9d5e63827f41aea5924))

## [7.8.0](https://github.com/solidSpoon/DashPlayer/compare/v7.7.1...v7.8.0) (2027-01-01)


### Features

* 内置 TinyTranslate 替换本地字幕英译中模型 ([bc758fa](https://github.com/solidSpoon/DashPlayer/commit/bc758fa4c72effa1ad8e4d59305f431baad674f7))
* 内置 TinyTranslate 替换本地字幕英译中模型 ([5c5a776](https://github.com/solidSpoon/DashPlayer/commit/5c5a776b7f325758c73b9d05d6e2d5b93539c8bf))


### Bug Fixes

* 初始化各步骤统一复用并排的品牌字母和小星星 ([80cfdad](https://github.com/solidSpoon/DashPlayer/commit/80cfdad07573e39ccfa01fb2c3b1f0370ce036ba))
* 初始化和升级引导统一展示离线资源包及整体进度 ([bb663c7](https://github.com/solidSpoon/DashPlayer/commit/bb663c789cdc269706afe1246300c76613011e49))
* 固定引导页欢迎图、标题和操作位置并消除首页加载跳变 ([daf1046](https://github.com/solidSpoon/DashPlayer/commit/daf1046c44ecde1e30308c1ba138e6cafd7a8eb7))
* 离线资源下载引导复用首页欢迎区样式 ([9782cef](https://github.com/solidSpoon/DashPlayer/commit/9782cef3a2b4ca0d58b73b24fa10d84ba755b70e))
* 突出资源下载操作并将字幕提示移至空白首页 ([5e98f52](https://github.com/solidSpoon/DashPlayer/commit/5e98f526b785eccff4c2414575cb45dc3f4e744d))
* 统一首次引导的路径选择、资源下载与字幕提示样式 ([b41537c](https://github.com/solidSpoon/DashPlayer/commit/b41537ca5bea20af0267a77546cafa06f8ceb9c7))
* 让初始化引导的小星星靠近字母并保持首页角度 ([a59b1f0](https://github.com/solidSpoon/DashPlayer/commit/a59b1f0ea790193ed871a812e83662a44e3e7784))

## [7.7.1](https://github.com/solidSpoon/DashPlayer/compare/v7.7.0...v7.7.1) (2026-12-31)


### Bug Fixes

* 移动端查词时保留播放位置，到句末再循环 ([b5c05e9](https://github.com/solidSpoon/DashPlayer/commit/b5c05e9561a6c41c9af4b2aa2ec393ef77d4a857))
* 移动端查词时保留播放位置，到句末再循环 ([c33f710](https://github.com/solidSpoon/DashPlayer/commit/c33f710a631e1bb3470fc78e27cd9612c690972d))

## [7.7.0](https://github.com/solidSpoon/DashPlayer/compare/v7.6.0...v7.7.0) (2026-12-31)


### Features

* **download:** 支持重启后从历史记录继续原下载对话 ([944bc7d](https://github.com/solidSpoon/DashPlayer/commit/944bc7d3ae98465f2fdb420f26fc2e3d4ff0f7e6))
* **download:** 支持重启后从历史记录继续原下载对话 ([6637b6b](https://github.com/solidSpoon/DashPlayer/commit/6637b6b9f0b81889b1fa948f5b87b4ac48ad0d79))
* **website:** 添加 DashPlayer 新官网和跨平台安装包推荐 ([66f5a0c](https://github.com/solidSpoon/DashPlayer/commit/66f5a0c77a9a752c824972ffd607e997fb9e32d5))
* **website:** 添加独立官网、学习功能展示与跨平台安装包推荐 ([8d164e8](https://github.com/solidSpoon/DashPlayer/commit/8d164e8adb94b5b89720c93011a93247eff5096c))
* 支持 Windows 关窗后通过系统托盘保持手机访问 ([d3cb74b](https://github.com/solidSpoon/DashPlayer/commit/d3cb74b61c33fd04ea30beb4d9cc576a75eabca4))
* 支持 Windows 关窗后通过系统托盘保持手机访问 ([da9177d](https://github.com/solidSpoon/DashPlayer/commit/da9177db730b34647f25c5290d8dbdd781686723))
* 移动端播放中查词循环当前句，取消主字幕长按操作 ([ec28c05](https://github.com/solidSpoon/DashPlayer/commit/ec28c0545cd1c297c35f1b36cd6968a817ab2238))
* 移动端播放中查词时临时循环所选句并保留暂停位置 ([0b57a23](https://github.com/solidSpoon/DashPlayer/commit/0b57a238063364bdcc1554334fcc0ad3e164c114))


### Bug Fixes

* 移除移动端主字幕长按设置入口并拦截抬手误查词 ([e9950d5](https://github.com/solidSpoon/DashPlayer/commit/e9950d5665306267b81cb4c271932b0f80f7bde4))

## [7.6.0](https://github.com/solidSpoon/DashPlayer/compare/v7.5.0...v7.6.0) (2026-12-26)


### Features

* 补齐 [#434](https://github.com/solidSpoon/DashPlayer/issues/434) 的离线发音、词典整句朗读和设置页优化 ([4a51780](https://github.com/solidSpoon/DashPlayer/commit/4a51780675f6270a358098e2a3bf5bbca29c83e5))

## [7.5.0](https://github.com/solidSpoon/DashPlayer/compare/v7.4.0...v7.5.0) (2026-12-26)


### Features

* 优化桌面首页与沉浸续播，移动端支持进度封面和语境查词 ([a91e7f2](https://github.com/solidSpoon/DashPlayer/commit/a91e7f2702bb66d0b1db97ddc646e6c42028f66f))
* 在沉浸播放和控制面板之间平滑缩放播放器 ([39893b8](https://github.com/solidSpoon/DashPlayer/commit/39893b8c2b9d2a6b5e9bb3d4d5fccdd091320485))
* 移动端按字幕语境即时查词并保留词卡直到用户收起 ([6990a95](https://github.com/solidSpoon/DashPlayer/commit/6990a95ef2255f622fdeb6eefa34685e0687a946))
* 移除本地增强，简化字幕翻译和词典选择 ([cf422d4](https://github.com/solidSpoon/DashPlayer/commit/cf422d4fe5eb150197b930a857e3bd69bc12bc78))
* 移除本地增强翻译和词典补充，保留本地与云端选项 ([171a92c](https://github.com/solidSpoon/DashPlayer/commit/171a92ccdb2e8fa6713e0d716a5de77729484b74))


### Bug Fixes

* 根据首页可用高度分页并将加载更多放在首屏下方 ([7568cc0](https://github.com/solidSpoon/DashPlayer/commit/7568cc0220dc769932448bfbd8a231d2c109699c))
* 移动端最近观看与播放页共用随进度更新的封面 ([dbc5425](https://github.com/solidSpoon/DashPlayer/commit/dbc542548c97dfb73e3a5ee3dd32a4bc48125d0d))
* 首页选片直接播放，跨页返回时暂停并展示可点击的续播海报 ([6d454df](https://github.com/solidSpoon/DashPlayer/commit/6d454df66b231598a98fe1be4b06f4b0a16f40b9))

## [7.4.0](https://github.com/solidSpoon/DashPlayer/compare/v7.3.0...v7.4.0) (2026-12-26)


### Features

* **android:** 用小星星重做连接页并新增张望和歪头动画 ([8d93c75](https://github.com/solidSpoon/DashPlayer/commit/8d93c75d4850a884e6a650c147810e4ae81c4a04))
* **android:** 重做电脑连接页并明确跨端布局稳定性规范 ([aee63ed](https://github.com/solidSpoon/DashPlayer/commit/aee63ed32911203a0df014d8c86a8abf6c9dd788))
* 安卓连接页使用电脑与星星动效，正常启动直达主页 ([274deb0](https://github.com/solidSpoon/DashPlayer/commit/274deb06da42aefa2509e33390be68367c274cd0))
* 支持在桌面播放器直接点击进度按钮取消字幕生成 ([6600b25](https://github.com/solidSpoon/DashPlayer/commit/6600b25fdce45c290e68cf34c27484d6bd0e9bcb))
* 支持移动端双语播客阅读、原位取消字幕生成与安卓连接动效 ([655e00a](https://github.com/solidSpoon/DashPlayer/commit/655e00ac4b4a16ccadfb8d21e80c7de311613908))
* 移动播放器支持双语播客阅读、视频小窗与原位字幕生成控制 ([5853ad8](https://github.com/solidSpoon/DashPlayer/commit/5853ad8fcd9feb2e4e6fe6ad600b48532f9a0786))


### Bug Fixes

* **android:** 保持连接状态切换时的控件位置稳定 ([0e45a56](https://github.com/solidSpoon/DashPlayer/commit/0e45a56974f576b77e488df361fe02fd811d9a76))
* **android:** 连接电脑时显示进度并支持超时重试和修改地址 ([9311ed2](https://github.com/solidSpoon/DashPlayer/commit/9311ed26cd69134c58d5e31fbb0e263a1c9d3c4f))
* 代理切换后续接 Pi 会话并显示重试后的最终失败原因 ([eb6c97a](https://github.com/solidSpoon/DashPlayer/commit/eb6c97ace10e62e2c5ef24440bbd8ff2a66fbffb))
* 修复系统代理切换后下载仍使用旧地址、失败后停在启动状态的问题 ([395ca32](https://github.com/solidSpoon/DashPlayer/commit/395ca32969cff8c1466388f0aafff901352cac30))
* 启动时已有系统代理也持续跟踪网络变化 ([298da2a](https://github.com/solidSpoon/DashPlayer/commit/298da2a4013220e96d2ffe7d3036c958a7cb053c))
* 缩窄本地字幕译文的中文间距并保留缓存原文 ([84ced09](https://github.com/solidSpoon/DashPlayer/commit/84ced093f9a94e31bbcf4bdf95d7123d98acced7))

## [7.3.0](https://github.com/solidSpoon/DashPlayer/compare/v7.2.2...v7.3.0) (2026-12-19)


### Features

* **player:** 为播客加入错峰字幕与悬浮控制条并共用当前句操作 ([0a9a6fd](https://github.com/solidSpoon/DashPlayer/commit/0a9a6fd23c7304637f25df7662a3c60317f4abd7))
* **player:** 改进播客字幕滚动和控制条，修复播客与全屏翻译漏触发 ([e0c39e0](https://github.com/solidSpoon/DashPlayer/commit/e0c39e018e26c6760d0cfdd51dee46121045a91e))


### Bug Fixes

* **player:** 播客仅对当前句启用查词并弱化前后句 ([004d575](https://github.com/solidSpoon/DashPlayer/commit/004d57555502c5f77dc8d1e74413310d53f5d076))
* **player:** 让播客和全屏模式随当前句请求字幕翻译 ([11c810d](https://github.com/solidSpoon/DashPlayer/commit/11c810d454a45d04734a10f788b4ec7360a3cf40))

## [7.2.2](https://github.com/solidSpoon/DashPlayer/compare/v7.2.1...v7.2.2) (2026-12-19)


### Bug Fixes

* **dictionary:** 保留带点缩写的原形并拒绝空白原形 ([d2ebed8](https://github.com/solidSpoon/DashPlayer/commit/d2ebed87e3ee2dbf12946e42f72c79323899d16f))
* **dictionary:** 支持带点缩写，补充 JSON 解析失败日志并升级 AI SDK ([3d595f0](https://github.com/solidSpoon/DashPlayer/commit/3d595f0af68e55111ac37fb2e28f9e278976596d))
* **dictionary:** 记录云端词典 JSON 解析失败时的模型原文和结束原因 ([fd0c2c7](https://github.com/solidSpoon/DashPlayer/commit/fd0c2c7b1382d8a216fa0e3745594100515b89b8))
* **player:** 按实测缩放比例统一小窗和大窗字幕跟随滚动 ([5aec420](https://github.com/solidSpoon/DashPlayer/commit/5aec4202929b9f30612477345d9f43b2fa6f06e3))
* **player:** 统一小窗和大窗的字幕跟随滚动，修正缩放后的定位偏差 ([90f2415](https://github.com/solidSpoon/DashPlayer/commit/90f2415ee071ef78f8d6d38b80253f2dc62fde60))

## [7.2.1](https://github.com/solidSpoon/DashPlayer/compare/v7.2.0...v7.2.1) (2026-12-19)


### Bug Fixes

* **player:** 修复切句反复贴顶，在生成按钮展示字幕进度并避免重复提示 ([7b12035](https://github.com/solidSpoon/DashPlayer/commit/7b1203579da31d19c8eb969964ffb69cc1bf9ecc))
* **player:** 切句时实时测量字幕边界，避免退出小窗后反复贴顶 ([ac0fa96](https://github.com/solidSpoon/DashPlayer/commit/ac0fa9602a6f09cfb96f82b8c29d928b111c6908))
* **player:** 在生成按钮显示当前视频转录进度并避免重复提示 ([1a47475](https://github.com/solidSpoon/DashPlayer/commit/1a47475cc3ff08ebf3b160da5898b8c7f1fdef99))
* **player:** 简化生词片段分析提示并突出提取数量和取消范围 ([0998645](https://github.com/solidSpoon/DashPlayer/commit/09986451bced3c9f0e2085b9c92cc9a3f0853bc6))
* **player:** 简化裁切按钮的分析提示，突出片段数量和取消范围 ([790b254](https://github.com/solidSpoon/DashPlayer/commit/790b254d0fd7a0af0f146fb7e8f6e70a18b0dc99))

## [7.2.0](https://github.com/solidSpoon/DashPlayer/compare/v7.1.1...v7.2.0) (2026-12-19)


### Features

* 内置两万条离线词条，支持字幕语境释义和词形纠正 ([3328592](https://github.com/solidSpoon/DashPlayer/commit/33285922d7088b92b75d0a8664a612e3f347d58a))
* 在字幕词卡中流式展示语境释义并按原形和位置缓存 ([e6e81ba](https://github.com/solidSpoon/DashPlayer/commit/e6e81ba0db73a8f50f69d52623c721a7ee81df10))
* 将翻译和词典偏好分组并固定禁用子项的位置 ([2c98670](https://github.com/solidSpoon/DashPlayer/commit/2c98670668e02d502d385a5bcb1fe92786455c34))
* 按字幕词频和默认生词表批量生成离线词典 ([bbb89d2](https://github.com/solidSpoon/DashPlayer/commit/bbb89d277333ce080c66a6c1d4c463ea8c338a20))
* 按文件版本将预制 JSONL 词典同步到本机数据库 ([7f8eadf](https://github.com/solidSpoon/DashPlayer/commit/7f8eadf46ae038cd959b97877cbae86584d766f7))
* 本地推理优先处理查词并支持流式预览和进程健康检查 ([98ff25f](https://github.com/solidSpoon/DashPlayer/commit/98ff25f12145b58cd4aa4a7f9c88143dfb291523))
* 用 20634 条预制释义替换示例词典 ([119be19](https://github.com/solidSpoon/DashPlayer/commit/119be199a99e0bbebc8303cf815b6564e8a492b9))
* 统一字幕翻译的轻量本地回退和缓存分区并移除腾讯翻译 ([7c4b9e0](https://github.com/solidSpoon/DashPlayer/commit/7c4b9e0be514bb652592474321028b707d22e41b))
* 补识别字幕漏句，优化本地查词和字幕翻译回退 ([ffa96eb](https://github.com/solidSpoon/DashPlayer/commit/ffa96ebfb5232ecfc653b0407d343cefa9857dee))


### Bug Fixes

* 取消单次查词失败后的全局冷却并保留格式校验诊断 ([2d5dfae](https://github.com/solidSpoon/DashPlayer/commit/2d5dfae33cc94466acb6c887a8c8579276f9908c))
* 对字幕转录中有持续声音的长空档分批补识别 ([ba11678](https://github.com/solidSpoon/DashPlayer/commit/ba11678ce654d450ace07c1080ea8b073d04ea99))
* 词卡分段显示加载骨架并在语境查询失败时提供重试 ([4144c73](https://github.com/solidSpoon/DashPlayer/commit/4144c730f06b6d5aca5b29ba29a374ac8a67a790))
* 限制快捷键列表中隐藏控件的定位范围，避免设置页整体滚动 ([a42c73a](https://github.com/solidSpoon/DashPlayer/commit/a42c73a395aa7809b8b5332b6be3c5d28ba52cf5))

## [7.1.1](https://github.com/solidSpoon/DashPlayer/compare/v7.1.0...v7.1.1) (2026-12-19)


### Bug Fixes

* **player:** 突出控制中心放大入口并保持浮钮原位切换 ([742b587](https://github.com/solidSpoon/DashPlayer/commit/742b58757f2a36e4c84b2db84c4c9a09e2802103))
* **player:** 突出控制中心的放大入口，保持切换时按钮位置稳定 ([4ed134f](https://github.com/solidSpoon/DashPlayer/commit/4ed134f4b642c2008a65a8635edc56e1ae08bcfe))
* 统一桌面端中英文字体，改善 Windows 字重层次 ([8ab18bc](https://github.com/solidSpoon/DashPlayer/commit/8ab18bcfae727d4ef0b95f6b4bbdcba1213735c1))
* 统一桌面端中英文字体并保留字幕和学习原文的系统字体 ([3372e2c](https://github.com/solidSpoon/DashPlayer/commit/3372e2cfb6b25e7a2be9e0d185478898ed0a4c1c))

## [7.1.0](https://github.com/solidSpoon/DashPlayer/compare/v7.0.0...v7.1.0) (2026-12-19)


### Features

* **chat:** 调整三栏学习页并在返回时恢复草稿选区 ([61214ad](https://github.com/solidSpoon/DashPlayer/commit/61214adcd4f4788818d832e116b433caa2ff03e4))
* **shortcuts:** 支持在输入框内开关整句学习页并默认启用 ([f0ad9d6](https://github.com/solidSpoon/DashPlayer/commit/f0ad9d67ad5a2c73004d05051d39ca19ec54fb9f))
* 优化整句学习页与输入快捷键，调整播放浮钮和移动端菜单图标 ([66fb009](https://github.com/solidSpoon/DashPlayer/commit/66fb009ac99d3a3384056021e9d5de46fe7193c1))


### Bug Fixes

* **mobile:** 用指南针和词典区分词汇漫游与词汇表 ([8fe2c42](https://github.com/solidSpoon/DashPlayer/commit/8fe2c4270d50ec6b061f47c36a471f8041e75e8d))
* **player:** 统一面板切换与字幕定位悬浮按钮的外观 ([93c5c4c](https://github.com/solidSpoon/DashPlayer/commit/93c5c4cada26ef8d7463c4d45c7f1e81d7c52c80))
* **player:** 让顶行操作避开标题栏并对齐窗口按钮与面板圆角 ([63bfba3](https://github.com/solidSpoon/DashPlayer/commit/63bfba30e58b74a7d680eb79cfb3b1290b417849))
* **player:** 让顶行操作避开标题栏并对齐窗口按钮与面板圆角 ([4b7dcf0](https://github.com/solidSpoon/DashPlayer/commit/4b7dcf086731340ac5b41ce53ae199e5db6e351c))
* **settings:** 保持录制快捷键时的弹窗高度和按钮位置稳定 ([96fa214](https://github.com/solidSpoon/DashPlayer/commit/96fa214f959f77ab5791ef1f8b6b9044f9eb630b))

## [7.0.0](https://github.com/solidSpoon/DashPlayer/compare/v6.33.0...v7.0.0) (2026-12-18)


### Features

* **desktop:** 下载记录支持按日期分组和收起，优化下载入口与任务详情 ([07699af](https://github.com/solidSpoon/DashPlayer/commit/07699af64750bdc67e308386950ae809bc4bb200))
* **desktop:** 优化快捷键检索与录制并保留鼠标松开后的输入焦点 ([1a86da9](https://github.com/solidSpoon/DashPlayer/commit/1a86da942fdf50db034e79e411439bd6720caa25))
* **desktop:** 优化收藏片段筛选与原句排版，扩大双语播放区 ([aad45c2](https://github.com/solidSpoon/DashPlayer/commit/aad45c2350c45a1ac949c62d9d515787bccfe77a))
* **desktop:** 优化词汇工坊布局与片段选中样式，适配窄窗口 ([12175cc](https://github.com/solidSpoon/DashPlayer/commit/12175ccc14afc53fd4deb5e5f0a44ab97d0d6f72))
* **desktop:** 统一外观设置布局并按实际字幕字号预览 ([43b16ca](https://github.com/solidSpoon/DashPlayer/commit/43b16cad7de84f7da37f912a9235e0abe841c2c9))
* **desktop:** 统一字幕生成与播放修复的任务布局和进度展示 ([56b8c5f](https://github.com/solidSpoon/DashPlayer/commit/56b8c5f34c8ad72b79ab438ffe4d5c05c4eed34d))
* **desktop:** 统一文件浏览器样式，保留已播放文件的正常显示 ([fd658b6](https://github.com/solidSpoon/DashPlayer/commit/fd658b61f26b489e61bec2e1b86ee637d6c05f8b))
* **desktop:** 统一桌面界面，优化首页、设置中心和播放训练控件 ([f177663](https://github.com/solidSpoon/DashPlayer/commit/f1776638ca6e392e1a04710885cff4f650905b63))
* **desktop:** 统一设置分组与滚动条并整理本地资源和空间清理操作 ([527bdb4](https://github.com/solidSpoon/DashPlayer/commit/527bdb47c4502e165e064c0ef252d74e3114c081))
* **desktop:** 记住星星合体状态并加入视线跟随和眨眼动效 ([a69627a](https://github.com/solidSpoon/DashPlayer/commit/a69627a0779d18399bebabb5edc4ab4b5c66459e))
* **desktop:** 设置中心支持收起二级导航并统一双侧栏布局 ([cfbc056](https://github.com/solidSpoon/DashPlayer/commit/cfbc056916ae25b457ae9ad1b19ad1d71363e925))
* **desktop:** 配音导出展示录音波形，与收藏片段共用封面播放动效 ([c7b78e0](https://github.com/solidSpoon/DashPlayer/commit/c7b78e014432137447a9144723b683be50ed40e6))
* **desktop:** 重设计启动首页并同步最近观看记录和播放进度 ([0928746](https://github.com/solidSpoon/DashPlayer/commit/092874614323f3bfb2edebc4e0d12fd152d2f367))
* **player:** 统一悬浮控制条与播放菜单，支持直接输入训练参数 ([2afd729](https://github.com/solidSpoon/DashPlayer/commit/2afd729240d7e35ed82ca270d3d7325a706881aa))
* **settings:** 记住设置中心二级导航的折叠状态 ([8b01723](https://github.com/solidSpoon/DashPlayer/commit/8b01723ffc455c960de55c53c98864c5fdbcd1a8))
* 将播放控制区改为从悬浮播放器背后升起的仪表盘 ([8ee852d](https://github.com/solidSpoon/DashPlayer/commit/8ee852da3bd710ed81e148e4de1b6705fe1ff33d))


### Bug Fixes

* **desktop:** 减轻封面蒙层并降低声波动效幅度 ([9bece49](https://github.com/solidSpoon/DashPlayer/commit/9bece4979b990653b9addf93e3af3035ad0eef38))
* **desktop:** 用封面外轮廓标记当前视频并精简配音试听控件 ([1ebec2e](https://github.com/solidSpoon/DashPlayer/commit/1ebec2e0d53eb854fc8d428bf3ed98ba5e7b1d23))
* **desktop:** 降低词汇工坊选中单词的背景对比度 ([84e544a](https://github.com/solidSpoon/DashPlayer/commit/84e544ae35c71a1f21f89bdac76a356c3f1118cb))
* **video-learning:** 避免词汇工坊首次选词和释义更新时视频跳动 ([ea7cbd1](https://github.com/solidSpoon/DashPlayer/commit/ea7cbd1993b1da1aba95dfcf1061ece4b3aefb89))
* 降低共用文件列表的标题字重 ([7ee1aec](https://github.com/solidSpoon/DashPlayer/commit/7ee1aecee96927998ee0f6118094c4ccead885bd))


### Miscellaneous Chores

* release 7.0.0 ([cb18205](https://github.com/solidSpoon/DashPlayer/commit/cb18205d5d06be045ccb8560ec3045bd31dce03e))

## [6.33.0](https://github.com/solidSpoon/DashPlayer/compare/v6.32.1...v6.33.0) (2026-12-17)


### Features

* **android:** 接入遵循系统设置的轻触反馈 ([eee72dc](https://github.com/solidSpoon/DashPlayer/commit/eee72dcfde2af3036bbd6cbbcc23aa4dc11bb53f))
* **android:** 支持播放和词汇漫游自动进入系统画中画 ([cf17032](https://github.com/solidSpoon/DashPlayer/commit/cf17032f6286cee8da77eda179244754bacab24f))
* **brand:** 增加立体星星和图标搭档素材并更新安装动画 ([a88269e](https://github.com/solidSpoon/DashPlayer/commit/a88269eb7d04322104410eebe6ebe9cec86f447d))
* **desktop:** 点击侧栏图标切换星星与字母的合体动画 ([ac50968](https://github.com/solidSpoon/DashPlayer/commit/ac5096870eda21b95c326607faf5403ec0f06314))
* **mobile:** 为漫游当前句补译并预加载相邻词条译文 ([f5ca2d9](https://github.com/solidSpoon/DashPlayer/commit/f5ca2d94688c6f8ec4447b90aaeeb26bda752d70))
* **mobile:** 完善安卓分享下载、字幕与画中画体验，更新移动端界面和品牌动效 ([c57127b](https://github.com/solidSpoon/DashPlayer/commit/c57127b917469214aba0883153294dd9aff36e73))
* **mobile:** 接入逐句训练和连续倍速调节并优化播放设置 ([280aba6](https://github.com/solidSpoon/DashPlayer/commit/280aba6d93227da1b6be62eaac38d106ed04bfaa))
* **mobile:** 更新侧栏和最近学习页并接入品牌动效与等宽语言选择 ([fd6d9b4](https://github.com/solidSpoon/DashPlayer/commit/fd6d9b41fa78e618d528c546f562898b79b42091))
* **mobile:** 观看达标后沿用桌面端设置自动裁切生词片段 ([08721b7](https://github.com/solidSpoon/DashPlayer/commit/08721b76e8a14f1549cd0c2ef3662b9709028ed7))


### Bug Fixes

* **desktop:** 扩展侧栏动画透明画布并保持字母大小一致 ([2746ef3](https://github.com/solidSpoon/DashPlayer/commit/2746ef3ed9c565a11793910525132c843617b29f))
* **desktop:** 星星与字母合体后还原原图标的纯黄色星形 ([84844a8](https://github.com/solidSpoon/DashPlayer/commit/84844a8e33895a60e06d4b0fbba93830ed35128b))
* **mobile:** 使用逐帧动画保证 iOS 切换主题时重播星星碰撞 ([72d0272](https://github.com/solidSpoon/DashPlayer/commit/72d027274d44c4ffa095eb4f325733a1146a87ae))
* **mobile:** 修复 iOS 侧栏语言胶囊未包住英文按钮的问题 ([bbead44](https://github.com/solidSpoon/DashPlayer/commit/bbead4405851ad64daf2cca5363fab679c91929c))
* **mobile:** 在播放页统一检查字幕并同步转录进度与增量译文 ([48db8ff](https://github.com/solidSpoon/DashPlayer/commit/48db8ff4290129914c2c69ef5fb92c7b6663e999))
* **mobile:** 接收安卓分享链接并自动启动下载 ([b4f8089](https://github.com/solidSpoon/DashPlayer/commit/b4f8089056222ea1d04dd347e3de2c3581f8f268))


### Performance Improvements

* **mobile:** 优化漫游翻页减速、回弹和底部留白 ([8ce0b18](https://github.com/solidSpoon/DashPlayer/commit/8ce0b184ed5586ec1db7b42448eda3051571442e))

## [6.32.1](https://github.com/solidSpoon/DashPlayer/compare/v6.32.0...v6.32.1) (2026-12-13)


### Bug Fixes

* **mobile-web:** 修复 Android WebView 封面切视频首帧偶发黑闪 ([5226132](https://github.com/solidSpoon/DashPlayer/commit/5226132533ef096a8a95efde4eb49c43011d03ca))
* **mobile-web:** 修复 Android WebView 封面切视频首帧偶发黑闪 ([ad1a22c](https://github.com/solidSpoon/DashPlayer/commit/ad1a22cc69f1bc1c70efe2d44c2204ec87506aef))

## [6.32.0](https://github.com/solidSpoon/DashPlayer/compare/v6.31.0...v6.32.0) (2026-12-13)


### Features

* **mobile:** 升级手机网页端抖音式全屏词汇漫游、精确首帧封面与安卓极简 WebView 外壳 ([5609771](https://github.com/solidSpoon/DashPlayer/commit/5609771dd1610288cc41f5b3c6f0db946f994a20))


### Bug Fixes

* **backend:** 词汇片段封面支持按精确起播时间截帧以对齐视频首帧 ([3557ddf](https://github.com/solidSpoon/DashPlayer/commit/3557ddfe7ce8ac80b117be5efb92033caf32b4f1))


### Performance Improvements

* **mobile-web:** 优化抖音式词汇漫游翻页流畅度、固定常驻层与首帧无痕衔接 ([bd6f8cf](https://github.com/solidSpoon/DashPlayer/commit/bd6f8cf42e9bba111166b6a7de24c60ad824ac53))

## [6.31.0](https://github.com/solidSpoon/DashPlayer/compare/v6.30.0...v6.31.0) (2026-12-13)


### Features

* **android:** 优化词汇漫游布局并支持盲听、自动漫游和延后复习 ([3e97999](https://github.com/solidSpoon/DashPlayer/commit/3e9799931fe90671644b147d5d943742047a30f3))
* **android:** 在侧边栏和设置页提醒手机与电脑端版本不一致 ([2f6e8ff](https://github.com/solidSpoon/DashPlayer/commit/2f6e8ffbec4cb5e20352c333790f32fae16f13b5))
* **android:** 在侧边栏和设置页提醒手机与电脑端版本不一致 ([fbdef63](https://github.com/solidSpoon/DashPlayer/commit/fbdef63a5d59abeccc6f0e780f2ea0a83a9997dc))
* **backend:** 支持词汇片段 H.264 兼容转码、封面缩略图接口与移动端跨域 ([83fc1d6](https://github.com/solidSpoon/DashPlayer/commit/83fc1d6a292fee6d8298fe664ca0221f379d6ab7))
* **mobile-web:** 重构手机网页端架构并升级播放页与抖音式全屏词汇漫游 ([411b5d7](https://github.com/solidSpoon/DashPlayer/commit/411b5d70cf784a94743f5b7e7dbe85b09ebfac43))
* **mobile:** 统一手机网页端与安卓远程外壳，重构播放页与抖音式全屏词汇漫游 ([93f54c6](https://github.com/solidSpoon/DashPlayer/commit/93f54c6c7baba424406d2153b1992d415208dc38))

## [6.30.0](https://github.com/solidSpoon/DashPlayer/compare/v6.29.2...v6.30.0) (2026-12-12)


### Features

* **android:** 字幕列表增加固定中心瞄准槽、重播微回弹动效与防打架滚动 ([3dba03f](https://github.com/solidSpoon/DashPlayer/commit/3dba03f63c4e2f0ea3b04278da298a314d8d940a))
* **android:** 接入远程下载聊天页、动态生成字幕、共享播放模式与播放体验优化 ([d48f4b2](https://github.com/solidSpoon/DashPlayer/commit/d48f4b265f306d41320b6bb8b8569a2f229ccd42))
* **android:** 调宽全屏中间重播点击区（边缘封顶 160dp）并在浮层展开时指示分区边界 ([2b2859f](https://github.com/solidSpoon/DashPlayer/commit/2b2859f2882d37081ec0ecc73b5403d6a6299e5b))
* **mobile-web:** 同步全屏分区域点按、滑动手势、双语查词字幕与四向安全区避让 ([a3b70ab](https://github.com/solidSpoon/DashPlayer/commit/a3b70abaf0b0f58f67554c837159e89eb0011cd2))
* **mobile-web:** 同步固定主字幕与无滚动字幕槽位，修复词汇漫游视频遮挡与字幕点击跳播 ([db3c86d](https://github.com/solidSpoon/DashPlayer/commit/db3c86dd655e7ef4f128386275e2d90068836bc5))
* **mobile-web:** 同步远程下载聊天页、动态生成字幕、共享播放模式预设与跨端进度同步 ([191463e](https://github.com/solidSpoon/DashPlayer/commit/191463ec8696999f78c1dea0f4cd1f05d14bec01))
* **mobile-web:** 对齐 Android 端横竖屏布局、词汇漫游主句单句循环与词汇表交互 ([8805883](https://github.com/solidSpoon/DashPlayer/commit/88058834f8b4ccc584719fa56aaceb37804151c2))
* **mobile-web:** 新增侧边抽屉导航、词汇漫游与词汇表页面 ([e1a1ef3](https://github.com/solidSpoon/DashPlayer/commit/e1a1ef3e090d8bc4ee2a62ed2eae1406c8f72feb))
* **mobile:** 新增手机端远程下载、字幕生成、共享播放模式预设与跨端进度同步接口 ([d3a2d7c](https://github.com/solidSpoon/DashPlayer/commit/d3a2d7c388bc45d58770e771ca89687cbb251731))
* **mobile:** 移动端与网页端远程下载、固定字幕槽位、词汇漫游与横竖屏布局对齐 ([90893c8](https://github.com/solidSpoon/DashPlayer/commit/90893c8e7b8a2266afee7a2ceb6116c1382653b6))
* **mobile:** 移除底部控制坞，统一改为固定行高与定点居中盲点字幕交互 ([441942e](https://github.com/solidSpoon/DashPlayer/commit/441942efd4bcf5241856151f5ca05e89aaccf8a7))


### Bug Fixes

* **android:** 按 playWhenReady 控制悬浮浮层，修复重播与切句时闪现暂停菜单 ([43f6531](https://github.com/solidSpoon/DashPlayer/commit/43f653161f1b55aa8f588f06634037594ca6032b))
* **android:** 淡化中心瞄准槽并改为像素级精确滚距，消除字幕行滚动浮动 ([bb0cacd](https://github.com/solidSpoon/DashPlayer/commit/bb0cacd1755a13260ee93d7103d663e5b57fd265))
* **android:** 竖屏主字幕区改为固定高度，彻底消除下方字幕槽位上下顶动 ([e750031](https://github.com/solidSpoon/DashPlayer/commit/e75003164d4efdc03389d80e3104a920ae07187c))
* **mobile-web:** 修复首页左上角侧边抽屉按钮因父级 pointer-events 禁用无法点击 ([01deb95](https://github.com/solidSpoon/DashPlayer/commit/01deb95c7beb7fd6cbb8fa1341672e77b88eccfb))

## [6.29.2](https://github.com/solidSpoon/DashPlayer/compare/v6.29.1...v6.29.2) (2026-12-12)


### Bug Fixes

* **build:** 移除 Windows MSI 背景图 DashPlayer 标题下方的黄色横线 ([6c32700](https://github.com/solidSpoon/DashPlayer/commit/6c32700d06c5d37e47832cf7e23156223671ad29))
* **build:** 移除 Windows MSI 背景图 DashPlayer 标题下方的黄色横线 ([bc450ba](https://github.com/solidSpoon/DashPlayer/commit/bc450ba4ecde16ae8caf80ca58f7506bad16a999))
* remove floating sidebar translation hidden chip ([5651780](https://github.com/solidSpoon/DashPlayer/commit/565178059b2f3fe0a38bdd54f5e1a458d91c6c3e))
* remove floating sidebar translation hidden chip ([c5a2e3a](https://github.com/solidSpoon/DashPlayer/commit/c5a2e3a110ebf4636ac58e63be4f0da531ce84ef))

## [6.29.1](https://github.com/solidSpoon/DashPlayer/compare/v6.29.0...v6.29.1) (2026-12-12)


### Bug Fixes

* **ci:** 补充 gh release 命令的 --repo 参数，修复无 checkout 目录时发版失败 ([59ae5a8](https://github.com/solidSpoon/DashPlayer/commit/59ae5a8e343562990a239eb48682097024188ef3))
* **ci:** 补充 gh release 命令的 --repo 参数，修复无 checkout 目录时发版失败 ([5bdba8e](https://github.com/solidSpoon/DashPlayer/commit/5bdba8eebf7e55b367a109f5920737fe3196d313))

## [6.29.0](https://github.com/solidSpoon/DashPlayer/compare/v6.28.0...v6.29.0) (2026-12-12)


### Features

* **android:** 补充应用桌面图标与自适应图标资源 ([88c6007](https://github.com/solidSpoon/DashPlayer/commit/88c600737ca2d93f4346dd05d05d7c12798069df))
* **android:** 补充应用桌面图标与自适应图标资源 ([b5b455c](https://github.com/solidSpoon/DashPlayer/commit/b5b455c2722f7c90fa7c8b1045ae543b30a7cfae))
* **build:** 美化 Windows MSI 安装向导贴图并固定 UpgradeCode ([520fd33](https://github.com/solidSpoon/DashPlayer/commit/520fd33b3f6707fb6a7b993177162134a4db0445))
* **build:** 美化 Windows MSI 安装向导贴图并固定 UpgradeCode ([a7e4fae](https://github.com/solidSpoon/DashPlayer/commit/a7e4faead190c6e94e475bf92812c5cc4aa69bd4))
* 重构播放模式并合并倍速、句末停顿与可自定义预设 ([06f2f7c](https://github.com/solidSpoon/DashPlayer/commit/06f2f7cd81928c70a95f7ab09383dae0ee792c6e))
* 重构播放模式并合并倍速、句末停顿与可自定义预设 ([c3011a8](https://github.com/solidSpoon/DashPlayer/commit/c3011a81fba7f350a4c4a47758a0b7cf09df4352))


### Bug Fixes

* **build:** 替换 Windows 安装动画为贴纸双人组，解决白色背景下轮廓融合问题 ([ece32d4](https://github.com/solidSpoon/DashPlayer/commit/ece32d471c2360cf8ad1ad74487cef816e92da60))
* **build:** 替换 Windows 安装动画为贴纸双人组，解决白色背景下轮廓融合问题 ([62c80e7](https://github.com/solidSpoon/DashPlayer/commit/62c80e7c09cb05aba89ed075f241c72c64121ed9))
* **player:** 修复 Windows 下视频跳转卡顿，移除破坏硬件叠加层的容器滤镜并优化跳转与字幕渲染 ([50ae165](https://github.com/solidSpoon/DashPlayer/commit/50ae1650df3557ed48491dd936e4ddd5b3ed3048))
* **player:** 修复 Windows 下视频跳转卡顿，移除破坏硬件叠加层的容器滤镜并优化跳转与字幕渲染 ([a8ca3be](https://github.com/solidSpoon/DashPlayer/commit/a8ca3be3ab1b0c275a95e2caccb6911570ff89d7))
* **ui:** 修复 Windows 非首屏页面顶部标题栏无法拖拽的问题 ([c0d7e72](https://github.com/solidSpoon/DashPlayer/commit/c0d7e72d115e83ec436c1908f4876fee6abfc2ed))
* **ui:** 修复 Windows 非首屏页面顶部标题栏无法拖拽的问题 ([3fbd1bd](https://github.com/solidSpoon/DashPlayer/commit/3fbd1bda9cf76ba2258658a24651f178f2040b40))

## [6.28.0](https://github.com/solidSpoon/DashPlayer/compare/v6.27.0...v6.28.0) (2026-12-06)


### Features

* **android:** 新增 Android 原生客户端 ([43323aa](https://github.com/solidSpoon/DashPlayer/commit/43323aa5a93ded95730795ba6599b793fa251d62))
* **mobile:** 新增词汇漫游、完整词汇表与掌握状态移动端接口 ([fafc834](https://github.com/solidSpoon/DashPlayer/commit/fafc834d68ce11ac27d299cca64fbe9e2ec529af))
* 新增 Android 原生客户端并配置自动化 APK 发版 ([effc9bf](https://github.com/solidSpoon/DashPlayer/commit/effc9bfca29cadc7a1a5230d29fff780b2bf9ae7))

## [6.27.0](https://github.com/solidSpoon/DashPlayer/compare/v6.26.1...v6.27.0) (2026-12-06)


### Features

* **transcription:** 新增字幕生成分句长度档位（标准/完整句） ([27f71ed](https://github.com/solidSpoon/DashPlayer/commit/27f71ed04d43ec4fdf9af100d0a63764757b3227))
* **transcription:** 新增字幕生成分句长度档位并优化播放控制面板 ([7f72ded](https://github.com/solidSpoon/DashPlayer/commit/7f72ded62f7e71fbc90dead8cbd7a98fb7a48e56))


### Bug Fixes

* **player:** 修复增量字幕头插时侧栏反复跳底再滚顶并稳定列表渲染 ([edf72c3](https://github.com/solidSpoon/DashPlayer/commit/edf72c308ce2e805182cee44a9d73278ea60639d))
* **player:** 修复增量字幕头插滚动跳动并优化前方缓冲调度与分层推送 ([ea8caac](https://github.com/solidSpoon/DashPlayer/commit/ea8caaca317171d2d7b040661f83deab8fd30192))


### Performance Improvements

* **transcription:** 优先补齐播放位置前方缓冲并按距离分层节流增量推送 ([9ec068c](https://github.com/solidSpoon/DashPlayer/commit/9ec068cec6bc24c5a97f98c1df92b1f7642dadb1))

## [6.26.1](https://github.com/solidSpoon/DashPlayer/compare/v6.26.0...v6.26.1) (2026-12-06)


### Bug Fixes

* **migration:** 将数据库迁移目录扫描移入异常捕获避免绕过恢复页 ([1c95145](https://github.com/solidSpoon/DashPlayer/commit/1c951457fba6a69f71a90965497ff8bef09e8c7b))
* **transcription:** 改为静音切分短片单进程批量流式识别并按词对齐合并 ([6e5da6c](https://github.com/solidSpoon/DashPlayer/commit/6e5da6c0e1b54b769ba1d8f422ab2be821a94f95))
* **transcription:** 改为静音短片单进程批量流式识别并废弃 sherpa-onnx 字幕识别引擎 ([825e746](https://github.com/solidSpoon/DashPlayer/commit/825e746e991d7a700e10279821557c8c39ace707))

## [6.26.0](https://github.com/solidSpoon/DashPlayer/compare/v6.25.0...v6.26.0) (2026-12-05)


### Features

* **playback-repair:** 重构播放修复为受管修复版、精准探测、硬件加速与左下角通知堆栈 ([74019b6](https://github.com/solidSpoon/DashPlayer/commit/74019b665b123e40e0d4f155a8b8e006e7c54c57))
* **playback-repair:** 重构播放修复为受管修复版、精准编解码探测、硬件加速与左下角通知堆栈 ([ef1e27b](https://github.com/solidSpoon/DashPlayer/commit/ef1e27b539d5fde952ef21f47a5cdea8a0f49990))
* support seamless hover video preview across media lists ([274d9a5](https://github.com/solidSpoon/DashPlayer/commit/274d9a55bea697e385e393226e1f7af172c9259a))
* support seamless hover video preview across media lists ([5a668bc](https://github.com/solidSpoon/DashPlayer/commit/5a668bccb12f3444125d15b5167160004e523f5d))
* **vocabulary-studio:** sort mastered words by recently mastered time ([356d8e3](https://github.com/solidSpoon/DashPlayer/commit/356d8e3ef1f7a0c5f30dd93b7908eeabc80cfeb4))
* **vocabulary-studio:** sort mastered words by recently mastered time ([f71dc9a](https://github.com/solidSpoon/DashPlayer/commit/f71dc9a5d43b50607e3c2a0caa9f693ba4b16b91))


### Bug Fixes

* **vocabulary-studio:** keep current word selected after marking mastered ([5614f12](https://github.com/solidSpoon/DashPlayer/commit/5614f12ec199eb5b0d1936a05e222fbd280d34cc))

## [6.25.0](https://github.com/solidSpoon/DashPlayer/compare/v6.24.0...v6.25.0) (2026-12-05)


### Features

* **video-learning:** 压缩词汇片段编码与上下文并在存储设置新增多余片段清理 ([2cda0e4](https://github.com/solidSpoon/DashPlayer/commit/2cda0e48ab3a035910611a7a3a6025d43f8a6c90))
* 重构词汇工坊沉浸浏览体验并新增已掌握、片段不喜欢与观看自动剪裁 ([9219c31](https://github.com/solidSpoon/DashPlayer/commit/9219c311bcf0f0fdb36cef9c3c28e7f584b6f792))
* 重构词汇工坊沉浸浏览体验并新增已掌握、片段不喜欢与观看自动剪裁 ([33adc5d](https://github.com/solidSpoon/DashPlayer/commit/33adc5da4a9f5e3c41f7112166e700c3985b7a1d))


### Bug Fixes

* **video-learning:** 修复词汇工坊同步与分页缺陷并优化剪裁存储效率与模块结构 ([771dfc7](https://github.com/solidSpoon/DashPlayer/commit/771dfc7332ed1a4b6851cef61460380a9dd03ecd))
* **video-learning:** 消除字幕切句与自动剪裁开关跳变并美化词表下拉模板 ([959df56](https://github.com/solidSpoon/DashPlayer/commit/959df56886c828d7a8a2e1500c0d3ff45e1d05bd))

## [6.24.0](https://github.com/solidSpoon/DashPlayer/compare/v6.23.0...v6.24.0) (2026-12-04)


### Features

* **player:** 新增播完本句进下一句快捷键与界面提示 ([0d3f9ac](https://github.com/solidSpoon/DashPlayer/commit/0d3f9acd4447e4090c695621d60706bba4e17577))
* **player:** 新增播完本句进下一句快捷键与界面提示 ([89f7240](https://github.com/solidSpoon/DashPlayer/commit/89f7240ada8bf2ce69efe86c2ded1af6c2ddbc32))
* **player:** 新增精听实时音频优化功能 ([f0f1e4a](https://github.com/solidSpoon/DashPlayer/commit/f0f1e4a8c3709f7249067c7d2edbeac5a90cb241))
* **player:** 新增精听实时音频优化功能 ([2a89fd1](https://github.com/solidSpoon/DashPlayer/commit/2a89fd11c9b666291deaef3bf267c8eb5a998d88))


### Bug Fixes

* **ai:** 优化本地模型资源占用与空闲释放并区分队列取消语义 ([7d7af7d](https://github.com/solidSpoon/DashPlayer/commit/7d7af7d7114ab7f2a440ccb8e2ff13635fbc4f3c))
* **download:** 进入下载页默认展示新建下载界面 ([723173f](https://github.com/solidSpoon/DashPlayer/commit/723173f35155b8bbfac787e6d64ae87ede04ce63))
* **dubbing:** 优化配音录音音频处理、混音淡入淡出与试听音量同步 ([9d753f4](https://github.com/solidSpoon/DashPlayer/commit/9d753f4dd65f8852c77b1c74ca8e3fa216e7bcf1))
* **dubbing:** 优化配音录音音频处理、混音淡入淡出与试听音量同步 ([1d6d398](https://github.com/solidSpoon/DashPlayer/commit/1d6d3984599c50a3cab8b1edf720edbb0cb9c9cf))
* **favourite:** 修复离开再返回收藏页继续播放问题并优化页面结构 ([97acef2](https://github.com/solidSpoon/DashPlayer/commit/97acef27f62c744fcd2dc11830ef8b91b67d6a91))
* **i18n:** 修正单句循环与单句重播的快捷键文案与提示错位 ([3d593f8](https://github.com/solidSpoon/DashPlayer/commit/3d593f8435c6b9df29efeb7b2b9190f8b4fbecf8))
* **log:** 重构日志脱敏、轮转预算与 IPC 摘要策略以提升信噪比 ([96e0c97](https://github.com/solidSpoon/DashPlayer/commit/96e0c97c9653f7b80ae3f3db15cfb45baac9dd39))
* **log:** 重构日志脱敏、轮转预算与 IPC 摘要策略以提升信噪比 ([27815d2](https://github.com/solidSpoon/DashPlayer/commit/27815d26568d5894d6c78bb30272f3dbcca6f4ed))
* **player:** 修复侧边字幕合并卡片视觉色差与重复当前句跳转问题 ([7624ccb](https://github.com/solidSpoon/DashPlayer/commit/7624ccbee2b9d2a3fe3e8ae3cb25b36bf45862f8))
* **player:** 修复侧边字幕合并卡片色差与边框缺口并移除句间分割线 ([9b6745a](https://github.com/solidSpoon/DashPlayer/commit/9b6745a0c5453307d140dacf1bb35443634f828d))
* **player:** 修复存在合并选区时重复当前句误跳回合并组的问题 ([f6a7d4b](https://github.com/solidSpoon/DashPlayer/commit/f6a7d4bf3063509a9e73f531d769c9a4b8755ed8))
* **player:** 修复拖动进度条后切句异常与进度条冻结问题 ([7e1618b](https://github.com/solidSpoon/DashPlayer/commit/7e1618b774bc2098723ae87329ba8a143adac82d))
* **player:** 修复拖动进度条后切句异常与进度条冻结问题 ([a994c4a](https://github.com/solidSpoon/DashPlayer/commit/a994c4a19c2c14d182406ff6cbac8eb93cb94bc7))
* **repair:** 源文件更新后不再优先使用过期的 HTML5 修复产物 ([b50a1aa](https://github.com/solidSpoon/DashPlayer/commit/b50a1aab85beeb26474ffdf5a4316931dd36304f))
* 修复 [#245](https://github.com/solidSpoon/DashPlayer/issues/245) 遗留问题并优化本地模型性能与调度策略 ([58f6f12](https://github.com/solidSpoon/DashPlayer/commit/58f6f12d985ae106f7892863b9e2c48af4c4c0d4))
* 修复收藏片段页切回继续播放与下载页默认新建界面 ([a11e122](https://github.com/solidSpoon/DashPlayer/commit/a11e12241a450f1cf1c5eec7cea538a79c3d24e1))

## [6.23.0](https://github.com/solidSpoon/DashPlayer/compare/v6.22.1...v6.23.0) (2026-11-29)


### Features

* replace legacy sentence chat with Pi learning workspace ([5093efe](https://github.com/solidSpoon/DashPlayer/commit/5093efe0c7ac2e13423f06a1bb6e5dbe4e97aa6b))
* replace legacy sentence chat with Pi learning workspace ([742af3c](https://github.com/solidSpoon/DashPlayer/commit/742af3c4d188fb72b63819e97590cdaf034f1219))

## [6.22.1](https://github.com/solidSpoon/DashPlayer/compare/v6.22.0...v6.22.1) (2026-11-28)


### Bug Fixes

* **player:** 改用视频帧回调驱动背景环境光，消除画面同步延迟 ([6680bdf](https://github.com/solidSpoon/DashPlayer/commit/6680bdf098e54596e292124811165bd932b82cb8))
* **player:** 改用视频帧回调驱动背景环境光，消除画面同步延迟 ([bdab371](https://github.com/solidSpoon/DashPlayer/commit/bdab37120886accae732345349bd22816a3345aa))

## [6.22.0](https://github.com/solidSpoon/DashPlayer/compare/v6.21.0...v6.22.0) (2026-11-28)


### Features

* redesign dubbing export page with two-column preview ([62f39c9](https://github.com/solidSpoon/DashPlayer/commit/62f39c9fef84cd14aaaf7c0a6c8f972a8fbbf0b0))
* redesign dubbing export page with two-column preview ([c6b96b2](https://github.com/solidSpoon/DashPlayer/commit/c6b96b2d71e162ef6d3f764e3e1575b679046533))

## [6.21.0](https://github.com/solidSpoon/DashPlayer/compare/v6.20.0...v6.21.0) (2026-11-28)


### Features

* **transcript:** 新增任务队列一键清空并升级为现代卡片流布局 ([1cb87c7](https://github.com/solidSpoon/DashPlayer/commit/1cb87c72575dd8abb2f16b5e83f8b4307b4b419e))
* **transcript:** 新增任务队列一键清空并升级为现代卡片流布局 ([88ed4e3](https://github.com/solidSpoon/DashPlayer/commit/88ed4e360e40187b7c5917642e086d96469b6962))


### Bug Fixes

* **player:** 改用节流尾调用执行切句跳转并微调长按节奏 ([5710fd2](https://github.com/solidSpoon/DashPlayer/commit/5710fd2074d11616749cba5420fe061057bd362b))
* **player:** 改用节流尾调用执行切句跳转并微调长按节奏 ([f1cd3ef](https://github.com/solidSpoon/DashPlayer/commit/f1cd3effd045fa4c59e177ec55a5d6b5bde4ead9))
* 修复无声片段与音频切片导致的字幕生成失败 ([469788d](https://github.com/solidSpoon/DashPlayer/commit/469788d06ea3f7c68c403346beaa4162febce8bb))
* 修复无声片段与音频切片导致的字幕生成失败 ([6bed87a](https://github.com/solidSpoon/DashPlayer/commit/6bed87a8fdc924811b822b3b32e960c7bc9769de))

## [6.20.0](https://github.com/solidSpoon/DashPlayer/compare/v6.19.1...v6.20.0) (2026-11-28)


### Features

* add pi-agent based video download workspace and runtime manager ([0428ee6](https://github.com/solidSpoon/DashPlayer/commit/0428ee65951343b7df30a2493e02fa9a8f2ee1b6))
* add pi-agent based video download workspace and runtime manager ([ef13938](https://github.com/solidSpoon/DashPlayer/commit/ef13938625d30b48ec269f5ac0261d6b25b4aa7f))
* **download:** 优化下载提示词、交互提问卡片与启动页快捷入口 ([ac81bf6](https://github.com/solidSpoon/DashPlayer/commit/ac81bf617404340b686447fd33662b968803a82f))
* **settings:** 为视频下载 Agent 新增独立云端模型配置 ([2484ed5](https://github.com/solidSpoon/DashPlayer/commit/2484ed5021b2953d6a70b20a4571adcc204793ff))


### Bug Fixes

* **app:** 修复 Windows 关闭应用时弹出倒计时终端窗口 ([ed07a0f](https://github.com/solidSpoon/DashPlayer/commit/ed07a0f6b64cd0e767303ebdbd14ecfe40353686))
* **app:** 修复 Windows 关闭应用时弹出倒计时终端窗口 ([79ea207](https://github.com/solidSpoon/DashPlayer/commit/79ea2071c87137d6d9a0a31a9ace072d4405a9eb))
* **download:** 修复首条用户气泡重复、长链接溢出与侧栏悬停抖动 ([d361795](https://github.com/solidSpoon/DashPlayer/commit/d3617951203db41bf5a079f1fab9687c1c84aba4))
* **download:** 补齐 Pi 子进程退出清理与 Windows 兼容 ([112ec47](https://github.com/solidSpoon/DashPlayer/commit/112ec474adc397eb1b7123a23a853bced2691ab8))
* navigate to /settings/resources when agent runtime is missing ([28904eb](https://github.com/solidSpoon/DashPlayer/commit/28904eb8e30133780f4a2cdc0b991a8111eb1f84))
* **player:** 优化 Windows 切句跳转卡顿与长按切句手感 ([63c4b71](https://github.com/solidSpoon/DashPlayer/commit/63c4b71f1153b5ce841ff6ea9591822bd05a9c4b))
* **player:** 优化 Windows 切句跳转卡顿与长按切句手感 ([0059795](https://github.com/solidSpoon/DashPlayer/commit/00597950e3a5d58f6342cfb67e1e74b4ff73e64d))
* replace fixed 60s download timeout with inactivity timeout and retries ([fd9a39b](https://github.com/solidSpoon/DashPlayer/commit/fd9a39baa9a6931847c18f3514727eb595121b0c))

## [6.19.1](https://github.com/solidSpoon/DashPlayer/compare/v6.19.0...v6.19.1) (2026-11-08)


### Bug Fixes

* 移除视频暂停时顶部操作按钮的入场位移动效 ([9f1dd2d](https://github.com/solidSpoon/DashPlayer/commit/9f1dd2d7db8ad6bed0a7eca3a3d3da1ef7de3236))

## [6.19.0](https://github.com/solidSpoon/DashPlayer/compare/v6.18.0...v6.19.0) (2026-11-08)


### Features

* 支持移动端首页切前台自动刷新与 iOS 原生手感下拉刷新 ([35f16b6](https://github.com/solidSpoon/DashPlayer/commit/35f16b6343a6eaf44b0e731ea2f029439d59098a))
* 支持移动端首页切前台自动刷新与 iOS 原生手感下拉刷新 ([f987130](https://github.com/solidSpoon/DashPlayer/commit/f987130b9e8e3affa41fa42dd8ebd99fa939047c))


### Bug Fixes

* 移除视频暂停时顶部操作按钮的入场位移动效 ([53c4206](https://github.com/solidSpoon/DashPlayer/commit/53c4206e1e76f472c16ad08e453f70257b054aca))
* 移除视频暂停时顶部操作按钮的入场位移动效 ([e1aad21](https://github.com/solidSpoon/DashPlayer/commit/e1aad216a5f3fb59aff3a5c404cf7cc644256684))
* 裁剪 better-sqlite3 13 的异架构预编译产物，修复 Linux RPM 打包失败 ([b15d2b9](https://github.com/solidSpoon/DashPlayer/commit/b15d2b93f455a9d048034fd8cf6f0b4642eb99ee))
* 裁剪 better-sqlite3 13 的异架构预编译产物，修复 Linux RPM 打包失败 ([0650461](https://github.com/solidSpoon/DashPlayer/commit/0650461f51d669f5ef654d3089ba7fc8597c0666))

## [6.18.0](https://github.com/solidSpoon/DashPlayer/compare/v6.17.0...v6.18.0) (2026-11-08)


### Features

* 重构移动端播放控制为 Dock 悬浮风格与详情页极简体验 ([92d53ca](https://github.com/solidSpoon/DashPlayer/commit/92d53caf00116ad2a8f6f9229b1ae3e53010bb20))
* 重构移动端播放控制为 Dock 悬浮风格与详情页极简体验 ([ce9fa0f](https://github.com/solidSpoon/DashPlayer/commit/ce9fa0f01fbe54eea1171fcf3e58c7d8c1ee19a7))


### Bug Fixes

* 消除 react-hooks 编译器规则的 59 个报错 ([952f2f2](https://github.com/solidSpoon/DashPlayer/commit/952f2f281a19b9e3da77006541734aed5f5989a1))
* 清掉 react-hooks 编译器规则的 59 个 lint 报错 ([b944adf](https://github.com/solidSpoon/DashPlayer/commit/b944adfd11900da893b74fbeb602d32083f53d4c))

## [6.17.0](https://github.com/solidSpoon/DashPlayer/compare/v6.16.0...v6.17.0) (2026-11-06)


### Features

* add a native iOS client for the mobile player ([0abbf0b](https://github.com/solidSpoon/DashPlayer/commit/0abbf0b61d967825aa05d297b090dd126f91ba1b))
* add a native iOS client for the mobile player ([92e7a19](https://github.com/solidSpoon/DashPlayer/commit/92e7a191d21ec9b79616d16983d81b19698165b7))


### Bug Fixes

* **app:** hard-exit when the quit sequence gets stuck ([83ef1c2](https://github.com/solidSpoon/DashPlayer/commit/83ef1c2e7801c43aec1d697f05ecf2b1de38e2ba))
* **app:** hard-exit when the quit sequence gets stuck ([da1dcd5](https://github.com/solidSpoon/DashPlayer/commit/da1dcd58974c1436e7b0f9b076356179d7a549a3))
* **mobile:** add a favicon and home screen icon to the phone page ([6ab5978](https://github.com/solidSpoon/DashPlayer/commit/6ab59784b48af64ca1088e4f5a26bdbf4f375f88))
* **mobile:** align the phone page with the iOS status bar ([1f0297f](https://github.com/solidSpoon/DashPlayer/commit/1f0297f2451bc9eb57f6f6fbffb68a315122873a))
* **mobile:** give the phone page a favicon and a home screen icon ([111d7bb](https://github.com/solidSpoon/DashPlayer/commit/111d7bb48123c4845edf45ae6f08554d83852e48))
* **mobile:** give the watch page just the 44px the iOS top band takes ([be8f552](https://github.com/solidSpoon/DashPlayer/commit/be8f5523f7e3721a2118d9194fc8286f6c4e77f8))
* **mobile:** keep the phone page chrome in its own layer on iOS ([14616a8](https://github.com/solidSpoon/DashPlayer/commit/14616a81909f08fd09e1b982e92910d10c4fb707))
* **mobile:** keep the phone page chrome in its own layer on iOS ([5756b7e](https://github.com/solidSpoon/DashPlayer/commit/5756b7e6229bb35bc12a202a53bbeb86f7e0fb8c))
* **mobile:** size the app shell from the layout viewport ([28941cd](https://github.com/solidSpoon/DashPlayer/commit/28941cdc8daf532eee5e66b25f9a66ef04d7ed8e))
* **mobile:** use a full-bleed home screen icon ([4f1afad](https://github.com/solidSpoon/DashPlayer/commit/4f1afada8dd5b50600505c92a4890e2d19fab8e7))
* **mobile:** use the default status bar style on the phone page ([eb7c1f0](https://github.com/solidSpoon/DashPlayer/commit/eb7c1f0c321bb0bc96826b5e51a495485d2157f4))

## [6.16.0](https://github.com/solidSpoon/DashPlayer/compare/v6.15.0...v6.16.0) (2026-10-28)


### Features

* add a pause menu and steadier subtitle following to the mobile player ([204a66f](https://github.com/solidSpoon/DashPlayer/commit/204a66fa9bf5568990fe8efe47533e2036a67008))
* mobile access and phone playback page ([955a82a](https://github.com/solidSpoon/DashPlayer/commit/955a82a3efcadd20a88092710faca73b269c0730))


### Bug Fixes

* seed the home entry before the mobile watch page mounts ([aa2e6f3](https://github.com/solidSpoon/DashPlayer/commit/aa2e6f31f609deb52cfd58f198aca4bd6c4d6f82))

## [6.15.0](https://github.com/solidSpoon/DashPlayer/compare/v6.14.0...v6.15.0) (2026-10-27)


### Features

* add mobile access and phone playback page ([1062061](https://github.com/solidSpoon/DashPlayer/commit/10620615710d0388fc574940d183ebe8c68a3fd9))
* add mobile access and phone playback page ([33ec2d1](https://github.com/solidSpoon/DashPlayer/commit/33ec2d1c321e79e970738fe7933d9bfa57560304))


### Bug Fixes

* keep a list entry behind direct mobile watch links ([0bec5be](https://github.com/solidSpoon/DashPlayer/commit/0bec5be1a516c9f3913081742aa0887e6586e122))
* use a less common default port for mobile access ([8796d62](https://github.com/solidSpoon/DashPlayer/commit/8796d620f3c708c53b41dfd03bf0906fdc5c94b0))

## [6.14.0](https://github.com/solidSpoon/DashPlayer/compare/v6.13.3...v6.14.0) (2026-10-23)


### Features

* **dev:** 让播放器页可被自动化驱动：dev 判定、滚动埋点与确定性入口 ([aae612f](https://github.com/solidSpoon/DashPlayer/commit/aae612fb33884157a6c129c16a977473c2f4b243))
* **player:** 侧栏译文可单独开关，不再牵连主字幕区 ([7816147](https://github.com/solidSpoon/DashPlayer/commit/78161477bfee0c5fcee1c5ffbdd7a8d71f4accca))
* **player:** 拖动贴片时控制条降为半透明幽灵，充当自己的位置替身 ([583355e](https://github.com/solidSpoon/DashPlayer/commit/583355eabede1b9ff488df5c1982d0bdbf922189))
* **player:** 拖动遮挡贴片时画出控制栏的实际位置 ([aba4c5a](https://github.com/solidSpoon/DashPlayer/commit/aba4c5a1a50821fc4aa5a94518a7386c90bc1cc3))
* **player:** 挡字幕贴片 + 侧栏译文独立开关 ([2527842](https://github.com/solidSpoon/DashPlayer/commit/25278427d941ed0f7f00def4ab4e59d85f543444))
* **player:** 控制条恢复「挡字幕」开关，并与遮挡贴片互相避让 ([0dc6a07](https://github.com/solidSpoon/DashPlayer/commit/0dc6a0719caaa2287f29965b9150ab46a0a25032))
* **player:** 新增挡字幕贴片，盖住画面内嵌的硬字幕 ([3918851](https://github.com/solidSpoon/DashPlayer/commit/39188517882b1af7d3d03cd26017e901586a8a9c))
* **player:** 遮挡贴片支持五种样式，可在播放控制里切换 ([a161862](https://github.com/solidSpoon/DashPlayer/commit/a1618625863f6cc3749433ec0f323caddcd9cad5))


### Bug Fixes

* **i18n:** 快捷键录制弹窗两行提示重复 ([74cc546](https://github.com/solidSpoon/DashPlayer/commit/74cc546c27187dc67cf2a2a27bbf6798bcc809a8))
* **i18n:** 播放页字幕区与生词片段页改用 i18n ([39fc985](https://github.com/solidSpoon/DashPlayer/commit/39fc9856359fb8ed0001880309f03aa714a23713))
* **i18n:** 文件浏览器、设置页与共享组件改用 i18n ([d8db0f8](https://github.com/solidSpoon/DashPlayer/commit/d8db0f8714081c7d77720173afb76eaf8fe4ee55))
* **i18n:** 英文字面统一为 Sidebar translation，与分组标题 Sidebar 对齐 ([848c21f](https://github.com/solidSpoon/DashPlayer/commit/848c21f69345dc2b14d65ce512c346dcf6f66424))
* **i18n:** 英文界面残留中文文案改为走 i18n，两份语言包同步补齐 ([41be82e](https://github.com/solidSpoon/DashPlayer/commit/41be82e02626cf756fbfded1d1af5dd26161ea46))
* **i18n:** 补上 store / bootstrap / ai-elements 里的界面文案 ([3a4aa1d](https://github.com/solidSpoon/DashPlayer/commit/3a4aa1d92d31566df20a7516ff18dcb31d7bb443))
* **player:** 两个分组行窄屏占满整行，不再被塞进半格网格 ([631d198](https://github.com/solidSpoon/DashPlayer/commit/631d198afffb6fd422648e1bd1b5fa0765178529))
* **player:** 位移补偿改为迭代收敛并让跟随短暂让位，窄窗控制条再省时间与内边距 ([6ed55bb](https://github.com/solidSpoon/DashPlayer/commit/6ed55bb9ebfba0089c8289c2a2f6108e40610986))
* **player:** 位移补偿改成事件驱动让位，避免把用户滚到的位置拽回去 ([1e2c63a](https://github.com/solidSpoon/DashPlayer/commit/1e2c63a59fdae23e8b1601935f2666b8acf82cb5))
* **player:** 侧栏译文切换改为「1/3 定位 + 一次确认」，并补短让位窗口 ([dfa451e](https://github.com/solidSpoon/DashPlayer/commit/dfa451edf0f9bef6e60f7df6b42383649571e0b3))
* **player:** 切换侧栏译文后不再丢失阅读位置 ([337dc3d](https://github.com/solidSpoon/DashPlayer/commit/337dc3d6ba87d19888cfa0bfc6113ded872ac17c))
* **player:** 切换侧栏译文后按位移补偿当前句，控制条窄窗收紧按钮间隙 ([bda8b95](https://github.com/solidSpoon/DashPlayer/commit/bda8b9519c8dbdbb9cecea3c8ac6c461f3d680d7))
* **player:** 删掉「侧栏」分组里的隐藏提示行，开关不再撑高面板 ([ae91ee1](https://github.com/solidSpoon/DashPlayer/commit/ae91ee152987e2635ec40b221677bea5fac0e96c))
* **player:** 回退迭代位移补偿，窄窗再收掉音量滑条 ([3007889](https://github.com/solidSpoon/DashPlayer/commit/3007889c5b0efda8a683abf983b08201473b5a01))
* **player:** 拖动遮挡贴片时不再每帧写 localStorage ([b74ca64](https://github.com/solidSpoon/DashPlayer/commit/b74ca64d4fcfcfe556e93e8ffb1492226dafcac4))
* **player:** 播客模式不显示挡字幕开关，侧栏译文关闭后不再跟译文库重渲染 ([118a239](https://github.com/solidSpoon/DashPlayer/commit/118a239c0c60c3d61fb10079980b53d4c9e2ba59))
* **player:** 浏览态期间也记下同步目标，堵住重排后把用户拉回当前句的缺口 ([9e26c24](https://github.com/solidSpoon/DashPlayer/commit/9e26c244a7157a0cce79fdfef0bc4a6b55065d9c))
* **player:** 窄窗下药丸换行不压字，切换侧栏译文后把当前句锚回视野 ([f97778f](https://github.com/solidSpoon/DashPlayer/commit/f97778f9e9a7fafcd6d1e0efe11da25421c10a30))
* **player:** 贴片挪出控制条地盘后，控制条回到原位 ([a60f396](https://github.com/solidSpoon/DashPlayer/commit/a60f396087b586847c136e6f926f0171b7302ba1))
* **player:** 遮挡贴片改为纯模糊 + 三层渐进失焦，去掉暗色与 mask 羽化 ([69fef78](https://github.com/solidSpoon/DashPlayer/commit/69fef78d832f2b7833dbbaaed88ba379a5bc1628))
* **player:** 遮挡贴片的运行状态不再写入 localStorage ([003bc26](https://github.com/solidSpoon/DashPlayer/commit/003bc26ca03ff8a2fdd0e11895dc0eed1faf7c34))
* **player:** 重排引发的同一下标回调不再触发跟随同步 ([cd724f9](https://github.com/solidSpoon/DashPlayer/commit/cd724f95255d04417f5ce7be5439185892d80ca1))


### Reverts

* **player:** 侧栏译文切换后不再做任何滚动调整 ([f02d53a](https://github.com/solidSpoon/DashPlayer/commit/f02d53ad04d6e701b9a373b227b63c14ea750aa4))

## [6.13.3](https://github.com/solidSpoon/DashPlayer/compare/v6.13.2...v6.13.3) (2026-10-11)


### Bug Fixes

* 转录完成先撤会话再上报 DONE，避免前端仍按增量会话重建字幕 ([14fbabf](https://github.com/solidSpoon/DashPlayer/commit/14fbabf1b720848ac00fbbe05b24a6a97a174054))
* 转录完成后强制重建字幕上下文，修掉配音入口不刷新 ([a6ad4cc](https://github.com/solidSpoon/DashPlayer/commit/a6ad4ccf7531b498faea10b8d9d1c25f5da721ff))
* 转录完成后强制重建字幕上下文，修掉配音入口不刷新 ([47a0f81](https://github.com/solidSpoon/DashPlayer/commit/47a0f818dc92ce6f1f8e604fa19c4a3b818a29af))

## [6.13.2](https://github.com/solidSpoon/DashPlayer/compare/v6.13.1...v6.13.2) (2026-10-11)


### Bug Fixes

* 增量字幕改走合并入口，不再打断逐句循环等播放期状态 ([3a5f1cc](https://github.com/solidSpoon/DashPlayer/commit/3a5f1cca781867299a5ac2c64e1190bf8bf38bcf))
* 增量字幕改走合并入口，不再打断逐句循环等播放期状态 ([e41caf8](https://github.com/solidSpoon/DashPlayer/commit/e41caf85198a52fd61a4eeb25d91e177eefc5999))

## [6.13.1](https://github.com/solidSpoon/DashPlayer/compare/v6.13.0...v6.13.1) (2026-10-11)


### Bug Fixes

* 配音交互文案对齐长按开录、短按试听的新口径 ([165b9b5](https://github.com/solidSpoon/DashPlayer/commit/165b9b51bbcee2955f9c873178141a0e8a8309a7))
* 配音按钮提示统一为"长按录音，短按试听"，不再按有无录音分支 ([507631f](https://github.com/solidSpoon/DashPlayer/commit/507631fb1a636a35df02f3a4552f8f3df01de31a))
* 配音空录音不再报错、交互文案对齐长按口径 ([3a7c78b](https://github.com/solidSpoon/DashPlayer/commit/3a7c78b58e07c090fe8e540226cf541e5f434150))
* 配音空录音返回 null 走中性提示，不再以错误弹窗吓用户 ([07892dd](https://github.com/solidSpoon/DashPlayer/commit/07892dd1e3a4b5e18e31aa5bc0d9b9c0577a1044))

## [6.13.0](https://github.com/solidSpoon/DashPlayer/compare/v6.12.6...v6.13.0) (2026-10-11)


### Features

* 启动页新增配音导出入口 ([0d91af3](https://github.com/solidSpoon/DashPlayer/commit/0d91af37a1b7b748120ca8042e63d5f6ad5af31f))
* 视频控制条统一二级弹窗并新增钉住与全局控制 ([4c81010](https://github.com/solidSpoon/DashPlayer/commit/4c81010c024629ca805797d93f1b1329d97ecf29))
* 自配音功能（Q 键录音、多遍管理、混音导出） ([a76277a](https://github.com/solidSpoon/DashPlayer/commit/a76277a88af487fdb3fad8a5f7a8bdef1e753ae3))
* 自配音功能（Q 键录音、多遍管理、混音导出） ([e19f31d](https://github.com/solidSpoon/DashPlayer/commit/e19f31db6cb9c4d6d42f8147c9b6d62cde2fbbb7))
* 自配音每句只留一份录音；卡片移到胶囊左侧并统一字幕区卡片样式 ([7861049](https://github.com/solidSpoon/DashPlayer/commit/7861049d2cac43d494a22469ed48a447abfdf781))
* 配音回放后回句首续播；悬停胶囊区临时单句循环 ([e544398](https://github.com/solidSpoon/DashPlayer/commit/e5443988fbfb30d84479b979d9b286d99bbfb310))
* 配音导出改为专门页面 ([e51ccf8](https://github.com/solidSpoon/DashPlayer/commit/e51ccf8e85aa1b06d2cc9ddad4cfddef022df904))
* 配音录音快捷键可配置并重写录音器为单实例监听 ([edd2940](https://github.com/solidSpoon/DashPlayer/commit/edd2940fd010bdb0ad65354bc6bb2651877c6234))
* 配音录音改为长按开录、短按试听，并用预备窗与占位卡片避开开流咔哒 ([4bd3fa9](https://github.com/solidSpoon/DashPlayer/commit/4bd3fa948e48c0181acb9f6aa806bd19aab16405))
* 配音录音留存原始 webm 并与成片成对清理 ([43833fb](https://github.com/solidSpoon/DashPlayer/commit/43833fb9e692cc2e4cb7084f2a30484a51b7d7cc))


### Bug Fixes

* mac 打包产物 ad-hoc 重签，无效签名会被 TCC 静默拒绝麦克风授权 ([14d2935](https://github.com/solidSpoon/DashPlayer/commit/14d2935f8c5ff7c5559300564411c37216f337cc))
* 全静音录音的空壳 wav 形态按空录音提示，不再误报无法探测时长 ([0e25640](https://github.com/solidSpoon/DashPlayer/commit/0e256409e40f878210d353cb3650dc3ee0e75c36))
* 录音前由主进程请求 macOS 麦克风授权，否则录出的是全静音音轨 ([9475a70](https://github.com/solidSpoon/DashPlayer/commit/9475a70c37251dd8726b1b11909174e1c6b0e201))
* 打包配置补 macOS 麦克风用途声明，安装包录音才能弹出授权框 ([aa55740](https://github.com/solidSpoon/DashPlayer/commit/aa557402df1d1c64e7141bc286026bb6d0248a1c))
* 配音录音快捷键加入渲染端设置键白名单，否则 Q 键永远读不到配置 ([f65983f](https://github.com/solidSpoon/DashPlayer/commit/f65983fb40b919b35492a2aa3bbff2b286aee10a))
* 配音录音静音裁剪阈值改为 -35dB，避免底噪与结束尖峰挡住修剪 ([0ede003](https://github.com/solidSpoon/DashPlayer/commit/0ede0039f2935af3b26f67bfeabcf1337c0dd4f2))
* 首页窗口在平铺窗口管理器下不再锁死尺寸 ([e9e1029](https://github.com/solidSpoon/DashPlayer/commit/e9e1029e64c8e702ea1dbddb4dea4b37c28cbd43))
* 首页窗口在平铺窗口管理器下不再锁死尺寸 ([f8dd658](https://github.com/solidSpoon/DashPlayer/commit/f8dd658e089fbe1ca4de418fe022a8205b7ccca1))

## [6.12.6](https://github.com/solidSpoon/DashPlayer/compare/v6.12.5...v6.12.6) (2026-09-18)


### Bug Fixes

* 增量字幕按下一块切点排除重叠区 ([6c96cf2](https://github.com/solidSpoon/DashPlayer/commit/6c96cf2bdedd8a7f3bc588cca943b2506d67d979))
* 本地识别断句改为动态规划全局寻优并采用真实词尾时间 ([7a28496](https://github.com/solidSpoon/DashPlayer/commit/7a28496db65cdf5cc44c9c8d260faac50216df05))
* 英文字幕断句改为动态规划全局寻优 ([7665ee1](https://github.com/solidSpoon/DashPlayer/commit/7665ee1ed561e1b211a1879fb5d743efe0b01c56))
* 转录子词时间轴带上真实结束时间 ([85c3c43](https://github.com/solidSpoon/DashPlayer/commit/85c3c437a5dd4059f29b3671746a1ac4c0527080))

## [6.12.5](https://github.com/solidSpoon/DashPlayer/compare/v6.12.4...v6.12.5) (2026-09-17)


### Miscellaneous Chores

* 发一版带上安装包美术改动 ([dafb5e1](https://github.com/solidSpoon/DashPlayer/commit/dafb5e13a829beebeb2ccf152c61a2a468837579))

## [6.12.4](https://github.com/solidSpoon/DashPlayer/compare/v6.12.3...v6.12.4) (2026-09-15)


### Bug Fixes

* 云端模型清单允许清空，且不再连带拒掉无关偏好的保存 ([84522b3](https://github.com/solidSpoon/DashPlayer/commit/84522b3ff33401f87da8d5d7c4510ea5453e40ef))
* 设置页收到新详情后把值写回输入框，并去掉详情查询的复用窗口 ([f727ed6](https://github.com/solidSpoon/DashPlayer/commit/f727ed657b177382997d24ebabf8a36e5df77424))
* 设置页的改动不再丢、不再回显旧值、失败不再静默 ([68def53](https://github.com/solidSpoon/DashPlayer/commit/68def53d846d8fe07bea244e04a481d590ceee65))

## [6.12.3](https://github.com/solidSpoon/DashPlayer/compare/v6.12.2...v6.12.3) (2026-09-13)


### Bug Fixes

* 轻量翻译随包 VC++ 运行库，修复干净 Windows 上 onnxruntime 加载失败 ([0f72339](https://github.com/solidSpoon/DashPlayer/commit/0f723395562cb642302fcd799bf04e760fbe7e58))
* 轻量翻译随包 VC++ 运行库，修复干净 Windows 上 onnxruntime 加载失败 ([60fdb0c](https://github.com/solidSpoon/DashPlayer/commit/60fdb0c67f99685ad786cf1c8d1bbdb5b9282357))

## [6.12.2](https://github.com/solidSpoon/DashPlayer/compare/v6.12.1...v6.12.2) (2026-09-13)


### Bug Fixes

* whisper 异常退出时翻译退出码并探测缺失的运行库 ([2c1a26b](https://github.com/solidSpoon/DashPlayer/commit/2c1a26b8bb8f0c6a74b612dd86bfc2d4e5767105))
* whisper 异常退出时翻译退出码并探测缺失的运行库 ([fdde32b](https://github.com/solidSpoon/DashPlayer/commit/fdde32b873ad8cc290ec4cf1be8af2f85a861701))
* Windows whisper 运行时零外部依赖（静态 CRT + 随包 DLL） ([0449d20](https://github.com/solidSpoon/DashPlayer/commit/0449d2020203b2bd954bdcac93a52298ff6b360a))
* Windows whisper 运行时零外部依赖（静态 CRT + 随包 vcomp140/vulkan-1） ([f5ef786](https://github.com/solidSpoon/DashPlayer/commit/f5ef7867148d6f089acfddef9e3e6688af08fe2f))
* 运行时配方标记并入 Vulkan loader 版本 ([4b75385](https://github.com/solidSpoon/DashPlayer/commit/4b753852280b5fd11bce90ef04e227dcb5b86bf1))

## [6.12.1](https://github.com/solidSpoon/DashPlayer/compare/v6.12.0...v6.12.1) (2026-09-12)


### Bug Fixes

* 打包解出 Windows 动态库，修复装机版启动即崩 ([b8dcdf2](https://github.com/solidSpoon/DashPlayer/commit/b8dcdf2f2dda66f636de1860053dda67b4071231))
* 打包解出 Windows 动态库，修复装机版启动即崩 ([89da8f2](https://github.com/solidSpoon/DashPlayer/commit/89da8f2a11c0e3cd20a2b161a89fcd9159f9d154))
* 轻量翻译引擎原生库改为按需加载，不再拖垮启动 ([d421dc1](https://github.com/solidSpoon/DashPlayer/commit/d421dc1cc6c29b9b5ed88ff26cce9c4c6eb7c919))

## [6.12.0](https://github.com/solidSpoon/DashPlayer/compare/v6.11.2...v6.12.0) (2026-09-12)


### Features

* 云端 AI 接入支持厂商预设与多种 API 格式 ([5d45565](https://github.com/solidSpoon/DashPlayer/commit/5d4556520d3edc1617c791d697b7d0e60d582241))
* 云端 AI 接入支持厂商预设与多种 API 格式 ([59a5bc2](https://github.com/solidSpoon/DashPlayer/commit/59a5bc24ecb764de20730183f177db9f99f31c4e))
* 云端接口地址改为完整 base URL 直存并迁移历史配置 ([87b72fd](https://github.com/solidSpoon/DashPlayer/commit/87b72fd0129b5e6c4aa7fb47668ee23ef70dfaa8))
* 修复名单持久化到数据库、按组展示、整批探测与强制修复 ([0ac29b0](https://github.com/solidSpoon/DashPlayer/commit/0ac29b07ca9e966e43df97b43d3f62fb9f188a70))
* 修复记录持久化到 dp_repair_task，修复页面改为读记录表 ([61ad921](https://github.com/solidSpoon/DashPlayer/commit/61ad921ca1a1cc1cb87a0f6ccf4521db4fc3e192))
* 修复页面接管从播放页发起的修复任务 ([b3b440a](https://github.com/solidSpoon/DashPlayer/commit/b3b440a5b9aebe5dc25b80997b336873d0b3c745))
* 厂商预设改为弹窗选择且只回填接口地址与 API 类型 ([5f89854](https://github.com/solidSpoon/DashPlayer/commit/5f89854e6fd51639e3a8aa9b092ed12ceae55e8f))
* 句型学习报错中文化并给出重配引导 ([37bdf5a](https://github.com/solidSpoon/DashPlayer/commit/37bdf5a92096ad42fdd69aa1f5f645783a5847a6))
* 字幕可疑检测与生成字幕引导提示 ([a22c938](https://github.com/solidSpoon/DashPlayer/commit/a22c938dad22cdb6adac7a7a27f0853650f02bd8))
* 字幕可疑检测与生成字幕引导提示 ([a9d1b4b](https://github.com/solidSpoon/DashPlayer/commit/a9d1b4bd3a3aa6c6cb9e458b569f0aac74ce0617))
* 字幕工具支持按前后行数读取并为搜索附带上下文 ([163d9d8](https://github.com/solidSpoon/DashPlayer/commit/163d9d8046ad1778acdaca928b85d257f2eedbb7))
* 字幕胶囊右端新增整句学习开关按钮 ([4a0ee3e](https://github.com/solidSpoon/DashPlayer/commit/4a0ee3e0e584e17e8398bf6ef159d2e209bc0010))
* 接口地址拆成基础地址与版本路径两个输入框 ([723cf91](https://github.com/solidSpoon/DashPlayer/commit/723cf91523404310684cea26b7891f2b2cb1dc2b))
* 整句学习入口按钮化与字幕工具读取方式重做 ([3039877](https://github.com/solidSpoon/DashPlayer/commit/3039877ca0f6ae99c3a153fd6904273e7b6f318c))
* 整句学习句带出中文译文，意群改用主舞台下划线标记 ([9c6c61b](https://github.com/solidSpoon/DashPlayer/commit/9c6c61b12b802d685e45809ca58c524f482d4999))
* 整句学习页重做，解析按需触发并接入本地词典选词 ([e458713](https://github.com/solidSpoon/DashPlayer/commit/e458713bdcae8efb59c536e0e0e01fc2916c0efe))
* 整句讲解不可用时置灰解析与对话入口 ([45e3299](https://github.com/solidSpoon/DashPlayer/commit/45e3299dc12e5d3954c5da1844035902d5ea8ebe))
* 新增「修复播放问题」一键修复流程，并校验修复产物确实可播 ([b261b08](https://github.com/solidSpoon/DashPlayer/commit/b261b080e424ca73089bde9c0a20a92a31945cd9))
* 新增「修复播放问题」一键修复流程，并校验修复产物确实可播 ([6979625](https://github.com/solidSpoon/DashPlayer/commit/697962562435e97ed784615603bb2f4ac3ce8277))
* 新增云端接口地址迁移，把老版本的 /v1 写入用户配置 ([2760870](https://github.com/solidSpoon/DashPlayer/commit/27608702513aff7a46bbf03754a9d48cdc0034ba))
* 新增播放能力学习缓存，跨平台白名单误判可自愈 ([a87625d](https://github.com/solidSpoon/DashPlayer/commit/a87625def031bbb505a5146f4ce2026475a44908))
* 本地字幕翻译改为源文锚定填槽解码 ([9635460](https://github.com/solidSpoon/DashPlayer/commit/9635460d3b0ec977448b3aa7b31b38ab746b30dd))
* 本地字幕翻译缓存键编入策略版本 ([a262ccf](https://github.com/solidSpoon/DashPlayer/commit/a262ccfc4d3a0c1e66ee14729f4331c636729a39))
* 第二地址框改为完整请求路径覆盖 ([011d04c](https://github.com/solidSpoon/DashPlayer/commit/011d04c3d7b756e0633bc22a1e9cb72baf671ab6))


### Bug Fixes

* 云端模型占用改为按引擎配置现算并实时反馈 ([36a3e94](https://github.com/solidSpoon/DashPlayer/commit/36a3e942a686c185be7b3652ed4b5414603c9527))
* 修复产物先写临时文件再改名，避免写在中途的产物被播放与探测选中 ([c6030ed](https://github.com/solidSpoon/DashPlayer/commit/c6030ed1307403836fc0efc3012769e67eeca971))
* 修复名单添加文件时放行全部媒体格式，不再只让选 mkv ([ff4fbab](https://github.com/solidSpoon/DashPlayer/commit/ff4fbab242ebea484dd3a9681f11d13a007869bb))
* 修复播放任务竞态并校验修复名单路径 ([2af11f7](https://github.com/solidSpoon/DashPlayer/commit/2af11f7ea6b4357f75b109c82576b4c84f407e40))
* 修复播放任务竞态并校验修复名单路径 ([35b98a0](https://github.com/solidSpoon/DashPlayer/commit/35b98a09a55761b22543ecb6209c4a3934363e89))
* 修复页面不再给纯音频文件请求缩略图 ([c96621e](https://github.com/solidSpoon/DashPlayer/commit/c96621e09608d2c4e6da385b86e53ae9b2ec3bcc))
* 停止生成后丢弃迟到的流片段，避免写入已关闭的流 ([552d44e](https://github.com/solidSpoon/DashPlayer/commit/552d44ecb656c17663994cf011bf54dff22373ca))
* 同一媒体的修复并发发起时合并为同一次任务 ([ee7e0bc](https://github.com/solidSpoon/DashPlayer/commit/ee7e0bc3488c7cc682e3b0e3d9a678d6067b96c6))
* 圆点标记不再让转录按钮图标回退默认尺寸 ([d7911dd](https://github.com/solidSpoon/DashPlayer/commit/d7911dd6afbdd0178efe47e7aeedd467826dc32f))
* 填槽译文槽排除控制字符并按源文推导槽上限 ([3213bc2](https://github.com/solidSpoon/DashPlayer/commit/3213bc2452f0d7e56cc5b55c0dc9a12c33108d4e))
* 字幕文件已被删除时按无字幕处理，不再弹错误提示 ([b8e81b9](https://github.com/solidSpoon/DashPlayer/commit/b8e81b95ce4346042e55dde6e0f70b57ab2a92ac))
* 小圆点改锚定按钮右上角，不再贴在图标上 ([532d485](https://github.com/solidSpoon/DashPlayer/commit/532d48520d8bbbb5b0306a77b238ff3238c31044))
* 已取消/失败等记录恢复强制修复入口，取消原因在详情行展示 ([0687df2](https://github.com/solidSpoon/DashPlayer/commit/0687df283d0f296cf18c2d517670c8eb4d7735e8))
* 已有排队或运行中转录任务时不再重复引导生成字幕 ([ab14799](https://github.com/solidSpoon/DashPlayer/commit/ab14799d805975536f58320397362d2e800d4c53))
* 播放验收不再把缺失的解码计数器当作零解码 ([aa14b14](https://github.com/solidSpoon/DashPlayer/commit/aa14b1458f9900dea669a10935f31c24240bd14e))
* 服务设置页开关与模型列表随表单变更即时刷新 ([ca109da](https://github.com/solidSpoon/DashPlayer/commit/ca109da8ac1cfba0583bba74ac5553139612ea73))
* 版本路径输入框改为独占一行 ([f1d324c](https://github.com/solidSpoon/DashPlayer/commit/f1d324cdf3f5748ca39256e89882e5a2fb2e4029))
* 迁移失败不再清空数据库，改为进入恢复模式交给用户决定 ([052be8d](https://github.com/solidSpoon/DashPlayer/commit/052be8dcf862596790b23dd063621d50e1c56399))
* 迁移失败不再清空数据库，改为进入恢复模式交给用户决定 ([a1ab16d](https://github.com/solidSpoon/DashPlayer/commit/a1ab16dca23b3e9f9f8b7b29949157c8ee67d138))
* 连通性测试为推理模型留出正文输出预算 ([2daa66f](https://github.com/solidSpoon/DashPlayer/commit/2daa66f2c48684500b602c71765339328184fc32))

## [6.11.2](https://github.com/solidSpoon/DashPlayer/compare/v6.11.1...v6.11.2) (2026-09-10)


### Bug Fixes

* 修复首次使用引导被启动门槛覆盖而永不展示 ([1d4e805](https://github.com/solidSpoon/DashPlayer/commit/1d4e805e2bd1686cbd0efca1dce5b67893fe208b))
* 修复首次使用引导被启动门槛覆盖而永不展示 ([88bc316](https://github.com/solidSpoon/DashPlayer/commit/88bc316886509baa719deecc437bb0bd9ff624f3))

## [6.11.1](https://github.com/solidSpoon/DashPlayer/compare/v6.11.0...v6.11.1) (2026-09-10)


### Bug Fixes

* 修复打包版启动崩溃（scoped 依赖丢失 + 原生动态库未解包）并按平台裁剪原生库 ([56d20a4](https://github.com/solidSpoon/DashPlayer/commit/56d20a4ba25aa8a8e450ed7005e3d8e6c9aaa820))
* 打包时解出原生动态库，修复 onnxruntime/sharp 加载失败 ([6365651](https://github.com/solidSpoon/DashPlayer/commit/6365651299b7affc897c6f3d7060fe99306a0133))
* 打包白名单放行 npm scope 目录，修复打包版 scoped 依赖丢失 ([598fba1](https://github.com/solidSpoon/DashPlayer/commit/598fba1a089e69ac6d9fe9f283a2020b12843231))

## [6.11.0](https://github.com/solidSpoon/DashPlayer/compare/v6.10.0...v6.11.0) (2026-09-10)


### Features

* Qwen3.5 本地大模型下载接入国内镜像 ([81eccff](https://github.com/solidSpoon/DashPlayer/commit/81eccff7a65697c587625b98c3bb65bb57aae010))
* whisper.cpp 无核显时静默回退 CPU 并记录 warn 日志 ([1d77d98](https://github.com/solidSpoon/DashPlayer/commit/1d77d981e6b2325d0f9c57b1096fa18769d344c5))
* whisper.cpp 运行时支持本地源码构建兜底 ([84165ce](https://github.com/solidSpoon/DashPlayer/commit/84165ce953ef8752aa0332b0d31f27822faa95aa))
* 云端或本地增强不可用时自动回退到基础资源 ([96d4d53](https://github.com/solidSpoon/DashPlayer/commit/96d4d533ca6121b3fd034346e4a7e2aca66147d6))
* 引导完成后按 GPU 优先切换识别引擎 ([67db347](https://github.com/solidSpoon/DashPlayer/commit/67db347eebd825b8c19f85649fad093a0e68fa7e))
* 引导页下载页补返回按钮，保存位置页重排 ([b93cb6f](https://github.com/solidSpoon/DashPlayer/commit/b93cb6f243ee13b60735494613f9d6b08ade77f5))
* 引导页完成页撒花改用 canvas-confetti ([3ffca06](https://github.com/solidSpoon/DashPlayer/commit/3ffca06218919f2d2d77b5f5827f14906cb7b6c9))
* 引导页恢复三屏：选择保存位置 → 下载运行环境 → 完成页 ([973cd2b](https://github.com/solidSpoon/DashPlayer/commit/973cd2b336432ae370392da53b7c0e6486185297))
* 引导页收敛为一屏全屏下载页，去掉步骤编号 ([8b56045](https://github.com/solidSpoon/DashPlayer/commit/8b56045de334198ccc21fbfcc6b696dbc138a466))
* 引导页改为先选方案、最后统一下载离线模型 ([e3501f0](https://github.com/solidSpoon/DashPlayer/commit/e3501f00a3aa2466e7d2b704b380c26985c618b2))
* 引导页档位建议纳入 GPU 加速探测 ([a3e740e](https://github.com/solidSpoon/DashPlayer/commit/a3e740ee3e0ab3f718fe88ec6e89e6676d141302))
* 引导页第二步补充「内置词典」条目，暗示查词开箱即用 ([6369c35](https://github.com/solidSpoon/DashPlayer/commit/6369c35cf608147ad54bccc6a59d9cb13b9226cd))
* 引导页简化为两步：选位置 + 下载一个离线资源包 ([b9b2f75](https://github.com/solidSpoon/DashPlayer/commit/b9b2f75e6c96b3754e20e6e4861a830b43688c50))
* 引导页翻译配置改为三档方案，并按电脑配置给出建议 ([a988cf6](https://github.com/solidSpoon/DashPlayer/commit/a988cf684eb139f399f53667ef5c7887bb7d2c59))
* 手动下载独立成一页，切换前先中断正在进行的下载 ([44f6a28](https://github.com/solidSpoon/DashPlayer/commit/44f6a2821d23615958dac21cb00efb4ba7eacae1))
* 整句讲解改为单下拉选择，词典文案点明内置词库规模 ([461614d](https://github.com/solidSpoon/DashPlayer/commit/461614d9d5921671fedab5ff91e71a46f5341a82))
* 新增「服务与资源（预览）」设置页，把本地资源合并成一个资源包 ([a1e83c0](https://github.com/solidSpoon/DashPlayer/commit/a1e83c0b9542527e14bd9a3880898831205eafb1))
* 新增首次使用引导，字幕翻译与查词可交叉配置本地或云端引擎 ([4cab6a0](https://github.com/solidSpoon/DashPlayer/commit/4cab6a00ce522852c0b44105203ea70591b22618))
* 本地增强与运行资源包补上资源体积 ([47fdd7c](https://github.com/solidSpoon/DashPlayer/commit/47fdd7c7561e6d151e0a99c24d73c1c7afc46d25))
* 本地增强显示具体模型名，当前使用总览同步带上 ([56fe775](https://github.com/solidSpoon/DashPlayer/commit/56fe77521507b0d0b8e9794d86f25f4875b2e98f))
* 本地增强补上本机硬件提示，说明它对内存与算力的要求 ([be4c762](https://github.com/solidSpoon/DashPlayer/commit/be4c76204518432844a450bada3de870c2f0a6a8))
* 本地字幕识别新增 whisper.cpp 核显引擎并可切换 ([d2424ab](https://github.com/solidSpoon/DashPlayer/commit/d2424ab86215e177090cb4725b7a6bbdb60b7e43))
* 本地字幕识别新增 whisper.cpp 核显引擎并可切换 ([558afbb](https://github.com/solidSpoon/DashPlayer/commit/558afbbebfd30292da1f2f41e156c9a36f2ca357))
* 本地快速翻译模型下载接入国内镜像 ([320eb7e](https://github.com/solidSpoon/DashPlayer/commit/320eb7e36b29391c35a59c2a28ee867022f6ed63))
* 本地轻量翻译模型（OPUS-MT）合入 main ([167f203](https://github.com/solidSpoon/DashPlayer/commit/167f203b0058439723b4bc5bc0dcf7f5880aaec9))
* 模型下载新增国内镜像与可达性探测回退 ([c788267](https://github.com/solidSpoon/DashPlayer/commit/c788267d0c907b327b93def50e870d4571e96c48))
* 模型下载源改用 ModelScope 优先，归档补充 SHA256 校验 ([178ee7b](https://github.com/solidSpoon/DashPlayer/commit/178ee7b13f5c93beebd9c37244a4a15a4ad74a14))
* 翻译风格固定展示实际生效的提示词，非自定义时只读 ([7bafa37](https://github.com/solidSpoon/DashPlayer/commit/7bafa37f74b88c065bf2d95294d44b8a5ca4a978))
* 老用户升级后自动沿用 sherpa-onnx CPU 识别引擎 ([08fd2f1](https://github.com/solidSpoon/DashPlayer/commit/08fd2f196475fc46737b037e3194d496513f8c08))
* 能力图标按当前配置点亮，悬停改用浮层提示 ([78c0d52](https://github.com/solidSpoon/DashPlayer/commit/78c0d52b1aa652fbfb49446fb90fcee9971d26ef))
* 设置页「本地快速翻译」补齐手动下载教程 ([ba479f7](https://github.com/solidSpoon/DashPlayer/commit/ba479f7f62f1bfbd17171205fa40b777caa081e2))
* 设置页新增「当前使用」总览，下拉按档位分组 ([dd1295e](https://github.com/solidSpoon/DashPlayer/commit/dd1295e063d2ceddaeebb4c0dcf31b4729f84854))
* 资源包手动下载教程改成三步式，增强模型与查词文案说清楚定位 ([9a5cd7d](https://github.com/solidSpoon/DashPlayer/commit/9a5cd7d44a6887f750b892bdf35976ac1ee2307c))
* 迁移失败进入启动恢复页，支持重试与重置 ([15c4526](https://github.com/solidSpoon/DashPlayer/commit/15c4526faf43e8ab1573d47dbf90afc06cc54da3))
* 重构「服务与模型」设置页，隐藏技术细节并支持按模型测试云端连通性 ([0546319](https://github.com/solidSpoon/DashPlayer/commit/054631955d01d1c6fcb07397fa117c8d975272a5))


### Bug Fixes

* parakeet-cli 单独空格 token 不再导致识别失败 ([2a94f28](https://github.com/solidSpoon/DashPlayer/commit/2a94f28f309a09e6235f2bd804eee30d1b641892))
* whisper.cpp 运行时按平台取资产扩展名，CI 缺资产时显式失败 ([869d2bb](https://github.com/solidSpoon/DashPlayer/commit/869d2bb2a22daabc1b6568caa0780e21da49f1a6))
* 修 whisper.cpp 运行时 Vulkan 目标的工具链（glslc 与 SPIRV-Headers） ([b5d92f5](https://github.com/solidSpoon/DashPlayer/commit/b5d92f59cef22b245074aa5fcf6e4e4967865469))
* 修 whisper.cpp 运行时 Vulkan 目标的工具链（glslc 与 SPIRV-Headers） ([33ba8d4](https://github.com/solidSpoon/DashPlayer/commit/33ba8d434bc5e377f9e7cf6e7b5b42b2059b5a58))
* 字幕翻译失败仅对失败批次回退到轻量模型 ([67d4d21](https://github.com/solidSpoon/DashPlayer/commit/67d4d2146019e8e5ecc104f0d4a713f5a892f409))
* 引导页下载进度与网速按 500ms 节流刷新，避免数字闪烁 ([f668a78](https://github.com/solidSpoon/DashPlayer/commit/f668a78d13f24f3bc828608988eed2670152408d))
* 引导页下载进度改为整体进度，不再每项从零重来 ([57d53d4](https://github.com/solidSpoon/DashPlayer/commit/57d53d403561f3bcbfe7581135363effab3581d5))
* 性能提示只留在本地增强，基础资源包不再提示 ([33f21e7](https://github.com/solidSpoon/DashPlayer/commit/33f21e782dc08dca7590cce904465c90d4123d1c))
* 手动下载教程里的归档文件名与上游保持一致，下载后无需改名 ([ffea3bf](https://github.com/solidSpoon/DashPlayer/commit/ffea3bffb86a52e69f792414a74a246b7a4d603f))
* 清除缓存只清已启用的引擎，全部关闭时不再显示该行 ([354306d](https://github.com/solidSpoon/DashPlayer/commit/354306d6d94127545f32be76bf660d3a929c08ef))
* 移除合并遗留的 SherpaOnnxCli 重复 DI 绑定 ([f7cacac](https://github.com/solidSpoon/DashPlayer/commit/f7cacac20f6d2f8d9ecb1d5abf518c02f1584de0))
* 补齐引导页校验/解压/安装阶段文案，顺手补上存储页两处缺的文案 ([676bd5b](https://github.com/solidSpoon/DashPlayer/commit/676bd5b1fdbde4a9ef8ee7f83659024546a373b2))
* 词典设置说明改回「内置优先、其它只补漏」的正确语义 ([414a027](https://github.com/solidSpoon/DashPlayer/commit/414a0278ae36aac3afc42adb4ebc6df5a8dc0ec9))

## [6.10.0](https://github.com/solidSpoon/DashPlayer/compare/v6.9.1...v6.10.0) (2026-09-07)


### Features

* **settings:** 重构本地模型卡片交互与文案 ([efbcf5e](https://github.com/solidSpoon/DashPlayer/commit/efbcf5e4850ac826b181422fcc6efe7b48b31f5e))
* 为 Linux 新增 AppImage 安装包 ([edf5544](https://github.com/solidSpoon/DashPlayer/commit/edf55444e299e181a6c75df31280cbaa6bf844b1))
* 为 Linux 新增 AppImage 安装包 ([957f2df](https://github.com/solidSpoon/DashPlayer/commit/957f2df4ae11608f628029a1e774e6abb9d3ec9d))
* 内置离线词典数据，未配置密钥也能查词 ([2fab004](https://github.com/solidSpoon/DashPlayer/commit/2fab00452f2d39add8d863891eced1347d6480a9))
* 内置离线词典数据，未配置密钥也能查词 ([cf7c916](https://github.com/solidSpoon/DashPlayer/commit/cf7c9164d65da74ec10e363dd9a11e108ed433f3))
* 本地引擎启用时后台预加载模型并常驻内存 ([63207ff](https://github.com/solidSpoon/DashPlayer/commit/63207ffda1c38e9f8b4506db282f8d4ecdc4c279))
* 本地模型字幕翻译与词典查询（仅 Mac） ([93efada](https://github.com/solidSpoon/DashPlayer/commit/93efadaef218bf3ac9c5ac4e3b4a6c2fbce1800f))
* 本地模型字幕翻译与词典查询（仅 Mac） ([d7d817c](https://github.com/solidSpoon/DashPlayer/commit/d7d817c52661e3e298359aa26bf6676c5b7c10a2))
* 本地模型测速改为稳态测试，不再冷加载 ([fd91d14](https://github.com/solidSpoon/DashPlayer/commit/fd91d14eb2efe43acc825f1f8074eb5c3bc67933))


### Bug Fixes

* **preload:** 补充 SimpleEvent 类型导入，修复存量 tsc 报错 ([a6c754a](https://github.com/solidSpoon/DashPlayer/commit/a6c754a4ade63c37902f90c9e304e63c8ea52d11))
* 修复 TagSelector autoFocus 与 SpeedSlider 可变声明两处 lint error ([4aefef7](https://github.com/solidSpoon/DashPlayer/commit/4aefef73701741b2b02ed08b8629f7d6142d1bf8))
* 统一自绘红绿灯到窗口右上角 ([e8e0f5f](https://github.com/solidSpoon/DashPlayer/commit/e8e0f5f597de957551553a9fbe3dd0bde5f47f79))
* 设置读取容错非法枚举值并显式引导用户重新选择 ([71b844f](https://github.com/solidSpoon/DashPlayer/commit/71b844fadd4152a11c20c0f649859610301d5129))

## [6.9.1](https://github.com/solidSpoon/DashPlayer/compare/v6.9.0...v6.9.1) (2026-09-05)


### Bug Fixes

* 播客模式点击生词发音时不再同时跳转到当前行开始 ([6f4c3ca](https://github.com/solidSpoon/DashPlayer/commit/6f4c3cae21b476c1d094ae06f29d1529ee3c9a53))
* 播客模式点击生词发音时不再同时跳转到当前行开始 ([321ec4b](https://github.com/solidSpoon/DashPlayer/commit/321ec4b4c8eb31b3680f7530844e9c4a5db9d049))
* 视频切分 AI 整理改走结构化输出，支持节流流式回显 ([e55f13f](https://github.com/solidSpoon/DashPlayer/commit/e55f13fac7235bbc208ae8c5eb58d9e9e0dafc1b))
* 视频切分 AI 整理改走结构化输出，支持节流流式回显 ([a43397d](https://github.com/solidSpoon/DashPlayer/commit/a43397dcf7faca5cfcf3e438527bfb2486bee0d4))

## [6.9.0](https://github.com/solidSpoon/DashPlayer/compare/v6.8.0...v6.9.0) (2026-09-05)


### Features

* **settings:** add skeleton loading and enhance storage usage UI ([6ad2880](https://github.com/solidSpoon/DashPlayer/commit/6ad2880f03808f705e51474458615e44ccfa6718))
* **settings:** optimize storage usage skeleton and visual UI ([a28834e](https://github.com/solidSpoon/DashPlayer/commit/a28834ef71d184edbeccacc93d1c2f46b03e7900))
* **settings:** 优化关于页面排版，重构新版本发现与更新日志展示体系 ([f3ea794](https://github.com/solidSpoon/DashPlayer/commit/f3ea7940c276a3caf71896ecdbb826139df92c6f))
* **settings:** 重构关于与更新页面并合并至设置中心 ([737ffb2](https://github.com/solidSpoon/DashPlayer/commit/737ffb2a8826315b7eb2df57fd38807a648f2b71))
* **settings:** 重构关于与更新页面并合并至设置中心 ([8a41f0b](https://github.com/solidSpoon/DashPlayer/commit/8a41f0b2cf0f2e49704b9e1025d87d75a9492d55))
* 词汇工坊支持删除学习片段 ([41cf49e](https://github.com/solidSpoon/DashPlayer/commit/41cf49ede83f906ee08c312a121f37052bee98e8))
* 词汇工坊支持删除学习片段 ([77c6626](https://github.com/solidSpoon/DashPlayer/commit/77c66266daaf7aefe85ee8957bff9a38999af9a1))


### Bug Fixes

* **settings:** 修正关于页面标题居中问题 ([e6ce30f](https://github.com/solidSpoon/DashPlayer/commit/e6ce30f06d54d3e713514192a5b972fad8c4708c))
* 删除片段后陈旧列表触发对已删文件的媒体探测 ([5e01520](https://github.com/solidSpoon/DashPlayer/commit/5e01520afca931da9cd19a6ef2d53331e40fe3b0))
* 锁定 tencentcloud-sdk-nodejs 到 4.0.829 ([d9905d8](https://github.com/solidSpoon/DashPlayer/commit/d9905d88c17be1d22c31febef2c6cd2652c8f249))

## [6.8.0](https://github.com/solidSpoon/DashPlayer/compare/v6.7.0...v6.8.0) (2026-09-05)


### Features

* **storage:** 设置页存储用量升级为分类环形图统计 ([11411f6](https://github.com/solidSpoon/DashPlayer/commit/11411f6efa8cb9e5ee6fb99cbfbcdcea14820acb))
* **storage:** 设置页存储用量升级为分类环形图统计 ([ae40f9e](https://github.com/solidSpoon/DashPlayer/commit/ae40f9e24d505ade6eb54fede13e68d9560b3c3c))
* 收藏片段页当前句接入单词级词典弹窗与生词高亮 ([825f531](https://github.com/solidSpoon/DashPlayer/commit/825f531988e268bf385a699b4ffd8c7c90d265b8))
* 收藏片段页当前句接入单词级词典弹窗与生词高亮 ([a3213e7](https://github.com/solidSpoon/DashPlayer/commit/a3213e702c207b6f8f6def8c04d4d3c67456f0f8))
* 收藏片段页当前句接入单词级词典弹窗与生词高亮 ([a3213e7](https://github.com/solidSpoon/DashPlayer/commit/a3213e702c207b6f8f6def8c04d4d3c67456f0f8))
* 词典弹窗星标支持取消收藏，点击切换生词表收录 ([405d317](https://github.com/solidSpoon/DashPlayer/commit/405d3173e5fcc4db46d5a8dc358df71c0b015853))
* 重置数据库增加二次确认弹窗 ([1fd6131](https://github.com/solidSpoon/DashPlayer/commit/1fd61310165dd733675eec86379440aa2722e74a))
* 重置数据库增加二次确认弹窗 ([41ddeeb](https://github.com/solidSpoon/DashPlayer/commit/41ddeeb472f7ad898e1937cbc64db987b5a285c6))


### Bug Fixes

* **ci:** Node 版本改为 22.x，满足 npm-run-all2 的引擎要求 ([a93d7d8](https://github.com/solidSpoon/DashPlayer/commit/a93d7d8d2f5a8680bc170d4ff6b2dca310642314))
* **ci:** 发版构建改为 workflow_call 链式调用 ([1cdf4cb](https://github.com/solidSpoon/DashPlayer/commit/1cdf4cb96f3d78e5f879b62a313491e59b6c4e3d))
* **ci:** 发版构建改为 workflow_call 链式调用 ([01101a7](https://github.com/solidSpoon/DashPlayer/commit/01101a7344dd7a9df7487f664d49177f27631f22))
* **ci:** 构建进程放宽 Node 堆上限，防 Vite 构建 OOM ([fa8af50](https://github.com/solidSpoon/DashPlayer/commit/fa8af50da3796f3c2dc4530ec97d5257c1f93a75))
* **ci:** 构建进程放宽 Node 堆上限至 4GB，防 Vite 构建 OOM ([9470aeb](https://github.com/solidSpoon/DashPlayer/commit/9470aeb255bc4abb198593db227602c056758c39))
* **ffmpeg:** 归一化 ffprobe 返回的字符串时长 ([93e591b](https://github.com/solidSpoon/DashPlayer/commit/93e591b77b08b1e4ecc0f0adb452c58df272c149))
* **models:** 必需条目按路径存在性检查，修复 Sherpa 已装模型被误报损坏 ([c074b51](https://github.com/solidSpoon/DashPlayer/commit/c074b5195a169e5618938acc8649b594b130e733))
* **storage:** 恢复抽象存储类的 [@injectable](https://github.com/injectable) 注解，修复容器解析崩溃 ([a92eb7a](https://github.com/solidSpoon/DashPlayer/commit/a92eb7a6145f9bd8618f2da64c2d6e0b5670bcb9))
* **update-check:** ETag 条件请求省限额，开发环境跳过检查，失败原因错误码化 ([2ce4b9b](https://github.com/solidSpoon/DashPlayer/commit/2ce4b9b0f76f8a3c5283b6f4f0d1410afc1b51c6))
* **update-check:** ETag 条件请求省限额，开发环境跳过检查，失败原因错误码化 ([fa053f9](https://github.com/solidSpoon/DashPlayer/commit/fa053f99c88f60404181174878efb6462ea3bd8c))
* 仓储层单词精确匹配替换未转义的 LIKE ([d33b7e6](https://github.com/solidSpoon/DashPlayer/commit/d33b7e6f1120bcb0802de90d650c595e6800f1c7))
* 修复 FFmpeg 转码兼容性问题并重构字幕提取选流 ([58329fe](https://github.com/solidSpoon/DashPlayer/commit/58329fe57e7bc85f67465987124ec8c2cab8d79c))
* 修复 FFmpeg 转码兼容性问题并重构字幕提取选流 ([29d8bbc](https://github.com/solidSpoon/DashPlayer/commit/29d8bbc804caac4aebde96cbd5b7b73e6c6ee69c))
* 导入词表统一小写归一，避免大小写变体撞唯一约束 ([47834e3](https://github.com/solidSpoon/DashPlayer/commit/47834e365c80803114a9da7ce7230f4cf0b73928))
* 收藏生词复用弹窗词典释义，不再强制二次调用词典 AI ([9672169](https://github.com/solidSpoon/DashPlayer/commit/967216942a626432a169d6bcbdbf15c78deccda9))
* 生词管理链路修复与优化（收藏释义复用、热路径 Set、裁切状态重检等） ([bc51bf4](https://github.com/solidSpoon/DashPlayer/commit/bc51bf4d9ca82fbbd050403afef563a30e3fb032))
* 结构化输出提示词补充 JSON 字样，修复收藏单词报错 ([a051d3f](https://github.com/solidSpoon/DashPlayer/commit/a051d3fc1b23a7f51e379e408bdaae26582de09b))
* 结构化输出提示词补充 JSON 字样，修复收藏单词报错 ([a664619](https://github.com/solidSpoon/DashPlayer/commit/a6646194ed2e2069c451ed3563cca4458856182a))
* 词汇工坊页面反馈优化：请求并行、toast 替换 alert、失败可见 ([7e08692](https://github.com/solidSpoon/DashPlayer/commit/7e08692a11123be5875a22136e093d6b20c7689a))
* 词表变化后自动重检当前视频的生词片段裁切状态 ([680714c](https://github.com/solidSpoon/DashPlayer/commit/680714cc71939f60deb13dca645de019e9a85ffd))
* 词表变化后重新拉起字幕生词分析，避免裁切状态卡在分析中 0% ([3d36b7c](https://github.com/solidSpoon/DashPlayer/commit/3d36b7cef9c12583caf78c99cc9d70cf85b6a687))


### Performance Improvements

* 生词表改用 Set 存储，消除字幕渲染热路径的数组全表扫描 ([939e782](https://github.com/solidSpoon/DashPlayer/commit/939e78258071548c640b337de1ca33e716898b6c))

## [6.7.0](https://github.com/solidSpoon/DashPlayer/compare/v6.6.0...v6.7.0) (2026-09-04)


### Features

* **log:** 转录任务补 done/cancelled/failed 收尾日志 ([1dec5de](https://github.com/solidSpoon/DashPlayer/commit/1dec5dec3926d54cd08ea129ad54ebff79ebebca))


### Bug Fixes

* **ci:** release-please 改用纯版本号 tag ([91ae929](https://github.com/solidSpoon/DashPlayer/commit/91ae9297460684076a4cdecdc6fbc3d6045291a8))
* **ci:** release-please 改用纯版本号 tag，匹配既有 v6.x.x 命名 ([5281eca](https://github.com/solidSpoon/DashPlayer/commit/5281eca803544638ed4940935f108bc6108a08a5))
* **log:** Error 序列化保留 statusCode 与 responseBody ([782d7f3](https://github.com/solidSpoon/DashPlayer/commit/782d7f313761e4be2d00aa37505cc1f208e3d04b))
* **log:** 周报问题修复——日志降噪、转录收尾、Error 证据与两处坏味道 ([b2f473c](https://github.com/solidSpoon/DashPlayer/commit/b2f473ce7086c46de1de4da8b292822f1f2b401f))
* **log:** 转录需求上报失败不再静默吞掉 ([3e6c744](https://github.com/solidSpoon/DashPlayer/commit/3e6c7444f9d6fad6e302335962ad5906357927f5))
* **log:** 降噪播放 ready 回调与字幕翻译回推链路日志 ([f035743](https://github.com/solidSpoon/DashPlayer/commit/f0357432ee9d67e59be2e3a559626d05f58e9fbe))
* 修复 issue 模板 frontmatter、日志路径指引，移除无效的 requiredHeaders ([3423d15](https://github.com/solidSpoon/DashPlayer/commit/3423d1543ec0060495baa65ee0b56c5f313e0fd1))
* 收藏片段直翻腾讯补 tencent 限流 ([c8a1864](https://github.com/solidSpoon/DashPlayer/commit/c8a18643499f0148d68aa7ff99b52045e2efeb2d))

## [Unreleased]

### Changed

- Refactored logging to remove tag-based filtering and APIs.
- Added `src/vite-env.d.ts` to fix `import.meta.env` TypeScript typing.
