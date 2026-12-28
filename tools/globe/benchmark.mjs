// 只读取临时展示包，所有网页请求均在 Playwright 内部响应；JSON Lines 写入标准输出。
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  seconds: { type: 'string', default: '60' },
  width: { type: 'string', default: '1024' },
  height: { type: 'string', default: '640' },
  quality: { type: 'string', default: 'saver' },
  rate: { type:'string', default:'0' },
  recovery: {type:'boolean'},
  help: { type: 'boolean' },
} });
if (values.help) {
  console.log('node tools/globe/benchmark.mjs [--seconds 60] [--rate 0] [--recovery] [--width 1024] [--height 640] [--quality saver|balanced|fine]');
  process.exit(0);
}
const number = (name, min, max) => {
  const n = Number(values[name]);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(name + ' 取值范围 ' + min + '–' + max);
  return n;
};
const seconds = number('seconds', 16, 86400), width = number('width', 320, 3840), height = number('height', 320, 2160);
const rate = number('rate', 0, 500);
if (rate && seconds > 600) throw new Error('高流量测试每轮最长 600 秒');
const quality = values.quality;
if (!['saver', 'balanced', 'fine'].includes(quality)) throw new Error('不支持该画质');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const root = fileURLToPath(new URL('../../', import.meta.url));
const folder = await mkdtemp(join(tmpdir(), 'terra-benchmark-')), dist = join(folder, 'dist');
const origin = 'http://127.0.0.1:8998';
const mime = { '.js':'text/javascript', '.css':'text/css', '.html':'text/html', '.png':'image/png', '.webp':'image/webp', '.json':'application/json' };
const print = obj => console.log(JSON.stringify(obj));
let browser, error = '', blocked = 0;
try {
  execFileSync('python3', ['-IB', join(root, 'showcase/build.py'), '--out', dist], { stdio: 'pipe' });
  // 仅在展示包副本上记录实际进入绘制分支的帧，排除省电模式下跳过的动画回调。
  const source = await readFile(join(dist, 'globe.js'), 'utf8'), marker = 'prevFrame = now; clockNow = now;';
  if (source.split(marker).length !== 2) throw new Error('绘制循环已变更，请检查采样位置');
  browser = await chromium.launch({ channel:'chrome', args:['--disable-background-networking', '--disable-sync', '--no-first-run', '--enable-gpu'] });
  const context = await browser.newContext({ viewport:{width,height}, deviceScaleFactor:1, serviceWorkers:'block' });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (url.origin !== origin || !/^[\w./-]+$/.test(file) || file.split('/').some(x => !x || x.startsWith('.')) || /^api(?:\/|$)/.test(file)) {
      blocked++;
      return route.abort();
    }
    const path = join(dist, file);
    if (!path.startsWith(dist + sep)) return route.abort();
    const body = file === 'globe.js' ? source.replace(marker, marker + ' window.recordFrame(now);') : await readFile(path).catch(() => null);
    if (body == null) error ||= '缺少资源 ' + file;
    await route.fulfill({ status: body == null ? 404 : 200, body: body ?? '', contentType:mime[extname(file)] || 'application/octet-stream' });
  });
  const page = await context.newPage();
  page.on('pageerror', e => { error ||= e.message; });
  page.on('crash', () => { error ||= '页面崩溃'; });
  await page.addInitScript(quality => {
    localStorage.setItem('terra-studio', JSON.stringify({quality,idle:0}));
    // 每个采样段独立，0.1 ms 间距的固定直方图避免长测时累积逐帧数组。
    const bins = new Uint32Array(10001);
    let count, prev, worst, started;
    window.resetFrames = () => { bins.fill(0); count = prev = worst = 0; started = performance.now(); };
    window.recordFrame = t => {
      if (prev) {
        const gap = t - prev;
        bins[Math.min(10000, Math.max(0, Math.round(gap * 10)))]++;
        worst = Math.max(worst, gap);
      }
      prev = t;
      count++;
    };
    window.frameReport = () => {
      function quantile(q) {
        let n = Math.ceil((count - 1) * q);
        for (let i = 0; i < bins.length; i++) if ((n -= bins[i]) <= 0) return i / 10;
      }
      const g = window.__globe;
      return { elapsedMs:Math.round(performance.now() - started), frames:count, p50Ms:quantile(.5), p95Ms:quantile(.95),
        maxMs:+worst.toFixed(1), style:g.style, live:g.live, arcs:g.arcs, events:g.events, dom:document.querySelectorAll('*').length };
    };
    window.resetFrames();
  }, quality);
  await page.goto(origin + '/?nointro=1&style=deep');
  await page.click('#demo-enter');
  await page.waitForFunction(() => window.__globe?.live && !document.documentElement.matches('.locked,.opening'));
  if (await page.locator('html.no-webgl').count()) throw new Error('WebGL2 不可用，不能测量地球绘制');
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  print({kind:'config', utc:new Date().toISOString(), browser:browser.version(), seconds, width, height, quality, rate, dpr:1});
  const cycle = ['deep','ink','replay','restore'];
  const loops = Math.ceil(seconds/240), chunkMs = seconds * 1000 / (loops * cycle.length);
  for (let i = 0; i < loops; i++) for (const phase of cycle) {
    await page.evaluate(async phase => {
      const g = window.__globe;
      if (phase === 'ink') g.setStyle('ink');
      if (phase === 'replay') {
        const yesterday = new Date(Date.parse(g.day + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
        await g.pickDay(yesterday, 10 * 3600);
        if (g.day !== yesterday) throw new Error('未进入昨天的回放');
        g.setSpeed(600);
      }
      if (phase === 'restore') { g.setLive(true); g.setStyle('deep'); }
      window.resetFrames();
    }, phase);
    // 本地向渲染入口注入合成请求，永远不向目标站点发包。只对前两个实时场景加压。
    const inject = rate && (phase === 'deep' || phase === 'ink');
    if (inject) await page.evaluate(rate => {
      const g = window.__globe, start = performance.now();
      let total = 0;
      window.burst = setInterval(() => {
        const target = Math.floor((performance.now() - start) * rate / 1000);
        for (let i = 0; i < 50 && total < target; i++, total++) {
          const city = total % 72;
          g.ingest({t:g.simT, v:2000000 + total % 5000, site:'www', kind:'page', ua:'browser', dc:false,
            lat:city*47%120-60, lon:city*71%360-180, cc:'ZZ', city:'Sample '+city,
            org:'Example', st:200, b:1200});
        }
        window.injected = total;
      }, 50);
    }, rate);
    await page.waitForTimeout(chunkMs);
    const row = await page.evaluate(() => {
      clearInterval(window.burst);
      const injected = window.injected || 0;
      window.injected = 0;
      return {...window.frameReport(), injected};
    });
    if (inject && !row.injected) throw new Error('未注入合成请求');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const heap = metrics.find(m => m.name === 'JSHeapUsedSize')?.value;
    print({kind:'sample', cycle:i+1, phase, ...row, fps:+(row.frames*1000/row.elapsedMs).toFixed(2), heapMiB:heap == null ? null : +(heap/1048576).toFixed(2)});
    if (blocked || error) throw new Error(error || '已拦截非展示请求 ' + blocked);
    if (row.frames < 2 || row.style !== (phase === 'ink' || phase === 'replay' ? 'ink' : 'deep') || row.live !== (phase !== 'replay')) {
      throw new Error(phase + ' 未正常绘制或恢复');
    }
  }
  if (values.recovery) {
    // 在临时页面模拟可见性切换，用绘制计数验证暂停和恢复。
    const hiddenFrames = await page.evaluate(async () => {
      const setHidden = hidden => {
        for (const key of ['hidden','visibilityState']) {
          if (!hidden) delete document[key];
          else Object.defineProperty(document, key, {configurable:true,value:key === 'hidden' ? true : 'hidden'});
        }
        document.dispatchEvent(new Event('visibilitychange'));
      };
      setHidden(true);
      window.resetFrames();
      await new Promise(done => setTimeout(done, 500));
      const n = window.frameReport().frames;
      setHidden(false);
      return n;
    });
    if (hiddenFrames) throw new Error('进入后台模拟后仍在绘制');
    await page.waitForFunction(() => window.frameReport().frames > 3);
    const supported = await page.evaluate(() => {
      const cv = document.querySelector('#gl');
      const ext = cv.getContext('webgl2')?.getExtension('WEBGL_lose_context');
      if (!ext) return false;
      cv.addEventListener('webglcontextlost', () => setTimeout(() => ext.restoreContext(),250), {once:true});
      window.testContextLoss = true;
      ext.loseContext();
      return true;
    });
    if (supported) {
      await page.waitForFunction(() => !window.testContextLoss && window.__globe?.live &&
        !document.documentElement.matches('.locked,.opening,.no-webgl') && window.frameReport().frames > 3);
    }
    print({kind:'recovery', hiddenFrames, resumed:true, context:supported ? 'reloaded' : 'unsupported'});
    if (blocked || error) throw new Error(error || '恢复阶段检测到站外请求');
  }
  print({kind:'complete', cycles:loops, blocked, utc:new Date().toISOString()});
} finally {
  try { await browser?.close(); } finally { await rm(folder, {recursive:true, force:true}); }
}
