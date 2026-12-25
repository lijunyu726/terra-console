// 生成 web/favicon.js 里的 LAND：从上海正上方看地球（正射投影），用 web/land-points.bin 的陆地点阵
// 在 N×N 格子里标出陆地，按行合并成矩形，输出 SVG path（坐标原点在球心，半径 30）。用法：node tools/globe/favicon_land.mjs
import fs from 'fs';
const D2R = Math.PI / 180, N = 64, R = 30, lat0 = 31.23 * D2R, lon0 = 121.47 * D2R;
const b = fs.readFileSync(new URL('../../web/land-points.bin', import.meta.url));
const land = new Int16Array(b.buffer, b.byteOffset, b.length / 2), grid = new Uint8Array(N * N);
for (let i = 0; i < land.length; i += 2) {
  const f = land[i] / 100 * D2R, l = land[i + 1] / 100 * D2R - lon0;
  if (Math.sin(lat0) * Math.sin(f) + Math.cos(lat0) * Math.cos(f) * Math.cos(l) <= 0) continue;   // 背面
  const x = Math.cos(f) * Math.sin(l), y = Math.cos(lat0) * Math.sin(f) - Math.sin(lat0) * Math.cos(f) * Math.cos(l);
  const cx = Math.floor((x + 1) / 2 * N), cy = Math.floor((1 - y) / 2 * N);
  if (cx >= 0 && cx < N && cy >= 0 && cy < N) grid[cy * N + cx] = 1;
}
// 点阵比格子稀，直接标会满是小洞：先按 2 格膨胀，再收回 1 格（闭运算），海岸线大体不变
const morph = (g, r, grow) => {
  const o = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let hit = !grow;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      const X = x + dx, Y = y + dy, v = X >= 0 && X < N && Y >= 0 && Y < N ? g[Y * N + X] : 0;
      if (grow && v) hit = true; if (!grow && !v) hit = false;
    }
    o[y * N + x] = hit ? 1 : 0;
  }
  return o;
};
grid.set(morph(morph(grid, 2, true), 1, false));
const s = 2 * R / N, f2 = v => +v.toFixed(2);
let d = '';
for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
  if (!grid[r * N + c]) continue;
  let e = c; while (e + 1 < N && grid[r * N + e + 1]) e++;
  d += `M${f2(-R + c * s)} ${f2(-R + r * s)}h${f2((e - c + 1) * s)}v${f2(s)}h${f2(-(e - c + 1) * s)}z`;
  c = e;
}
console.log(d);
