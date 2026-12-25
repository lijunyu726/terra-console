// 用法：node tools/globe/milkyway.mjs <starmap_2020_8k.exr> [宽]
// 面板背景的天（深空：web/starfield.webp 和先显示的小图 starfield-s.webp，水墨：web/milkyway.webp），源图是 NASA SVS「Deep Star Maps 2020」天球坐标版 8K
// （https://svs.gsfc.nasa.gov/4851）：不是照片，是按 Hipparcos、Tycho-2、Gaia DR2 测到的 17 亿颗星算出来的全天图，银河的光就是这些星叠起来的；
// plate carrée，赤经 0h 在正中、往左增大，上为北；EXR 里是线性的值。
// 天空镜头是固定的（web/sky.js），所以不贴整张全天图，只按镜头的切平面投影出画面里看得到的那一块（SKY_RECT）：
// 同样的文件大小，清晰度是贴全天 4K 的两倍多，globe.js 里也不用再换算赤经赤纬。改了 sky.js 要重跑。
// 深空：星和银河都用图里的（真实的星数、亮暗、沿银河变密），只做 sRGB 编码，不调色、不拉对比（globe.js 解回线性再加到画面上）。
// 水墨：只要银河的光，去掉点状的星（每个像素亮度超过周围 5×5 中位数的 1.4 倍就按比例压回去），压底噪、拉开亮度，缩到 2048 宽（反正要晕开）。
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { SKY_GMST, SKY_RECT, skyBasis } from '../../web/sky.js';

const [src, outW = '5120'] = process.argv.slice(2);
if (!src) { console.error('用法：node tools/globe/milkyway.mjs <starmap_2020_8k.exr> [宽]'); process.exit(1); }
const { x0, x1, y0, y1 } = SKY_RECT;
const W = +outW, H = Math.round(W * (y1 - y0) / (x1 - x0)), N = W * H, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mw-'));

// 源图
const probe = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', src]).toString().trim().split(',');
const SW = +probe[0], SH = +probe[1], SN = SW * SH, raw = path.join(tmp, 'raw.f32');
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', src, '-f', 'rawvideo', '-pix_fmt', 'gbrpf32le', raw]);
const b = fs.readFileSync(raw), f = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
fs.rmSync(raw);
const planes = [f.subarray(2 * SN, 3 * SN), f.subarray(0, SN), f.subarray(SN, 2 * SN)];     // gbrp → R、G、B
console.log(`源图 ${SW}×${SH} → 切平面 ${W}×${H}`);

// 切平面重投影：输出像素 (i, j) → 切平面 (x, y) → 视线 d = x·X + y·Y − Z（镜头朝 −Z 看）→ 赤经赤纬 → 源图 (u, v)
const { X, Y, Z } = skyBasis(), TAU = Math.PI * 2;
const R = new Float32Array(N), G = new Float32Array(N), Bc = new Float32Array(N), out = [R, G, Bc];
for (let j = 0; j < H; j++) {
  const y = y1 - (j + 0.5) / H * (y1 - y0);
  for (let i = 0; i < W; i++) {
    const x = x0 + (i + 0.5) / W * (x1 - x0);
    let dx = x * X[0] + y * Y[0] - Z[0], dy = x * X[1] + y * Y[1] - Z[1], dz = x * X[2] + y * Y[2] - Z[2];
    const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
    const ra = Math.atan2(dx, dz) + SKY_GMST, dec = Math.asin(dy);          // 和 globe.js 星着色器同一个约定
    let u = 0.5 - ra / TAU; u -= Math.floor(u);
    const v = 0.5 - dec / Math.PI;
    const sx = u * SW - 0.5, sy = Math.min(SH - 1, Math.max(0, v * SH - 0.5));
    const ix = Math.floor(sx), iy = Math.min(SH - 2, Math.floor(sy)), fx = sx - ix, fy = sy - iy;
    const a0 = (iy * SW) + ((ix + SW) % SW), a1 = (iy * SW) + ((ix + 1) % SW), k = j * W + i;
    for (let c = 0; c < 3; c++) {
      const p = planes[c];
      out[c][k] = (p[a0] * (1 - fx) + p[a1] * fx) * (1 - fy) + (p[a0 + SW] * (1 - fx) + p[a1 + SW] * fx) * fy;
    }
  }
}

const tmpPath = n => path.join(tmp, n), webDir = new URL('../../web/', import.meta.url).pathname;
function save(px, w, h, name, q, scaleW) {
  const ppm = tmpPath('a.ppm'), png = tmpPath('a.png'), dst = path.join(webDir, name);
  fs.writeFileSync(ppm, Buffer.concat([Buffer.from(`P6 ${w} ${h} 255\n`), px]));
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', ppm, ...(scaleW ? ['-vf', `scale=${scaleW}:-2:flags=area`] : []), png]);
  execFileSync('cwebp', ['-quiet', '-q', String(q), '-m', '6', png, '-o', dst]);
  console.log(dst, (fs.statSync(dst).size / 1024).toFixed(0), 'KB');
}

// 深空：线性值直接编码成 sRGB（近似成 2.2 次方，和着色器的 pow(c, 2.2) 对上）
{
  const px = Buffer.alloc(N * 3), enc = v => Math.round(255 * Math.pow(Math.min(1, Math.max(0, v)), 1 / 2.2));
  for (let i = 0; i < N; i++) { px[i * 3] = enc(R[i]); px[i * 3 + 1] = enc(G[i]); px[i * 3 + 2] = enc(Bc[i]); }
  // 服务器带宽小（1.6MB 要下 6 秒多）：先出一张 1600 宽的小图（60KB 上下）先显示，大图到了再换；大图质量 86（78 会丢掉最暗的一层星）
  save(px, W, H, 'starfield.webp', 86);
  save(px, W, H, 'starfield-s.webp', 80, 1600);
}

const L = new Float32Array(N);
const lum = () => { for (let i = 0; i < N; i++) L[i] = 0.2126 * R[i] + 0.7152 * G[i] + 0.0722 * Bc[i]; };
lum();

// 去星
const win = new Float32Array(25), K = 1.4;
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    let n = 0;
    for (let dy = -2; dy <= 2; dy++) {
      const yy = Math.min(H - 1, Math.max(0, y + dy)) * W;
      for (let dx = -2; dx <= 2; dx++) win[n++] = L[yy + Math.min(W - 1, Math.max(0, x + dx))];
    }
    win.sort();
    const i = y * W + x, cap = win[12] * K;
    if (L[i] > cap && L[i] > 0) { const s = cap / L[i]; R[i] *= s; G[i] *= s; Bc[i] *= s; }
  }
}

// 压底噪、拉亮度：黑点取 20% 分位（满天都有的暗星底），白点取 99.95% 分位（银心最亮处），再提一点暗部。
// 分位是在画面这一块里取的，不是全天：这一块里银河占得多，黑白点会比全天图的高一些
lum();
const sorted = Float32Array.from(L).sort(), q = p => sorted[Math.floor(p * (N - 1))];
const lo = q(0.20), hi = q(0.9995);
console.log(`黑点 ${lo.toFixed(5)}  白点 ${hi.toFixed(5)}`);
const px = Buffer.alloc(N * 3);
for (let i = 0; i < N; i++) {
  const l = L[i], t = Math.max(0, Math.min(1, (l - lo) / (hi - lo))), k = l > 0 ? Math.pow(t, 0.8) / l : 0;
  px[i * 3] = Math.min(255, Math.round(R[i] * k * 255)); px[i * 3 + 1] = Math.min(255, Math.round(G[i] * k * 255)); px[i * 3 + 2] = Math.min(255, Math.round(Bc[i] * k * 255));
}
save(px, W, H, 'milkyway.webp', 80, 2048);
fs.rmSync(tmp, { recursive: true });
