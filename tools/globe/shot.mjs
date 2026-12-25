// 用法：node shot.mjs <名字> [宽] [高] [等待毫秒] [风格] [js]；REDUCED=1 模拟“减少动态效果”；GLOBE_Q='&demo=1&d=2026-10-19' 追加地址参数
// 先等 wait 毫秒，再执行 js（可以是 async 表达式），再等 1.5 秒，测 1 秒帧数并截图到 shots/<名字>.png
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.HOME + '/.npm/_npx/9833c18b2d85bc59/node_modules/playwright-core');
const [name = 'a', w = '1600', h = '950', wait = '6000', style = 'deep', js = ''] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist'] });
const mobile = +w < 600;
const p = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: mobile ? 3 : 2, isMobile: mobile, hasTouch: mobile, reducedMotion: process.env.REDUCED ? 'reduce' : 'no-preference' });
const logs = [];
p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text()); });
p.on('pageerror', e => logs.push('pageerror: ' + e.message));
await p.goto(`${process.env.GLOBE_URL || "http://127.0.0.1:8899/"}?style=${style}${process.env.GLOBE_Q || ''}`, { waitUntil: 'load' });
await p.waitForTimeout(+wait);
if (js) { await p.evaluate(js); await p.waitForTimeout(1500); }
const fps = await p.evaluate(() => new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 1000) requestAnimationFrame(f); else r(n); }; requestAnimationFrame(f); }));
const info = await p.evaluate(() => { const g = window.__globe; return g ? { style: g.style, day: g.day, live: g.live, events: g.events, dayMs: Math.round(g.dayMs), simT: g.simT, arcs: g.arcs, cap: g.caption } : null; });
await p.screenshot({ path: `shots/${name}.png` });
console.log(JSON.stringify({ fps, info, logs }));
await b.close();
