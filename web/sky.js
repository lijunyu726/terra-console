// 天空的取景：globe.js 画星和银河、tools/globe/milkyway.mjs 预渲染银河图，用的是同一套数，改了要重跑 milkyway.mjs。
// 镜头从 lat/lon 方向看向地心（画面正中的赤纬就是 −lat），正中的赤经 ra，绕视线转 roll，视场 fov（竖直方向，度）。
// 天不按恒星时转：按真实恒星时，银河一天里大半时间不在画面里；这里固定让银心落在地球右边的空当，星和银河的相对位置是真的。
export const SKY = { lat: 28, lon: 112, ra: 300, roll: 30, fov: 64 };
// 星表里的赤经换成画面里的方位：ra' = 赤经 − SKY_GMST（和 globe.js 的星着色器一致）
export const SKY_GMST = (SKY.ra - (SKY.lon - 180)) * Math.PI / 180;
// 银河图覆盖的切平面范围（tan 单位，以镜头的 X/Y 为轴）：最宽 21:9 的屏、两栏把地球挤偏时也盖得住
export const SKY_RECT = { x0: -1.9, x1: 1.9, y0: -0.85, y1: 0.85 };

const norm = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// 镜头的三根轴（世界坐标）：Z 从地心指向镜头，X 向右、Y 向上（先按北朝上，再绕 Z 转 roll）
export function skyBasis() {
  const a = SKY.lat * Math.PI / 180, o = SKY.lon * Math.PI / 180, r = SKY.roll * Math.PI / 180;
  const Z = [Math.cos(a) * Math.sin(o), Math.sin(a), Math.cos(a) * Math.cos(o)];
  const X0 = norm(cross([0, 1, 0], Z)), Y0 = cross(Z, X0);
  const Y = norm(Y0.map((y, i) => Math.cos(r) * y + Math.sin(r) * X0[i])), X = norm(cross(Y, Z));
  return { X, Y, Z };
}
