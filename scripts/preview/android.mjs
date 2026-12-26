import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

/** 仅复制设备配置启动全新模拟器，由模拟器回报动态分配的端口，避免选中已有设备。 */
async function boot(emulator, temp, cleanup) {
    const devices = execFileSync(emulator, ['-list-avds'], { encoding: 'utf8' }).trim().split(/\r?\n/);
    const name = process.env.PREVIEW_AVD || devices[0];
    if (!name || !devices.includes(name)) throw new Error('请先在安卓开发工具中创建模拟器，或指定 PREVIEW_AVD');
    const avdHome = process.env.ANDROID_AVD_HOME || join(process.env.ANDROID_USER_HOME || join(homedir(), '.android'), 'avd');
    const ini = readFileSync(join(avdHome, name + '.ini'), 'utf8');
    const source = ini.match(/^path=(.+)$/m)?.[1];
    if (!source) throw new Error('找不到模拟器配置目录');
    const dir = join(temp, 'Preview.avd');
    mkdirSync(dir);
    writeFileSync(join(temp, 'Preview.ini'), 'avd.ini.encoding=UTF-8\npath=' + dir + '\n');
    const config = readFileSync(join(source, 'config.ini'), 'utf8')
        .replace(/^AvdId=.*$/m, 'AvdId=Preview').replace(/^sdcard.path=.*$/m, '');
    writeFileSync(join(dir, 'config.ini'), config);
    const listener = createServer();
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    try {
        const port = listener.address().port;
        const child = spawn(emulator, ['-avd', 'Preview', '-no-snapshot', '-no-audio', '-no-boot-anim',
            '-report-console', 'tcp:' + port,
            ...(process.env.PREVIEW_WINDOW ? [] : ['-no-window'])], { env: { ...process.env, ANDROID_AVD_HOME: temp }, stdio: ['ignore', 'ignore', 'inherit'] });
        cleanup.push(async () => {
            if (child.exitCode !== null || child.signalCode) return;
            const done = once(child, 'exit');
            child.kill();
            await done;
        });
        const signal = AbortSignal.timeout(30000);
        const [socket] = await Promise.race([
            once(listener, 'connection', { signal }),
            once(child, 'exit').then(() => { throw new Error('模拟器启动失败'); }),
        ]);
        const [data] = await once(socket, 'data', { signal });
        socket.destroy();
        if (!/^\d+$/.test(String(data))) throw new Error('模拟器端口无效');
        return 'emulator-' + data;
    } finally {
        listener.close();
    }
}

/** 在独立设备上安装调试包，通过端口反向映射接入本机预览服务。 */
export async function android({ server, cleanup, output, temp, route }) {
    const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(homedir(), 'Library/Android/sdk');
    execFileSync('./gradlew', [':app:assembleDebug', '--quiet'], { cwd: 'android', stdio: 'inherit' });
    const serial = await boot(join(sdk, 'emulator/emulator'), temp, cleanup);
    /** 所有设备操作只发给本次启动的模拟器，截图保留原始字节。 */
    const adb = (...args) => execFileSync(join(sdk, 'platform-tools/adb'), ['-s', serial, ...args.map(String)],
        { timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
    /** 仅对文本命令解码输出。 */
    const shell = (...args) => adb('shell', ...args).toString().trim();
    console.log('正在启动', serial);
    adb('wait-for-device');
    const deadline = Date.now() + 120000;
    while (shell('getprop', 'sys.boot_completed') !== '1') {
        if (Date.now() > deadline) throw new Error('模拟器启动超时');
        await delay(1000);
    }
    console.log('正在安装调试包');
    adb('install', '-r', 'android/app/build/outputs/apk/debug/app-debug.apk');
    adb('reverse', 'tcp:27182', 'tcp:' + new URL(server.url).port);
    const pkg = 'com.dashplayer.mobile';
    /** 保留模拟器里的应用数据，重新走原生连接流程。 */
    const restart = () => shell('am', 'start', '-S', '-W', '-n', pkg + '/.MainActivity');
    /** 使用设备截图中的物理像素坐标点击。 */
    const tap = (x, y) => shell('input', 'tap', Number(x), Number(y));
    /** 返回当前屏幕的控件树，包含可操作区域的边界。 */
    const tree = () => {
        shell('uiautomator', 'dump', '/data/local/tmp/view.xml');
        return shell('cat', '/data/local/tmp/view.xml');
    };
    /** 通过原生输入框配置预览地址，首次配置页也可以手动操作。 */
    function connect() {
        const input = tree().match(/<node [^>]*class="android.widget.EditText"[^>]*focusable="true"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
        if (!input) throw new Error('请先打开地址编辑页');
        tap((+input[1] + +input[3]) / 2, (+input[2] + +input[4]) / 2);
        if (!input[0].includes('text=""') && !input[0].includes('192.168.1.10:27182')) throw new Error('输入框有内容，请先清空');
        shell('input', 'text', '127.0.0.1:27182');
        shell('input', 'keyevent', 66);
    }
    /** 下一次加载网页时进入指定路径，保留原生层的加载与错误状态。 */
    const go = path => { server.setRoute(path); return restart(); };
    if (route === '/setup') { server.setRoute('/'); restart(); }
    else { go(route); connect(); }
    /** 录制指定秒数，后台录制期间仍可在同一终端操作页面。 */
    function record(seconds = 10) {
        if (!Number.isInteger(seconds) || seconds < 1 || seconds > 120) throw new Error('录屏秒数应在 1 到 120 之间');
        const file = Date.now() + '.mp4';
        const remote = '/sdcard/' + file;
        const path = join(output, file);
        const child = spawn(join(sdk, 'platform-tools/adb'), ['-s', serial, 'shell', 'screenrecord',
            '--time-limit', String(seconds), remote], { stdio: ['ignore', 'ignore', 'inherit'] });
        child.once('exit', code => {
            if (code !== 0) return console.error('录屏中断', code);
            try { adb('pull', remote, path); console.log('已保存', path); }
            catch (error) { console.error(error); }
        });
        return path;
    }
    return {
        go, restart, connect, tree, tap, record, scene: server.scene,
        back: () => shell('input', 'keyevent', 4),
        swipe: (...points) => shell('input', 'swipe', ...points.map(Number)),
        rotate: landscape => shell('wm', 'user-rotation', 'lock', landscape ? 1 : 0),
        shot: () => {
            const path = join(output, Date.now() + '.png');
            writeFileSync(path, adb('exec-out', 'screencap', '-p'));
            return path;
        },
    };
}
