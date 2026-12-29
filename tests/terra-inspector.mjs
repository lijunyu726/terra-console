// 浏览器合成验收。对展示包拒绝所有 /api/ 请求，自托管只响应内存夹具，不访问真实服务。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkTimeline } from './terra-timeline.mjs';
import { dayStart } from '../web/feed.js';
import { createDemoFeed } from '../showcase/scenarios.js';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dist=await mkdtemp(path.join(tmpdir(),'terra-inspect-'));
const sampleTime=Date.parse('2026-12-28T09:40:00Z')/1000;
const synthetic=createDemoFeed(()=>sampleTime);
const origin='https://terra.test', errors=[];
const output=process.env.TERRA_INSPECT_SHOTS;
const headers={'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; connect-src 'self'"};
const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.bin':'application/octet-stream','.webp':'image/webp','.png':'image/png','.json':'application/json'};
let browser;
async function exercise(kind,width,height,style,reduce) {
  const demo=kind==='demo', base=demo ? dist : path.join(root,'web');
  const page=await browser.newPage({viewport:{width,height},isMobile:width<600,hasTouch:width<600,reducedMotion:reduce ? 'reduce':'no-preference'});
  page.setDefaultTimeout(8500);
  const main=page.locator('#inspector');
  const view=k=>main.locator('[data-view="'+k+'"]').last();
  const button=k=>main.locator('[data-action="'+k+'"]').first();
  const shot=async label=>{
    if (!output) return;
    await page.waitForTimeout(400);
    await page.screenshot({path:path.join(output,`${kind}-${width}-${style}-${label}.png`)});
  };
  const size=async label=>{
    const problems=await main.evaluate(el=>{
      const w=innerWidth;
      return [...el.querySelectorAll('.ix-head,.ix-body,.ix-shelf,.ix-scroll,button,input,.ix-graph,.ix-chart')].filter(x=>{
        const r=x.getBoundingClientRect();
        return r.width>0 && (r.left < -1 || r.right > w+1 || x.scrollWidth>x.clientWidth+2);
      }).map(x=>x.className||x.outerHTML.slice(0,60));
    });
    assert.deepEqual(problems,[],kind+' '+width+' '+label+' 横向溢出 '+problems.join(','));
    assert(await main.evaluate(el=>{
      const scroll=el.querySelector('.ix-scroll');
      scroll.scrollTop=scroll.scrollHeight;
      const last=el.querySelector('.ix-body').lastElementChild?.getBoundingClientRect().bottom;
      scroll.scrollTop=0;
      return last<=scroll.getBoundingClientRect().bottom+1;
    }),label+' 应能滚动到底');
  };
  await page.addInitScript(t=>{ const from=Date.now(); Date.now=()=>t*1000+(new Date().getTime()-from); }, sampleTime);
  page.on('pageerror',err=>{ errors.push(String(err)); console.error(String(err)); });
  const api=[],resources=[];
  let partial=false, lag=false, failDays=false;
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if (['blob:','data:'].includes(u.protocol)) return route.continue();
    if (u.origin!==origin || (demo && u.pathname.startsWith('/api/'))) {
      errors.push('意外请求 '+u.pathname); return route.abort();
    }
    if (u.pathname.startsWith('/api/')) {
      api.push(u.pathname);
      const d=u.searchParams.get('d');
      if (u.pathname==='/api/state') {
        const snap=await synthetic.state();
        snap.sites[0].deps[0].name='private-server"><span data-leaked>test';
        snap.sites[0].host='private.example.com';
        return route.fulfill({json:snap});
      }
      if (u.pathname==='/api/traffic/days') {
        if (failDays) return route.fulfill({status:503,json:{}});
        return route.fulfill({json:await synthetic.days()});
      }
      if (u.pathname==='/api/traffic/day') return route.fulfill({json:await synthetic.day(d)});
      if (u.pathname==='/api/traffic/live') return route.fulfill({json:await synthetic.live(u.searchParams.get('cursor'))});
      if (u.pathname==='/api/metrics/day') {
        if (lag) await new Promise(r=>setTimeout(r,250));
        if (partial && d==='2026-12-25') return route.fulfill({status:503,json:{}});
        return route.fulfill({json:await synthetic.metrics(d)});
      }
      errors.push('未知接口 '+u.pathname); return route.abort();
    }
    const file=u.pathname==='/'?'index.html':u.pathname.slice(1);
    resources.push(file);
    const target=path.resolve(base,file);
    if (!target.startsWith(base+path.sep)) return route.abort();
    const bytes=await readFile(target).catch(()=>null);
    if (!bytes) { errors.push('资源缺失 '+file); return route.fulfill({status:404}); }
    return route.fulfill({body:bytes,contentType:types[path.extname(file)]||'application/octet-stream',headers});
  });
  try {
    await page.goto(origin+'/?nointro=1&style='+style);
    await page.waitForFunction(()=>window.__globe?.ctrl);
    if (demo) {
      assert.equal(await page.locator('#inspect-launch').isVisible(),false);
      await page.locator('#demo-enter').click();
    }
    await page.waitForFunction(()=>!document.documentElement.matches('.opening,.locked,.unlocking')&&!document.body.classList.contains('intro'));
    const open=key=>page.locator('#inspect-launch [data-view="'+key+'"]').click();
    assert(!resources.includes('inspector.js'),'分析模块应按需加载');
    if (demo && width<600) {
      for (const [w,h] of [[320,568],[761,1024],[768,1024],[820,1024],[881,1024],[961,800],[1081,800],[width,height]]) {
        await page.setViewportSize({width:w,height:h});
        await page.waitForFunction(([w,h])=>innerWidth===w && innerHeight===h, [w,h]);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert(await page.evaluate(()=>{
          const box=s=>document.querySelector(s).getBoundingClientRect();
          const nav=box('#inspect-launch');
          return box('.mast .ttl').right<=nav.left && nav.right<=(innerWidth>760?box('.tally').left:innerWidth);
        }),'窄屏导航不能覆盖站名和状态数字 '+w);
      }
    }
    assert.equal(await page.evaluate(()=>{
      const a=document.querySelector('.mast .ttl').getBoundingClientRect(), b=document.getElementById('inspect-launch').getBoundingClientRect();
      return b.left>=a.right-1 && b.right<=innerWidth;
    }),true,'顶部应留出工具入口');
    if (width>760) {
      assert(await page.evaluate(()=>document.querySelector('#rig').getBoundingClientRect().bottom <
        document.querySelector('.deck .note').getBoundingClientRect().top),'服务与端口不能覆盖地图署名');
    } else {
      assert(await page.evaluate(()=>__globe.disc.y+__globe.disc.r <
        document.querySelector('.side').getBoundingClientRect().top),'初始地球不应压住排行');
    }
    if (width>1080 && style==='deep') {
      const metrics=await page.locator('#inspect-launch').evaluate(nav=>{
        const css=s=>getComputedStyle(nav.querySelector(s));
        const item=css('.dock-item');
        return [item.fontSize,item.fontWeight,item.gap,css('.dock-item svg').width,
          css('.dock-k svg').width,css('kbd').fontSize,getComputedStyle(nav).gap];
      });
      assert.deepEqual(metrics,['12px','400','5px','13px','12px','11px','22px'],'桌面顶栏排印与图标');
    }
    await shot('home');
    await checkTimeline(page,dayStart(await page.evaluate(()=>__globe.day)),{touch:width<600,shot});
    await open('health');
    await main.locator('.ix-gauge strong').waitFor();
    assert.equal(await main.evaluate(el=>getComputedStyle(el,'::backdrop').backdropFilter),'none');
    assert.equal(await button('example').count(),demo?1:0);
    assert.equal(await main.locator('.ix-stat').count(),3);
    await size('health'); await shot('health');
    if (reduce) {
      assert.equal(await main.evaluate(el=>el.querySelector('.ix-shell').getAnimations({subtree:true})
        .some(a=>a.effect.target.matches('.ix-head,.ix-shelf,.ix-scroll'))),false);
    } else {
      await page.keyboard.press('Escape');
      await page.keyboard.press('Control+k');
      await main.locator('.ix-query input').waitFor();
      await page.waitForTimeout(400);
      assert(await main.isVisible(),'快速重开时旧关闭回调不能移除搜索');
      await shot('search');
      await main.locator('.ix-nav [data-view=health]').click();
      await main.locator('.ix-gauge strong').waitFor();
    }
    if (demo) {
      await button('example').click();
      await main.locator('.ix-P0').first().waitFor();
      assert.match(await main.innerText(),/故障样本 · 12\/28 14:20/);
      await button('inspect-site').click();
      await main.locator('path.hot').first().waitFor({state:'attached'});
      assert(await main.locator('.ix-graph path.ix-down').count()>0);
      await shot('incident-graph');
      await button('refresh').click();
      await page.waitForFunction(()=>!document.querySelector('#inspector').innerText.includes('故障样本'));
    } else await view('graph').click();
    await size('graph'); await shot('graph');
    const offsets=await main.locator('.ix-graph').evaluate(el=>{
      const ends=['.ix-nodes:first-child i','.ix-nodes:last-child i'].map(s=>[...el.querySelectorAll(s)].map(i=>{
        const r=i.getBoundingClientRect(); return [r.left+r.width/2,r.top+r.height/2];
      }));
      return [...el.querySelectorAll('path')].flatMap(p=>[0,p.getTotalLength()].map((len,i)=>{
        const point=p.getPointAtLength(len).matrixTransform(p.getScreenCTM());
        return Math.min(...ends[i].map(([x,y])=>Math.hypot(x-point.x,y-point.y)));
      }));
    });
    assert(offsets.length>0 && offsets.every(v=>v<1.5),'连线必须对准节点 '+offsets.join(','));
    assert.equal(await main.locator('[data-leaked]').count(),0);
    await main.locator('[data-value=shared]').click();
    assert.equal(await main.locator('.ix-nodes:first-child button').count(),demo?2:0);
    await main.locator('[data-value=all]').click();
    await main.locator('input').fill('no-such-site');
    assert.match(await main.innerText(),/没有符合/);
    await main.locator('input').fill('');
    await main.locator('.ix-node').first().click();
    assert.equal(await main.locator('path.hot').count(),2);
    await button('privacy').click();
    const masked=await main.innerHTML();
    for (const value of ['private-server','cache-box','aurora-api','solstice-media','northwind-web']) assert(!masked.includes(value),value);
    assert(masked.includes('Site A') && masked.includes('服务 A'));
    await button('privacy').click();
    if (!demo) {
      lag=true; partial=true;
      await view('capacity').click(); await view('health').click();
      await page.waitForTimeout(380);
      assert.equal(await main.getAttribute('data-page'),'health');
      assert.equal(await main.locator('.ix-chart').count(),0);
      lag=false;
    }
    await view('capacity').click();
    await main.locator('.ix-chart').waitFor();
    assert.equal(await main.locator('.ix-chart circle').count(),demo?7:6);
    if (!demo) {
      partial=false; await button('retry').click();
      await page.waitForFunction(()=>document.querySelectorAll('.ix-chart circle').length===7);
    }
    await size('capacity'); await shot('capacity');
    await view('flow').click();
    await main.locator('.ix-bars').waitFor();
    assert.equal(await main.locator('.ix-bars button').count(),24);
    await main.locator('.hour-value.high').waitFor();
    const marks=await main.locator('.ix-bars').evaluate(chart=>{
      const labels=[...chart.querySelectorAll('.hour-value')];
      const visible=labels.filter(el=>getComputedStyle(el).visibility==='visible').map(el=>el.getBoundingClientRect());
      return {
        sum:labels.reduce((sum,el)=>sum+Number(el.textContent),0),
        req:Number(document.querySelector('.ix-value b').textContent.replaceAll(',','')),
        cutoff:labels.at(-1).dataset.hour,
        clear:visible.every((r,i)=>!i||r.left>=visible[i-1].right-1),
        partial:labels.at(-1).classList.contains('partial')
      };
    });
    assert.equal(marks.sum,marks.req);
    assert.equal(marks.cutoff,'17');
    assert(marks.clear && marks.partial);
    await main.locator('.ix-bars button.peak').focus();
    assert.match(await main.locator('.ix-hour-info').innerText(),/次请求.*真人.*机器.*5xx/);
    await main.locator('.ix-tabs button[aria-pressed=true]').focus();
    await size('flow'); await shot('flow');
    await view('period').click();
    assert.equal(await main.locator('button.ix-period').count(),7);
    await main.locator('[data-action=range]').last().click();
    assert.equal(await main.locator('button.ix-period').count(),30);
    await size('period');
    const [download]=await Promise.all([page.waitForEvent('download'),button('csv').click()]);
    const csv=await readFile(await download.path(),'utf8');
    assert.equal(csv.split('\r\n').length,32);
    assert(!/www|example|api/.test(csv));
    await view('incidents').click();
    await size('incidents');
    if (!demo) {
      const before=await main.locator('.ix-body').innerText();
      const reads=()=>api.filter(p=>p==='/api/traffic/days').length;
      const count=reads();
      failDays=true; await button('refresh').click();
      await page.waitForFunction(()=>document.querySelector('.ix-note').textContent.includes('读取失败'));
      assert.equal(await main.locator('.ix-body').innerText(),before);
      failDays=false; await button('refresh').click();
      await page.waitForFunction(()=>!document.querySelector('.ix-note').textContent);
      assert.equal(reads(),count+2);
    }
    const label=await button('incident').locator('small').innerText();
    await button('incident').click();
    await main.waitFor({state:'hidden'});
    await page.waitForFunction(()=>!__globe.live && document.body.classList.contains('route-active'));
    const dest=await page.evaluate(()=>__globe.day.slice(5).replace('-','/'));
    assert(label.includes(dest),'回放应定位到停机日期');
    await page.keyboard.press('Control+k');
    await main.locator('.ix-query input').fill('拓扑');
    await page.keyboard.press('Enter');
    await main.locator('.ix-graph').waitFor();
    await page.keyboard.press('Escape');
    await main.waitFor({state:'hidden'});
    await open('flow');
    await button('flow-site').click();
    await main.waitFor({state:'hidden'});
    await open('find');
    await view('settings').click();
    await page.waitForFunction(()=>document.documentElement.classList.contains('ctrl-show'));
    // 后面要把浏览器时钟推进数小时，先通过真实控件关掉闲置沉浸。
    if (!demo) await page.locator('[data-osd=idle][data-val="0"]').click();
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.documentElement.matches('.inspecting,.ctrl-open'));
    if (!demo) {
      // 轮询日汇总前跨午夜，昨日计数必须来自浏览器已收到的事件，不能沿用旧的 4xx 总数。
      const original=(await synthetic.day('2026-12-28')).events;
      const s4=original.filter(e=>e.st>=400&&e.st<500).length;
      assert(s4>0);
      await page.evaluate(()=>{
        __globe.setLive(true);
        Date.now=()=>Date.parse('2026-12-29T00:02:00+08:00');
      });
      await page.waitForFunction(()=>__globe.day==='2026-12-29');
      await open('flow'); await view('period').click();
      const prior=main.locator('button.ix-period').nth(5);
      assert.match(await prior.innerText(),/12\/28/);
      assert.equal(Number(await prior.locator('span').nth(2).innerText()),s4);
    }
    if (demo) assert.equal(api.length,0);
    else assert(!resources.includes('scenarios.js'));
    assert.deepEqual(errors,[]);
    console.log('通过',kind,style,width,'健康、依赖、磁盘、回放、报告、隐私与搜索');
  } catch (err) {
    console.error(kind,width,(await main.count()) ? (await main.innerText()).slice(0,240):'页面尚未打开',errors);
    await shot('error'); throw err;
  } finally { await page.close(); }
}
try {
  execFileSync('python3',['showcase/build.py','--out',dist],{cwd:root});
  browser=await chromium.launch({channel:'chrome',args:['--enable-gpu','--use-angle=metal','--ignore-gpu-blocklist']});
  await exercise('demo',1440,900,'deep',false);
  await exercise('demo',390,844,'ink',true);
  await exercise('self',1366,768,'deep',true);
} finally {
  await browser?.close();
  await rm(dist,{recursive:true,force:true});
}
