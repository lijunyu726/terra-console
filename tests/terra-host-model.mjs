// 用公开版展示包和边界样本核对健康、拓扑与容量。只在内存中生成数据。
import assert from 'node:assert/strict';
import { createDemoFeed } from '../showcase/scenarios.js';
import { healthSummary, serviceGraph, diskOutlook } from '../web/host-model.js';

const now = Date.parse('2026-06-18T12:00:00+08:00') / 1000, DAY = 86400;
let ran = 0;
function test(name, fn) {
  try { fn(); ran++; } catch (e) { console.error('失败：' + name); throw e; }
}
const resource = used => ({used,total:100});
const site = (name, state = 'ok', deps = []) => ({name,state,deps});
const snapshot = () => ({ts:now-15, now, server:{cpu:10,mem:resource(40),disk:resource(70)},sites:[site('a')]});
const dep = (name, ok, kind = 'unit') => ({name,kind,ok});
const point = (t,v) => [t,50,65,1,5,3,80,90,20,v];
const daily = (...values) => values.map((v,i) => point(now + (i+1-values.length)*DAY,v));

test('稳定正常、资源临界值与扣分封顶', () => {
  const s = snapshot();
  assert.equal(healthSummary(s).score,100);
  s.server = {cpu:90,mem:resource(90),disk:resource(85)};
  assert.equal(healthSummary(s).score,70);
  s.sites = [site('a','down'), site('b','slow')];
  const h = healthSummary(s);
  assert.deepEqual(h.counts,{total:2,ok:0,down:1,slow:1,unknown:0});
  assert.equal(h.score,30);
  assert.equal(h.issues[0].level,'P0');
  assert.equal(h.sitePenalty,40);
  s.sites.push(site('c','down'), site('bare','down'));
  assert.equal(healthSummary(s).score,0);
  assert.equal(healthSummary(s).counts.total,3);
});

test('采样时间、过期与时钟偏差', () => {
  const s = snapshot();
  assert.equal(healthSummary(s, s.ts+120).score,100);
  for (const n of [s.ts+121,s.ts-61,NaN,0]) {
    const h = healthSummary(s,n);
    assert.equal(h.score,null); assert.equal(h.stale,true); assert.ok(h.reason);
  }
  assert.equal(healthSummary({},now).score,null);
  assert.equal(healthSummary(null,now).score,null);
});

test('未知、缺测与非法数值不能计作正常', () => {
  for (const raw of [null,[],[site('one','unknown')],[site('one'),site('two','invalid')],[null]]) {
    const h = healthSummary({...snapshot(),sites:raw},now);
    assert.equal(h.score,null); assert.ok(h.reason);
  }
  for (const cpu of ['30', null, false, 101, -1, NaN, Infinity]) {
    const s = snapshot(); s.server.cpu = cpu;
    assert.equal(healthSummary(s).score,null);
  }
  const s = snapshot(); s.server.disk.total = 0;
  assert.equal(healthSummary(s).stats[2].value,null);
});

test('证书不足一天与已过期分开提示，缺失不视为过期', () => {
  const s = snapshot();
  s.sites = [null,15,14,0,-1].map((cert_days,i) => ({...site(String(i)),cert_days}));
  const h = healthSummary(s);
  assert.equal(h.score,100);
  assert.deepEqual(h.issues.map(x => x.site),['4','3','2']);
  assert.match(h.issues[0].detail,/已过/); assert.match(h.issues[1].detail,/不足/);
});

test('不把服务名、地址、端口或日志拼入处置建议', () => {
  const s = snapshot();
  s.sites = [{ ...site('abc','down',[dep('private_name',false)]),host:'private_name',err:'private_name',code:503 }];
  assert.ok(!JSON.stringify(healthSummary(s).issues).includes('private_name'));
});

test('共享依赖、重复边和同名容器均可区分', () => {
  const s = { sites:[site('a','ok',[dep('db',false), dep('db',false)]),site('b','down',[dep('db',false)]),
    site('c','ok',[dep('db',true,'container')])] };
  const graph = serviceGraph(s);
  assert.equal(graph.services.length,2);
  assert.deepEqual(graph.services[0].sites,['a','b']);
  assert.deepEqual(graph.sites[0].deps,['unit:db']);
  assert.deepEqual(graph.sites[2].deps,['container:db']);
  assert.deepEqual(graph.affected,['a','b']);
});

test('未登记、未知与端口归属缺失分别处理', () => {
  const graph = serviceGraph({sites:[site('a','ok',[]),site('b','unknown',null),
    {...site('c'),up:[{on:true,svc:null}]},site('d','ok',[dep('cache',undefined)])]});
  assert.equal(graph.sites[0].dependency,'none');
  assert.deepEqual(graph.unknown,['b','c','d']);
  assert.deepEqual(graph.affected,[]);
});

test('使用服务记录和端口补齐边，已知容器不重复生成服务', () => {
  const graph = serviceGraph({sites:[site('a'),{...site('b'),up:[{svc:'web',on:false}]}],
    services:[{name:'proxy',st:'run',site:'a'}],system:{containers:[{name:'web',up:false}]}});
  assert.deepEqual(graph.sites[0].deps,['unit:proxy']);
  assert.deepEqual(graph.sites[1].deps,['container:web']);
  assert.deepEqual(graph.affected,['b']);
});

test('冲突状态不误判，忽略非法名称和原型名称冲突', () => {
  const s = {sites:[site('__proto__','ok',[dep('x',false)]),site('b','ok',[dep('x',true)]),site(''),null]};
  assert.deepEqual(serviceGraph(s).unknown,['__proto__','b']);
  assert.deepEqual(serviceGraph(s).affected,[]);
});

test('携带旧指标、未来点、重复时间，按天去重并保持输入不变', () => {
  const points = [...daily(39,40,41,42,43,44,45,46).reverse(), [now,67,80], point(now+1,95), point(now,46),point(now,'80')];
  const before = JSON.stringify(points);
  const d = diskOutlook(points,now);
  assert.equal(d.status,'growing');
  assert.equal(d.series.length,7); assert.equal(d.rate,1);
  assert.equal(d.latest,46); assert.equal(d.days,44); assert.equal(d.eta,now+44*DAY);
  assert.equal(JSON.stringify(points),before);
});

test('未满足四天、无增长、过期、达到阈值分别报告', () => {
  for (const [values,status] of [[[],'insufficient'],[[20,22,23],'insufficient'],[[45,45,45,45],'stable'],
    [[60,59,58,57],'stable'],[[90],'threshold']]) assert.equal(diskOutlook(daily(...values),now).status,status);
  assert.equal(diskOutlook([point(now-3601,91)],now).status,'stale');
  assert.equal(diskOutlook([point(now-3600,91)],now).status,'threshold');
  assert.equal(diskOutlook([point(now,Infinity),point(now,103)],now).latest,null);
});

test('时区决定跨日分组，稀疏观测按真实间隔计算', () => {
  const time = Date.parse('2026-06-18T00:30:00+08:00') / 1000;
  const points = [point(time-3600,40),point(time,41)];
  assert.equal(diskOutlook(points,time,28800).series.length,2);
  assert.equal(diskOutlook(points,time,0).series.length,1);
  const d = diskOutlook([6,4,1,0].map(i => point(now-i*DAY,80-i)),now);
  assert.equal(d.rate,1); assert.equal(d.days,10);
});

test('日内与跨日清理重设基线，清理后满四天恢复估算', () => {
  assert.equal(diskOutlook(daily(78,79,80,74),now).status,'cleanup');
  assert.equal(diskOutlook([...daily(78,79,80,81),point(now-3600,70)],now).status,'cleanup');
  const d = diskOutlook(daily(78,79,80,70,71,72,73),now);
  assert.equal(d.status,'growing'); assert.equal(d.days,17);
});

test('高密度采样日不主导趋势，弱增长不推算过远', () => {
  const points = daily(71,72,73,74);
  for(let i=1;i<1000;i++) points.push(point(now-i,74.2));
  assert.equal(diskOutlook(points,now).rate,1);
  const d = diskOutlook(daily(70,70.01,70.02,70.03),now);
  assert.equal(d.status,'growing'); assert.equal(d.eta,null);
});

test('精确落在整天的日期不因浮点误差多算一天', () => {
  const d = diskOutlook(daily(29.8,30.5,31.2,31.9,32.6,33.3,34), now);
  assert.equal(d.days,80);
  assert.equal(d.eta,now + 80 * DAY);
});

const demo = createDemoFeed(() => now);
const state = await demo.state();
const week = (await Promise.all(Array.from({length:7}, (_,i) =>
  demo.metrics(new Date((now - DAY*i + 28800)*1000).toISOString().slice(0,10))))).flatMap(x => x.points);
test('真实展示包接口结构与计算兼容', () => {
  const s = healthSummary(state,now), g = serviceGraph(state), disk = diskOutlook(week,now);
  assert.ok(Number.isFinite(s.score) && s.score >= 0 && s.score <= 100);
  assert.ok(g.services.some(x => x.kind === 'container'));
  assert.ok(g.services.some(x => x.sites.length >= 2));
  assert.equal(g.sites.length,s.counts.total);
  assert.ok(disk.latest !== null && disk.series.length >= 4);
});

console.log('主机分析通过 ' + ran + ' 项');
