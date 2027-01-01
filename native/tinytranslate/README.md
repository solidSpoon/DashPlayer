# 内置字幕英译中

桌面开发和打包需要 Git、稳定版 Rust 工具链和系统链接器。Windows 使用 Visual Studio 的 C++ 构建工具。用户安装播放器后无需安装这些工具。

在仓库根目录执行 `yarn run download`，或运行 `node scripts/build-tinytranslate.mjs` 单独构建翻译程序。首次构建会从 [TinyTranslate](https://github.com/dkaraush/tinytranslate) 的固定提交获取源码、许可和五个英译中模型文件，后续复用本地构建缓存。升级上游时修改脚本中的提交号，核对依赖锁文件和许可。

构建脚本将模型嵌入当前平台的程序，连同上游许可放入 `lib/tinytranslate`。启动完成后程序输出 `ready`，随后每行读入一个字符串数组并按原顺序输出译文数组，使用 JSON 编码。关闭输入流即可退出。
