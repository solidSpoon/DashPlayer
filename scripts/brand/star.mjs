import * as T from 'three';

import source from '../../assets/icons/icon.svg';
// 导出页面只构建一次模型，多帧共用同一个画布。
const canvas = document.createElement('canvas');
const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setSize(768, 768, false);
const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(28, 1, 0.01, 50);
camera.position.set(0, 0, 6.25);
const group = new T.Group();
scene.add(group);
const icon = new DOMParser().parseFromString(source, 'image/svg+xml');
const path = icon.getElementById('star');
if (!path) throw new Error('应用图标缺少星形路径');
// 原图星形的中心为（368，638），每 101 个图标单位对应一个模型单位。
const size = path.getTotalLength(),
    N = 256,
    points = [],
    vertices = [],
    indices = [];
for (let i = 0; i < N; i++) {
    const p = path.getPointAtLength((i * size) / N);
    points.push(new T.Vector2((p.x - 368) / 101, (638 - p.y) / 101));
}
/** 沿图标路径添加一圈顶点，按内缩量、缩放比例和深度依次连接正面、倒角、侧壁和背面。 */
function ring(inset, scale, z) {
    const start = vertices.length / 3;
    points.forEach((p, i) => {
        const t = points[(i + 1) % N]
            .clone()
            .sub(points[(i + N - 1) % N])
            .normalize();
        const x = (p.x + t.y * inset) * scale,
            y = (p.y - t.x * inset) * scale;
        vertices.push(x, y, z + Math.sign(z) * 0.078 * (1 - x * x - y * y));
        if (start) {
            const a = start + i,
                b = start + ((i + 1) % N);
            indices.push(a - N, a, b, b, b - N, a - N);
        }
    });
}
for (let j = 0; j < 18; j++) ring(0.24, Math.max(0.0001, j / 18), 0.345);
for (let j = 0; j <= 24; j++) {
    const a = (j * Math.PI) / 48;
    ring(0.24 * (1 - Math.sin(a)), 1, 0.105 + 0.24 * Math.cos(a));
}
for (let j = 24; j >= 0; j--) {
    const a = (j * Math.PI) / 48;
    ring(0.24 * (1 - Math.sin(a)), 1, -0.105 - 0.24 * Math.cos(a));
}
for (let j = 17; j >= 0; j--) ring(0.24, Math.max(0.0001, j / 18), -0.345);
const geo = new T.BufferGeometry();
geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
geo.setIndex(indices);
geo.computeVertexNormals();
/** 用亮部、主体和暗部三色构造无镜面反射的柔光材质。 */
function clay(top, mid, low) {
    return new T.ShaderMaterial({
        side: T.DoubleSide,
        uniforms: {
            hi: { value: new T.Color(top) },
            base: { value: new T.Color(mid) },
            lo: { value: new T.Color(low) },
        },
        vertexShader: `
 varying vec3 vN;varying vec3 vP;
 void main(){vN=normalMatrix*normal;vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: `uniform vec3 hi,base,lo; varying vec3 vN; varying vec3 vP;
 void main(){
 vec3 n=normalize(vN)*(gl_FrontFacing?1.:-1.);
 float d=dot(n,normalize(vec3(-.45,.8,.65)));
 float k=.72*d+.24*vP.y-.08*vP.x;
 vec3 c=mix(lo,base,smoothstep(-.64,.40,k));
 c=mix(c,hi,.68*smoothstep(.38,1.05,k));
 gl_FragColor=vec4(c,1.);
 #include <colorspace_fragment>
 }`,
    });
}
const body = new T.Mesh(geo, clay(0xffe675, 0xffc832, 0xe78b14));
group.add(body);
const ink = new T.MeshBasicMaterial({ color: 0x302541 }),
    white = new T.MeshBasicMaterial({ color: 0xfffdf5 });
const eyes = [];
/** 按中心位置和三个半轴长度创建椭球，用于眼睛和笔画端点。 */
function ball(parent, material, x, y, z, rx, ry, rz) {
    const mesh = new T.Mesh(new T.SphereGeometry(1, 48, 32), material);
    mesh.position.set(x, y, z);
    mesh.scale.set(rx, ry, rz);
    parent.add(mesh);
    return mesh;
}
/** 用圆头曲线描出眉眼或嘴角，半径使用模型单位。 */
function stroke(parent, points, r, material) {
    const path = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
    const m = new T.Mesh(new T.TubeGeometry(path, 24, r, 12, false), material);
    parent.add(m);
    for (const p of [points[0], points[points.length - 1]]) ball(parent, material, ...p, r, r, r);
    return m;
}
for (const sign of [-1, 1]) {
    const e = new T.Group();
    group.add(e);
    e.position.set(sign * 0.198, 0.09, 0.402);
    ball(e, clay(0xfffefa, 0xfffdf8, 0xf5cc8a), 0, 0, 0, 0.172, 0.223, 0.064);
    const pupil = new T.Group();
    e.add(pupil);
    pupil.position.set(-sign * 0.021, 0.014, 0.056);
    ball(pupil, ink, 0, 0, 0, 0.087, 0.134, 0.032);
    ball(pupil, white, -0.026, 0.068, 0.029, 0.026, 0.029, 0.008);
    const brow = new T.Group();
    group.add(brow);
    brow.position.set(sign * 0.2, 0.377, 0.407);
    brow.rotation.z = -sign * 0.14;
    stroke(
        brow,
        [
            [-0.067, 0, 0],
            [0, 0.02, 0],
            [0.067, 0, 0],
        ],
        0.019,
        ink,
    );
    const happy = new T.Group();
    group.add(happy);
    happy.position.set(sign * 0.202, 0.08, 0.431);
    stroke(
        happy,
        [
            [-0.095, -0.019, 0],
            [0, 0.042, 0],
            [0.095, -0.019, 0],
        ],
        0.027,
        ink,
    );
    eyes.push({ e, pupil, brow, happy, sign });
}
const mouth = new T.Group();
group.add(mouth);
mouth.position.set(0, -0.169, 0.435);
stroke(
    mouth,
    [
        [-0.075, 0.014, 0],
        [-0.032, -0.018, 0.002],
        [0.019, -0.022, 0.002],
        [0.08, 0.024, 0],
    ],
    0.018,
    ink,
);
const grin = new T.Group();
group.add(grin);
grin.position.set(0, -0.149, 0.435);
const smileShape = new T.Shape();
smileShape.moveTo(-0.112, 0.01);
smileShape.quadraticCurveTo(0, 0.002, 0.112, 0.01);
smileShape.bezierCurveTo(0.098, -0.132, -0.098, -0.132, -0.112, 0.01);
grin.add(new T.Mesh(new T.ShapeGeometry(smileShape), ink));
const tongue = new T.Shape();
tongue.moveTo(-0.068, -0.065);
tongue.quadraticCurveTo(0, -0.025, 0.068, -0.065);
tongue.quadraticCurveTo(0, -0.126, -0.068, -0.065);
const tongueMesh = new T.Mesh(new T.ShapeGeometry(tongue), new T.MeshBasicMaterial({ color: 0xf58068 }));
tongueMesh.position.z = 0.003;
grin.add(tongueMesh);
/** 计算动作在归一化时刻的权重，中心决定峰值时刻，宽度决定收放速度。 */
function bump(u, c, w) {
    return Math.exp(-(((u - c) / w) ** 2));
}

/** 按动作和归一化进度定位姿势，逐帧导出与设备实际刷新率无关。 */
function pose(mode, u) {
    const refresh = mode === 'refresh',
        mastered = mode === 'mastered';
    const moving = refresh || mastered;
    const squash = moving
        ? mastered
            ? 0.16 * bump(u, 0.155, 0.08) + 0.14 * bump(u, 0.635, 0.052) - 0.065 * bump(u, 0.34, 0.105)
            : 0.095 * bump(u, 0.25, 0.13) + 0.065 * bump(u, 0.72, 0.07)
        : 0;
    const jump = moving
        ? mastered
            ? 0.31 * Math.max(0, 1 - ((u - 0.413) / 0.206) ** 2)
            : 0.095 * bump(u, 0.52, 0.115)
        : 0;
    const look = refresh ? bump(u, 0.23, 0.145) - 0.61 * bump(u, 0.56, 0.14) : 0;
    const smile = mode === 'smile' || (mastered && u > 0.23 && u < 0.72);
    const blink =
        mode === 'blink'
            ? bump(u, 0.5, 0.21)
            : moving
              ? Math.max(bump(u, 0.155, 0.036), bump(u, 0.76, 0.04))
              : 0;
    group.rotation.set(
        0.024 + 0.18 * look,
        -0.17 + (moving ? (mastered ? 0.28 * bump(u, 0.45, 0.18) : 0.32 * bump(u, 0.48, 0.16)) : 0),
        0.048 +
            (moving
                ? mastered
                    ? -0.18 * bump(u, 0.41, 0.145) + 0.05 * bump(u, 0.68, 0.08)
                    : 0.125 * look
                : 0),
    );
    group.position.y = 0.01 + jump - 0.86 * squash;
    group.scale.set(1 + 0.53 * squash, 1 - squash, 1 + 0.18 * squash);
    eyes.forEach(({ e, pupil, brow, happy, sign }) => {
        e.visible = !smile && blink < 0.72;
        happy.visible = !e.visible;
        e.scale.y = Math.max(0.045, 1 - blink);
        pupil.position.x = -sign * 0.027 + 0.016;
        pupil.position.y = 0.004 - 0.058 * look;
        brow.position.y =
            0.36 + (sign === 1 ? 0.024 : 0) - 0.024 * look - 0.079 * Number(smile) - 0.036 * blink;
        brow.rotation.z = -sign * (0.11 + look * 0.24) + 0.08;
    });
    mouth.visible = !smile;
    grin.visible = smile;
}

/** 学习页的招呼、阅读和思考动作均从常态起落，循环时首尾姿势一致。 */
function studyPose(mode, u) {
    const hello = mode === 'hello';
    const read = mode === 'read';
    const weight = Math.sin(Math.PI * u) ** 2;
    const glance = weight * Math.sin(2 * Math.PI * u);
    const hop = hello ? Math.max(0, 1 - ((u - 0.38) / 0.21) ** 2) : 0;
    const squash = hello ? 0.12 * bump(u, 0.13, 0.06) + 0.1 * bump(u, 0.63, 0.05) : 0;
    const blink = read ? 0.77 : 0.19;
    pose(hello && u > 0.22 && u < 0.68 ? 'smile' : 'blink', 0.5 + (u - blink) * 5);
    group.position.y += 0.23 * hop - 0.84 * squash;
    group.scale.set(1 + 0.5 * squash, 1 - squash, 1);
    group.rotation.x += (hello ? 0.06 : read ? 0.24 : -0.14) * weight;
    group.rotation.y += 0.18 * weight + (hello ? 0.28 : -0.33) * glance;
    group.rotation.z += hello ? 0.2 * hop - 0.1 * bump(u, 0.72, 0.1) : (read ? -0.09 : 0.14) * weight;
    for (const { pupil, brow, sign } of eyes) {
        pupil.position.x -= (read ? 0.075 : 0.045) * glance;
        pupil.position.y += (hello ? 0 : read ? -0.045 : 0.044) * weight;
        if (!hello && !read) brow.position.y += sign * 0.03 * weight;
    }
}

/** 用原始星形网格投影确定落点，歪头、呼吸和落地挤压时都以底座为基准。 */
function groundStar(jump) {
    group.position.set(.03, 0, 0);
    group.updateMatrix();
    const foot = new T.Vector3();
    const edge = geo.getAttribute('position');
    const focal = 105 * camera.projectionMatrix.elements[5];
    let offset = -Infinity;
    for (let i = 0; i < edge.count; i += 3) {
        if (edge.getY(i) > -.38) continue;
        foot.fromBufferAttribute(edge, i).applyMatrix4(group.matrix);
        offset = Math.max(offset, (117 - 180) * (camera.position.z - foot.z) / focal - foot.y);
    }
    group.position.y = offset + .30 * jump;
}

/** 在固定的电脑后方探头，返回当前帧的星星画布与脚下阴影所需的位移。 */
export function connectionPose(mode, u) {
    const welcome = mode === 'welcome';
    const waiting = mode === 'waiting';
    const error = mode === 'error';
    const success = mode === 'success';
    const entry = welcome ? T.MathUtils.smootherstep(u, .04, .62) : 1;
    const turn = T.MathUtils.smootherstep(u, 0, .4);
    const look = waiting ? .1 + .86 * bump(u, .45, .24)
        : error ? .1 + .45 * turn : mode === 'rest' ? .1 + .8 * bump(u, .53, .19) : .1;
    const bounce = success ? Math.max(0, 1 - ((u - .39) / .21) ** 2) : 0;
    const squash = success ? .105 * bump(u, .16, .06) + .08 * bump(u, .62, .05) : 0;
    const blink = welcome ? .76 : waiting ? .71 : .3;
    pose(success && u > .15 ? 'smile' : 'blink', .5 + (u - blink) * 6);
    group.rotation.set(.01 + look * .15, -.20 - look * .24,
        .035 - (error ? .235 * turn : 0) + (welcome ? .10 * bump(u, .6, .1) : 0) - bounce * .17);
    group.scale.set(1 + squash * .6, 1 - squash + .014 * Math.sin(u * 2 * Math.PI), 1);
    groundStar(bounce);
    for (const { pupil, brow, sign } of eyes) {
        pupil.position.x -= look * .06;
        pupil.position.y -= look * .032;
        if (error) {
            brow.position.y += sign * .046 * turn;
            brow.rotation.z += sign * .35 * turn;
        }
    }
    mouth.rotation.z = error && u > .2 ? Math.PI : 0;
    renderer.render(scene, camera);
    mouth.rotation.z = 0;
    return { canvas, entry, bounce, x: -150 * (1 - entry) + (welcome ? 6 * bump(u, .6, .12) : 0) };
}

// 侧栏与安装动画共用主图标的字母轮廓。
const glyph = icon.getElementById('glyph');
const outline = glyph?.getAttribute('d');
const fill = glyph?.getAttribute('fill');
if (!outline || !fill) throw new Error('应用图标缺少字母轮廓或填色');
const letter = new Path2D(outline);
const starOutline = path.getAttribute('d');
const starFill = path.getAttribute('fill');
if (!starOutline || !starFill) throw new Error('应用图标缺少星形轮廓或填色');
const flatStar = new Path2D(starOutline);

/** 在图标坐标系内叠出贴纸的侧面、白色圆边和印刷面，光线从左上方照入。 */
function drawInstallerSticker(ctx, size) {
    ctx.save();
    // 侧面沿右下方逐层铺开，内弯处也保持连续。
    ctx.lineWidth = 36;
    for (let i = 9; i > 0; i--) {
        ctx.save();
        ctx.translate(i * .38, i);
        const tone = 227 - i * 6;
        ctx.strokeStyle = `rgb(${tone}, ${tone}, ${tone + 5})`;
        ctx.stroke(letter);
        ctx.restore();
    }
    ctx.strokeStyle = '#e7e7eb';
    ctx.stroke(letter);
    ctx.translate(-1, -2);
    ctx.lineWidth = 32;
    ctx.strokeStyle = '#f6f5f2';
    ctx.stroke(letter);
    ctx.restore();

    const face = ctx.createLinearGradient(330, 170, 600, 870);
    face.addColorStop(0, '#666668');
    face.addColorStop(.42, fill);
    face.addColorStop(1, '#4d4d50');
    ctx.fillStyle = face;
    ctx.fill(letter);
    // 用宽而浅的明暗过渡保留哑光字面的厚度。
    ctx.save();
    ctx.clip(letter);
    const outside = new Path2D(letter);
    outside.rect(0, 0, 1024, 1024);
    ctx.shadowBlur = size * .019;
    ctx.shadowOffsetY = size * .004;
    ctx.shadowColor = 'rgba(255,255,255,.13)';
    ctx.fill(outside, 'evenodd');
    ctx.shadowOffsetY = -size * .005;
    ctx.shadowColor = 'rgba(20,18,28,.32)';
    ctx.fill(outside, 'evenodd');
    ctx.restore();
}

/** 共用字母轮廓与摆动轨迹，只有安装动画采用有厚度的贴纸。 */
function drawLetter(ctx, size, u, docking, installer) {
    ctx.save();
    const scale = docking ? 1.4 : 1;
    ctx.scale(size / 1200, size / 1200);
    if (docking) {
        ctx.translate(570 + 230 * T.MathUtils.smoothstep(u, .17, .79), 1111);
    } else {
        ctx.translate(415, 945);
    }
    ctx.rotate(docking
        ? .065 * bump(u, .36, .12) - .075 * bump(u, .76, .075)
        : -.105 * bump(u, .61, .08) + .055 * bump(u, .76, .09));
    ctx.scale(scale, scale);
    ctx.translate(-512, -877);
    ctx.lineJoin = 'round';
    if (installer) {
        drawInstallerSticker(ctx, size);
    } else {
        ctx.lineWidth = 36;
        ctx.strokeStyle = 'rgba(255,255,255,.88)';
        ctx.stroke(letter);
        ctx.fillStyle = fill;
        ctx.fill(letter);
    }
    // 落地后使用原图标的星形，和字母共用坐标系，保持原始位置和比例。
    if (docking && u >= .77) {
        ctx.fillStyle = starFill;
        ctx.shadowColor = 'rgba(0,0,0,.32)';
        ctx.shadowOffsetY = size * 10 / 1200 * scale;
        ctx.shadowBlur = size * 8 / 1200 * scale;
        ctx.fill(flatStar);
    }
    ctx.restore();
}

/** 生成两位搭档的一次碰肩动作，进度从零到一，落地后共同停在品牌标识的姿势。 */
function duet(u, looping = false) {
    const lift = Math.max(0, 1 - ((u - 0.35) / 0.215) ** 2);
    // 安装期间从相靠的姿势开始，起跳时向外蓄力，再落回原处。
    const outward = looping
        ? T.MathUtils.smoothstep(u, 0, 0.19) * (1 - T.MathUtils.smoothstep(u, 0.19, 0.56))
        : 1 - T.MathUtils.smoothstep(u, 0.13, 0.56);
    const impact = bump(u, 0.59, 0.052);
    const settle = bump(u, 0.72, 0.08);
    const squash = 0.13 * bump(u, 0.12, 0.06) + 0.17 * impact - 0.06 * lift;
    group.scale.set(0.61 * (1 + squash * 0.6), 0.61 * (1 - squash), 0.61);
    group.position.set(
        0.715 + 0.125 * outward - 0.125 * impact,
        -0.37 + 0.72 * lift + 0.1 * settle - 0.51 * squash,
        0.09,
    );
    group.rotation.set(0.02 - 0.12 * lift, -0.19 - 0.28 * outward, 0.12 + 0.21 * lift - 0.19 * settle);
}

/** 桌面搭档在并肩站立和图标中心之间跳跃，起落两端均有蓄力挤压，便于反向播放。 */
function dock(u) {
    const flight = T.MathUtils.clamp((u - .17) / .56, 0, 1);
    const lift = 4 * flight * (1 - flight);
    const squash = .14 * bump(u, .15, .055) + .17 * bump(u, .76, .055) - .05 * lift;
    const scale = .67 - .20 * flight + .055 * lift;
    group.scale.set(scale * (1 + .6 * squash), scale * (1 - squash), scale);
    group.position.set(
        1.12 - 1.61 * flight,
        -.61 + .185 * flight + 1.19 * lift - .42 * squash + .06 * bump(u, .87, .06),
        .09 + .36 * lift,
    );
    group.rotation.set(.02 - .17 * lift, -.19 * (1 - flight) - .3 * lift, .12 * (1 - flight) + .38 * lift);
}

/** 以四百八十像素的安装画布为基准，让字母和星星的投影落在同一片暖灰色地面上。 */
function drawInstallerFloor(ctx, size) {
    const scale = size / 480;
    const floor = document.createElement('canvas');
    floor.width = size;
    floor.height = Math.ceil(72 * scale);
    const ground = floor.getContext('2d');
    ground.scale(scale, scale);
    ground.beginPath();
    ground.ellipse(240, 36, 229, 30, 0, 0, Math.PI * 2);
    ground.clip();
    const surface = ground.createLinearGradient(0, 6, 0, 66);
    surface.addColorStop(0, '#e5e2dd');
    surface.addColorStop(.65, '#f5f3ef');
    surface.addColorStop(1, '#eae7e2');
    ground.fillStyle = surface;
    ground.fillRect(0, 0, 480, 72);

    /** 按受光面积控制阴影的宽度和浓度，中心向右偏移以呼应左上方光源。 */
    function shade(x, y, width, height, opacity) {
        ground.save();
        ground.translate(x, y);
        ground.scale(width, height);
        const gradient = ground.createRadialGradient(0, 0, 0, 0, 0, 1);
        gradient.addColorStop(0, `rgba(52,39,29,${opacity})`);
        gradient.addColorStop(.5, `rgba(52,39,29,${opacity * .36})`);
        gradient.addColorStop(1, 'rgba(52,39,29,0)');
        ground.fillStyle = gradient;
        ground.fillRect(-1, -1, 2, 2);
        ground.restore();
    }

    const lift = T.MathUtils.clamp((group.position.y + .37) / .72, 0, 1);
    // 将星星的中心投到画面上，起跳时扩大投影，落地时恢复两个星角下的接触阴影。
    const x = 240 * (1 + group.position.clone().project(camera).x);
    const contact = 1 - T.MathUtils.smoothstep(lift, 0, .23);
    shade(171, 36, 165, 21, .26);
    shade(113, 28, 88, 12, .38);
    shade(224, 39, 83, 11, .42);
    shade(x + 12 + lift * 10, 34, 106 + 12 * lift, 17 + lift * 6, .3 - .14 * lift);
    shade(x - 32, 34, 53, 8, .48 * contact);
    shade(x + 43, 28, 43, 8, .32 * contact);
    ctx.save();
    ctx.globalCompositeOperation = 'destination-over';
    ctx.drawImage(floor, 0, Math.round(346 * scale));
    ctx.restore();
}

/** 初始化沿用侧栏并肩的大小和角度，视线从字母移向下方，每轮六秒。 */
function onboardingPose(progress) {
    const frame = progress * 100;
    const glance = T.MathUtils.smootherstep(frame, 3, 10) - T.MathUtils.smootherstep(frame, 25, 33);
    const down = T.MathUtils.smootherstep(frame, 44, 53) - T.MathUtils.smootherstep(frame, 79, 90);
    const blink = bump(frame, 36, 1.65) + bump(frame, 88, 1.7);
    pose('blink', 1 - blink / 2);
    dock(0);
    // 将左侧星角贴近字母弯钩，按网格最低点对齐字母底边。
    group.position.set(.855, -.71969, .09);
    for (const { pupil } of eyes) {
        pupil.position.x -= .018 + .049 * glance + .024 * down;
        pupil.position.y += .052 * glance - .055 * down;
    }
}

/** 按指定像素高度缩采样透明单帧。桌面帧向两侧扩展视野，其他动作保持正方形。 */
window.renderStar = function renderStar(mode, progress, size) {
    const installer = mode === 'install';
    const gaze = mode === 'gaze';
    const onboarding = mode === 'onboarding';
    const docking = mode === 'dock' || gaze || onboarding;
    const aspect = docking ? 4 / 3 : 1;
    // 安装窗口按四倍边长渲染，再缩采样以保留眼睛和嘴角的细节。
    const height = installer ? 1920 : 768;
    if (camera.aspect !== aspect || canvas.height !== height) {
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
        renderer.setSize(height * aspect, height, false);
    }
    const paired = installer || mode === 'duet';
    // 安装循环在碰肩后留出短暂停顿，闭眼微笑后再轻眨一次。
    const u = installer ? Math.min(1, progress / 0.78) : progress;
    if (gaze) {
        // 前二十五格按从左上到右下排列视线，最后七格沿用待机眨眼。
        const index = Math.round(progress * 31);
        if (index < 25) {
            pose('idle', 0);
            const dx = index % 5 - 2;
            const dy = Math.floor(index / 5) - 2;
            for (const { pupil } of eyes) {
                pupil.position.x += dx * .029;
                pupil.position.y -= dy * .031;
            }
        } else {
            pose('blink', (index - 25) / 6);
        }
        dock(0);
    } else if (onboarding) {
        onboardingPose(progress);
    } else if (docking) {
        pose(u > .62 && u < .87 ? 'smile' : 'idle', u);
        dock(u);
    } else if (paired) {
        if (installer && progress > 0.78) {
            pose('blink', (progress - 0.78) / 0.22);
        } else {
            pose(u > 0.54 && u < 0.78 ? 'smile' : 'idle', u);
        }
        duet(u, installer);
    } else {
        group.position.x = group.position.z = 0;
        if (['hello', 'read', 'think'].includes(mode)) studyPose(mode, progress);
        else pose(mode, progress);
    }
    renderer.render(scene, camera);
    const frame = document.createElement('canvas');
    frame.width = size * aspect;
    frame.height = size;
    const ctx = frame.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    if (gaze) {
        // 只导出并肩姿势的眼睛区域，避免复制整张图标。
        frame.width = size / 3;
        frame.height = size / 4;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas, -size * 208 / 240, -size * 132 / 240, size * aspect, size);
        return frame.toDataURL('image/png').split(',')[1];
    }
    if (onboarding) {
        ctx.save();
        ctx.translate(size * 26 / 300, 0);
        drawLetter(ctx, size, 0, true, false);
        ctx.restore();
    } else if (paired || docking) drawLetter(ctx, size, u, docking, installer);
    if (installer) {
        // 星星的投影仅落在贴纸上，避免在透明背景上产生硬色块。
        ctx.save();
        ctx.globalCompositeOperation = 'source-atop';
        ctx.shadowBlur = size * .023;
        ctx.shadowOffsetY = size * .009;
        ctx.shadowColor = 'rgba(43,25,8,.42)';
        ctx.drawImage(canvas, 0, 0, size, size);
        ctx.restore();
    }
    // 玩偶落稳后淡出，反向播放时在起跳前恢复表情。
    if (docking && !onboarding) ctx.globalAlpha = 1 - T.MathUtils.smoothstep(u, .77, .94);
    ctx.drawImage(canvas, 0, 0, frame.width, frame.height);
    if (installer) drawInstallerFloor(ctx, size);
    return frame.toDataURL('image/png').split(',')[1];
};

/** 绘制安装页搭档，探头时向上看，步骤横幅中看向左下方。返回独立画布以保留当前姿势。 */
export function renderInstallerPair(peek) {
    pose('idle', 0);
    group.rotation.set(peek ? -0.28 : 0.18, peek ? -0.15 : -0.25, peek ? -0.14 : 0.07);
    for (const { pupil } of eyes) {
        pupil.position.x += peek ? -0.042 : -0.069;
        pupil.position.y += peek ? 0.045 : -0.052;
    }
    group.scale.setScalar(0.7);
    group.position.set(0.695, -0.29, 0.09);
    renderer.render(scene, camera);
    const c = document.createElement('canvas');
    c.width = c.height = 768;
    const ctx = c.getContext('2d');
    drawLetter(ctx, 768, 0.53, false, true);
    ctx.save();
    ctx.globalCompositeOperation = 'source-atop';
    ctx.shadowColor = 'rgba(53,32,12,.42)';
    ctx.shadowOffsetY = 7;
    ctx.shadowBlur = 15;
    ctx.drawImage(canvas, 0, 0);
    ctx.restore();
    ctx.drawImage(canvas, 0, 0);
    return c;
}
