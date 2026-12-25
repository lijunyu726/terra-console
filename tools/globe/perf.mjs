// 用法：node perf.mjs [宽] [高]；一个页面里把两种风格轮一遍：每种测默认视角、拉到最近（缩放 3.2）的帧数，以及切到下一种那 1 秒的帧数
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.HOME + '/.npm/_npx/9833c18b2d85bc59/node_modules/playwright-core');
const [w = '1600', h = '950'] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist'] });
const mobile = +w < 600;
const p = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: mobile ? 3 : 2, isMobile: mobile, hasTouch: mobile, reducedMotion: process.env.REDUCED ? 'reduce' : 'no-preference' });
const logs = [];
p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text()); });
p.on('pageerror', e => logs.push('pageerror: ' + e.message));
await p.goto(`${process.env.GLOBE_URL || 'http://127.0.0.1:8899/'}?style=deep`, { waitUntil: 'load' });
await p.waitForTimeout(9000);
const fps = () => p.evaluate(() => new Promise(r => { let n = 0, worst = 0, last = performance.now(); const t0 = last; const f = () => { const t = performance.now(); worst = Math.max(worst, t - last); last = t; n++; if (t - t0 < 1000) requestAnimationFrame(f); else r([n, Math.round(worst)]); }; requestAnimationFrame(f); }));
const S = ['deep', 'ink'], out = {};
for (let i = 0; i < S.length; i++) {
  const s = S[i], nx = S[(i + 1) % S.length];
  await p.evaluate(s => { window.__globe.setStyle(s); window.__globe.look(28, 116, 1); }, s);
  await p.waitForTimeout(2400);
  const z1 = await fps();
  await p.evaluate(() => window.__globe.look(30, 118, 3.2));
  await p.waitForTimeout(800);
  const z3 = await fps();
  await p.evaluate(() => window.__globe.look(28, 116, 1));
  await p.waitForTimeout(600);
  const tr = await p.evaluate(nx => new Promise(r => { window.__globe.setStyle(nx); let n = 0, worst = 0, last = performance.now(); const t0 = last; const f = () => { const t = performance.now(); worst = Math.max(worst, t - last); last = t; n++; if (t - t0 < 1000) requestAnimationFrame(f); else r([n, Math.round(worst)]); }; requestAnimationFrame(f); }), nx);
  await p.waitForTimeout(1200);
  out[s] = { z1, z3, ['→' + nx]: tr };
}
console.log(JSON.stringify({ out, logs }, null, 0));
await b.close();
