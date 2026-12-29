// 两个版本使用相同的分桶和排版。真实页面的检查由各自的合成数据测试调用。
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { clockAt, hourNumbers, hourRange, placeNumbers, proximity } from '../web/traffic-plot.js';
import { intervalAt } from '../web/timeline.js';

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const values=[15,14,12,13,13,13,13,18,24,7,...Array(14).fill(0)];
  const at=9*3600+15*60, out=hourNumbers(values,at,24);
  assert.equal((out.match(/data-hour=/g)||[]).length,10);
  assert.match(out,/hour-value high" data-hour="8".*?>24</);
  assert.match(out,/hour-value partial" data-hour="9".*?>7</);
  assert.equal(hourNumbers(null,at,1),'');
  assert.equal(hourRange(9,at),'09:00–09:15');
  assert.equal(hourRange(10,at),'');
  assert.equal(hourRange(23,86400),'23:00–24:00');
  assert.equal(clockAt(0),'00:00');
  assert.equal(clockAt(86400),'24:00');
  assert.deepEqual(intervalAt(at,at,144),{index:55,start:33000,end:33300});
  assert.deepEqual(intervalAt(86400,86400,144),{index:143,start:85800,end:86400});
  assert.equal(intervalAt(at+1,at,144),null);
  for (let i=0;i<144;i++) {
    for (const offset of [0,1,599]) assert.equal(intervalAt(i*600+offset,86400,144).index,i);
  }
  assert.equal(proximity(0),1);
  for (let d=0;d<5;d+=.1) {
    assert.equal(proximity(d),proximity(-d));
    assert(proximity(d)>=proximity(d+.1));
  }
  assert.equal(proximity(4.5),0);
  for (let width=128;width<=1800;width+=7) {
    const labels=Array.from({length:24},(_,hour)=>({hour,size:7*(1+(hour*3+width)%8),rank:hour===8?4:1}));
    const pos=placeNumbers(width,labels);
    assert(pos.has(8));
    let last=-Infinity;
    for (const {hour,size} of labels) {
      if (!pos.has(hour)) continue;
      const x=pos.get(hour);
      assert(x-size/2>=0 && x+size/2<=width && x-size/2>=last+3);
      last=x+size/2;
    }
  }
  console.log('小时柱标、窄屏避让、局部提亮、十分钟分桶与日界检查通过');
}

export async function checkTimeline(page, start, {touch=false,shot}={}) {
  const canvas=page.locator('#hist'), tip=page.locator('#tip');
  const box=await canvas.boundingBox();
  assert(box?.width>0);
  const point=(r,f)=>[r.x+r.width*f,r.y+r.height*.45];
  assert(await page.evaluate(()=>__globe.live),'测试需从实时视图进入');
  if (touch) {
    await page.touchscreen.tap(...point(box,.22));
    await page.waitForFunction(()=>!__globe.live);
    assert.equal(await tip.evaluate(el=>el.classList.contains('on')),false);
  } else {
    await page.mouse.move(...point(box,.002));
    await page.waitForFunction(()=>document.querySelector('#tip.on')?.textContent.includes('00:00–00:10'));
    const bounds=await tip.boundingBox();
    assert(bounds.x>=0 && bounds.x+bounds.width<=page.viewportSize().width,'左端提示需完整显示');
    await page.mouse.move(...point(box,50.5/144));
    await page.waitForFunction(()=>document.querySelector('#tip.on')?.textContent.includes('08:20–08:30'));
    const text=(await tip.innerText()).replaceAll(',','');
    const [total,human,bot]=[/(\d+) 次请求/,/真人 (\d+)/,/机器 (\d+)/].map(re=>Number(text.match(re)?.[1]));
    assert.equal(total,human+bot);
    assert(await page.evaluate(()=>__globe.live),'悬停不得触发回放');
    if (shot) await shot('timeline');
    await page.mouse.move(...point(box,.99));
    await page.waitForFunction(()=>!document.querySelector('#tip.on'));
    await page.evaluate(()=>__globe.setPlaying(false));
    const paused=await canvas.boundingBox();
    await page.mouse.move(...point(paused,.16));
    await page.mouse.down();
    await page.mouse.move(...point(paused,.31),{steps:6});
    await page.waitForFunction(()=>!!document.querySelector('#tip.on'));
    await page.mouse.up();
    await page.waitForFunction(()=>!__globe.live);
    const t=await page.evaluate(()=>__globe.simT);
    assert(Math.abs(t-start-86400*.31)<86400*2/paused.width,'松手位置必须落到选中时间');
    await page.mouse.move(4,4);
    await page.waitForFunction(()=>!document.body.classList.contains('tl-hover'));
    assert.equal(await page.evaluate(()=>__globe.simT),t,'暂停时松手不应自动播放');
  }
  await page.evaluate(()=>__globe.setLive(true));
  await page.waitForFunction(t=>__globe.live && __globe.simT>t+36000,start);
}
