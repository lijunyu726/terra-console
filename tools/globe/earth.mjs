// 用法：node tools/globe/earth.mjs <放 Blue Marble 月图的目录> <云图>
// 深空的地球贴图（公有领域 / CC BY）：
// - 地表 web/earth-01.webp … earth-12.webp：NASA Blue Marble Next Generation 2004 各月的无云地表（不带地形阴影的 base 版，
//   山体明暗由 globe.js 按此刻的太阳和海拔现算），源图 world.2004MM.3x5400x2700.jpg，
//   https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-base/<english month>/world.2004MM.3x5400x2700.jpg
//   缩到 4096×2048（赤道上约 11 像素一度，和面板上地球的大小相当）。海陆不另存遮罩：globe.js 按颜色判（深海是统一的 (2, 6, 20)）。
// - 云 web/clouds-4k.webp：Solar System Scope 的 8k_earth_clouds.jpg（CC BY 4.0，https://www.solarsystemscope.com/textures/，
//   底子是 NASA Blue Marble 的云图）缩到 4096×2048，黑场压到 0（最淡的一层薄雾去掉，文件也小），其余线性拉回 0–255。
// 素材内容变了要换文件名（nginx 让浏览器缓存 7 天）。
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const [dir, cloudSrc] = process.argv.slice(2);
if (!dir || !cloudSrc) { console.error('用法：node tools/globe/earth.mjs <Blue Marble 月图目录> <8k_earth_clouds.jpg>'); process.exit(1); }
const W = 4096, H = 2048, web = new URL('../../web/', import.meta.url).pathname, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'earth-'));
const size = f => (fs.statSync(f).size / 1024).toFixed(0) + ' KB';

for (let m = 1; m <= 12; m++) {
  const mm = String(m).padStart(2, '0'), src = path.join(dir, `world.2004${mm}.3x5400x2700.jpg`), png = path.join(tmp, 'e.png'), out = path.join(web, `earth-${mm}.webp`);
  if (!fs.existsSync(src)) { console.error('缺', src); process.exit(1); }
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', src, '-vf', `scale=${W}:${H}:flags=lanczos`, png]);
  execFileSync('cwebp', ['-quiet', '-q', '82', '-m', '6', png, '-o', out]);
  console.log(out, size(out));
}

{
  const raw = path.join(tmp, 'c.gray'), pgm = path.join(tmp, 'c.pgm'), png = path.join(tmp, 'c.png'), out = path.join(web, 'clouds-4k.webp');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', cloudSrc, '-vf', `scale=${W}:${H}:flags=lanczos`, '-f', 'rawvideo', '-pix_fmt', 'gray', raw]);
  const b = fs.readFileSync(raw), lut = Uint8Array.from({ length: 256 }, (_, v) => v < 18 ? 0 : Math.min(255, Math.round((v - 18) * 255 / (255 - 18))));
  for (let i = 0; i < b.length; i++) b[i] = lut[b[i]];
  fs.writeFileSync(pgm, Buffer.concat([Buffer.from(`P5 ${W} ${H} 255\n`), b]));
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', pgm, png]);
  execFileSync('cwebp', ['-quiet', '-q', '72', '-m', '6', png, '-o', out]);
  console.log(out, size(out));
}
fs.rmSync(tmp, { recursive: true });
