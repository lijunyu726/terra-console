// 标签页图标：从上海（服务器）正上方看下去的地球，昼夜分界按真实时间画——中午整颗亮，半夜全暗，早晚各一半。
// 球上是真实的陆地轮廓；有站停了右上角亮一个红点。两种画法各用自己的配色。每分钟重画一次；登录页也引这个文件（只用默认的深空）
import { PLACE } from './sites.js';
const D2R = Math.PI / 180, HOME = PLACE;     // 昼夜分界按服务器所在地算；下面的陆地轮廓 LAND 是按上海视角预先生成的，换地方要重跑 tools/globe/favicon_land.mjs
const v3 = (lat, lon) => { const a = lat * D2R, o = lon * D2R; return [Math.cos(a) * Math.cos(o), Math.cos(a) * Math.sin(o), Math.sin(a)]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(...a) || 1; return a.map(x => x / l); };

// 太阳直射点：和 globe.js 的 sunDir 同一套 NOAA 简化公式，这里只要经纬度
function subsolar(ms) {
  const d = ms / 864e5 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * D2R, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * D2R, e = (23.439 - 3.6e-7 * d) * D2R;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24) * 15;
  return { lat: dec / D2R, lon: ((ra / D2R - gmst) % 360 + 540) % 360 - 180 };
}

// 亮面在画面上的样子：cosA 是视线和太阳方向的夹角余弦（1 全亮、-1 全暗），rot 是太阳在画面上的方位（度，SVG 顺时针）
function phase(ms) {
  const s = subsolar(ms), S = v3(s.lat, s.lon), V = v3(HOME.lat, HOME.lon);
  const E = norm(cross([0, 0, 1], V)), U = cross(V, E);       // 画面向右是东、向上是北
  return { cosA: dot(S, V), rot: -Math.atan2(dot(S, U), dot(S, E)) / D2R };
}

// 亮面的轮廓：太阳一侧的半圆，加一段明暗交界的半椭圆（凸月往背光侧鼓，残月往向光侧收）
const litPath = (r, cosA) => {
  const rx = (Math.abs(cosA) * r).toFixed(2);
  return `M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${rx} ${r} 0 0 ${cosA > 0 ? 1 : 0} 0 ${-r}Z`;
};

const R = 30;
// 从上海正上方看到的陆地（tools/globe/favicon_land.mjs 用 land-points.bin 生成）。视角固定，陆地不动，只有昼夜分界在走
const LAND = 'M-11.25 -29.06h24.38v0.94h-24.38zM-15 -28.13h30v0.94h-30zM-15.94 -27.19h32.81v0.94h-32.81zM-17.81 -26.25h16.88v0.94h-16.88zM4.69 -26.25h13.13v0.94h-13.13zM-18.75 -25.31h16.88v0.94h-16.88zM7.5 -25.31h11.25v0.94h-11.25zM-19.69 -24.38h17.81v0.94h-17.81zM8.44 -24.38h12.19v0.94h-12.19zM-20.63 -23.44h19.69v0.94h-19.69zM2.81 -23.44h0.94v0.94h-0.94zM7.5 -23.44h14.06v0.94h-14.06zM-22.5 -22.5h22.5v0.94h-22.5zM0.94 -22.5h3.75v0.94h-3.75zM6.56 -22.5h15.94v0.94h-15.94zM-23.44 -21.56h45.94v0.94h-45.94zM-24.38 -20.63h44.06v0.94h-44.06zM20.63 -20.63h0.94v0.94h-0.94zM-24.38 -19.69h43.13v0.94h-43.13zM-25.31 -18.75h44.06v0.94h-44.06zM-26.25 -17.81h39.38v0.94h-39.38zM14.06 -17.81h4.69v0.94h-4.69zM-27.19 -16.88h39.38v0.94h-39.38zM15 -16.88h2.81v0.94h-2.81zM-27.19 -15.94h40.31v0.94h-40.31zM14.06 -15.94h3.75v0.94h-3.75zM-28.13 -15h45v0.94h-45zM-28.13 -14.06h41.25v0.94h-41.25zM14.06 -14.06h1.88v0.94h-1.88zM-29.06 -13.13h41.25v0.94h-41.25zM-29.06 -12.19h41.25v0.94h-41.25zM-29.06 -11.25h41.25v0.94h-41.25zM-29.06 -10.31h41.25v0.94h-41.25zM-29.06 -9.38h40.31v0.94h-40.31zM-29.06 -8.44h39.38v0.94h-39.38zM26.25 -8.44h1.88v0.94h-1.88zM-29.06 -7.5h39.38v0.94h-39.38zM23.44 -7.5h0.94v0.94h-0.94zM25.31 -7.5h3.75v0.94h-3.75zM-29.06 -6.56h38.44v0.94h-38.44zM22.5 -6.56h5.63v0.94h-5.63zM-29.06 -5.63h38.44v0.94h-38.44zM22.5 -5.63h3.75v0.94h-3.75zM-29.06 -4.69h38.44v0.94h-38.44zM23.44 -4.69h0.94v0.94h-0.94zM-29.06 -3.75h38.44v0.94h-38.44zM-29.06 -2.81h38.44v0.94h-38.44zM-29.06 -1.88h38.44v0.94h-38.44zM-29.06 -0.94h4.69v0.94h-4.69zM-23.44 -0.94h30v0.94h-30zM7.5 -0.94h1.88v0.94h-1.88zM28.13 -0.94h0.94v0.94h-0.94zM-29.06 0h3.75v0.94h-3.75zM-22.5 0h28.13v0.94h-28.13zM8.44 0h1.88v0.94h-1.88zM27.19 0h1.88v0.94h-1.88zM-29.06 0.94h2.81v0.94h-2.81zM-22.5 0.94h27.19v0.94h-27.19zM8.44 0.94h2.81v0.94h-2.81zM27.19 0.94h1.88v0.94h-1.88zM-29.06 1.88h1.88v0.94h-1.88zM-22.5 1.88h27.19v0.94h-27.19zM9.38 1.88h0.94v0.94h-0.94zM20.63 1.88h0.94v0.94h-0.94zM28.13 1.88h0.94v0.94h-0.94zM-29.06 2.81h0.94v0.94h-0.94zM-22.5 2.81h26.25v0.94h-26.25zM19.69 2.81h2.81v0.94h-2.81zM28.13 2.81h0.94v0.94h-0.94zM-29.06 3.75h0.94v0.94h-0.94zM-22.5 3.75h25.31v0.94h-25.31zM11.25 3.75h0.94v0.94h-0.94zM19.69 3.75h3.75v0.94h-3.75zM28.13 3.75h0.94v0.94h-0.94zM-29.06 4.69h0.94v0.94h-0.94zM-23.44 4.69h6.56v0.94h-6.56zM-15.94 4.69h17.81v0.94h-17.81zM10.31 4.69h2.81v0.94h-2.81zM18.75 4.69h4.69v0.94h-4.69zM28.13 4.69h0.94v0.94h-0.94zM-29.06 5.63h0.94v0.94h-0.94zM-23.44 5.63h5.63v0.94h-5.63zM-15 5.63h16.88v0.94h-16.88zM10.31 5.63h2.81v0.94h-2.81zM17.81 5.63h6.56v0.94h-6.56zM27.19 5.63h1.88v0.94h-1.88zM-29.06 6.56h1.88v0.94h-1.88zM-22.5 6.56h4.69v0.94h-4.69zM-15 6.56h16.88v0.94h-16.88zM10.31 6.56h2.81v0.94h-2.81zM16.88 6.56h8.44v0.94h-8.44zM26.25 6.56h2.81v0.94h-2.81zM-29.06 7.5h2.81v0.94h-2.81zM-22.5 7.5h5.63v0.94h-5.63zM-15.94 7.5h17.81v0.94h-17.81zM10.31 7.5h3.75v0.94h-3.75zM15.94 7.5h13.13v0.94h-13.13zM-29.06 8.44h1.88v0.94h-1.88zM-23.44 8.44h5.63v0.94h-5.63zM-16.88 8.44h19.69v0.94h-19.69zM11.25 8.44h17.81v0.94h-17.81zM-29.06 9.38h2.81v0.94h-2.81zM-22.5 9.38h0.94v0.94h-0.94zM-20.63 9.38h1.88v0.94h-1.88zM-15.94 9.38h19.69v0.94h-19.69zM8.44 9.38h0.94v0.94h-0.94zM10.31 9.38h6.56v0.94h-6.56zM17.81 9.38h11.25v0.94h-11.25zM-29.06 10.31h2.81v0.94h-2.81zM-15 10.31h18.75v0.94h-18.75zM6.56 10.31h9.38v0.94h-9.38zM19.69 10.31h9.38v0.94h-9.38zM-29.06 11.25h2.81v0.94h-2.81zM-15 11.25h19.69v0.94h-19.69zM5.63 11.25h3.75v0.94h-3.75zM11.25 11.25h3.75v0.94h-3.75zM20.63 11.25h7.5v0.94h-7.5zM-29.06 12.19h3.75v0.94h-3.75zM-22.5 12.19h0.94v0.94h-0.94zM-14.06 12.19h22.5v0.94h-22.5zM12.19 12.19h3.75v0.94h-3.75zM22.5 12.19h5.63v0.94h-5.63zM-28.13 13.13h3.75v0.94h-3.75zM-23.44 13.13h2.81v0.94h-2.81zM-14.06 13.13h23.44v0.94h-23.44zM11.25 13.13h7.5v0.94h-7.5zM23.44 13.13h4.69v0.94h-4.69zM-28.13 14.06h6.56v0.94h-6.56zM-13.13 14.06h32.81v0.94h-32.81zM20.63 14.06h0.94v0.94h-0.94zM22.5 14.06h4.69v0.94h-4.69zM-27.19 15h3.75v0.94h-3.75zM-13.13 15h39.38v0.94h-39.38zM-26.25 15.94h1.88v0.94h-1.88zM-12.19 15.94h37.5v0.94h-37.5zM-11.25 16.88h35.63v0.94h-35.63zM-10.31 17.81h33.75v0.94h-33.75zM-9.38 18.75h31.88v0.94h-31.88zM-8.44 19.69h0.94v0.94h-0.94zM-5.63 19.69h27.19v0.94h-27.19zM-3.75 20.63h24.38v0.94h-24.38zM-2.81 21.56h24.38v0.94h-24.38zM-3.75 22.5h25.31v0.94h-25.31zM-4.69 23.44h25.31v0.94h-25.31zM-5.63 24.38h24.38v0.94h-24.38zM-4.69 25.31h22.5v0.94h-22.5zM-3.75 26.25h16.88v0.94h-16.88zM14.06 26.25h1.88v0.94h-1.88zM-3.75 27.19h15.94v0.94h-15.94zM-2.81 28.13h1.88v0.94h-1.88zM0 28.13h0.94v0.94h-0.94zM7.5 28.13h2.81v0.94h-2.81z';
// 每种画法四个颜色：夜里的海、夜里的陆地、白天的海、白天的陆地；ring 是球的外缘（深色标签栏里不丢轮廓），paper 给告警点描边
const LOOK = {
  deep:   { sea: '#141413', land: '#3a3833', daySea: '#c9a66b', dayLand: '#e8cf9f', ring: '#e8cf9f', paper: '#0a0a09', bad: '#ef6a5a' },
  ink:    { sea: '#2a2620', land: '#5a5145', daySea: '#efe8d8', dayLand: '#9b5a2b', ring: '#1f1a14', paper: '#efe8d8', bad: '#a8322a' },
};

export function iconSvg(style, bad, ms = Date.now()) {
  const L = LOOK[style] || LOOK.deep;
  const p = phase(ms), rot = p.rot, cosA = Math.max(p.cosA, -0.72);   // 半夜也留一道细月牙，不让整颗黑成一个圆片
  // 太阳快到正上方时半椭圆退化成整圆，直接画满，免得方位角乱跳
  const lit = cosA > 0.995 ? `<circle r="${R}"/>` : `<path transform="rotate(${rot.toFixed(1)})" d="${litPath(R, cosA)}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-32 -32 64 64">
<defs><clipPath id="o"><circle r="${R}"/></clipPath><clipPath id="d">${lit}</clipPath></defs>
<g clip-path="url(#o)"><circle r="${R}" fill="${L.sea}"/><path d="${LAND}" fill="${L.land}"/>
<g clip-path="url(#d)"><circle r="${R}" fill="${L.daySea}"/><path d="${LAND}" fill="${L.dayLand}"/></g></g>
<circle r="${R - 1}" fill="none" stroke="${L.ring}" stroke-width="2.4"/>
${bad ? `<circle cx="19" cy="-19" r="12" fill="${L.paper}"/><circle cx="19" cy="-19" r="9" fill="${L.bad}"/>` : ''}</svg>`;
}

const cur = { style: 'deep', bad: false };
let link;
export function setFavicon(o = {}) {
  Object.assign(cur, o);
  if (typeof document === 'undefined') return;
  link ||= document.querySelector('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.append(link);
  }
  link.type = 'image/svg+xml';
  link.href = 'data:image/svg+xml,' + encodeURIComponent(iconSvg(cur.style, cur.bad));
}
if (typeof document !== 'undefined') {
  setFavicon();
  setInterval(() => setFavicon(), 60e3);
}
