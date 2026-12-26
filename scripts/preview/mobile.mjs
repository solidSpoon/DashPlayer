import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { createJiti } from 'jiti';

/** 只提供本机预览需要的示例数据，未实现的接口显式报错，不连接用户的桌面服务。 */
export async function startMobileServer(media, sampleTitles) {
    const { createDefaultPlaybackModePresets } = await createJiti(import.meta.url).import('../../src/common/contracts/playback-mode.ts');
    const video = readFileSync(media + '.mp4');
    const cover = readFileSync('assets/brand/star/duet.png');
    /** 读取双语夹具的实际时间轴，换算为秒。 */
    const seconds = stamp => {
        const [h, m, s] = stamp.replace(',', '.').split(':').map(Number);
        return h * 3600 + m * 60 + s;
    };
    const subtitles = readFileSync(media + '.srt', 'utf8').trim().split(/\r?\n\r?\n/).map(block => {
        const [, timing, en, zh] = block.split(/\r?\n/);
        const [start, end] = timing.split(' --> ').map(seconds);
        return { start, end, en, zh };
    });
    let route;
    let state = 'normal';
    let titles = sampleTitles(state);
    let modes = { presets: createDefaultPlaybackModePresets(), activePresetId: 'normal', initialized: true };
    const positions = new Map();

    /** 在预览会话中切换数据或故障状态，不持久化到真实配置。 */
    function scene(name) {
        if (!['slow', 'offline'].includes(name)) titles = sampleTitles(name);
        state = name;
    }

    /** 处理预览页请求，离线时主文档也返回错误以便体验原生重试。 */
    async function serve(req, res, next) {
        const path = req.url.split('?')[0];
        const api = path.startsWith('/api/');
        if (!api && (path !== '/' || !route)) return next();
        res.setHeader('Cache-Control', 'no-store');
        if (state === 'slow' && (path === '/' || path === '/api/recent')) await delay(7000);
        if (state === 'offline') {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ error: '预览服务离线' }));
        }
        if (!api) return next();
        if (path === '/api/sample.mp4' || path === '/api/cover.png') {
            const movie = path.endsWith('.mp4');
            res.setHeader('Content-Type', movie ? 'video/mp4' : 'image/png');
            return res.end(movie ? video : cover);
        }
        res.setHeader('Content-Type', 'application/json');
        const send = data => res.end(JSON.stringify(data));
        if (path === '/api/capabilities') return send({ capabilities: {} });
        if (path === '/api/recent') return send({ items: titles.map((title, i) => ({
            id: String(i + 1), title, subtitle: '预览媒体库', isFolder: false, isAudio: false,
            updatedAt: new Date().toISOString(), position: positions.get(i) ?? 0, thumbnailUrl: '/api/cover.png',
        })) });
        if (['/api/vocabulary/words', '/api/vocabulary/wander-words', '/api/downloads'].includes(path)) return send({ items: [] });
        if (path === '/api/downloads/context') return send({ aiReady: false, aiIssue: '预览环境未连接下载服务' });
        const match = path.match(/^\/api\/videos\/(\d+)(?:\/(progress|transcription|auto-clip))?$/);
        const index = Number(match?.[1]) - 1;
        if (path === '/api/playback-modes' || (match && titles[index])) {
            let body = '';
            for await (const chunk of req) body += chunk;
            if (path === '/api/playback-modes') {
                if (req.method === 'GET') return send(modes);
                modes = JSON.parse(body);
                return send({ ok: true });
            }
            const position = positions.get(index) ?? 0;
            if (match[2] === 'progress') {
                if (req.method === 'GET') return send({ position });
                positions.set(index, JSON.parse(body).position);
                return send({ ok: true });
            }
            if (match[2] === 'auto-clip') return send({ triggered: false });
            if (match[2] === 'transcription' && req.method === 'GET') return send({ status: 'idle', progress: null, incrementalSubtitles: [] });
            if (!match[2]) return send({ id: match[1], title: titles[index], subtitle: '预览媒体库', isAudio: false,
                streamUrl: '/api/sample.mp4', currentPosition: position, subtitles, subtitleMismatchSuspected: false });
        }
        res.statusCode = 501;
        send({ error: '预览环境未提供此接口：' + path });
    }
    const server = await createServer({
        configFile: 'vite.mobile.config.ts', logLevel: 'warn',
        server: { host: '127.0.0.1', port: 0, cors: false, open: false },
        plugins: [{ name: 'preview-data',
            /** 安卓原生壳总是先打开根路径，加载页面前设置本轮预览路由。 */
            transformIndexHtml(html) {
                if (!route) return html;
                return [{ tag: 'script', children: 'location.hash = decodeURIComponent("' + encodeURIComponent(route) + '")', injectTo: 'head-prepend' }];
            },
            /** 模拟接口只挂在本次启动的开发服务上。 */
            configureServer(dev) {
                dev.middlewares.use((req, res, next) => serve(req, res, next).catch(next));
            },
        }],
    });
    await server.listen();
    return { url: server.resolvedUrls.local[0], scene, setRoute: path => { route = path; }, close: () => server.close() };
}
