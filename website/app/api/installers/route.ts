import { repo } from '../../content';

/** 读取正式版中已上传的文件名，服务器缓存十分钟，安装包仍由官方仓库提供。 */
export async function GET() {
    const response = await fetch('https://api.github.com/repos/solidSpoon/DashPlayer/releases/latest', {
        next: { revalidate: 600 },
        signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return Response.json({ error: '无法读取最新发布信息' }, { status: 502 });
    const { tag_name: tag, assets } = await response.json();
    if (!/^v\d+\.\d+\.\d+$/.test(tag) || !Array.isArray(assets)) {
        return Response.json({ error: '发布信息格式异常' }, { status: 502 });
    }
    const base = 'DashPlayer-' + tag.slice(1);
    const files = {
        windows: base + '.Setup.exe',
        apple: base + '-arm64.dmg',
        intel: base + '-x64.dmg',
        linux: base + '-x64.AppImage',
        msi: base + '-x64.msi',
        deb: 'dashplayer_' + tag.slice(1) + '_amd64.deb',
        rpm: 'dashplayer-' + tag.slice(1) + '-1.x86_64.rpm',
        android: base + '-android.apk',
    };
    const packages: Record<string, string> = {};
    for (const [key, name] of Object.entries(files)) {
        if (assets.some((asset) => asset.name === name && asset.state === 'uploaded' && asset.size > 0)) {
            packages[key] = repo + '/releases/download/' + tag + '/' + name;
        }
    }
    return Response.json({ tag, packages });
}
