import { renderInstallerPair } from './star.mjs';

/** 将画布编码为自下而上的二十四位位图，每行补齐四字节。 */
function bitmap(ctx) {
    const { width, height } = ctx.canvas;
    const stride = Math.ceil((width * 3) / 4) * 4;
    const data = new Uint8Array(54 + stride * height);
    const header = new DataView(data.buffer);
    data.set([66, 77]);
    for (const [offset, value] of [
        [2, data.length],
        [10, 54],
        [14, 40],
        [18, width],
        [22, height],
        [34, stride * height],
        [38, 2835],
        [42, 2835],
    ])
        header.setUint32(offset, value, true);
    header.setUint16(26, 1, true);
    header.setUint16(28, 24, true);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4,
                j = 54 + (height - 1 - y) * stride + x * 3;
            data[j] = rgba[i + 2];
            data[j + 1] = rgba[i + 1];
            data[j + 2] = rgba[i];
        }
    return btoa(Array.from(data, (v) => String.fromCharCode(v)).join(''));
}

/** 读取正式图标，按安装窗口的相对路径返回四份编码后的背景。 */
window.renderInstallers = async function renderInstallers(icon) {
    // 统一从解码后的图片缩放，避免小尺寸横幅直接采样画布时出现边缘差异。
    const [app, peek, step] = await Promise.all(
        [icon, renderInstallerPair(true).toDataURL(), renderInstallerPair(false).toDataURL()].map(async (url) => {
            const image = new Image();
            image.src = url;
            await image.decode();
            return image;
        }),
    );
    const c = document.createElement('canvas');
    c.width = 2560;
    c.height = 2000;
    const g = c.getContext('2d');
    g.scale(4, 4);
    g.imageSmoothingQuality = 'high';
    /** 沿两点间的方向铺色。 */
    function grad(x, y, X, Y, ...colors) {
        const f = g.createLinearGradient(x, y, X, Y);
        colors.forEach((v, i) => f.addColorStop(i / (colors.length - 1), v));
        return f;
    }
    /** 绘制柔和投影。 */
    function light(x, y, w, h, color) {
        g.save();
        g.translate(x, y);
        g.scale(w, h);
        const f = g.createRadialGradient(0, 0, 0, 0, 0, 1);
        f.addColorStop(0, color);
        f.addColorStop(1, color.slice(0, 7) + '00');
        g.fillStyle = f;
        g.fillRect(-1, -1, 2, 2);
        g.restore();
    }
    const outputs = {};

    /** 从左上角按四倍采样，缩到安装器所需的像素尺寸。 */
    function save(name, width, height, scale = 1) {
        const o = document.createElement('canvas');
        o.width = width * scale;
        o.height = height * scale;
        const ctx = o.getContext('2d', { alpha: false });
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(c, 0, 0, width * 4, height * 4, 0, 0, o.width, o.height);
        outputs[name] = name.endsWith('.bmp') ? bitmap(ctx) : o.toDataURL().split(',')[1];
    }
    {
        // 把窗口底边当成文件夹的开口。
        g.fillStyle = grad(0, 0, 80, 500, '#fcfbf8', '#f6f5f1', '#eceae5');
        g.fillRect(0, 0, 640, 500);
        light(294, 225, 315, 207, '#ffffffee');
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.strokeStyle = '#888680';
        g.lineWidth = 3.5;
        g.stroke(new Path2D('M287 194 H353 M339 180 L353 194 L339 208'));
        g.save();
        g.translate(0, -32);
        g.save();
        g.shadowColor = '#33240726';
        g.shadowBlur = 36;
        g.shadowOffsetY = 22;
        g.drawImage(peek, 405, 316, 206, 206);
        g.restore();
        const flap = new Path2D('M-5 439 H140 Q151 439 159 446 L179 463 Q186 469 198 469 H645 V550 H-5Z');
        g.save();
        g.shadowColor = '#42290033';
        g.shadowOffsetY = -8;
        g.shadowBlur = 46;
        g.fillStyle = grad(0, 439, 0, 510, '#ffe8a1', '#ffdb78', '#ffcd53');
        g.fill(flap);
        g.restore();
        g.strokeStyle = '#fff7dd';
        g.lineWidth = 1;
        g.stroke(flap);
        g.restore();
        save('dmg/background.png', 640, 500);
        save('dmg/background@2x.png', 640, 500, 2);
    }
    // 左侧留给搭档，右侧由安装向导绘制文字。
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 493, 312);
    g.save();
    g.beginPath();
    g.rect(0, 0, 164, 312);
    g.clip();
    g.fillStyle = grad(0, 0, 30, 312, '#faf9f6', '#f5f4f0', '#eae7df');
    g.fillRect(0, 0, 164, 312);
    light(85, 133, 125, 135, '#ffffffdd');
    g.drawImage(app, 44, 27, 76, 76);
    g.fillStyle = '#454443';
    g.font = 'bold 16px system-ui';
    g.textAlign = 'center';
    g.fillText('DashPlayer', 82, 120);
    g.save();
    g.shadowColor = '#33240730';
    g.shadowBlur = 28;
    g.shadowOffsetY = 15;
    g.drawImage(peek, 10, 144, 144, 144);
    g.restore();
    const flap = new Path2D('M-5 241 H35 Q42 241 47 245 L54 251 Q59 255 67 255 H170 V320 H-5Z');
    g.shadowColor = '#42290030';
    g.shadowOffsetY = -7;
    g.shadowBlur = 34;
    g.fillStyle = grad(0, 241, 0, 312, '#ffe8a1', '#ffda76', '#ffce55');
    g.fill(flap);
    g.shadowColor = 'transparent';
    g.strokeStyle = '#fff9e2';
    g.lineWidth = 1;
    g.stroke(flap);
    g.restore();
    save('wix/background.bmp', 493, 312);
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 493, 58);
    g.drawImage(step, 424, -1, 60, 60);
    g.fillStyle = '#e8e6e2';
    g.fillRect(0, 57, 493, 1);
    save('wix/banner.bmp', 493, 58);
    return outputs;
};
