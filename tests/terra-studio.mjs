// node tests/terra-studio.mjs [--shots 目录]：先测纯逻辑，再用无头 Chrome 走一遍（合成数据，不联网、不读真实文件）。
// 需要 Chrome 和 playwright-core，可用 PLAYWRIGHT_CORE 指定模块路径；--logic 只测纯逻辑。
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHOICES, awayText, captionLine, clockOf, dayOf, diffTrouble, findTrouble, normalizePrefs, resolveTier, sunTimes, troubleText } from '../web/terra-studio.js';

const NOW = 1_766_000_000;                 // 上海 2025-12-18 03:33:20
let ran = 0;
const test = async (name, fn) => { await fn(); ran++; console.log('ok', name); };

await test('偏好：坏数据逐项退回默认，默认画质为 fine，历史 status 平滑回退为 clock，认识的保留', () => {
  const d = normalizePrefs(null);
  assert.equal(d.quality, 'fine');
  assert.deepEqual(CHOICES.keep, ['none', 'clock']);
  assert.deepEqual(normalizePrefs('x'), d);
  assert.deepEqual(normalizePrefs({ idle: 2, keep: 'status', wake: 'no', quality: {}, extra: 1 }), { ...d, keep: 'clock' });
  assert.deepEqual(normalizePrefs({ idle: 2, keep: 'none', wake: 'no', quality: {}, extra: 1 }), { ...d, keep: 'none' });
  for (const k of Object.keys(CHOICES)) for (const v of CHOICES[k]) assert.equal(normalizePrefs(JSON.parse(JSON.stringify({ [k]: v })))[k], v);
});
await test('日出日落：对得上上海的公布时刻，极昼极夜不出错，全年白天都在一天之内', () => {
  const near = (day, up, dn) => { const m = s => +s.slice(0, 2) * 60 + +s.slice(3), t = sunTimes(day); assert.ok(Math.abs(t[0] * 60 - m(up)) <= 2 && Math.abs(t[1] * 60 - m(dn)) <= 2, day + ' ' + t); };
  near('2026-12-21', '06:49', '16:56'); near('2026-06-21', '04:51', '19:01');
  const far = { lat: 78, lon: 15.6, tzOff: 3600 };
  assert.deepEqual(sunTimes('2026-06-21', far), [0, 24]); assert.equal(sunTimes('2026-12-21', far), null);
  for (let d = 0; d < 366; d++) { const [a, b] = sunTimes(new Date(Date.UTC(2028, 0, 1 + d)).toISOString().slice(0, 10)); assert.ok(a > 4 && a < 7.2 && b > 16.5 && b < 19.3 && b > a); }
});
await test('画质：手选的不被自动改；电量低省电；降档封底', () => {
  assert.equal(resolveTier('fine', { battery: { charging: false, level: 0.05 }, slow: 9 }).tier, 'fine');
  assert.equal(resolveTier('auto').tier, 'fine');
  assert.equal(resolveTier('auto', { battery: { charging: false, level: 0.2 } }).tier, 'saver');
  assert.equal(resolveTier('auto', { battery: { charging: true, level: 0.05 } }).tier, 'fine');
  assert.deepEqual([0, 1, 2, 9].map(slow => resolveTier('auto', { slow }).tier), ['fine', 'balanced', 'saver', 'saver']);
});
const site = (name, state) => ({ name, state });
await test('异常：只报新冒出来的，恢复后再停会再报', () => {
  let r = diffTrouble(new Set(), { sites: [site('a', 'down'), site('b', 'ok')] });
  r = diffTrouble(r.seen, { sites: [site('a', 'down'), site('b', 'slow')] }); assert.equal(r.fresh.length, 0);
  r = diffTrouble(r.seen, { sites: [site('a', 'down'), site('b', 'down')] }); assert.deepEqual(r.fresh.map(x => x.text), ['b 停机']);
  r = diffTrouble(r.seen, { sites: null }); r = diffTrouble(r.seen, { sites: [site('a', 'down'), site('b', 'down')] }); assert.equal(r.fresh.length, 0);
  r = diffTrouble(r.seen, { sites: [site('a', 'down'), site('b', 'ok')] });
  r = diffTrouble(r.seen, { sites: [site('a', 'down'), site('b', 'down')] }); assert.equal(r.fresh.length, 1);
});
await test('异常：只认触发和升级的告警，采集中断也算，坏数据不抛', () => {
  const alerts = ['firing', 'escalated', 'resolved', 'reminder', 'deploy'].map((event, i) => ({ ts: NOW + i, event, title: event }));
  assert.equal(findTrouble({ alerts }).size, 2);
  assert.ok(findTrouble({ ts: NOW - 181, now: NOW }).has('stale'));
  assert.ok(!findTrouble({ ts: NOW - 60, now: NOW }).has('stale'));
  for (const bad of [null, undefined, 1, {}, { sites: {}, alerts: 'x' }, { sites: [null], alerts: [null] }]) assert.equal(findTrouble(bad).size, 0);
});
await test('隐私：没有明确说“不隐私”就不出站名和标题', () => {
  const list = [...findTrouble({ sites: [site('secret-site', 'down')], alerts: [{ ts: 1, event: 'firing', title: 'secret-title' }] }).values()];
  for (const p of [true, undefined, null]) assert.doesNotMatch(troubleText(list, p), /secret/);
  assert.match(troubleText(list, false), /secret-site 停机，secret-title/);
});
await test('沉浸字幕只有个数；看别的日子时说明在回放；上海日界', () => {
  const state = { sites: [site('secret-site', 'down'), site('b', 'ok')] };
  assert.deepEqual(captionLine({ state, day: dayOf(NOW), now: NOW, events: Array(1234) }), { text: '1 个站点停机　今天 1,234 个请求', bad: '1 个站点停机' });
  assert.equal(captionLine({ state: { sites: [site('a', 'ok'), site('b', null)] }, now: NOW }).text, '正常站点 1/2');
  assert.equal(captionLine({ state, day: '2025-12-01', now: NOW }).text, '正在回放 12月1日');
  assert.equal(dayOf(Date.UTC(2025, 0, 1, 16) / 1000), '2025-01-02');
  assert.equal(clockOf(Date.UTC(2025, 0, 1, 16) / 1000), '00:00');
  assert.equal(awayText(600, 12), '已离开 10 分钟，期间有 12 个请求');
  assert.equal(awayText(7500, null), '已离开 2 小时 5 分');
});
if (process.argv.includes('--logic')) process.exit();

// ───────── 浏览器 ─────────
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || process.env.HOME + '/.npm/_npx/9833c18b2d85bc59/node_modules/playwright-core');
const WEB = normalize(fileURLToPath(new URL('../web/', import.meta.url)));
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'";
// 真页面的版面（index.html + 两份样式），换掉 globe.js：只测这个模块，不受别的模块改动牵连
const harness = async () => (await readFile(join(WEB, 'index.html'), 'utf8')).replace('src="globe.js"', 'src="__h.js"').replace('class="intro"', 'class="ready"').replace(/<link rel="preload"[^>]*>/g, '');
const HJS = `import { installStudio } from './terra-studio.js';
const T = window.T = { state: { now: Date.now()/1000, ts: Date.now()/1000, sites: [{name:'secret-site',state:'ok'},{name:'b',state:'ok'}] }, privacy: true, locked: false, polls: 0, keys: [], resizes: 0, clicks: 0, events: [] };
const day = t => new Date((t+28800)*1000).toISOString().slice(0,10);
T.ctx = { get state(){return T.state}, get privacy(){return T.privacy}, get locked(){return T.locked}, get events(){return T.events}, get now(){return T.now||Date.now()/1000}, get day(){return T.day||day(T.now||Date.now()/1000)},
  feed: { state: async () => { T.polls++; if (T.down) throw Error('x'); return T.next || T.state; } } };
addEventListener('keydown', e => T.keys.push(e.key)); addEventListener('resize', () => T.resizes++); addEventListener('click', () => T.clicks++);
document.getElementById('boot').remove();
document.documentElement.dataset.style = new URLSearchParams(location.search).get('style') || 'deep';
T.rt = installStudio(T.ctx); T.same = installStudio(T.ctx) === T.rt;`;
const srv = createServer(async (q, r) => {
  try {
    const path = new URL(q.url, 'http://x').pathname, f = normalize(join(WEB, path));
    if (!f.startsWith(WEB.replace(/\/$/, '') + sep)) throw 0;
    const body = path === '/' ? await harness() : path === '/__h.js' ? HJS : await readFile(f);
    r.writeHead(200, { 'Content-Type': path === '/' ? 'text/html' : MIME[extname(f)] || 'application/octet-stream', 'Content-Security-Policy': CSP }).end(body);
  } catch { r.writeHead(404).end(); }
});
srv.listen(0, '127.0.0.1'); await once(srv, 'listening');
const URL0 = `http://127.0.0.1:${srv.address().port}/`;
const i = process.argv.indexOf('--shots'), SHOTS = i > 0 ? process.argv[i + 1] : null;
if (SHOTS) await mkdir(SHOTS, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist'] });
async function open({ style = 'deep', w = 1440, h = 900, clock = true, ...o } = {}) {
  const c = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...o }), page = await c.newPage();
  page.errs = []; page.on('pageerror', e => page.errs.push(e.message)); page.on('console', m => m.type() === 'error' && page.errs.push(m.text()));
  if (clock) await page.clock.install();
  await page.goto(URL0 + '?style=' + style); await page.waitForFunction(() => window.T?.rt);
  page.mode = () => page.evaluate(() => T.rt.mode);
  page.done = async () => { assert.deepEqual(page.errs, []); await c.close(); };
  return page;
}
const shown = (page, sel) => page.locator(sel).evaluate(e => getComputedStyle(e).visibility === 'visible');
try {
  await test('运行时接口：暴露 standalone/canInstall/measureFps 与统一沉浸入口', async () => {
    const p = await open();
    const api = await p.evaluate(() => ({
      same: T.same,
      demoAlias: T.rt.demo === T.rt.rest,
      hasStandalone: typeof T.rt.standalone === 'boolean',
      hasCanInstall: typeof T.rt.canInstall === 'boolean',
      hasMeasureFps: typeof T.rt.measureFps === 'function',
      noLeaveBtn: !document.querySelector('.ts-leave'),
    }));
    assert.deepEqual(api, { same: true, demoAlias: true, hasStandalone: true, hasCanInstall: true, hasMeasureFps: true, noLeaveBtn: true });
    await p.done();
  });
  await test('闲置：到点淡去，动一下全回来，说出离开多久；锁着和开着窗时不淡', async () => {
    const p = await open();
    await p.evaluate(() => { T.locked = true; }); await p.clock.runFor(400e3); assert.equal(await p.mode(), null);
    await p.evaluate(() => {
      T.locked = false;
      const d = document.createElement('dialog'); d.id = 'test-dlg'; document.body.append(d); d.showModal();
    });
    await p.clock.runFor(400e3); assert.equal(await p.mode(), null);
    await p.evaluate(() => { document.getElementById('test-dlg')?.remove(); });
    await p.clock.runFor(290e3); assert.equal(await p.mode(), null);
    await p.clock.runFor(16e3); assert.equal(await p.mode(), 'idle');
    await p.waitForTimeout(1400); assert.equal(await shown(p, '.deck'), false);
    await p.evaluate(() => { T.events = [1, 2, 3].map(() => ({ t: Date.now() / 1000 + 1 })); });
    await p.clock.runFor(240e3);
    await p.mouse.move(300, 300); await p.mouse.move(305, 300); assert.equal(await p.mode(), 'idle');
    await p.mouse.move(400, 400); assert.equal(await p.mode(), null);
    assert.ok(await shown(p, '.deck'));
    assert.match(await p.locator('.ts-toast').innerText(), /已离开 4 分钟，期间有 3 个请求/);
    await p.clock.runFor(8e3); assert.equal(await p.locator('.ts-toast').count(), 0);
    await p.done();
  });
  await test('统一沉浸：动鼠标不退；按键与 Esc 退出且不漏给页面；点击不碰到下面；无结束演示按钮', async () => {
    const p = await open(); await p.evaluate(() => { T.rt.rest(); T.keys.length = 0; });
    assert.equal(await p.locator('.ts-leave').count(), 0);
    await p.clock.runFor(3e3); await p.mouse.move(10, 10); await p.mouse.move(500, 500); assert.equal(await p.mode(), 'still');
    await p.keyboard.press('2'); assert.equal(await p.mode(), null); assert.deepEqual(await p.evaluate(() => T.keys), []);
    await p.evaluate(() => { T.rt.demo(); T.keys.length = 0; });
    assert.equal(await p.mode(), 'still');
    await p.keyboard.press('Escape'); assert.equal(await p.mode(), null); assert.deepEqual(await p.evaluate(() => T.keys), []);
    await p.evaluate(() => T.rt.rest()); const b = await p.locator('#terra').boundingBox();
    await p.evaluate(() => { document.querySelector('#terra').onclick = () => { T.hit = 1; }; });
    await p.mouse.click(b.x + 3, b.y + 3); assert.equal(await p.mode(), null); assert.ok(!await p.evaluate(() => T.hit));
    await p.clock.runFor(600); await p.mouse.click(b.x + 3, b.y + 3); assert.ok(await p.evaluate(() => T.hit));
    await p.done();
  });
  await test('异常唤醒：新停的站把界面叫回来，隐私时不出站名，没人看见前一直在', async () => {
    const p = await open(), down = () => p.evaluate(() => { T.state = { ...T.state, now: Date.now() / 1000, ts: Date.now() / 1000, sites: [{ name: 'secret-site', state: 'down' }, { name: 'b', state: 'ok' }] }; });
    await p.evaluate(() => T.rt.rest()); await down(); await p.clock.runFor(6e3);
    assert.equal(await p.mode(), null);
    const t = await p.locator('.ts-toast').innerText(); assert.match(t, /有站点停机/); assert.doesNotMatch(await p.locator('body').innerHTML(), /secret/);
    await p.clock.runFor(900e3); assert.equal(await p.mode(), null); assert.equal(await p.locator('.ts-toast.ask').count(), 1);
    await p.getByRole('button', { name: '继续沉浸' }).click(); assert.equal(await p.mode(), 'still');
    await p.clock.runFor(20e3); assert.equal(await p.mode(), 'still');          // 同一件事不再叫
    await p.evaluate(() => { T.rt.exit(); T.privacy = false; T.state = { ...T.state, sites: [{ name: 'secret-site', state: 'ok' }] }; T.rt.rest(); });
    await down(); await p.clock.runFor(6e3); assert.match(await p.locator('.ts-toast').innerText(), /secret-site 停机/);
    await p.done();
  });
  await test('关掉唤醒就安静；面板状态不更新时自己补取；连不上会说', async () => {
    const p = await open(); await p.evaluate(() => { T.rt.set('wake', false); T.rt.rest(); T.state = { ...T.state, sites: [{ name: 'b', state: 'down' }] }; });
    await p.clock.runFor(20e3); assert.equal(await p.mode(), 'still');
    await p.evaluate(() => { T.rt.exit(); T.rt.set('wake', true); T.state = { sites: [{ name: 'b', state: 'ok' }] }; T.rt.rest(); T.next = { sites: [{ name: 'b', state: 'down' }] }; });
    for (let k = 0; k < 14; k++) await p.clock.runFor(5e3);
    assert.equal(await p.mode(), null); assert.ok(await p.evaluate(() => T.polls) <= 2);
    await p.evaluate(() => { T.down = true; T.rt.rest(); }); for (let k = 0; k < 50; k++) await p.clock.runFor(5e3);
    assert.match(await p.locator('.ts-toast').innerText(), /连接已断开/);
    await p.done();
  });
  await test('画质：封顶倍率并让引擎重排，省电带低功耗节拍，能还原，记得住且只记偏好', async () => {
    const p = await open(), q = v => p.evaluate(v => { T.rt.set('quality', v); return [T.rt.quality.ratio, document.body.classList.contains('economy'), T.resizes]; }, v);
    assert.deepEqual(await q('balanced'), [1.5, false, 1]); assert.deepEqual(await q('saver'), [1.25, true, 2]); assert.deepEqual(await q('fine'), [2, false, 3]);
    await q('saver');
    assert.deepEqual(await p.evaluate(() => Object.keys(localStorage)), ['terra-studio']);
    assert.deepEqual(Object.keys(JSON.parse(await p.evaluate(() => localStorage['terra-studio']))).sort(), Object.keys(CHOICES).sort());
    await p.reload(); await p.waitForFunction(() => window.T?.rt); assert.equal(await p.evaluate(() => T.rt.quality.ratio), 1.25);
    assert.deepEqual(await p.evaluate(async () => [(await caches.keys()).length, (await navigator.serviceWorker.getRegistrations()).length]), [0, 0]);
    await p.done();
  });
  await test('可安装：Chrome 认清单和图标，没有报安装错误', async () => {
    const p = await open({ clock: false }), cdp = await p.context().newCDPSession(p);
    const m = await cdp.send('Page.getAppManifest'); assert.deepEqual(m.errors, []); assert.match(m.url, /studio\/manifest\.json$/);
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    assert.deepEqual(installabilityErrors.map(e => e.errorId).filter(e => e !== 'in-incognito'), []);   // 测试用的是无痕上下文
    await p.done();
  });
  for (const [style, w, h] of [['deep', 1440, 900], ['ink', 1440, 900], ['deep', 390, 844], ['ink', 390, 844]])
    await test(`沉浸时钟 ${style} ${w}×${h}：底部居中独立数字，无太阳线与多余行`, async () => {
      const p = await open({ style, w, h, clock: false });
      const o = await p.evaluate(() => {
        T.now = Date.UTC(2026, 11, 20, 6, 45) / 1000;
        T.rt.set('keep', 'clock'); T.rt.rest();
        const t = document.querySelector('.ts-cap time');
        const r = t.getBoundingClientRect(), cs = getComputedStyle(t);
        return {
          text: t.textContent,
          centerErr: Math.abs((r.left + r.right) / 2 - innerWidth / 2),
          inBounds: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
          fontSize: parseFloat(cs.fontSize),
          fontWeight: cs.fontWeight,
          legacy: document.querySelectorAll('.ts-day,.ts-sun,.ts-edge,.ts-date,.ts-line,.ts-leave').length,
          lift: document.documentElement.dataset.globeLift,
        };
      });
      assert.equal(o.text, '14:45');
      assert.ok(o.centerErr <= 4, '水平居中偏差 ' + o.centerErr);
      assert.ok(o.inBounds, '越界');
      assert.ok(o.fontSize >= 30 && o.fontSize <= 42, '字号范围 ' + o.fontSize);
      assert.equal(o.fontWeight, '300');
      assert.equal(o.legacy, 0);
      assert.equal(o.lift, '0.03');
      if (SHOTS) await p.screenshot({ path: join(SHOTS, `clock-${style}-${w}.png`) });
      await p.evaluate(() => { T.rt.set('keep', 'none'); });
      assert.equal(await p.evaluate(() => document.querySelector('.ts-cap').hidden), true);
      assert.equal(await p.evaluate(() => document.documentElement.dataset.globeLift), '0');
      await p.evaluate(() => T.rt.exit());
      assert.equal(await p.evaluate(() => document.documentElement.dataset.globeLift), undefined);
      await p.done();
    });
} finally { await browser.close(); srv.close(); }
console.log(`全部通过：${ran} 项`);
