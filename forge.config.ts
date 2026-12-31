import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { MakerWix } from '@electron-forge/maker-wix';
// Forge 官方没有 AppImage maker，使用社区维护的 ReForged 实现（覆盖 Arch/NixOS 等无 deb/rpm 的发行版）
import { MakerAppImage } from '@reforged/maker-appimage';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import MakerDMG from '@electron-forge/maker-dmg';
import packageJson from './package.json';
import path from 'node:path';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { MAIN_RUNTIME_EXTERNALS } from './vite.main.config';

const execFileAsync = promisify(execFile);

/**
 * 判断路径是否存在（fs/promises 没有 exists）。
 *
 * @param target 待检查的绝对路径。
 * @returns 路径存在时返回 true。
 */
const pathExists = async (target: string): Promise<boolean> => {
    try {
        await fs.access(target);
        return true;
    } catch {
        return false;
    }
};

/**
 * 打包时裁掉非目标平台/架构的原生库变体。
 *
 * 背景：onnxruntime-node 会把 darwin/linux/win32 × x64/arm64 六套预编译库
 * （约 208MB）一起装进 node_modules，其中 5/6 对当前产物毫无用处；这些异架构
 * ELF 还会让 Linux RPM 打包阶段的 brp-strip 报 "Unable to recognise the
 * format" 而整包失败。sharp 的平台包、better-sqlite3 的预编译目录同理。
 *
 * 裁剪路径与依赖包内的实际布局强耦合：依赖升级改变布局后，失效的路径只会静默
 * 跳过（pathExists 判空），异架构文件重新混进产物，直到 RPM 打包阶段才以看不懂的
 * strip 报错暴露（v6.18.0 Linux 产物缺失即此因）。因此升级这些依赖时要同步核对
 * 下面每条路径，宁可在此显式失败。
 *
 * @param buildPath 打包暂存目录（应用根目录）。
 * @param platform 目标平台（darwin/linux/win32/mas）。
 * @param arch 目标架构（x64/arm64/ia32）。
 */
const pruneForeignNativeVariants = async (buildPath: string, platform: string, arch: string): Promise<void> => {
    // mac App Store 构建的原生库目录名与 darwin 一致
    const nativePlatform = platform === 'mas' ? 'darwin' : platform;

    const drop = async (target: string): Promise<void> => {
        if (!await pathExists(target)) return;
        await fs.rm(target, { recursive: true, force: true });
        console.log(`[prune-native] 移除 ${path.relative(buildPath, target)}`);
    };

    // onnxruntime-node：bin/napi-v3/<platform>/<arch> 只保留目标组合
    const variantsRoot = path.join(buildPath, 'node_modules/onnxruntime-node/bin/napi-v3');
    if (await pathExists(variantsRoot)) {
        for (const variantPlatform of await fs.readdir(variantsRoot)) {
            const platformDir = path.join(variantsRoot, variantPlatform);
            if (variantPlatform !== nativePlatform) {
                await drop(platformDir);
                continue;
            }
            for (const variantArch of await fs.readdir(platformDir)) {
                if (variantArch !== arch) {
                    await drop(path.join(platformDir, variantArch));
                }
            }
        }
    }

    // sharp：@img/sharp-<platform>-<arch>、@img/sharp-libvips-<platform>-<arch>
    const imgRoot = path.join(buildPath, 'node_modules/@img');
    if (await pathExists(imgRoot)) {
        for (const pkg of await fs.readdir(imgRoot)) {
            if (!pkg.startsWith('sharp-') || pkg.includes(`-${nativePlatform}-${arch}`)) continue;
            await drop(path.join(imgRoot, pkg));
        }
    }

    // better-sqlite3：13 起改为 NAPI 预编译，全部平台/架构扁平平铺在 prebuilds/ 下
    // （prebuilds/<platform>-<arch>.node；12 及更早的 bin/<platform>-<arch>-<abi>/ 已不存在）。
    // 运行时 lib/binding.js 只按 process.platform/arch 取一个文件，其余组合既无用又是
    // RPM brp-strip 的失败源；linuxmusl-* 同理（glibc 发行版上永远不会被加载）。
    const sqlitePrebuildsRoot = path.join(buildPath, 'node_modules/better-sqlite3/prebuilds');
    const sqlitePrebuildKeep = `${nativePlatform}-${arch}.node`;
    if (!await pathExists(path.join(sqlitePrebuildsRoot, sqlitePrebuildKeep))) {
        // 布局再次变化时必须当场失败：静默跳过会重新发出含异架构原生库的包，
        // 且只在 Linux RPM 阶段以 strip 报错的形式间接暴露
        throw new Error(`better-sqlite3 缺少本平台预编译产物，prebuilds 布局可能已变化：${sqlitePrebuildsRoot}`);
    }
    for (const variant of await fs.readdir(sqlitePrebuildsRoot)) {
        if (variant === sqlitePrebuildKeep) continue;
        await drop(path.join(sqlitePrebuildsRoot, variant));
    }
};

/**
 * onnxruntime 原生绑定动态依赖的 VC++ 运行库清单（x64）。
 * 与 onnxruntime_binding.node / onnxruntime.dll 的导入表一一对应；升级 onnxruntime 时要重新核对。
 */
const ONNXRUNTIME_WINDOWS_VC_DLLS = ['msvcp140.dll', 'msvcp140_1.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'];

/**
 * 把 VC++ 运行库随包分发到 onnxruntime-node 的 win32 绑定目录。
 *
 * 背景：onnxruntime-node 分发的是微软预编译的 /MD 二进制（绑定与 onnxruntime.dll 的
 * 导入表依赖 MSVCP140(_1)/VCRUNTIME140(_1)），而干净 Windows（未装 VC++
 * Redistributable）的 System32 里没有这些 DLL，Node 以 dlopen 加载绑定时直接报
 * 「找不到指定的模块」(126)，轻量翻译整条链路不可用。Node 以
 * LOAD_WITH_ALTERED_SEARCH_PATH 加载 .node，依赖优先在绑定自身目录解析，所以把运行库
 * 副本放到绑定同目录（随 asar unpack 落到 app.asar.unpacked 内）即可自足。
 *
 * 来源取构建机 System32（与 download.mjs 的 vcomp140 同源、同 fail-closed 约定）：
 * vc_redist 安装的副本是 app-local 可再分发版本，缺件说明构建机没装 VC++
 * Redistributable，显式失败而不是发出一个在干净系统上不可用的包。该副本不随
 * Windows Update 更新：微软给 CRT 发安全更新时需要跟版重建安装包。
 *
 * @param buildPath 打包暂存目录（应用根目录）。
 * @param platform 目标平台（darwin/linux/win32/mas）。
 * @param arch 目标架构（x64/arm64/ia32）。
 */
const bundleVcRuntimeForOnnxruntime = async (buildPath: string, platform: string, arch: string): Promise<void> => {
    if (platform !== 'win32') return;
    if (arch !== 'x64') {
        throw new Error(`onnxruntime 的 VC++ 运行库随包只支持 win32/x64，当前目标架构为 ${arch}：需要补充该架构的运行库来源`);
    }
    const targetDir = path.join(buildPath, 'node_modules/onnxruntime-node/bin/napi-v3/win32/x64');
    if (!await pathExists(targetDir)) {
        throw new Error(`打包暂存目录里没有 onnxruntime 绑定目录：${targetDir}，检查 node_modules 白名单是否漏了 onnxruntime-node`);
    }
    for (const name of ONNXRUNTIME_WINDOWS_VC_DLLS) {
        const src = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name);
        if (!await pathExists(src)) {
            throw new Error(`找不到 ${src}：Windows 打包需要构建机安装 VC++ Redistributable（微软官方 vc_redist.x64.exe），轻量翻译依赖随包的这些运行库`);
        }
        const dest = path.join(targetDir, name);
        await fs.copyFile(src, dest);
        console.log(`[onnxruntime-crt] ${name} -> ${path.relative(buildPath, dest)}`);
    }
};

/**
 * 校验打包产物里随包运行库确实落到了绑定目录。
 *
 * asar unpack 规则或 node_modules 白名单一旦回归，运行库会被留在 asar 内或直接丢包
 * （实测的失败形态就是干净系统上 dlopen 报 126），在这里当场失败而不是等用户报错。
 *
 * @param packageResult postPackage 提供的打包结果（平台与产物目录）。
 */
const assertOnnxruntimeVcRuntimePacked = async (packageResult: { platform: string; outputPaths: string[] }): Promise<void> => {
    if (packageResult.platform !== 'win32') return;
    for (const outputPath of packageResult.outputPaths) {
        for (const name of ONNXRUNTIME_WINDOWS_VC_DLLS) {
            const dllPath = path.join(outputPath, 'resources/app.asar.unpacked/node_modules/onnxruntime-node/bin/napi-v3/win32/x64', name);
            if (!await pathExists(dllPath)) {
                throw new Error(`打包产物缺少随包运行库：${dllPath}，干净 Windows 上轻量翻译会加载失败`);
            }
        }
        console.log(`[onnxruntime-crt] 产物校验通过：${outputPath}`);
    }
};

/**
 * 把 mac 打包产物就地重签为有效的 ad-hoc 签名。
 *
 * 背景：未配置 osxSign 时，electron-packager 的产物保留 Electron 预编译二进制的
 * ad-hoc 签名（identifier=com.github.Electron），而打包阶段对 Info.plist 的改写
 * （应用名、extendInfo 用途声明）让这份签名失效（codesign --verify 报
 * invalid Info.plist）。macOS 对签名无效的应用直接拒绝麦克风等 TCC 授权：
 * 不弹授权框、系统设置里不出现条目、也不留拒绝记录，授权状态一律 denied。
 * ad-hoc 重签后系统才会正常弹授权框；identifier 会自动取 Info.plist 的 bundle id。
 *
 * @param packageResult postPackage 提供的打包结果（平台与产物目录；mac 的 .app 在目录内）。
 */
const adhocResignMacApp = async (packageResult: { platform: string; outputPaths: string[] }): Promise<void> => {
    if (packageResult.platform !== 'darwin') return;
    for (const outputPath of packageResult.outputPaths) {
        const appBundles = (await fs.readdir(outputPath)).filter((entry) => entry.endsWith('.app'));
        if (appBundles.length === 0) {
            throw new Error(`mac 产物目录里没有 .app：${outputPath}`);
        }
        for (const bundle of appBundles) {
            const appPath = path.join(outputPath, bundle);
            console.log(`[mac-sign] ad-hoc 重签 ${appPath}`);
            await execFileAsync('codesign', ['--force', '--deep', '--sign', '-', appPath]);
        }
    }
};

/**
 * 不需要打进桌面端生产包的传递依赖名集合。
 *
 * - `onnxruntime-web`：`@huggingface/transformers` 的 Node 入口（`transformers.node.*`）编译期已忽略它，
 *   排除该浏览器端子树可从安装包省去约 97MB 无用 WASM 与类型定义；
 * - `node-addon-api`：仅为 C++ 原生模块编译期头文件；
 * - `undici-types` / `type-fest`：纯 TypeScript 类型声明包。
 */
const IGNORED_RUNTIME_PACKAGES = new Set(['onnxruntime-web', 'node-addon-api', 'undici-types', 'type-fest']);

/**
 * 判断某个传递依赖在桌面端运行时打包阶段是否应跳过。
 *
 * @param packageName npm 包名。
 * @returns 属于编译期/纯类型/浏览器端占位包时返回 true。
 */
const shouldSkipRuntimePackage = (packageName: string): boolean =>
    IGNORED_RUNTIME_PACKAGES.has(packageName) || packageName.startsWith('@types/');

/**
 * 在当前包目录的嵌套 `node_modules` 或根 `node_modules` 中定位依赖目录。
 *
 * @param rootDir 仓库根目录。
 * @param packageName 目标依赖包名。
 * @param parentPkgDir 上游依赖所在目录（用于解析非扁平嵌套依赖）。
 * @returns 找到的依赖目录绝对路径；未安装时返回 null。
 */
const findInstalledPackageDir = (rootDir: string, packageName: string, parentPkgDir?: string): string | null => {
    const candidates = parentPkgDir
        ? [path.join(parentPkgDir, 'node_modules', packageName), path.join(rootDir, 'node_modules', packageName)]
        : [path.join(rootDir, 'node_modules', packageName)];
    for (const candidate of candidates) {
        if (fsSync.existsSync(path.join(candidate, 'package.json'))) {
            return candidate;
        }
    }
    return null;
};

/**
 * 从主进程 external 根清单自动推导需要随包分发的 `node_modules` 目录白名单。
 *
 * 相比手工维护传递依赖列表，按真实依赖图推导可以避免升级依赖后漏包或残留死条目。
 * 必选依赖缺失会直接抛错，可选依赖（如异平台原生包）缺失则安全跳过。
 *
 * @param rootDir 仓库根目录。
 * @param rootPackages 主进程 Vite 配置中的 external 根包名列表。
 * @returns 以 `/` 开头的 POSIX 相对路径数组，供 `packagerConfig.ignore` 放行。
 */
const resolveExternalNodeModulePrefixes = (rootDir: string, rootPackages: readonly string[]): string[] => {
    const visitedDirs = new Set<string>();
    const prefixes = new Set<string>();

    const visit = (packageName: string, options: { parentPkgDir?: string; optional: boolean }): void => {
        if (shouldSkipRuntimePackage(packageName)) return;

        const pkgDir = findInstalledPackageDir(rootDir, packageName, options.parentPkgDir);
        if (!pkgDir) {
            if (options.optional) return;
            throw new Error(`缺少主进程运行时依赖：${packageName}（来源：${options.parentPkgDir ?? 'root'}）`);
        }

        if (visitedDirs.has(pkgDir)) return;
        visitedDirs.add(pkgDir);

        const relativePrefix = `/${path.relative(rootDir, pkgDir).replaceAll('\\', '/')}`;
        prefixes.add(relativePrefix);

        const manifest = JSON.parse(fsSync.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')) as {
            dependencies?: Record<string, string>;
            optionalDependencies?: Record<string, string>;
        };
        for (const dep of Object.keys(manifest.dependencies ?? {})) {
            visit(dep, { parentPkgDir: pkgDir, optional: false });
        }
        for (const dep of Object.keys(manifest.optionalDependencies ?? {})) {
            visit(dep, { parentPkgDir: pkgDir, optional: true });
        }
    };

    for (const rootPkg of rootPackages) {
        visit(rootPkg, { optional: false });
    }

    return [...prefixes].sort();
};

const keptNodeModulePrefixes = resolveExternalNodeModulePrefixes(__dirname, MAIN_RUNTIME_EXTERNALS);

const config: ForgeConfig = {
    packagerConfig: {
        // `@electron-forge/plugin-vite` 默认只打入 `/.vite/**`，
        // DashPlayer 还需随包携带未打包的主进程运行时依赖（含原生模块），其余文件全部忽略以控制包体。
        ignore: (file: string) => {
            if (!file) return false;
            if (file.startsWith('/.vite')) return false;
            if (file === '/node_modules') return false;

            // ignore 返回 true 时 electron-packager 会连整棵子树一起跳过，
            // 所以除了白名单路径自身，还必须放行它的所有祖先目录：
            // 只写 `/node_modules/@huggingface/transformers` 而漏掉父目录
            // `/node_modules/@huggingface` 时，scoped 依赖会整体丢包
            // （打包版启动即 Cannot find module '@huggingface/transformers'）。
            for (const prefix of keptNodeModulePrefixes) {
                if (file === prefix
                    || file.startsWith(`${prefix}/`)
                    || prefix.startsWith(`${file}/`)) {
                    return false;
                }
            }

            return true;
        },
        asar: {
            // 原生库必须解到 app.asar.unpacked：dyld/ld.so 读不了 asar 内部，
            // 例如 onnxruntime 的 binding.node 会按 @rpath（自身目录）找
            // libonnxruntime.*，只解包 .node 会导致 dlopen 报 Library not loaded。
            // Windows 同理：onnxruntime_binding.node 的导入表直接依赖同目录的
            // onnxruntime.dll / DirectML.dll，DLL 留在 asar 内时 LoadLibrary
            // 报「找不到指定的模块」（126），装机后启动即崩。
            unpack: '**/*.{wasm,node,dylib,dll,so,so.*}',
        },
        icon: './assets/icons/icon',
        // macOS 10.15+ 的 TCC 隐私授权：应用 Info.plist 里声明了用途说明，系统才会在
        // 首次 getUserMedia 时弹出麦克风授权框；缺这一条时不弹框、请求直接被拒，
        // 打包版配音录音会报"麦克风权限被拒绝"（开发环境用的是 Electron 壳自身的授权，
        // 所以只在安装包里复现）。用途文案会原样显示在系统弹框里。
        extendInfo: {
            NSMicrophoneUsageDescription: 'DashPlayer 需要使用麦克风录制配音音频。',
        },
        extraResource: ['./drizzle', './lib', './resources'],
        afterCopyExtraResources: [
            /** 将托盘图标放入安装包的资源目录，供关窗后创建托盘使用。 */
            async ({ buildPath, platform }) => {
                if (platform === 'win32') {
                    await fs.copyFile('assets/icons/32x32.png', path.join(buildPath, 'resources', 'tray.png'));
                }
            },
            /** 仅清理打包暂存目录中旧构建遗留的推理程序，保留开发机原文件。 */
            async ({ buildPath, platform }) => {
                const resources = platform === 'darwin' ? path.join(packageJson.productName + '.app', 'Contents', 'Resources') : 'resources';
                await fs.rm(path.join(buildPath, resources, 'lib', 'llama'), { recursive: true, force: true });
                await fs.rm(path.join(buildPath, resources, 'lib', 'sherpa-onnx'), { recursive: true, force: true });
            },
        ],
        // Linux 命名统一为不带横杠的 dashplayer：此处 executableName、各 Linux maker 的
        // name/bin 与 package.json 的 desktopName 必须一致，桌面环境才能把窗口（Wayland
        // app_id / X11 WM_CLASS）匹配到安装包里的 dashplayer.desktop，否则 Dock 只显示通用占位图标。
        executableName: 'dashplayer',
        name: 'DashPlayer',
    },
    rebuildConfig: {},
    makers: [
        new MakerSquirrel({
            name: 'DashPlayer',
            // 引导程序解压后才启动安装进程，非静默安装再延迟 4 秒显示动画。
            // 透明安装窗口按素材原尺寸显示，调整导出尺寸会改变窗口大小。
            loadingGif: './assets/icons/install.gif',
            setupIcon: './assets/icons/icon.ico',
            iconUrl: 'https://raw.githubusercontent.com/solidSpoon/DashPlayer/main/assets/icons/icon.ico',
        }),
        // 安装窗口按 640 × 500 的背景图定位，高清屏幕使用双倍分辨率素材。
        // 两个图标的中心与背景箭头中心（320，194）在同一水平线上。
        new MakerDMG({
            icon: './assets/icons/icon.icns',
            format: 'ULFO',
            background: './assets/dmg/background.png',
            iconSize: 96,
            contents: (opts) => [
                { x: 160, y: 194, type: 'file', path: opts.appPath },
                { x: 480, y: 194, type: 'link', path: '/Applications' },
            ],
        }),
        new MakerRpm({
            options: {
                name: 'dashplayer',
                bin: 'dashplayer',
                productName: 'DashPlayer',
                icon: './assets/icons/icon.png',
            },
        }),
        new MakerDeb({
            options: {
                name: 'dashplayer',
                bin: 'dashplayer',
                productName: 'DashPlayer',
                icon: './assets/icons/icon.png',
            },
        }),
        // AppImage：单文件免安装格式，产物命名 DashPlayer-<version>-<arch>.AppImage。
        // bin 必须与 packagerConfig.executableName 一致，maker 会按它校验打包产物内的可执行文件。
        // icon 给出 hicolor 多尺寸集合，maker 自动把最大尺寸作为 .DirIcon 默认图标。
        new MakerAppImage({
            options: {
                name: 'dashplayer',
                bin: 'dashplayer',
                productName: 'DashPlayer',
                icon: {
                    '16x16': './assets/icons/16x16.png',
                    '24x24': './assets/icons/24x24.png',
                    '32x32': './assets/icons/32x32.png',
                    '48x48': './assets/icons/48x48.png',
                    '64x64': './assets/icons/64x64.png',
                    '128x128': './assets/icons/128x128.png',
                    '256x256': './assets/icons/256x256.png',
                },
                categories: ['AudioVideo', 'Video'],
            },
        }),
        new MakerWix({
            name: 'DashPlayer',
            description: 'A video player for English learning',
            manufacturer: 'solidSpoon',
            version: packageJson.version,
            icon: './assets/icons/icon.ico',
            exe: 'dashplayer.exe',
            // 固定 UpgradeCode，确保后续版本安装新 .msi 时原地覆盖升级，而不会在系统应用列表里重复安装
            upgradeCode: '8f3b2c4a-9e1d-4b7a-a6c5-2d8e4f1a7b39',
            ui: {
                chooseDirectory: true,
                // WiX 标准贴图尺寸：background 493×312（左侧品牌视觉 + 右侧纯白文本区），banner 493×58（右侧徽章）
                images: {
                    background: path.resolve(__dirname, 'assets/wix/background.bmp'),
                    banner: path.resolve(__dirname, 'assets/wix/banner.bmp'),
                },
            },
        }),
    ],
    plugins: [
        new VitePlugin({
            build: [
                { entry: 'src/main.ts', config: 'vite.main.config.ts' },
                { entry: 'src/preload.ts', config: 'vite.preload.config.ts' },
            ],
            renderer: [{ name: 'main_window', config: 'vite.renderer.config.ts' }],
        }),
        new FusesPlugin({
            version: FuseVersion.V1,
            [FuseV1Options.RunAsNode]: false,
            [FuseV1Options.EnableCookieEncryption]: true,
            [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
            [FuseV1Options.EnableNodeCliInspectArguments]: false,
            [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
            [FuseV1Options.OnlyLoadAppFromAsar]: true,
        }),
    ],
    publishers: [
        {
            name: '@electron-forge/publisher-github',
            config: {
                repository: { owner: 'solidSpoon', name: 'DashPlayer' },
            },
        },
    ],
    hooks: {
        // 在 asar 打包前：裁掉异平台/异架构原生库（同时避免 Linux RPM 的 brp-strip 失败），
        // 并把 VC++ 运行库随包放进 onnxruntime 的 Windows 绑定目录
        packageAfterCopy: async (_forgeConfig, buildPath, _electronVersion, platform, arch) => {
            await pruneForeignNativeVariants(buildPath, platform, arch);
            await bundleVcRuntimeForOnnxruntime(buildPath, platform, arch);
        },
        // asar 打包后校验随包运行库确实进了 app.asar.unpacked（unpack 规则/白名单回归时当场失败），
        // 并把 mac 产物重签为有效 ad-hoc 签名（否则 TCC 麦克风授权静默失败，见函数注释）
        postPackage: async (_forgeConfig, packageResult) => {
            await assertOnnxruntimeVcRuntimePacked(packageResult);
            await adhocResignMacApp(packageResult);
        },
        postMake: async (_forgeConfig, makeResults) => {
            const version = packageJson.version;
            for (const result of makeResults) {
                if (result.platform !== 'win32') continue;
                for (let i = 0; i < result.artifacts.length; i++) {
                    const oldPath = result.artifacts[i];
                    if (!oldPath.toLowerCase().endsWith('.msi')) continue;
                    const dir = path.dirname(oldPath);
                    const arch = result.arch; // 'x64' | 'ia32' | 'arm64'
                    const newPath = path.join(dir, `DashPlayer-${version}-${arch}.msi`);
                    if (oldPath !== newPath) {
                        await fs.rename(oldPath, newPath);
                        // 更新 artifacts，确保 Publisher 上传重命名后的文件
                        result.artifacts[i] = newPath;
                        console.log(`Renamed MSI: ${oldPath} -> ${newPath}`);
                    }
                }
            }
            return makeResults;
        },
    },
};

export default config;
