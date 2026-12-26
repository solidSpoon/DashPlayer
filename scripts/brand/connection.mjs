import computer from './computer.svg';
import { connectionPose } from './star.mjs';

const monitor = new Image();
monitor.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(computer);
const ready = monitor.decode();

/** 用柔和的接触阴影把底座与小星星放在同一个地面。 */
function shadow(ctx, x, width, height, opacity) {
    ctx.save();
    ctx.translate(x, 180);
    ctx.scale(width, height);
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, 'rgba(0,0,0,' + opacity + ')');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
}

/** 屏幕图标随连接阶段变化，等待时两盏指示灯交替闪烁。 */
function signal(ctx, mode, u) {
    ctx.translate(2, 183 - 165 * 165 / 180);
    ctx.scale(165 / 180, 165 / 180);
    ctx.translate(85, 70);
    ctx.transform(1, -.035, 0, 1, 0, 0);
    const waiting = mode === 'waiting';
    const color = mode === 'error' ? '#ff9186' : waiting ? '#ffcf54' : '#9ce8c7';
    ctx.lineWidth = 7;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    if (mode === 'success') {
        ctx.setLineDash([70, 70]);
        ctx.lineDashOffset = 70 * (1 - Math.min(1, u * 2.6));
        ctx.stroke(new Path2D('M-23 0L-7 16L23 -17'));
    } else if (mode === 'error') {
        ctx.stroke(new Path2D('M-16 -16L16 16M-16 16L16 -16'));
    } else {
        for (const y of [-13.5, 12.5]) {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.roundRect(-31, y - 9.5, 62, 19, 9);
            ctx.fill();
            ctx.fillStyle = '#303a49';
            ctx.globalAlpha = waiting ? .6 + .4 * Math.sign(y) * Math.sin(4 * Math.PI * u) : 1;
            ctx.beginPath();
            ctx.arc(20, y, 4, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 1;
        }
    }
}

/** 在固定的画布中按地面、星星、显示器顺序合成透明帧，进度从零到一。 */
window.renderConnection = async function renderConnection(mode, u) {
    await ready;
    const { canvas, entry, bounce, x } = connectionPose(mode, u);
    const frame = document.createElement('canvas');
    // 两侧各预留十六个设计单位，容纳探头时向右摆出的星角。
    frame.width = 468;
    frame.height = 288;
    const ctx = frame.getContext('2d');
    ctx.scale(1.5, 1.5);
    ctx.translate(16, 0);
    ctx.imageSmoothingQuality = 'high';
    shadow(ctx, 140, 150, 13, .55);
    shadow(ctx, 78, 65, 8, .82);
    shadow(ctx, 211 + x, 66 - 15 * bounce, 10, .75 * entry * (1 - .58 * bounce));
    ctx.globalAlpha = Math.min(1, entry * 4);
    ctx.drawImage(canvas, 106 + x, 12, 210, 210);
    ctx.globalAlpha = 1;
    ctx.shadowColor = 'rgba(0,0,0,.2)';
    ctx.shadowOffsetX = 6;
    ctx.shadowOffsetY = 7;
    ctx.shadowBlur = 5;
    ctx.drawImage(monitor, 2, 183 - 165 * 165 / 180, 165, 165 * 165 / 180);
    ctx.shadowColor = 'transparent';
    signal(ctx, mode, u);
    return frame.toDataURL('image/png').split(',')[1];
};
