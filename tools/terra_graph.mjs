// 依赖图的浏览器检查：node tools/terra_graph.mjs [截图目录]
// 不起服务、不联网：请求全部拦下来，从 web/ 里读静态文件，数据是这里编的。带和线上一样的 CSP。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), out = process.argv[2];
const npx = join(process.env.HOME, '.npm/_npx');
const dir = readdirSync(npx).map(d => join(npx, d, 'node_modules/playwright-core')).find(p => { try { return readFileSync(p + '/package.json'); } catch { return false; } });
if (!dir) throw new Error('本机没有 playwright-core');
const { chromium } = createRequire(import.meta.url)(dir);
if (out) mkdirSync(out, { recursive: true });

const HTML = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="globe.css"><link rel="stylesheet" href="panel.css"></head><body><button id="from">打开</button></body></html>';
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'";
const TYPE = { '.js': 'text/javascript', '.css': 'text/css' };

// 在页面里执行：编一份状态和事件
function setup() {
  const now = 1766037000, t0 = now - (now + 28800) % 86400;
  const S = (name, more) => ({ name, host: name + '.example.com', state: 'ok', code: 200, ms: 24, cert_days: 60, deps: [], up: [], root: null, err: '', ...more });
  const u = (name, ok = true, up_days = 6) => ({ name, ok, kind: 'unit', ...(ok ? { up_days } : {}) });
  const state = {
    ts: now - 20, now,
    sites: [
      S('home', { root: '/srv/home' }),
      S('chat', { up: [{ p: 8080, on: true, svc: 'chat-server' }], deps: [u('chat-server'), u('message-bridge-long-name'), { name: 'chat-box', ok: true, kind: 'container', up_days: 2 }] }),
      S('blog', { up: [{ p: 8090, on: true, svc: 'page-render' }], deps: [u('page-render')] }),
      S('shop', { state: 'down', code: 502, err: '停了：queue-worker', down_since: now - 4200, up: [{ p: 3000, on: false, svc: 'queue-worker' }], deps: [u('queue-worker', false)] }),
      S('api', { state: 'down', code: 200, down_since: now - 4100, err: '停了：queue-worker', up: [{ p: 8090, on: true, svc: 'page-render' }], deps: [u('page-render'), u('queue-worker', false)] }),
      S('docs', { state: 'slow', ms: 1840, up: [{ p: 4100, on: true, svc: null }] }), S('panel', { cert_days: 9 }),
    ],
    services: [{ name: 'chat-server', st: 'run', up_days: 6 }, { name: 'page-render', st: 'run', up_days: 6 }, { name: 'queue-worker', st: 'failed' }, { name: 'nightly-backup', st: 'done' }],
    system: { containers: [{ name: 'chat-box', up: true }, { name: 'old-box', up: false }], failed: ['queue-worker'] },
    ports: [{ p: 8080, proto: 'tcp', x: 'local', svc: 'chat-server' }], labels: { 'page-render': '页面渲染' },
    mem_top: [{ name: 'chat-server', cpu: 1.8, rss: 6.1e8 }, { name: 'page-render', cpu: 0.4, rss: 4.6e8 }],
  };
  const events = [];
  for (let i = 0; i < 900; i++) events.push({ t: t0 + (i * 7919) % (now - t0), site: state.sites[i % 7].name, st: i % 97 ? 200 : 502, ua: i % 3 ? 'bot' : 'web', v: i });
  window.keys = 0;
  addEventListener('keydown', () => window.keys++);
  window.ctx = { state, events, now, day: '2025-12-18', privacy: false, feed: { state: async () => ({ ...structuredClone(state), now: now + 30, ts: now + 20 }) } };
  window.open2 = async more => { const { openPanel } = await import('./terra-graph.js'); document.querySelector('.tg')?.close(); await new Promise(r => setTimeout(r, 30)); await openPanel({ ...window.ctx, ...more }); };
}

const b = await chromium.launch({ channel: 'chrome' }), logs = [];
async function page(w, h, style) {
  const mobile = w < 600, p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile });
  p.on('console', m => ['error', 'warning'].includes(m.type()) && logs.push(m.text()));
  p.on('pageerror', e => logs.push(e.message));
  await p.route('**/*', r => {
    const path = new URL(r.request().url()).pathname;
    if (path === '/') return r.fulfill({ contentType: 'text/html', headers: { 'Content-Security-Policy': CSP }, body: HTML });
    try { return r.fulfill({ contentType: TYPE[extname(path)] || 'application/octet-stream', body: readFileSync(join(root, 'web', path)) }); } catch { return r.fulfill({ status: 404, body: '' }); }
  });
  await p.goto('http://localhost/');
  const ink = /cssText: `([^`]+)`/.exec(readFileSync(join(root, 'web/styles.js'), 'utf8'))[1];
  await p.evaluate(([s, css]) => { document.documentElement.dataset.style = s; const st = document.createElement('style'); st.textContent = css; document.head.append(st); }, [style, ink]);
  await p.evaluate(setup);
  return p;
}
const shot = (p, name) => out && p.screenshot({ path: join(out, name + '.png') });
const text = p => p.evaluate(() => document.querySelector('.tg').outerHTML);
const role = (p, r) => p.$$eval(`.tg-n[data-role=${r}] b`, e => e.map(x => x.textContent));

for (const [w, h] of [[1600, 950], [1366, 768], [900, 700], [390, 844]]) for (const style of ['deep', 'ink']) {
  const p = await page(w, h, style), tag = `${style}-${w}`;
  await p.focus('#from');
  await p.evaluate(() => open2());
  assert.equal(await p.textContent('.tg-head h3'), 'queue-worker', '停着的依赖默认选中');
  assert.deepEqual(await role(p, 'hit'), ['shop', 'api']);
  await p.waitForTimeout(350); await shot(p, tag + '-impact');
  assert.equal(await p.locator('.tg-e.lit').count(), 2, '牵连的线亮着');
  await p.setViewportSize({ width: w, height: h - 40 }); await p.waitForTimeout(80);
  assert.equal(await p.locator('.tg-e.lit').count(), 2, '改窗口大小后线还亮着');
  await p.setViewportSize({ width: w, height: h });
  const bad = await p.evaluate(() => {
    const d = document.querySelector('.tg'), f = d.querySelector('.tg-stage'), list = [...d.querySelectorAll('.tg-n')].map(e => e.getBoundingClientRect());
    const hit = list.some((a, i) => list.some((c, j) => j > i && a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1));
    return [hit && '节点重叠', d.scrollWidth > innerWidth && '弹层横向溢出', f.scrollWidth > f.clientWidth && '图横向溢出', d.querySelector('.tg-file').scrollWidth > d.querySelector('.tg-file').clientWidth && '档案横向溢出',
      [...d.querySelectorAll('header button,header input')].some(e => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < 0; }) && '按钮出界'].filter(Boolean);
  });
  assert.deepEqual(bad, [], tag);
  await p.click('.tg-n.site >> text=chat'); await p.waitForTimeout(350); await shot(p, tag + '-site');
  assert.deepEqual(await role(p, 'dep'), ['chat-server', 'message-bridge-long-name', 'chat-box']);
  if (w > 1500 || w < 600) {
    await p.click('.tg-back'); await p.click('.tg-t'); await p.waitForTimeout(350); await shot(p, tag + '-overview');
    assert.match(await text(p), /nightly-backup/);
  }
  if (w === 1600 && style === 'deep') {
    await p.click('text=依赖没记全'); assert.equal(await p.locator('.tg-n.site').count(), 2);
    await p.click('.tg-modes >> text=全部'); await p.fill('.tg-tools input', '页面渲染'); assert.equal(await p.locator('.tg-n.site').count(), 2);
    await p.fill('.tg-tools input', '什么都没有'); assert.match(await text(p), /没有符合的站点/); await p.fill('.tg-tools input', '');
    await p.focus('.tg-n.site'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter');
    assert.equal(await p.textContent('.tg-head h3'), 'chat');
    assert.equal(await p.evaluate(() => document.activeElement.dataset.id), 'site1', '选中后焦点还在节点上');
    await p.click('.tg-again'); await p.waitForFunction(() => document.querySelector('.tg-again').textContent === '重新取状态');
    assert.equal(await p.textContent('.tg-head h3'), 'chat', '刷新后保留选中');
    await p.click('.tg-sum'); await p.keyboard.press('p'); assert.equal(await p.evaluate(() => window.keys), 0, '按键不漏给页面');
  }
  // 隐私
  await p.evaluate(() => open2({ privacy: true }));
  for (const id of await p.$$eval('.tg-n', e => e.map(x => x.dataset.id))) {
    await p.evaluate(i => document.querySelector(`.tg-n[data-id=${i}]`).click(), id);
    const t = await text(p);
    for (const word of ['chat', 'queue', 'render', '渲染', 'bridge', 'example', '/srv', '8080', '8090', '3000', '4100', 'home', 'shop']) assert.ok(!t.includes(word), `${tag} 隐私漏了 ${word}`);
  }
  if (w === 1600 || w === 390) { await shot(p, tag + '-privacy'); }
  await p.keyboard.press('Escape'); await p.waitForTimeout(50);
  assert.equal(await p.locator('.tg').count(), 0, 'Esc 后销毁');
  // 回放、过期、没采到、没有事件
  await p.evaluate(() => open2({ day: '2025-12-10', now: ctx.now - 8 * 86400 })); assert.match(await p.textContent('.tg-note'), /正在回放 2025-12-10/);
  await p.evaluate(() => open2({ now: ctx.now + 3600 })); assert.match(await p.textContent('.tg-note'), /采集停在 1 小时前/);
  await p.evaluate(() => open2({ state: { ts: null, sites: null }, events: undefined, feed: undefined })); assert.match(await text(p), /没有采到站点/);
  await p.evaluate(() => open2({ events: undefined })); await p.evaluate(() => document.querySelector('.tg-n.site').click()); assert.match(await text(p), /没有取到访问记录/);
  await p.evaluate(() => Promise.all([open2(), open2()])); assert.equal(await p.locator('.tg').count(), 1, '连点只开一个');
  await p.close();
}
await b.close();
assert.deepEqual(logs, []);
console.log('依赖图浏览器检查通过：深空、水墨 × 四种宽度');
