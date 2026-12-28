// node tests/terra-activity.mjs。使用内存合成样本，覆盖历史分析和展示版故障回看。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { activityAt, dailyRows, recentIncidents, dailyCsv } from '../web/activity.js';
import { dayStart, dayKey, addDays, prepare } from '../web/feed.js';
import { healthSummary, serviceGraph } from '../web/host-model.js';

const DAY = '2026-01-01', start = dayStart(DAY), yesterday = addDays(DAY, -1);
const event = (off, st = 200, site = 'a', v = 1) => ({t:start + off, st, v, site, ua:'human'});
let ran = 0;
async function check(name, fn) {
  try { await fn(); ran++; } catch (error) { console.error('失败：' + name); throw error; }
}
await check('跨年日界、小时边界以及峰值并列', () => {
  const events = [-1,0,3599,3600,7199,86399,86400].map(t => event(t));
  const a = activityAt(events,DAY,start+86400);
  assert.equal(a.req,5);
  assert.equal(a.peak,0);
  assert.equal(a.bins.length,24);
  assert.deepEqual([0,1,22,23].map(i => a.bins[i].req),[2,2,0,1]);
  assert.equal(a.people,1);
  assert.equal(activityAt([],DAY,start).peak,-1);
});
await check('按播放时刻切片，回拨不携带未发生的请求', () => {
  const rows = [{...event(1,500),tp:start+1.75},{...event(1,401),tp:start+1.25},event(9,503)];
  assert.equal(activityAt(rows,DAY,start+10).req,3);
  const a = activityAt(rows,DAY,start+1.25);
  assert.deepEqual([a.req,a.s4,a.s5],[1,1,0]);
  assert.equal(activityAt(rows,DAY,start).req,0);
});
await check('过滤非有限播放头、非法播放时间和错误提前的事件', () => {
  assert.equal(activityAt([event(0)],DAY,NaN).req,0);
  assert.equal(activityAt([{...event(0),tp:NaN},{...event(90),tp:start}],DAY,start+30).req,0);
  const a = activityAt([{...event(0),site:null}],DAY,start);
  assert.deepEqual([a.sites[0].id,a.human,a.people],['bare',0,0]);
});
await check('访客去重、机器流量分类、错误状态码与恶意键名', () => {
  const rows = [event(0,399,'__proto__'),event(1,400,'b'),event(1,499,'b',2),event(2,500,'bare',3),
    {...event(3,502,'b',4),ua:'bot'},{...event(4,200,'b',5),kind:'scan'},
    {...event(5,200,'b',6),dc:true},null,{},event(NaN)];
  const a = activityAt(rows,DAY,start+100);
  assert.deepEqual([a.req,a.s4,a.s5,a.human,a.people],[7,2,2,3,2]);
  assert.deepEqual(a.sites.map(s => s.id),['b','__proto__','bare']);
  for (const key of ['req','s4','s5']) {
    for (const list of [a.sites,a.bins]) assert.equal(list.reduce((total,x)=>total+x[key],0),a[key]);
  }
});
await check('最近 N 天按时间排列，回放日用播放头计数，缺测不同于零', () => {
  const days = { [DAY]:{req:1000}, [yesterday]:{req:0,s4:0,s5:0,people:0} };
  const a = activityAt([event(1,404)],DAY,start+5);
  const rows = dailyRows(days,a,3);
  assert.deepEqual(rows.map(x => x.day),['2025-12-30','2025-12-31','2026-01-01']);
  assert.deepEqual(rows.map(x => x.req),[null,0,1]);
  assert.deepEqual(rows.map(x => x.partial),[false,false,true]);
  assert.equal(dailyRows(null,{...a,at:start+86400},1)[0].partial,false);
});
await check('异常计数不冒充有效样本', () => {
  const a = activityAt([],DAY,start);
  const d = { req:9, people:10, s4:'1', s5:-1 };
  assert.deepEqual(dailyRows({[yesterday]:d},a,2)[0],
    {day:yesterday,req:9,people:null,s4:null,s5:null,partial:false});
  for (const req of [-1, 2.5, NaN, Infinity, false, '', Number.MAX_SAFE_INTEGER+1]) {
    assert.equal(dailyRows({[yesterday]:{req,s5:0}},a,2)[0].s5,null);
  }
});
await check('跨午夜故障，以开始日去重、恢复时刻按回放截止时间截断', () => {
  const prev = {site:'a',from:start-600,to:start+300};
  const latest = {site:'a',from:start+360,to:null};
  const days = {[yesterday]:{down:[prev,{...prev},null]},[DAY]:{down:[prev,latest]}};
  assert.deepEqual(recentIncidents(days,DAY,start),[{...prev,to:null,day:yesterday}]);
  assert.deepEqual(recentIncidents(days,DAY,start+300),[{...prev,day:yesterday}]);
  assert.deepEqual(recentIncidents(days,DAY,start+360),[{...latest,day:DAY},{...prev,day:yesterday}]);
});
await check('过滤异常记录、未来记录以及超过 30 天的记录', () => {
  const d = addDays(DAY,-29), old = addDays(DAY,-30);
  const days = {
    [old]: {down:[{site:'old',from:dayStart(old)}]},
    [d]: {down:[{site:'first',from:dayStart(d)}]},
    [DAY]: {down:[{},null,{from:start,site:''},{from:NaN,site:'x'},
      {site:'early',from:start-1},{site:'future',from:start+10},{site:'end',from:start+86400},
      {site:'a',from:start,to:start-2},{site:'b',from:start,to:'bad'}]},
  };
  const rows = recentIncidents(days,DAY,start+5);
  assert.deepEqual(rows.map(x=>x.site),['a','b','first']);
  assert.ok(rows.every(x=>x.to===null));
  assert.deepEqual(recentIncidents(null,DAY,start),[]);
});
await check('CSV 保留 BOM、换行和零值，过滤自由文本和公式', () => {
  const content = dailyCsv([
    {day:DAY,req:10,people:0,s4:0,s5:1,partial:true,site:'private.example',v:'secret'},
    {day:'=A3',req:'=1+1',people:-1,s4:NaN,s5:null,partial:false},
  ]);
  assert.equal(content,'\ufeff日期,请求,估算访客,4xx,5xx,当日未完结\r\n2026-01-01,10,0,0,1,1\r\n,,,,,0\r\n');
});

// 构建包中 feed.js 的相邻 sites.js 来自 web/；用相同的源码路径绑定两个模块，测试不在磁盘生成临时展示包。
const feedText = (await readFile(new URL('../showcase/feed.js',import.meta.url),'utf8'))
  .replace("'./sites.js'",JSON.stringify(new URL('../web/sites.js',import.meta.url).href))
  .replace("'./scenarios.js'",JSON.stringify(new URL('../showcase/scenarios.js',import.meta.url).href));
const demo = await import('data:text/javascript;base64,' + Buffer.from(feedText).toString('base64'));
const origTime = Date.now;
try {
  const now = Date.parse('2026-12-27T14:35:20+08:00')/1000;
  Date.now = () => now*1000;
  await demo.enterDemo();
  const {feed,state,days,day} = await demo.unlock();
  const incidents = recentIncidents(days,dayKey(now),now);
  await check('展示样本与真实生成的事件、日汇总、资源快照一致', async () => {
    assert.equal(typeof feed.exampleAt,'function');
    assert.ok(incidents.length > 0);
    const d = incidents[0].day, events = prepare((await feed.day(d)).events);
    const a = activityAt(events,d,dayStart(d)+86400);
    for (const key of ['req','people','s4','s5']) assert.equal(a[key],days[d][key]);
    const sample = await feed.exampleAt(incidents[0].from);
    assert.equal(sample.now,incidents[0].from);
    assert.ok(healthSummary(sample,sample.now).counts.down >= 1);
    assert.ok(serviceGraph(sample).affected.includes(incidents[0].site));
  });
  await check('每个故障样本与依赖、容器或服务一致；包括跨午夜的后半段', async () => {
    let crossed = false;
    for (const {site,from,to} of incidents) {
      if (to == null) continue;
      const t = to - 1;
      const shot = await feed.exampleAt(t);
      const found = shot.sites.find(x=>x.name===site);
      assert.equal(found.state,'down');
      assert.equal(found.down_since,from);
      assert.ok(found.deps.some(x=>x.ok===false));
      assert.ok(serviceGraph(shot).affected.includes(site));
      crossed ||= dayKey(from) !== dayKey(t);
    }
    assert.ok(crossed);
  });
  await check('非故障、恢复边界、未来和过期时点拒绝生成样本', async () => {
    const first = incidents[0];
    for (const t of [undefined,null,'x',String(first.from),Infinity,NaN,now+1,first.to,first.from-1,now-31*86400]) {
      await assert.rejects(feed.exampleAt(t),RangeError);
    }
  });
  await check('生成新实例，不改变原始状态、游标和系统时间', async () => {
    const example = await feed.exampleAt(incidents[0].from);
    example.sites.length = 0;
    assert.deepEqual(await feed.state(),state);
    assert.deepEqual(await feed.day(day.day),day);
    assert.ok((await feed.exampleAt(incidents[0].from)).sites.length > 0);
    assert.equal(Date.now(),now*1000);
  });
} finally {
  Date.now = origTime;
  await demo.logout();
}
console.log('访问统计与合成故障样本通过 ' + ran + ' 项');
