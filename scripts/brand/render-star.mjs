import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';

const destination = fileURLToPath(new URL('../../assets/brand/star/', import.meta.url));
const backgroundsOnly = process.argv.includes('--backgrounds-only');
const installOnly = process.argv.includes('--install-only');
const studyOnly = process.argv.includes('--study-only');
const connectionOnly = process.argv.includes('--connection-only');
const onboardingOnly = process.argv.includes('--onboarding-only');
if ([backgroundsOnly, installOnly, studyOnly, connectionOnly, onboardingOnly].filter(Boolean).length > 1) throw new Error('请只选择一组要导出的素材');
const bundle = await build({
    entryPoints: [fileURLToPath(new URL(backgroundsOnly ? './installers.mjs' : './connection.mjs', import.meta.url))],
    bundle: true,
    loader: { '.svg': 'text' },
    write: false,
    platform: 'browser',
});
const temp = mkdtempSync(join(tmpdir(), 'dash-star-'));
let browser;
try {
    browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
    const page = await browser.newPage();
    await page.evaluate(bundle.outputFiles[0].text);
    const studyModes = ['hello', 'read', 'think'];
    const connectionModes = ['welcome', 'rest', 'waiting', 'error', 'success'];
    /** 按动作名、帧数和像素高度导出透明素材。连接页使用固定宽高比。安装和初始化动画按整周期采样，避免重复末帧。 */
    async function render(mode, count, size = 160) {
        const frames = [];
        for (let i = 0; i < count; i++) {
            const progress = count === 1 ? 0 : i / (mode === 'install' || mode === 'onboarding' ? count : count - 1);
            const data = await page.evaluate(
                ({ mode, progress, size, connection }) => connection
                    ? window.renderConnection(mode, progress) : window.renderStar(mode, progress, size),
                { mode, progress, size, connection: connectionModes.includes(mode) },
            );
            const file = join(temp, mode + '-' + i + '.png');
            writeFileSync(file, Buffer.from(data, 'base64'));
            frames.push(file);
        }
        if (count === 1) return frames[0];
        if (mode === 'install') {
            const gif = join(temp, 'install.gif');
            execFileSync('ffmpeg', [
                '-v', 'error', '-framerate', '25', '-i', join(temp, 'install-%d.png'),
                '-filter_complex', 'split[a][b];[a]palettegen=reserve_transparent=1[p];[b][p]paletteuse=dither=bayer:bayer_scale=5',
                '-loop', '0', gif,
            ]);
            return gif;
        }
        const output = join(temp, mode + '.webp');
        // 侧栏和学习页用八列四行的静态帧图，由页面控制重播，避免浏览器复用已播完的动图。
        if (mode === 'duet' || mode === 'dock' || mode === 'gaze' || studyModes.includes(mode) || connectionModes.includes(mode)) {
            execFileSync('ffmpeg', [
                '-v', 'error', '-i', join(temp, mode + '-%d.png'), '-vf', 'tile=8x4',
                '-frames:v', '1', join(temp, mode + '-sheet.png'),
            ]);
            execFileSync('cwebp', ['-lossless', join(temp, mode + '-sheet.png'), '-o', output]);
            return output;
        }
        if (mode === 'onboarding') {
            execFileSync('img2webp', ['-loop', '0', '-lossless', '-d', '60', ...frames, '-o', output]);
            return output;
        }
        const blink = mode === 'blink';
        const inputs = frames.flatMap((file, index) => ['-d', blink && index === 0 ? '5500' : '40', file]);
        execFileSync('img2webp', ['-loop', blink ? '0' : '1', '-lossless', ...inputs, '-o', output]);
        return output;
    }
    if (backgroundsOnly) {
        const assets = new URL('../../assets/', import.meta.url);
        const icon = readFileSync(new URL('icons/icon.png', assets)).toString('base64');
        const images = await page.evaluate((url) => window.renderInstallers(url), 'data:image/png;base64,' + icon);
        for (const [name, data] of Object.entries(images)) writeFileSync(new URL(name, assets), Buffer.from(data, 'base64'));
    }
    const all = !backgroundsOnly && !installOnly && !studyOnly && !connectionOnly && !onboardingOnly;
    if (all || onboardingOnly) {
        copyFileSync(await render('onboarding', 100, 300), join(destination, 'onboarding.webp'));
        copyFileSync(join(temp, 'onboarding-0.png'), join(destination, 'onboarding.png'));
    }
    if (all || connectionOnly || studyOnly) {
        for (const mode of connectionOnly ? connectionModes : studyOnly ? studyModes : [...studyModes, ...connectionModes]) {
            const sheet = await render(mode, 32, 192);
            const prefix = connectionModes.includes(mode) ? 'connection-' : '';
            copyFileSync(sheet, join(destination, prefix + mode + '-frames.webp'));
        }
    }
    if (all || installOnly) {
        const installer = await render('install', 56, 480);
        copyFileSync(installer, new URL('../../assets/icons/install.gif', import.meta.url));
    }
    if (all) {
        const files = {
            'idle.png': await render('idle', 1, 512),
            'smile.png': await render('smile', 1, 512),
            'blink.webp': await render('blink', 7),
            'refresh.webp': await render('refresh', 33, 448),
            'mastered.webp': await render('mastered', 30),
        };
        files['gaze-frames.webp'] = await render('gaze', 32, 240);
        files['dock-frames.webp'] = await render('dock', 32, 240);
        files['duet-frames.webp'] = await render('duet', 32, 240);
        files['duet.png'] = join(temp, 'duet-31.png');
        for (const [name, path] of Object.entries(files)) copyFileSync(path, join(destination, name));
    }
} finally {
    await browser?.close();
    rmSync(temp, { recursive: true });
}
