import 'dotenv/config';
import 'reflect-metadata';
import type LocalMtService from '@/backend/services/LocalMtService';
import type LocalTtsService from '@/backend/services/LocalTtsService';
import type SubtitleTranslationService from '@/backend/services/subtitle-translation/SubtitleTranslationService';
import { app, BrowserWindow, dialog, Menu, type Session, Tray } from 'electron';
import squirrelStartup from 'electron-squirrel-startup';
import { spawn } from 'node:child_process';
import fs from 'fs';
import path from 'path';
import installExtension, { REACT_DEVELOPER_TOOLS } from 'electron-devtools-installer';
import registerHandler from '@/backend/dispatcher';
import { setConcurrencyLogger } from '@/backend/utils/concurrency';
import { seedDefaultVocabularyIfNeeded } from '@/backend/startup/seedDefaultVocabulary';
import { DpTaskServiceImpl } from '@/backend/services/DpTaskService';
import runStartupMigrations from '@/backend/startup/runStartupMigrations';
import { getMigrationFailure } from '@/backend/startup/migrationFailureState';
import { initProxyFeature } from '@/backend/startup/initProxy';
import container from '@/backend/ioc/inversify.config';
import TYPES from '@/backend/ioc/types';
import type { FavouriteClipsService } from '@/backend/services/FavouriteClipsService';
import type { VideoLearningService } from '@/backend/services/VideoLearningService';
import { getMainLogger } from '@/backend/infrastructure/logger';
import { initProcessWatchdog } from '@/backend/startup/initProcessWatchdog';
import { initLogMaintenance } from '@/backend/startup/initLogMaintenance';
import { RESET_DB_RESYNC_FLAG } from '@/common/constants/resetDb';
import db from '@/backend/infrastructure/db';
import { syncBuiltinDictionary } from '@/backend/infrastructure/translate/BuiltinDictionaryStoreImpl';
import { getRuntimeResourcePath, isDevelopmentMode } from '@/backend/utils/runtimeEnv';
import { storeGet } from '@/backend/infrastructure/settings/store';
import type { TranscriptionService } from '@/backend/services/transcription/TranscriptionService';
import type PlaybackRepairService from '@/backend/services/PlaybackRepairService';
import type MobileAccessService from '@/backend/services/MobileAccessService';
import type PiDownloadService from '@/backend/services/PiDownloadService';
import type PiLearningService from '@/backend/services/PiLearningService';

// 导入日志 IPC 监听
import '@/backend/controllers/ipc/renderer-log';

if (squirrelStartup) {
    app.quit();
}

const logger = getMainLogger('MainStartup');
const devtoolsLogger = getMainLogger('devtools');
const startupStartedAt = performance.now();
// 组合根运行期注入并发工具日志端口，保持通用工具不依赖基础设施。
setConcurrencyLogger(getMainLogger('concurrency'));
// 进程级崩溃不经过 JS 异常通道，监听必须在任何初始化工作之前挂上。
initProcessWatchdog();
// JS 层未捕获异常落盘与日志目录预算清理，紧随进程级监听。
initLogMaintenance();

/**
 * 记录主进程启动阶段耗时，统一使用进程启动后的相对毫秒数。
 * @param phase 已完成的启动阶段名称。
 */
const logStartupPhase = (phase: string): void => {
    logger.info('startup phase completed', {
        phase,
        durationMs: Math.round(performance.now() - startupStartedAt),
    });
};

const mainWindowRef = {
    current: null as BrowserWindow | null
};

/**
 * 判断本次启动是否由“重置数据库”触发。
 * @returns 命令行参数中是否包含重同步标记。
 */
const shouldResyncAfterResetDb = (): boolean => {
    return process.argv.includes(RESET_DB_RESYNC_FLAG);
};

/**
 * 在重置数据库后的首次启动执行本地文件回灌。
 *
 * 行为说明：
 * - 以本地收藏/学习片段目录为准，重建数据库索引。
 * - 任一同步失败仅记录日志，不阻断主窗口启动。
 */
const runResyncAfterResetDbIfNeeded = async (): Promise<void> => {
    if (!shouldResyncAfterResetDb()) {
        return;
    }

    try {
        const favouriteClipsService = container.get<FavouriteClipsService>(TYPES.FavouriteClips);
        const videoLearningService = container.get<VideoLearningService>(TYPES.VideoLearningService);

        await favouriteClipsService.syncFromOss();
        await videoLearningService.syncFromOss();

        logger.info('Resync after reset-db completed');
    } catch (error) {
        logger.error('Resync after reset-db failed', { error });
    }
};

const installReactDevToolsFromChromeProfile = async (targetSession: Session): Promise<boolean> => {
    const extensionId = REACT_DEVELOPER_TOOLS.id;
    const home = app.getPath('home');
    const candidates: string[] = [];

    if (process.platform === 'darwin') {
        candidates.push(
            path.join(home, 'Library/Application Support/Google/Chrome/Default/Extensions', extensionId)
        );
        candidates.push(
            path.join(home, 'Library/Application Support/Microsoft Edge/Default/Extensions', extensionId)
        );
    } else if (process.platform === 'win32') {
        const localAppData = process.env.LOCALAPPDATA;
        if (localAppData) {
            candidates.push(
                path.join(localAppData, 'Google/Chrome/User Data/Default/Extensions', extensionId)
            );
            candidates.push(
                path.join(localAppData, 'Microsoft/Edge/User Data/Default/Extensions', extensionId)
            );
        }
    } else {
        candidates.push(path.join(home, '.config/google-chrome/Default/Extensions', extensionId));
        candidates.push(path.join(home, '.config/microsoft-edge/Default/Extensions', extensionId));
    }

    for (const baseDir of candidates) {
        try {
            const entries = await fs.promises.readdir(baseDir, { withFileTypes: true });
            const versions = entries
                .filter((e) => e.isDirectory())
                .map((e) => e.name)
                .sort((a, b) => b.localeCompare(a, undefined, { numeric: true, sensitivity: 'base' }));

            const latest = versions[0];
            if (!latest) {
                continue;
            }

            const extensionDir = path.join(baseDir, latest);
            await targetSession.extensions.loadExtension(extensionDir, { allowFileAccess: true });
            devtoolsLogger.info('React DevTools loaded from Chrome profile', { extensionDir });
            return true;
        } catch {
            // ignore and try next candidate
        }
    }

    return false;
};

const installReactDevTools = async (targetSession: Session): Promise<void> => {
    try {
        await installExtension(REACT_DEVELOPER_TOOLS, { forceDownload: false, session: targetSession });
        devtoolsLogger.info('React DevTools installed via electron-devtools-installer');
        return;
    } catch (error) {
        devtoolsLogger.warn('Failed to install React DevTools via downloader', { error });
    }

    const loaded = await installReactDevToolsFromChromeProfile(targetSession);
    if (!loaded) {
        devtoolsLogger.warn('React DevTools not installed (no downloader access and no local Chrome/Edge extension found)');
    }
};

/**
 * 创建主窗口并加载渲染端入口。
 *
 * 行为说明：
 * - 开发模式加载 Vite dev server 并尝试安装 React DevTools；
 * - 生产模式直接加载打包后的 renderer 文件。
 */
const createWindow = () => {
    logger.info('main window created');
    // Create the browser window.
    const isMac = process.platform === 'darwin';
    const mainWindow = new BrowserWindow({
        width: 1200,
        height: 800,
        webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            webSecurity: false,
            allowRunningInsecureContent: true,
        },
        ...(isMac
            ? {
                frame: true,
                titleBarStyle: 'hiddenInset' as const,
            }
            : {
                frame: false,
            }),
    });
    mainWindowRef.current = mainWindow;
    mainWindow.webContents.once('dom-ready', () => {
        logger.info('renderer dom ready', {
            durationMs: Math.round(performance.now() - startupStartedAt),
        });
    });
    mainWindow.webContents.once('did-finish-load', () => {
        logger.info('renderer finished loading', {
            durationMs: Math.round(performance.now() - startupStartedAt),
        });
        // GPU 加速特性（含视频硬解）要等首次渲染后才稳定，因此环境快照记在这里而不是 app ready。
        logger.info('gpu feature status', {
            gpuFeatureStatus: app.getGPUFeatureStatus(),
        });
    });
    // and load the index.html of the app.
    if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
        void installReactDevTools(mainWindow.webContents.session).then(() => {
            const installed = mainWindow.webContents.session.extensions
                .getAllExtensions()
                .some((ext) => ext.id === REACT_DEVELOPER_TOOLS.id);
            devtoolsLogger.info('React DevTools extension present', { installed });
        });
        mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
        // Open the DevTools.
        mainWindow.webContents.openDevTools();
    } else {
        mainWindow.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`));
    }
};

/** 数据库迁移完成后同步预制词典，再开放业务查询并初始化窗口。 */
app.on('ready', async () => {
    try {
        await runStartupMigrations();
    } catch (error) {
        logger.error('startup migrations failed, entering recovery mode', { error });
    }
    if (getMigrationFailure() !== null) {
        // 恢复模式：迁移未完成，业务控制器与后台任务全部不启动（它们依赖数据库），
        // 只注册恢复路由并建窗，由前端 gate 页引导用户重试或重置。
        logger.warn('entering migration recovery mode');
        registerHandler(mainWindowRef, { recoveryMode: true });
        createWindow();
        return;
    }
    logStartupPhase('migrations');
    try {
        syncBuiltinDictionary(db, getRuntimeResourcePath('resources'));
    } catch (error) {
        dialog.showErrorBox('预制词典更新失败', error instanceof Error ? error.message : String(error));
    }
    await initProxyFeature();
    logStartupPhase('proxy');
    // 数据库迁移完成后再解析控制器，避免服务的 postConstruct 提前访问未建表数据库。
    registerHandler(mainWindowRef);
    logStartupPhase('controllers');
    await seedDefaultVocabularyIfNeeded();
    await DpTaskServiceImpl.cancelAll();
    await container
        .get<TranscriptionService>(TYPES.LocalTranscriptionService)
        .recoverInterruptedTasks();
    // 修复任务只存活在进程内，重启后遗留的「进行中」记录必须标成已中断。
    await container
        .get<PlaybackRepairService>(TYPES.PlaybackRepairService)
        .recoverInterruptedTasks();
    logStartupPhase('background recovery');
    await runResyncAfterResetDbIfNeeded();
    // 手机访问：设置里开启过就恢复监听；端口占用等失败只记日志并留给设置页提示。
    await container.get<MobileAccessService>(TYPES.MobileAccessService).startFromSettings();
    logStartupPhase('mobile access');
    // 生命周期标记：会话何时开始、以什么配置运行，便于回溯“有活动却无日志”的问题。
    logger.info('app ready', {
        version: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        runtimeVersions: {
            electron: process.versions.electron,
            chrome: process.versions.chrome,
            node: process.versions.node,
        },
        mode: isDevelopmentMode() ? 'development' : 'production',
        proxyMode: storeGet('proxy.mode'),
    });
    createWindow();
});

let mobileTray: Tray | null = null;

/** 移除后台入口，避免重新开窗或退出后残留托盘图标。 */
const removeMobileTray = (): void => {
    mobileTray?.destroy();
    mobileTray = null;
};

/** 从托盘重新创建已关闭的主窗口，退出期间忽略重复操作。 */
const reopenFromTray = (): void => {
    if (!mobileTray || shutdownPhase !== 'idle') {
        return;
    }
    removeMobileTray();
    createWindow();
};

/** 仅在手机服务正常运行且用户选择关窗驻留时创建托盘，返回是否继续驻留。 */
const enterMobileBackground = (): boolean => {
    if (process.platform !== 'win32' || shutdownPhase !== 'idle' || getMigrationFailure() !== null) {
        return false;
    }
    const detail = container.get<MobileAccessService>(TYPES.MobileAccessService).getDetail();
    if (!detail.enabled || !detail.running || !detail.keepRunningOnClose) {
        return false;
    }

    const language = storeGet('i18n.language');
    const chinese = language === 'zh-CN' || (language === 'system' && app.getLocale().startsWith('zh'));
    const icon = isDevelopmentMode()
        ? getRuntimeResourcePath('assets', 'icons', '32x32.png')
        : getRuntimeResourcePath('tray.png');
    try {
        mobileTray = new Tray(icon);
        mobileTray.setToolTip('DashPlayer');
        mobileTray.setContextMenu(Menu.buildFromTemplate([
            { label: chinese ? '重新打开' : 'Reopen', click: reopenFromTray },
            { label: chinese ? '退出' : 'Quit', click: () => app.quit() },
        ]));
        mobileTray.on('click', reopenFromTray);
    } catch (error) {
        removeMobileTray();
        dialog.showErrorBox('DashPlayer', error instanceof Error ? error.message : String(error));
        return false;
    }
    return true;
};

/** 最后一个窗口关闭后，仅在系统或托盘仍提供入口时保留后台服务。 */
app.on('window-all-closed', () => {
    logger.info('all windows closed', { platform: process.platform });
    if (process.platform !== 'darwin' && !enterMobileBackground()) {
        app.quit();
        return;
    }
    // 驻留期间释放桌面专用资源，保持手机服务监听。
    if (getMigrationFailure() === null) {
        try {
            container.get<SubtitleTranslationService>(TYPES.SubtitleTranslationService).releaseAllSessions();
            void container.get<LocalMtService>(TYPES.LocalMtService).unload().catch((error) => {
                logger.warn('local MT unload on window close failed', { error });
            });
            void container.get<LocalTtsService>(TYPES.LocalTtsService).unload().catch((error) => {
                logger.warn('local TTS unload on window close failed', { error });
            });
        } catch (error) {
            logger.warn('window-all-closed cleanup failed', { error });
        }
    }
});
/**
 * 优雅停机收尾等待上限（毫秒）。
 *
 * 超时说明某项后台服务自身挂起，不再继续拦住退出流程。
 */
const SHUTDOWN_GRACE_TIMEOUT_MS = 5_000;

/**
 * 进程外退出兜底超时（毫秒，仅 POSIX 使用）。
 *
 * 留出比优雅停机上限更宽裕的时间窗口，仅在 JS 环境销毁后的 C++ 清理期卡死时介入。
 */
const QUIT_FORCE_EXIT_TIMEOUT_MS = 8_000;

/** 退出流程所处阶段。 */
type ShutdownPhase = 'idle' | 'stopping' | 'ready';

let shutdownPhase: ShutdownPhase = 'idle';

/**
 * 部署 POSIX 进程外退出兜底：超时后如果本进程还活着，从外部直接 SIGKILL。
 *
 * 为什么需要进程外兜底（仅 POSIX）：卡死发生在 Electron 关掉 JS 环境之后的清理阶段，
 * 那时定时器不会再跑。实测 macOS 上一个卡在文件读上的线程池请求（等一个没人点的 TCC 授权弹窗）
 * 会让 app.quit()、app.exit(0) 甚至 process.exit(0) 全部退不掉，主线程停在
 * node::Environment::CleanupHandles 的 uv_run 里，只能从外部强杀；硬杀必须连直接子进程一起，
 * 否则被 SIGKILL 的 ffprobe 会被 launchd 收养继续卡住。
 *
 * 为什么 Windows 不起外部壳看门狗：
 * - Windows 不存在 macOS TCC 授权阻塞线程池的问题；
 * - Node.js 在 Windows 传 detached + shell 会带出 CREATE_NEW_CONSOLE，导致每次关闭应用都会弹出可见控制台窗口；
 * - 无控制台 stdin 下 timeout /t 会报错，搭配 & 会无条件立即触发 taskkill 误杀正在优雅停机的主进程；
 * - 且打包版禁用了 RunAsNode fuse，也无法静默复用主程序跑超时脚本。
 * 因此 Windows 侧由 before-quit 的收尾超时与 app.exit(0) 负责兜底。
 */
const armForceExitWatchdog = (): void => {
    if (process.platform === 'win32') {
        return;
    }
    const pid = process.pid;
    const seconds = Math.ceil(QUIT_FORCE_EXIT_TIMEOUT_MS / 1000);
    const command = `sleep ${seconds}; for child in $(pgrep -P ${pid}); do [ "$child" = "$$" ] || kill -9 "$child" 2>/dev/null; done; kill -9 ${pid} 2>/dev/null`;
    const watchdog = spawn(command, {
        shell: true,
        detached: true,
        stdio: 'ignore',
    });
    watchdog.on('error', (error) => {
        logger.warn('quit watchdog failed to start', { error });
    });
    watchdog.unref();
};

/**
 * 退出前释放本地翻译会话和手机访问监听，避免后台遗留进程、端口占用和长连接卡住退出。
 *
 * 这段收尾会把退出拦下来（preventDefault），所以这里必须保证最终还能退出：
 * - 收尾期间重复的退出请求（右键 Dock 退出、Cmd+Q 连按、系统注销）直接忽略，
 *   不再重复关闭同一批服务；只有本函数的 app.quit() 会把状态推到 ready 放行；
 * - 收尾阶段设置 JS 层超时（SHUTDOWN_GRACE_TIMEOUT_MS），超时时直接 app.exit(0) 强退；
 * - POSIX 下若随后进入 Electron/Node C++ 清理期仍卡死，由外部兜底进程硬杀（见 armForceExitWatchdog）。
 */
app.on('before-quit', (event) => {
    if (shutdownPhase === 'ready') {
        return;
    }
    event.preventDefault();
    if (shutdownPhase === 'stopping') {
        logger.info('app quit requested while shutting down');
        return;
    }
    shutdownPhase = 'stopping';
    removeMobileTray();
    logger.info('app before quit', {
        graceTimeoutMs: SHUTDOWN_GRACE_TIMEOUT_MS,
        ...(process.platform !== 'win32' ? { forceExitAfterMs: QUIT_FORCE_EXIT_TIMEOUT_MS } : {}),
    });
    armForceExitWatchdog();
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    try {
        const localMtShutdown = container.get<LocalMtService>(TYPES.LocalMtService).shutdown()
            .catch((error) => {
                logger.error('local MT shutdown failed', { error });
            });
        const localTtsShutdown = container.get<LocalTtsService>(TYPES.LocalTtsService).shutdown()
            .catch((error) => {
                logger.error('local TTS shutdown failed', { error });
            });
        const mobileAccessShutdown = container.get<MobileAccessService>(TYPES.MobileAccessService).shutdown()
            .catch((error) => {
                logger.error('mobile access shutdown failed', { error });
            });
        const piDownloadShutdown = container.get<PiDownloadService>(TYPES.PiDownloadService).shutdown()
            .catch((error) => {
                logger.error('pi download shutdown failed', { error });
            });
        const piLearningShutdown = container.get<PiLearningService>(TYPES.PiLearningService).shutdown()
            .catch((error) => {
                logger.error('pi learning shutdown failed', { error });
            });
        const videoLearningShutdown = container.get<VideoLearningService>(TYPES.VideoLearningService).shutdown()
            .catch((error) => {
                logger.error('video learning shutdown failed', { error });
            });
        const graceTimeout = new Promise<'timeout'>((resolve) => {
            graceTimer = setTimeout(() => resolve('timeout'), SHUTDOWN_GRACE_TIMEOUT_MS);
        });
        void Promise.race([
            Promise.allSettled([
                localMtShutdown,
                localTtsShutdown,
                mobileAccessShutdown,
                piDownloadShutdown,
                piLearningShutdown,
                videoLearningShutdown,
            ]).then(() => 'settled' as const),
            graceTimeout,
        ]).then((outcome) => {
            if (graceTimer) {
                clearTimeout(graceTimer);
                graceTimer = null;
            }
            shutdownPhase = 'ready';
            if (outcome === 'timeout') {
                logger.warn('graceful shutdown timed out, forcing exit', { timeoutMs: SHUTDOWN_GRACE_TIMEOUT_MS });
                app.exit(0);
                return;
            }
            app.quit();
        });
    } catch (error) {
        // 容器未初始化等同步异常也必须继续退出，否则应用会卡在“退不出”状态。
        if (graceTimer) {
            clearTimeout(graceTimer);
            graceTimer = null;
        }
        logger.error('service shutdown failed', { error });
        shutdownPhase = 'ready';
        app.quit();
    }
});
app.on('activate', () => {
    // On OS X it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
    }
});

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and import them here.
