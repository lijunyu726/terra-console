// node showcase/tests/demo-browser.mjs —— 公开展示包离线构建、Nginx 配置边界与合成浏览器端到端验收
// 阻断全部外部域名请求与 /api/ 请求并严格断言为 0；验证极简星空序幕（无登录输入框）、点击与回车「进入体验」、
// 退出回到序幕、sessionStorage 仅存局部标记且无凭据/Cookie、透明图标、深空/水墨双主题及手机端适配。
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const SHOWCASE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(SHOWCASE_DIR, '..');
const BUILD_SCRIPT = path.join(SHOWCASE_DIR, 'build.py');
const REAL_SCENARIOS = path.join(SHOWCASE_DIR, 'scenarios.js');
const FIXTURE_SCENARIOS = path.join(SHOWCASE_DIR, 'tests', 'fixture-scenarios.mjs');
const NGINX_CONF = path.join(SHOWCASE_DIR, 'nginx-demo.conf.example');
const GITHUB_URL = 'https://github.com/lijunyu726/terra-console';

const require = createRequire(import.meta.url);
const PW = process.env.PLAYWRIGHT_CORE || `${process.env.HOME}/.npm/_npx/9833c18b2d85bc59/node_modules/playwright-core`;
const { chromium } = require(PW);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.bin': 'application/octet-stream',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

let passed = 0;
const check = (name, cond, detail = '') => {
  if (!cond) throw new Error(`FAIL [${name}] ${detail}`);
  passed += 1;
  console.log(`ok   ${name}`);
};

// ───────── 1. 静态检查 Demo 专用 Nginx 配置 ─────────
{
  const conf = fs.readFileSync(NGINX_CONF, 'utf-8');
  const noComments = conf.replace(/^\s*#.*$/gm, '');
  const hasProxy = /\b(proxy_pass|upstream|auth_request)\b/.test(noComments);
  const blocksApiPrefix = /location\s+\^~\s+\/api\/\s*\{[^}]*return\s+(403|404)\s*;/s.test(noComments);
  const blocksApiExact = /location\s+=\s+\/api\s*\{[^}]*return\s+(403|404)\s*;/s.test(noComments);
  // 校验所有 add_header 仅出现在 server 块顶层，不出现在任意 location 块中
  const locationBlocks = [...noComments.matchAll(/location\b[^{]*\{[^}]*\}/gs)].map(m => m[0]);
  const addHeaderInLocation = locationBlocks.some(b => /\badd_header\b/.test(b));
  const hasCsp = /add_header\s+Content-Security-Policy\s+"[^"]*script-src\s+'self'[^"]*"\s+always\s*;/s.test(noComments);
  check('Demo Nginx 配置不含反代/upstream/auth_request 且明确拒绝全部 /api/', !hasProxy && blocksApiPrefix && blocksApiExact, JSON.stringify({ hasProxy, blocksApiPrefix, blocksApiExact }));
  check('Demo Nginx 安全响应头仅位于 server 级且包含 script-src self CSP', !addHeaderInLocation && hasCsp, JSON.stringify({ addHeaderInLocation, hasCsp }));
}

// ───────── 2. 构建入口检验（白名单、缺 scenarios 明确失败、无生产修改） ─────────
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'terra-showcase-test-'));
const distDir = path.join(tmpRoot, 'dist');
const usingRealScenarios = fs.existsSync(REAL_SCENARIOS);
const scenariosPath = usingRealScenarios ? REAL_SCENARIOS : FIXTURE_SCENARIOS;

console.log(`info 场景数据源：${usingRealScenarios ? 'showcase/scenarios.js（真实场景模块）' : 'showcase/tests/fixture-scenarios.mjs（离线测试夹具，待合并 showcase/scenarios.js 后可免参数复验）'}`);

if (!usingRealScenarios) {
  let missingFailed = false;
  try {
    execFileSync('python3', [BUILD_SCRIPT, '--out', path.join(tmpRoot, 'missing-dist')], { stdio: 'pipe' });
  } catch (err) {
    missingFailed = err.status !== 0 && String(err.stderr || '').includes('未找到合成场景模块');
  }
  check('缺少 showcase/scenarios.js 时默认构建明确报错且不静默回退', missingFailed);
}

execFileSync('python3', [BUILD_SCRIPT, '--out', distDir, '--scenarios', scenariosPath], { stdio: 'inherit' });
check('构建产物仅含白名单与展示层文件（不复制未用 web/nodes.js）', fs.existsSync(path.join(distDir, 'index.html')) && fs.existsSync(path.join(distDir, 'terra-favicon.png')) && fs.existsSync(path.join(distDir, 'scenarios.js')) && !fs.existsSync(path.join(distDir, 'nodes.js')));

// ───────── 3. 本机回环纯静态服务（同步拒绝 /api/） ─────────
let serverApiHits = 0;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const p = u.pathname;
  if (p === '/api' || p.startsWith('/api/')) {
    serverApiHits += 1;
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('API disabled in static showcase');
    return;
  }
  const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const full = path.resolve(distDir, rel);
  if (!full.startsWith(distDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  const buf = fs.readFileSync(full);
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(full)] || 'application/octet-stream',
    'Content-Length': buf.length,
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  });
  res.end(buf);
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist'] });

const externalRequests = [];
const apiRequests = [];
const pageErrors = [];
const failedLocalRequests = [];

async function attachGuards(ctx) {
  await ctx.route('**/*', route => {
    const rawUrl = route.request().url();
    if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) return route.continue();
    let u;
    try { u = new URL(rawUrl); } catch { return route.abort('blockedbyclient'); }
    if (u.origin !== baseUrl) {
      externalRequests.push(rawUrl);
      return route.abort('blockedbyclient');
    }
    if (u.pathname === '/api' || u.pathname.startsWith('/api/')) {
      apiRequests.push(rawUrl);
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
}

function watchPage(page) {
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('response', res => {
    const u = res.url();
    if (u.startsWith(baseUrl) && res.status() >= 400) failedLocalRequests.push(`${res.status()} ${u}`);
  });
}

async function readStorageAudit(page) {
  return page.evaluate(() => {
    const ss = Object.fromEntries(Object.keys(sessionStorage).map(k => [k, sessionStorage.getItem(k)]));
    const ls = Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)]));
    const dump = JSON.stringify({ ss, ls, cookie: document.cookie }).toLowerCase();
    return {
      ss,
      ls,
      cookie: document.cookie,
      // 严禁任何存储中出现输入口令 "terra" 作为密码值或保存口令键名
      hasPasswordLeak: Object.entries(ss).some(([k, v]) => /pass|pwd|secret|token/i.test(k) || String(v).toLowerCase().includes('terra'))
        || Object.entries(ls).some(([k, v]) => /pass|pwd|secret|token/i.test(k) || (k !== 'terra-studio' && String(v).toLowerCase().includes('terra')))
        || document.cookie.toLowerCase().includes('terra'),
      dump,
    };
  });
}

try {
  // ───────── 4. 桌面场景 A：极简星空序幕（零输入框）、点击进入体验、刷新保态、双主题、透明图标、退出 ─────────
  const deskCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await attachGuards(deskCtx);
  const page = await deskCtx.newPage();
  watchPage(page);

  await page.goto(`${baseUrl}/?style=deep&nointro=1`, { waitUntil: 'load' });
  await page.locator('#lock').waitFor({ state: 'visible', timeout: 10000 });

  const loginView = await page.evaluate((ghUrl) => {
    const icon = document.querySelector('link[rel="icon"]');
    const lockText = document.getElementById('lock')?.textContent || '';
    const quick = document.getElementById('demo-enter');
    const ghLock = document.getElementById('demo-gh-lock');
    const ghLockRect = ghLock ? ghLock.getBoundingClientRect() : null;
    const inputs = document.querySelectorAll('#lock input').length;
    return {
      iconHref: icon?.getAttribute('href'),
      hasTitle: lockText.includes('Terra') && lockText.includes('公开演示'),
      hasSyntheticNote: lockText.includes('合成数据') && lockText.includes('无需账号'),
      quickVisible: !!quick && quick.offsetParent !== null && quick.textContent?.trim() === '进入体验',
      ghLockOk: !!ghLock
        && ghLock.getAttribute('href') === ghUrl
        && ghLock.getAttribute('target') === '_blank'
        && (ghLock.getAttribute('rel') || '').includes('noopener')
        && (ghLock.getAttribute('rel') || '').includes('noreferrer')
        && !!ghLockRect && ghLockRect.width > 0 && ghLockRect.height > 0,
      noInputs: inputs === 0,
      lockedClass: document.documentElement.classList.contains('locked'),
    };
  }, GITHUB_URL);
  check('极简星空序幕保留原版透明图标、无账号口令输入框并展示进入体验与 GitHub 入口', loginView.iconHref === 'terra-favicon.png?v=1' && loginView.hasTitle && loginView.hasSyntheticNote && loginView.quickVisible && loginView.ghLockOk && loginView.noInputs && loginView.lockedClass, JSON.stringify(loginView));

  // 校验透明图标 PNG 本身能 200 加载且具备透明通道（尺寸正常）
  const iconOk = await page.evaluate(async () => {
    const img = new Image();
    img.src = 'terra-favicon.png?v=1';
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; });
    return img.naturalWidth > 0 && img.naturalHeight > 0;
  });
  check('原版透明图标 terra-favicon.png 离线加载成功', iconOk);

  // 点击「进入体验」直接进入
  await page.click('#demo-enter');
  await page.waitForFunction(() => !document.documentElement.classList.contains('locked') && !document.documentElement.classList.contains('opening'), { timeout: 15000 });
  await page.waitForTimeout(400);

  const afterQuick = await readStorageAudit(page);
  const unlockedView = await page.evaluate((ghUrl) => ({
    badgeVisible: (() => {
      const el = document.getElementById('demo-badge');
      if (!el) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== 'hidden' && cs.display !== 'none' && el.textContent?.includes('演示数据');
    })(),
    ghMastOk: (() => {
      const el = document.getElementById('demo-gh-mast');
      const icon = el?.querySelector('svg path')?.getBBox();
      // 链接可点时仍需检查路径是否只绘出了半个图标。
      if (!icon || icon.width < 15 || icon.height < 15) return false;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.visibility !== 'hidden'
        && cs.display !== 'none'
        && cs.pointerEvents === 'auto'
        && r.width > 0 && r.height > 0
        && el.getAttribute('href') === ghUrl
        && el.getAttribute('target') === '_blank'
        && (el.getAttribute('rel') || '').includes('noopener')
        && (el.getAttribute('rel') || '').includes('noreferrer');
    })(),
    boardLen: document.getElementById('board')?.textContent?.trim().length || 0,
    rigLen: document.getElementById('rig')?.textContent?.trim().length || 0,
    overflow: document.documentElement.scrollWidth > window.innerWidth,
  }), GITHUB_URL);
  check('点击进入体验直接进入地球并明确标注演示数据与刊头 GitHub 入口', unlockedView.badgeVisible && unlockedView.ghMastOk && unlockedView.boardLen > 0 && unlockedView.rigLen > 0 && !unlockedView.overflow, JSON.stringify(unlockedView));
  check('sessionStorage 仅保存局部标记且无任何凭据或 Cookie', afterQuick.ss.terra_demo_session === '1' && Object.keys(afterQuick.ss).length === 1 && !afterQuick.hasPasswordLeak && afterQuick.cookie === '', JSON.stringify(afterQuick));

  // 刷新页面：凭 sessionStorage 局部标记保持已进入状态，不重新锁屏
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__globe?.ctrl && !document.documentElement.classList.contains('locked'), { timeout: 15000 });
  check('同标签页刷新后凭 sessionStorage 局部标记保持进入状态', !(await page.locator('#lock').isVisible()));

  // 控制中心（方案 D 两拍零叠字）+ 默认画质/速度 + 双主题切换（深空 <-> 水墨）
  await page.keyboard.press('.');
  await page.waitForTimeout(380);
  check('打开控制中心正常', await page.locator('#ctrl-pop').isVisible());
  const ctrlAudit = await page.evaluate((ghUrl) => {
    const el = document.getElementById('ctrl-pop');
    const cs = getComputedStyle(el);
    const before = getComputedStyle(el, '::before');
    const ghOsd = document.getElementById('demo-gh-osd');
    const ghOsdRect = ghOsd ? ghOsd.getBoundingClientRect() : null;
    return {
      bf: cs.backdropFilter || 'none',
      beforeBf: before.backdropFilter || 'none',
      beforeBgImg: before.backgroundImage,
      fineActive: !!document.querySelector('.osd-opt[data-osd="quality"][data-val="fine"].active'),
      speed: window.__globe?.speed,
      ghOsdOk: !!ghOsd
        && ghOsd.getAttribute('href') === ghUrl
        && ghOsd.getAttribute('target') === '_blank'
        && (ghOsd.getAttribute('rel') || '').includes('noopener')
        && (ghOsd.getAttribute('rel') || '').includes('noreferrer')
        && !!ghOsdRect && ghOsdRect.width > 0 && ghOsdRect.height > 0,
    };
  }, GITHUB_URL);
  check('控制中心保持零 backdrop-filter 径向暗幕（::before）、默认精细画质与 600× 回放并展示 GitHub 入口', ctrlAudit.bf === 'none' && ctrlAudit.beforeBf === 'none' && ctrlAudit.beforeBgImg.includes('radial-gradient') && ctrlAudit.fineActive && ctrlAudit.speed === 600 && ctrlAudit.ghOsdOk, JSON.stringify(ctrlAudit));
  await page.keyboard.press('2');
  await page.waitForFunction(() => document.documentElement.dataset.style === 'ink', { timeout: 3000 });
  check('切换水墨主题正常', (await page.evaluate(() => document.documentElement.dataset.style)) === 'ink');
  await page.keyboard.press('1');
  await page.waitForFunction(() => document.documentElement.dataset.style === 'deep', { timeout: 3000 });
  check('切换回深空主题正常', (await page.evaluate(() => document.documentElement.dataset.style)) === 'deep');

  // 退出 -> 清除 sessionStorage 局部标记并回到星空序幕
  await page.click('#out');
  await page.locator('#lock').waitFor({ state: 'visible', timeout: 10000 });
  const afterOut = await readStorageAudit(page);
  check('点击退出清除 sessionStorage 局部标记并回到星空序幕', !afterOut.ss.terra_demo_session && !afterOut.hasPasswordLeak && (await page.evaluate(() => document.documentElement.classList.contains('locked'))), JSON.stringify(afterOut));

  // ───────── 5. 桌面场景 B：直接按 Enter 键快速进入体验 ─────────
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.documentElement.classList.contains('locked') && !document.documentElement.classList.contains('opening'), { timeout: 15000 });
  const enterAudit = await readStorageAudit(page);
  const enterDomLeak = await page.evaluate(() => !!document.querySelector('#lock'));
  check('在星空序幕直接按 Enter 可快速进入体验且无残留节点', enterAudit.ss.terra_demo_session === '1' && !enterAudit.hasPasswordLeak && !enterDomLeak, JSON.stringify({ enterAudit, enterDomLeak }));

  await deskCtx.close();

  // ───────── 6. 手机视口适配（390×844） ─────────
  const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await attachGuards(mobCtx);
  const mobPage = await mobCtx.newPage();
  watchPage(mobPage);

  await mobPage.goto(`${baseUrl}/?style=deep&nointro=1`, { waitUntil: 'load' });
  await mobPage.locator('#lock').waitFor({ state: 'visible', timeout: 10000 });
  const mobLockMetrics = await mobPage.evaluate(() => {
    const r = document.getElementById('lock').getBoundingClientRect();
    const qb = document.getElementById('demo-enter').getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      fitsHorizontally: r.left >= 0 && r.right <= window.innerWidth,
      quickInView: qb.top >= 0 && qb.bottom <= window.innerHeight,
    };
  });
  check('手机端星空序幕零横向溢出且进入体验按钮在首屏可视区域内', !mobLockMetrics.overflow && mobLockMetrics.fitsHorizontally && mobLockMetrics.quickInView, JSON.stringify(mobLockMetrics));

  await mobPage.click('#demo-enter');
  await mobPage.waitForFunction(() => !document.documentElement.classList.contains('locked') && !document.documentElement.classList.contains('opening'), { timeout: 15000 });
  await mobPage.waitForTimeout(300);
  const mobMain = await mobPage.evaluate(() => {
    const badge = document.getElementById('demo-badge');
    const br = badge ? badge.getBoundingClientRect() : null;
    const gh = document.getElementById('demo-gh-mast');
    const gr = gh ? gh.getBoundingClientRect() : null;
    const launch = document.getElementById('inspect-launch');
    const lr = launch ? launch.getBoundingClientRect() : null;
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      badgeVisible: !!br && br.width > 0 && br.height > 0 && br.right <= window.innerWidth,
      ghVisible: !!gr && gr.width > 0 && gr.height > 0 && gr.right <= window.innerWidth,
      noOverlapWithLaunch: !gr || !lr || gr.right < lr.left,
    };
  });
  check('手机端主界面零横向溢出、演示数据标识与 GitHub 入口清晰可见且不与顶栏重叠', !mobMain.overflow && mobMain.badgeVisible && mobMain.ghVisible && mobMain.noOverlapWithLaunch, JSON.stringify(mobMain));

  await mobPage.click('#ctrl-btn');
  await mobPage.locator('#ctrl-pop').waitFor({ state: 'visible', timeout: 5000 });
  await mobPage.waitForTimeout(380);
  await mobPage.click('#out');
  await mobPage.locator('#lock').waitFor({ state: 'visible', timeout: 10000 });
  check('手机端可通过控制中心正常退出回到星空序幕', await mobPage.locator('#lock').isVisible());

  await mobCtx.close();

  // ───────── 7. 全局网络阻断与零异常总断言 ─────────
  check('全程外部域名请求为 0', externalRequests.length === 0, JSON.stringify(externalRequests));
  check('全程浏览器与服务端 /api/ 请求均为 0', apiRequests.length === 0 && serverApiHits === 0, JSON.stringify({ apiRequests, serverApiHits }));
  check('全程无同源 4xx/5xx 资源失败', failedLocalRequests.length === 0, JSON.stringify(failedLocalRequests));
  check('全程零页面 JS 报错', pageErrors.length === 0, pageErrors.join('; '));

  console.log(`\n公开展示包合成浏览器端到端验收全部通过：${passed} 项`);
} finally {
  await browser.close();
  server.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
