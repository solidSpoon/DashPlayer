import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const revision = '7a5531ca12c0712394664dd7dc9f94d888c9a6c5';
const root = fileURLToPath(new URL('../native/tinytranslate/', import.meta.url));
const upstream = path.join(root, '.cache/upstream');
const packs = ['core', 'en', 'en_in', 'zh', 'zh_out'];
const target = path.resolve(root, '../../lib/tinytranslate');
const binary = process.platform === 'win32' ? 'dash-tinytranslate.exe' : 'dash-tinytranslate';

/** 先读取固定提交的目录树，再显式获取所需文件，检出时无需按需联网。 */
function prepareSource() {
    mkdirSync(upstream, { recursive: true });
    const marker = path.join(root, '.cache/revision');
    if (existsSync(marker) && readFileSync(marker, 'utf8') === revision) return;
    /** 在专用构建缓存内执行版本控制命令，失败时终止打包。 */
    const git = (...args) => execFileSync('git', args, { cwd: upstream, stdio: 'inherit' });
    git('init');
    git('config', 'remote.origin.url', 'https://github.com/dkaraush/tinytranslate.git');
    git('fetch', '--depth=1', '--filter=blob:none', 'origin', revision);
    const paths = ['src', 'Cargo.toml', 'LICENSE', ...packs.map(name => 'models/' + name + '.ttpack.gz')];
    // 部分构建环境不会在检出时自动补取缺失对象。通过标准输入一次拉取，避免逐文件请求。
    const objects = execFileSync('git', ['ls-tree', '-r', '--format=%(objectname)', revision, '--', ...paths], { cwd: upstream });
    execFileSync('git', ['fetch', '--no-tags', '--no-write-fetch-head', '--stdin', 'origin'], {
        cwd: upstream, input: objects, stdio: ['pipe', 'inherit', 'inherit'],
    });
    git('checkout', revision, '--', ...paths);
    for (const name of packs) {
        const bytes = readFileSync(path.join(upstream, 'models', name + '.ttpack.gz'));
        writeFileSync(path.join(root, '.cache', name + '.ttpack'), gunzipSync(bytes));
    }
    writeFileSync(marker, revision);
}

if ((process.env.npm_config_platform && process.env.npm_config_platform !== process.platform)
    || (process.env.npm_config_arch && process.env.npm_config_arch !== process.arch)) {
    throw new Error('请在目标系统和架构上构建内置翻译程序');
}
prepareSource();
execFileSync('cargo', ['build', '--locked', '--release'], { cwd: root, stdio: 'inherit' });
mkdirSync(target, { recursive: true });
copyFileSync(path.join(upstream, 'LICENSE'), path.join(target, 'LICENSE'));
copyFileSync(path.join(root, 'target/release', binary), path.join(target, binary));
chmodSync(path.join(target, binary), 0o755);
