// 运行 node tests/terra-city.mjs。生成独立的离线展示包，所有测试只读合成样本。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ||
  process.env.HOME + '/.npm/_npx/9833c18b2d85bc59/node_modules/playwright-core');
const root = fileURLToPath(new URL('../', import.meta.url));
const temp = await mkdtemp(path.join(tmpdir(), 'terra-city-'));
const dist = path.join(temp, 'dist');
const errors = [];
const srv = createServer(async (req, res) => {
  const rel = new URL(req.url, 'http://localhost/').pathname.slice(1) || 'index.html';
  const filename = path.resolve(dist, rel);
  try {
    if (!filename.startsWith(dist + path.sep) || rel.startsWith('api/')) throw new Error(rel);
    const raw = await readFile(filename);
    const mime = {js:'text/javascript', html:'text/html', css:'text/css', webp:'image/webp', png:'image/png', json:'application/json'};
    res.writeHead(200, {'Content-Type': mime[path.extname(filename).slice(1)] || 'application/octet-stream',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'"});
    res.end(raw);
  } catch { errors.push('找不到资源：'+rel); res.writeHead(404).end(); }
});
let browser;
try {
  execFileSync('python3', ['showcase/build.py', '--out', dist], {cwd:root});
  srv.listen(0,'127.0.0.1'); await once(srv,'listening');
  const origin = 'http://127.0.0.1:' + srv.address().port;
  browser = await chromium.launch({channel:'chrome', args:['--enable-gpu','--use-angle=metal','--ignore-gpu-blocklist']});
  for (const [width, height, style] of [[1440,900,'deep'], [390,844,'ink']]) {
    const page = await browser.newPage({viewport:{width,height}, isMobile:width < 600, hasTouch:width < 600, reducedMotion:'reduce'});
    page.setDefaultTimeout(12000);
    page.on('pageerror', e => {console.error(e); errors.push(e.message)});
    await page.route('**/*', r => {
      const u = new URL(r.request().url());
      if (['data:', 'blob:'].includes(u.protocol) || u.origin === origin && !u.pathname.startsWith('/api/')) return r.continue();
      errors.push(u.origin); return r.abort();
    });
    await page.goto(origin + '/?nointro=1&style=' + style);
    await page.locator('#demo-enter').click();
    await page.waitForFunction(() => window.__globe?.ctrl && !document.documentElement.matches('.opening,.locked,.unlocking'));
    const {day,start} = await page.evaluate(async () => {
      const g = window.__globe, {addDays,dayStart} = await import('./feed.js');
      const day = addDays(g.day,-1), start = dayStart(day);
      await g.pickDay(day, 57600);
      g.setPlaying(false); g.seek(start+57600);
      return {day,start};
    });
    const rank = page.locator('#humans .city-target:visible').first();
    const card = page.locator('#card');
    const pin = card.locator('.pair-pin');
    const picker = page.locator('.city-pin');
    const select = picker.locator('select');
    const totals = () => card.locator('.pair-grid section b').evaluateAll(nodes => nodes.map(n=>Number(n.textContent.replaceAll(',',''))));
    await rank.click();
    await pin.click();
    const other = await select.locator('option').nth(1).getAttribute('value');
    await select.selectOption(other);
    if (process.env.TERRA_CITY_SHOTS) {
      await page.waitForTimeout(1200);
      await page.screenshot({path:path.join(process.env.TERRA_CITY_SHOTS, 'Terra-Cities-'+style+'.png')});
    }
    const expected = await page.evaluate(() => {
      const g = window.__globe;
      return [...document.querySelectorAll('.pair-grid strong')].map(node => {
        const c = [...g.cities().values()].find(x => x.name === node.textContent);
        return c.human + c.bot;
      });
    });
    assert.deepEqual(await totals(),expected);
    if (width >= 1000) {
      await page.waitForFunction(() => document.querySelector('#card').getBoundingClientRect().left >= 350);
    } else if (style === 'ink') {
      const color = await page.evaluate(() => getComputedStyle(document.body, '::before').backgroundColor);
      assert.match(color,/rgba?\(239, 232, 216/);
    }
    assert.ok(expected.every(n=>n>0));
    assert.equal(await card.locator('.pair-grid svg').count(),2);
    const bounds = await card.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return {right: rect.right-innerWidth, overflow: el.scrollWidth-el.clientWidth, top:rect.top};
    });
    assert.ok(bounds.right<=1 && bounds.overflow<=1 && bounds.top>=-1, JSON.stringify(bounds));
    const el = await card.locator('.pair-grid').elementHandle();
    await page.waitForTimeout(850);
    assert.equal(await el.evaluate(n=>n.isConnected),true,'暂停时比较卡不应反复重建');
    await page.evaluate(t => __globe.seek(t),start+12*3600);
    const earlier = await totals();
    assert.equal(earlier.length,2);
    assert.ok(earlier.every((n,i)=>n<=expected[i]) && earlier.some((n,i)=>n<expected[i]));
    const checkPeaks = async () => {
      const rows = await card.locator('.pair-grid section').evaluateAll(cols=>cols.map(col=>({
        peak: col.querySelector('span:last-child').textContent,
        bars: [...col.querySelectorAll('svg title')].map(t=>t.textContent)
      })));
      for (const [i,{peak,bars}] of rows.entries()) {
        const count = s=>Number(s.split(' · ')[1].replace(' 次','').replaceAll(',',''));
        assert.equal(bars.reduce((sum,bar)=>sum+count(bar),0),(await totals())[i]);
        if (bars.length) assert.equal(peak,'高峰 '+bars.reduce((a,b)=> count(a)>=count(b) ? a : b).replace(' 次',''));
        assert.ok(bars.every(bar=>bar.slice(0,5)<='12:00'),'不得提前读取未来时段');
      }
    };
    await checkPeaks();
    await card.locator('.pair-stop').click();
    await card.locator('.route-city').first().click();
    await rank.click(); await pin.click();
    await select.selectOption({index:1});
    const site = await card.locator('.pair-scope').innerText();
    const id = site.split(' · ')[0];
    assert.ok(id && !id.includes('全部站点'));
    await checkPeaks();
    await page.keyboard.press('p');
    assert.ok(!(await card.innerText()).includes(id),id+" -> "+(await card.innerText()));
    await card.locator('.pair-again').click();
    await picker.locator('button').click();
    assert.ok(await picker.isHidden());
    await rank.click(); await pin.click(); await select.selectOption({index:1});
    await page.evaluate(async () => { await __globe.pickDay((await import('./feed.js')).addDays(__globe.day,-1), 57600); __globe.setPlaying(false); });
    assert.notEqual(await page.evaluate(()=>__globe.day),day);
    assert.ok(await picker.isHidden());
    assert.ok(!await card.evaluate(el=>el.classList.contains('on')));
    // 使用固定的一条合成飞线，找出可点击且未被城市遮挡的像素，验证点击、隐私和回拨。
    if (width > 1000) {
      await page.keyboard.press('p');
      await page.evaluate(() => {
        const g = window.__globe;
        g.look(38, 85, 1);
        g.ingest({city:'Tbilisi',cc:'GE',lat:41.72,lon:44.8,st:207,b:2345,v:8001234,
          t:g.simT,site:'www',ua:'browser',org:'Example',kind:'page',dc:false});
      });
      await page.waitForTimeout(500);
      const point = await page.evaluate(() => {
        const g = window.__globe, {x,y,r} = g.disc;
        for (let py = y-r; py < y+r; py+=7) {
          for (let px=x-r; px < x+r; px+=7) {
            if (g.hitTest(px,py,true)?.sample?.st === 207 &&
                document.elementFromPoint(px,py)?.id==='gl') return [px,py];
          }
        }
      });
      assert.ok(point,'未命中可见弧线');
      await page.mouse.click(...point);
      const detail = card.locator('.arc-info');
      await detail.waitFor();
      assert.match(await detail.innerText(), /HTTP 207/);
      await page.keyboard.press('p');
      assert.match(await detail.innerText(), /Site [A-Z]/);
      await page.evaluate(()=>__globe.seek(__globe.simT-3600));
      assert.ok(await detail.isHidden());
    }
    assert.deepEqual(errors,[]);
    console.log('通过',style,width,'双城、同刻趋势、筛选、隐私、取消与换日');
    await page.close();
  }
} finally {
  await browser?.close();
  srv.close();
  await rm(temp,{recursive:true,force:true});
}
