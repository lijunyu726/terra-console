// node tests/terra-contract.mjs —— 纯净自托管模板端到端契约验收（真接口模式、锁屏、零假数据、纯净主屏无冗余抽屉、双主题控制中心、隐私联动、回放竞态、无 WebGL2 降级）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const require = createRequire(import.meta.url);
const PW = process.env.PLAYWRIGHT_CORE || `${process.env.HOME}/.npm/_npx/9833c18b2d85bc59/node_modules/playwright-core`;
const { chromium } = require(PW);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png',
  '.bin': 'application/octet-stream', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};

const T = Math.floor(Date.now() / 1000);
const TODAY = new Date((T + 28800) * 1000).toISOString().slice(0, 10);
const YESTERDAY = new Date((T + 28800 - 86400) * 1000).toISOString().slice(0, 10);

let requireAuth = false;
let delayYesterdayMs = 0;

const sampleEvents = [
  { t: T - 120, v: 1, site: 'www', kind: 'page', st: 200, b: 1400, ua: 'human', lat: 31.23, lon: 121.47, city: 'Shanghai', cc: 'CN', country: '中国', org: 'China Telecom', dc: false },
  { t: T - 60, v: 2, site: 'api', kind: 'api', st: 200, b: 820, ua: 'human', lat: 35.68, lon: 139.69, city: 'Tokyo', cc: 'JP', country: '日本', org: 'NTT', dc: false },
  { t: T - 30, v: 3, site: 'bare', kind: 'scan', st: 404, b: 220, ua: 'bot', lat: 50.11, lon: 8.68, city: 'Frankfurt am Main', cc: 'DE', country: '德国', org: 'Hetzner', dc: true },
];

function sendJson(res, code, data) {
  const buf = Buffer.from(JSON.stringify(data));
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length });
  res.end(buf);
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const p = u.pathname;
  if (p.startsWith('/api/') && requireAuth) {
    return sendJson(res, 401, { ok: false, error: '未登录' });
  }
  if (p === '/api/state') {
    return sendJson(res, 200, {
      ts: T - 3, now: T,
      sites: [
        { name: 'www', host: 'example.com', state: 'ok', code: 200, ms: 22, err: '', cert_days: 60, req: 120, ips: 18, deps: [{ name: 'nginx', ok: true, kind: 'unit', up_days: 12 }], up: [{ p: 8080, on: true, svc: 'web-app' }], root: '/srv/www' },
        { name: 'api', host: 'api.example.com', state: 'ok', code: 200, ms: 34, err: '', cert_days: 55, req: 85, ips: 11, deps: [{ name: 'api-svc', ok: true, kind: 'unit', up_days: 12 }], up: [{ p: 8081, on: true, svc: 'api-svc' }], root: null },
      ],
      server: { uptime_days: 12, cores: 4, cpu: 14, core_pct: [12, 16, 10, 18], mem: { used: 1.8e9, total: 3.6e9, cache: 4e8, free: 1.4e9, swap: { used: 0, total: 1e9 } }, disk: { used: 22e9, total: 40e9 }, io: { r_bps: 1024, w_bps: 2048 }, inode_pct: 12, load1: 0.25, swap_pct: 0, procs: 110 },
      net: { rx_bps: 1200, tx_bps: 800, rx_total: 1e9, tx_total: 8e8, tcp: 14, ssh_fail_today: 2 },
      ports: [{ p: 443, proto: 'tcp', x: 'open', svc: 'nginx' }, { p: 22, proto: 'tcp', x: 'open', svc: 'sshd' }],
      services: [{ name: 'terra-console', st: 'run', up_days: 12 }, { name: 'api-svc', st: 'run', up_days: 12, site: 'api', ports: [8081] }],
      host: { ip: '203.0.113.10', region: 'ap-east-1' },
      biz: { ts: T },
    });
  }
  if (p === '/api/traffic/days') {
    const h0 = Array(24).fill(0);
    return sendJson(res, 200, {
      updated: T,
      days: {
        [TODAY]: { req: 3, hum: 2, people: 2, bot: 1, scan: 0, dcua: 0, s4: 1, s5: 0, h5: h0, hh: h0, sites: { www: 1, api: 1, bare: 1 }, down: [] },
        [YESTERDAY]: { req: 12, hum: 8, people: 5, bot: 2, scan: 2, dcua: 0, s4: 2, s5: 0, h5: h0, hh: h0, sites: { www: 7, api: 3, bare: 2 }, down: [] },
      },
    });
  }
  if (p === '/api/traffic/day') {
    const day = u.searchParams.get('d');
    if (day === YESTERDAY && delayYesterdayMs > 0) await new Promise(r => setTimeout(r, delayYesterdayMs));
    return sendJson(res, 200, { day, events: day === TODAY ? sampleEvents : [], cursor: day === TODAY ? `${TODAY}:0` : null });
  }
  if (p === '/api/traffic/live') return sendJson(res, 200, { events: [], cursor: `${TODAY}:0`, now: T });
  if (p === '/api/metrics/day') {
    return sendJson(res, 200, { day: u.searchParams.get('d'), points: [[T - 60, 14, 50, 1200, 800, 0.25, 1024, 2048, 0, 55.0]] });
  }

  const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const full = path.resolve(WEB, rel);
  if (!full.startsWith(WEB) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  const buf = fs.readFileSync(full);
  res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream', 'Content-Length': buf.length });
  res.end(buf);
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist'] });

let passed = 0;
const check = (name, cond, detail = '') => {
  if (!cond) throw new Error(`FAIL [${name}] ${detail}`);
  passed++;
  console.log(`ok   ${name}`);
};

try {
  // 1. 未登录（401）进入星空锁屏，不回退假演示数据，控制中心锁定
  requireAuth = true;
  const lockCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const lockPage = await lockCtx.newPage();
  const lockErrs = [];
  lockPage.on('pageerror', e => lockErrs.push(e.message));
  await lockPage.goto(`${baseUrl}/?style=deep&nointro=1`, { waitUntil: 'load' });
  await lockPage.locator('#lock').waitFor({ timeout: 10000 });
  await lockPage.keyboard.press('.');
  check('未登录(401)展示星空登录框且控制中心保持锁定', (await lockPage.locator('#lock').isVisible()) && (await lockPage.locator('#ctrl-pop').isVisible()) === false && lockErrs.length === 0, lockErrs.join('; '));
  await lockCtx.close();

  // 2. 纯净主画面：无冗余顶栏/抽屉/搜索框，双主题切换、控制中心、日历、隐私模式、回放竞态均正常
  requireAuth = false;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(`${baseUrl}/?style=deep&nointro=1`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__globe?.ctrl && !!window.__globe?.disc?.r, { timeout: 15000 });
  await page.waitForTimeout(300);

  const stripped = await page.evaluate(() => ({
    dock: !!document.getElementById('dock'),
    sheet: !!document.getElementById('ws-sheet'),
    commands: !!document.getElementById('commands'),
    overflow: document.documentElement.scrollWidth > window.innerWidth,
  }));
  check('主画面已彻底移除顶栏导航、右侧抽屉与全局搜索框且零横向溢出', !stripped.dock && !stripped.sheet && !stripped.commands && !stripped.overflow, JSON.stringify(stripped));

  const metaText = await page.locator('#hostmeta').textContent();
  check('刊头动态展示城市与 CPU 核数（无硬编码云厂商名）', metaText.includes('4 核') && !metaText.includes('腾讯'), metaText);

  const defaults = await page.evaluate(() => ({
    speed: window.__globe.speed,
    fineActive: !!document.querySelector('.osd-opt[data-osd="quality"][data-val="fine"].active'),
  }));
  check('默认回放速度为 600× 且默认画质为精细', defaults.speed === 600 && defaults.fineActive, JSON.stringify(defaults));

  // 控制中心开合（方案 D 两拍零叠字）+ 双主题切换（深空 <-> 水墨）+ 空白处点击关闭
  await page.keyboard.press('.');
  await page.waitForTimeout(380);
  check('按 . 打开控制中心', await page.locator('#ctrl-pop').isVisible());
  const osdClean = await page.evaluate(() => {
    const eyebrow = document.getElementById('osd-eyebrow')?.textContent?.trim() || '';
    return {
      eyebrow,
      hasHint: !!document.querySelector('.osd-hint'),
      hasTerraPrefix: /^TERRA\b/i.test(eyebrow),
    };
  });
  check('控制中心状态行仅含真实渲染指标（含默认精细画质）且无多余提示', osdClean.eyebrow.includes('精细') && !osdClean.hasHint && !osdClean.hasTerraPrefix, JSON.stringify(osdClean));
  const readCtrlBackdrop = () => page.evaluate(() => {
    const pop = document.getElementById('ctrl-pop');
    const cs = getComputedStyle(pop);
    const before = getComputedStyle(pop, '::before');
    const rigCs = getComputedStyle(document.getElementById('rig'));
    return {
      bg: cs.backgroundColor,
      bgImg: before.backgroundImage,
      bf: cs.backdropFilter || 'none',
      wbf: cs.webkitBackdropFilter || 'none',
      beforeBf: before.backdropFilter || 'none',
      beforeWbf: before.webkitBackdropFilter || 'none',
      beforeOp: before.opacity,
      transition: before.transitionProperty,
      ctrlOpen: document.documentElement.classList.contains('ctrl-open'),
      ctrlShow: document.documentElement.classList.contains('ctrl-show'),
      rigOp: rigCs.opacity,
    };
  });
  const deepCtrl = await readCtrlBackdrop();
  check('深空主题控制中心为无磨砂径向暗幕（::before）且隐藏周边数据', deepCtrl.bf === 'none' && deepCtrl.wbf === 'none' && deepCtrl.beforeBf === 'none' && deepCtrl.beforeWbf === 'none' && deepCtrl.bgImg.includes('radial-gradient') && deepCtrl.bgImg.includes('rgba(8, 8, 8, 0.76)') && deepCtrl.beforeOp === '1' && deepCtrl.ctrlOpen && deepCtrl.ctrlShow && deepCtrl.rigOp === '0' && deepCtrl.transition.includes('opacity'), JSON.stringify(deepCtrl));
  await page.keyboard.press('2');
  await page.waitForFunction(() => document.documentElement.dataset.style === 'ink', { timeout: 3000 });
  check('按 2 切换至水墨主题', (await page.evaluate(() => document.documentElement.dataset.style)) === 'ink');
  const inkCtrl = await readCtrlBackdrop();
  check('水墨主题控制中心为无磨砂径向宣纸幕（::before）且隐藏周边数据', inkCtrl.bf === 'none' && inkCtrl.wbf === 'none' && inkCtrl.beforeBf === 'none' && inkCtrl.beforeWbf === 'none' && inkCtrl.bgImg.includes('radial-gradient') && inkCtrl.bgImg.includes('rgba(238, 233, 222, 0.9)') && inkCtrl.beforeOp === '1' && inkCtrl.ctrlOpen && inkCtrl.rigOp === '0', JSON.stringify(inkCtrl));
  await page.keyboard.press('1');
  await page.waitForFunction(() => document.documentElement.dataset.style === 'deep', { timeout: 3000 });
  check('按 1 切换回深空主题', (await page.evaluate(() => document.documentElement.dataset.style)) === 'deep');
  await page.keyboard.press('Escape');
  await page.locator('#ctrl-pop').waitFor({ state: 'hidden', timeout: 3000 });
  check('按 Esc 关闭控制中心并移除 ctrl-open', !(await page.locator('#ctrl-pop').isVisible()) && !(await page.evaluate(() => document.documentElement.classList.contains('ctrl-open'))));

  await page.keyboard.press('.');
  await page.waitForTimeout(380);
  await page.mouse.click(20, 20);
  await page.locator('#ctrl-pop').waitFor({ state: 'hidden', timeout: 3000 });
  check('点击控制中心空白处返回地球并移除 ctrl-open', !(await page.locator('#ctrl-pop').isVisible()) && !(await page.evaluate(() => document.documentElement.classList.contains('ctrl-open'))));

  // 隐私模式即时脱敏
  await page.keyboard.press('p');
  await page.waitForTimeout(250);
  const boardAfter = await page.locator('#board').textContent();
  check('按 P 开启隐私模式后站表即时切换为 Site A / Site B', boardAfter.includes('Site A') && !boardAfter.includes('api-svc'), boardAfter.slice(0, 120));
  await page.keyboard.press('p');

  // 单一沉浸模式（F）：仅保留独立时间数字，不含旧太阳时间轴与结束演示按钮
  await page.keyboard.press('f');
  await page.waitForTimeout(250);
  const restState = await page.evaluate(() => ({
    active: document.documentElement.classList.contains('ts-rest'),
    clock: document.querySelector('.ts-cap time')?.textContent?.trim() || '',
    hasLegacy: !!document.querySelector('.ts-day, .ts-leave, #studio'),
  }));
  check('按 F 进入单一沉浸模式并显示独立时钟', restState.active && /^\d{2}:\d{2}$/.test(restState.clock) && !restState.hasLegacy, JSON.stringify(restState));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  // 历史日历打开 + 回放竞态保护
  await page.click('#when');
  await page.waitForTimeout(200);
  check('点击日期可打开历史日历', await page.locator('#cal').isVisible());
  await page.keyboard.press('Escape');

  delayYesterdayMs = 400;
  const raceResult = await page.evaluate(async y => {
    window.__globe.pickDay(y);
    await new Promise(r => setTimeout(r, 80));
    window.__globe.setLive(true);
    await new Promise(r => setTimeout(r, 520));
    return { live: window.__globe.live, day: window.__globe.day };
  }, YESTERDAY);
  delayYesterdayMs = 0;
  check('延迟历史响应返回时不得覆盖已切回此刻的状态', raceResult.live === true && raceResult.day === TODAY, JSON.stringify(raceResult));

  check('主会话零页面 JS 报错', errs.length === 0, errs.join('; '));
  await ctx.close();

  // 3. 无 WebGL2 降级
  const fbCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const fbPage = await fbCtx.newPage();
  const fbErrs = [];
  fbPage.on('pageerror', e => fbErrs.push(e.message));
  await fbPage.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === 'webgl2' || type === 'webgl') return null;
      return orig.call(this, type, ...args);
    };
  });
  await fbPage.goto(`${baseUrl}/?style=deep&nointro=1`, { waitUntil: 'load' });
  await fbPage.waitForTimeout(900);
  const fb = await fbPage.evaluate(() => ({
    fallback: document.documentElement.classList.contains('no-webgl'),
    boardLen: document.getElementById('board')?.textContent?.trim().length || 0,
    rigLen: document.getElementById('rig')?.textContent?.trim().length || 0,
  }));
  check('无 WebGL2 时降级为纯状态运维视图且零报错可用', fb.fallback && fb.boardLen > 0 && fb.rigLen > 0 && fbErrs.length === 0, JSON.stringify({ fb, fbErrs }));
  await fbPage.click('#inspect-launch [data-view=health]');
  await fbPage.locator('#inspector .ix-gauge').waitFor();
  await fbPage.click('#inspector [data-view=graph]');
  check('无 WebGL2 时仍可读健康和网站依赖', await fbPage.locator('#inspector .ix-graph path').count() >= 2 && !fbErrs.length, JSON.stringify(fbErrs));
  await fbCtx.close();

  console.log(`\n全部纯净自托管模板端到端契约通过：${passed} 项`);
} finally {
  await browser.close();
  server.close();
}
