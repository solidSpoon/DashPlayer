import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { start } from 'node:repl';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { chromium } from '@playwright/test';

process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const [platform, route = '/'] = process.argv.slice(2).filter(arg => arg !== '--reuse');
if (!['desktop', 'mobile', 'android'].includes(platform)) {
    console.log('用法：yarn preview:ui desktop|mobile|android [页面路径]，详见 docs/ui-preview.md');
    process.exit(platform ? 1 : 0);
}
const temp = mkdtempSync(join(tmpdir(), 'dash-preview-'));
const output = join(process.cwd(), 'out', 'preview', platform + '-' + Date.now());
mkdirSync(output, { recursive: true });
const cleanup = [];
const media = 'qa/fixtures/media/qa-bilingual';

/** 只在明确退出会话后删除本次创建的临时数据，保留截图和录屏。 */
async function close() {
    for (const dispose of cleanup.splice(0).reverse()) {
        try { await dispose(); } catch (error) { console.error(error); process.exitCode = 1; }
    }
    rmSync(temp, { recursive: true, force: true });
}

/** 两端使用相同的示例标题，便于比较空白、换行和长列表。 */
function sampleTitles(name) {
    if (name === 'empty') return [];
    if (name === 'normal') return ['双语预览'];
    if (name === 'long') return ['第一课 ' + 'The quick brown fox jumps over the lazy dog. '.repeat(3).trim()];
    if (name === 'many') return Array.from({ length: 80 }, (_, i) => '双语预览 ' + (i + 1));
    throw new Error('场景应为 normal、empty、long 或 many');
}

/** 使用现有隔离启动流程，媒体和配置只写入本次会话目录。 */
async function desktop() {
    const jiti = createJiti(import.meta.url);
    const { launchAppSession } = await jiti.import('../../qa/support/fixtures.ts');
    if (!process.argv.includes('--reuse')) {
        execFileSync(process.execPath, ['qa/support/build.mjs'], { stdio: 'inherit' });
    }
    const library = join(temp, 'library-dev');
    const videos = join(library, 'videos');
    mkdirSync(videos, { recursive: true });
    const generated = new Set();
    /** 只替换预览生成的文件，刷新时让应用自行维护观看历史。 */
    function scene(name) {
        const titles = sampleTitles(name);
        for (const file of generated) rmSync(file, { force: true });
        generated.clear();
        for (const title of titles) {
            for (const ext of ['mp4', 'srt']) {
                const file = join(videos, title + '.' + ext);
                copyFileSync(media + '.' + ext, file);
                generated.add(file);
            }
        }
    }
    scene('normal');
    writeFileSync(join(temp, 'config.dev.json'), JSON.stringify({
        i18n: { language: 'zh-CN' }, storage: { path: library },
    }));
    const session = await launchAppSession(temp);
    cleanup.push(session.close);
    return browserTools(session.page, scene);
}

/** 桌面和移动网页共用浏览器操作，保留页面句柄方便按需检查细节。 */
async function browserTools(page, scene) {
    page.setDefaultTimeout(4000);
    /** 切换应用内路由，保留浏览器上下文和会话数据。 */
    const go = async path => page.evaluate(value => { location.hash = value; }, path);
    await go(route);
    let recording;
    /** 保存当前录屏，退出预览时也会执行。 */
    async function stop() {
        if (!recording) return;
        await page.screencast.stop();
        const result = recording;
        recording = undefined;
        return result;
    }
    cleanup.push(stop);
    return {
        page, go, stop,
        tree: () => page.locator('body').ariaSnapshot({ depth: 6 }),
        tap: (x, y) => typeof x === 'string' ? page.getByText(x, { exact: true }).click() : page.mouse.click(x, y),
        shot: async () => {
            const path = join(output, Date.now() + '.png');
            await page.screenshot({ path, scale: 'css' });
            return path;
        },
        record: async () => {
            if (recording) throw new Error('请先结束当前录屏');
            const path = join(output, Date.now() + '.webm');
            await page.screencast.start({ path });
            recording = path;
            return path;
        },
        scene: async name => { scene(name); await page.reload(); },
    };
}

/** 以手机尺寸打开真实移动网页，独立浏览器上下文不复用个人登录和缓存。 */
async function mobile(url) {
    const browser = await chromium.launch({ channel: 'chrome', headless: false });
    cleanup.push(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'zh-CN', isMobile: true, hasTouch: true });
    await page.goto(url);
    return page;
}

/** 在本地终端持续交互，不开放远程调试端口。 */
async function run() {
    if (!existsSync(media + '.mp4') || !existsSync(media + '.srt')) {
        execFileSync(process.execPath, ['qa/fixtures/make-fixtures.mjs'], { stdio: 'inherit' });
    }
    let tools;
    if (platform === 'desktop') {
        tools = await desktop();
    } else {
        const { startMobileServer } = await import('./mobile.mjs');
        const server = await startMobileServer(media, sampleTitles);
        cleanup.push(server.close);
        console.log('本机模拟服务', server.url);
        if (platform === 'android') {
            const { android } = await import('./android.mjs');
            tools = await android({ server, cleanup, output, temp, route });
        } else {
            tools = await browserTools(await mobile(server.url), server.scene);
        }
    }
    console.log('可用操作', Object.keys(tools).join(' '), '\n示例：await shot()    退出：.exit');
    const shell = start({ prompt: 'preview> ', terminal: false });
    Object.assign(shell.context, tools);
    const quit = () => shell.close();
    process.once('SIGINT', quit);
    process.once('SIGTERM', quit);
    await new Promise(resolve => shell.once('exit', resolve));
    process.off('SIGINT', quit);
    process.off('SIGTERM', quit);
}

try {
    await run();
} finally {
    await close();
}
