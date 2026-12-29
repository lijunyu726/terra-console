// node showcase/tests/scenarios.mjs —— 合成演示数据源单元测试与本机回环契约验收
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDemoFeed } from '../scenarios.js';
import { dayKey, dayStart, addDays, isBot, prepare, many5xx, bad5xx } from '../../web/feed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCENARIOS_PATH = path.resolve(__dirname, '../scenarios.js');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`ok   ${name}`);
}

// 基准时刻：2026-12-27 14:35:20 +08:00（Asia/Shanghai）
const BASE_NOW = Date.parse('2026-12-27T14:35:20+08:00') / 1000;

await test('1. 接口签名与 web/feed.js 真实 feed 严格一致', async () => {
  const feed = createDemoFeed(() => BASE_NOW);
  assert.deepEqual(Object.keys(feed).sort(), ['day', 'days', 'live', 'metrics', 'mode', 'state']);
  assert.equal(feed.mode, 'demo');
  for (const m of ['state', 'days', 'day', 'metrics', 'live']) {
    assert.equal(typeof feed[m], 'function');
  }
  // 默认无参调用也可正常工作
  const defFeed = createDemoFeed();
  const st = await defFeed.state();
  assert.equal(typeof st.now, 'number');
  assert.equal(typeof st._fetchedAt, 'number');
});

await test('2. 禁止真实域名/私网凭据/外部请求与外部模块导入（静态自检）', async () => {
  const src = fs.readFileSync(SCENARIOS_PATH, 'utf8');
  assert.equal(/\bimport\s+/.test(src), false, 'scenarios.js 必须保持独立零外部导入');
  assert.equal(/\bfetch\s*\(/.test(src), false, '禁止发起网络请求');
  assert.equal(/XMLHttpRequest|WebSocket|EventSource/.test(src), false, '禁止网络对象');
  assert.equal(/\/var\/lib|\/etc\/terra|overrides\.json|auth\.json|secret/i.test(src), false, '禁止引用真实采集或凭据路径');

  const feed = createDemoFeed(() => BASE_NOW);
  const st = await feed.state();
  assert.match(st.host.ip, /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/, '必须使用 RFC 5737 文档 IP');
  assert.ok(st.sites.length >= 4);
  for (const s of st.sites) {
    assert.ok(s.host.endsWith('.example.com') || s.host === 'example.com', `站点域名必须基于 example.com: ${s.host}`);
  }
});

await test('3. 固定种子确定性：两次实例化在同时刻产出完全一致', async () => {
  const f1 = createDemoFeed(() => BASE_NOW);
  const f2 = createDemoFeed(() => BASE_NOW);
  const today = dayKey(BASE_NOW);
  const prev = addDays(today, -3);

  assert.deepEqual(await f1.state(), await f2.state());
  assert.deepEqual(await f1.days(), await f2.days());
  assert.deepEqual(await f1.day(today), await f2.day(today));
  assert.deepEqual(await f1.day(prev), await f2.day(prev));
  assert.deepEqual(await f1.metrics(prev), await f2.metrics(prev));
});

await test('4. 近 30 天全量日汇总（days）与每日事件时间轴（day）100% 严格一致', async () => {
  const feed = createDemoFeed(() => BASE_NOW);
  const { days } = await feed.days();
  const keys = Object.keys(days).sort();
  const today = dayKey(BASE_NOW);
  assert.equal(keys.length, 30);
  assert.equal(keys[0], addDays(today, -29));
  assert.equal(keys[keys.length - 1], today);

  let totalHuman = 0, totalBot = 0, totalScan = 0, totalDcua = 0;
  let total2xx = 0, total3xx = 0, total4xx = 0, total5xx = 0;
  let daytimeHuman = 0, nightHuman = 0;
  let hasOutageDay = false, hasCrossMidnightOutage = false, hasMany5xxNoOutage = false, hasScanStorm = false;
  const countries = new Set();

  for (const k of keys) {
    const sum = days[k];
    const dayData = await feed.day(k);
    assert.equal(dayData.day, k);
    if (k === today) {
      assert.equal(dayData.cursor, `${k}:${dayData.events.length}`);
    } else {
      assert.equal(dayData.cursor, null);
    }

    const t0 = dayStart(k);
    const t1 = t0 + 86400;
    const ppl = new Set();
    const siteCounts = {};
    const h5 = new Array(24).fill(0);
    const hh = new Array(24).fill(0);
    let hum = 0, bot = 0, scan = 0, dcua = 0, s4 = 0, s5 = 0;
    let prevT = -1;
    const burst404 = new Map();

    for (const e of dayData.events) {
      assert.ok(e.t >= t0 && e.t < t1, `${k} 事件时间越界`);
      if (k === today) assert.ok(e.t <= Math.floor(BASE_NOW), '当日不得泄露未来事件');
      assert.ok(e.t >= prevT, '事件需按时间单调非降序排列');
      prevT = e.t;
      assert.ok(Number.isFinite(e.lat) && Number.isFinite(e.lon), '坐标有效');
      countries.add(e.cc);

      siteCounts[e.site] = (siteCounts[e.site] || 0) + 1;
      const h = Math.floor((e.t - t0) / 3600);
      if (e.st >= 500) { s5++; h5[h]++; total5xx++; }
      else if (e.st >= 400) { s4++; total4xx++; }
      else if (e.st >= 300) total3xx++;
      else total2xx++;

      if (e.kind === 'scan' || e.site === 'bare') {
        scan++;
        assert.equal(isBot(e), true);
        if (e.st === 404) {
          burst404.set(e.v, (burst404.get(e.v) || 0) + 1);
          if (burst404.get(e.v) >= 60) hasScanStorm = true;
        }
      } else if (e.ua === 'bot') {
        bot++;
        assert.equal(isBot(e), true);
      } else if (e.dc) {
        dcua++;
        assert.equal(isBot(e), true);
      } else {
        hum++;
        hh[h]++;
        ppl.add(e.v);
        assert.equal(isBot(e), false);
        if (h >= 9 && h <= 21) daytimeHuman++;
        else if (h >= 1 && h <= 5) nightHuman++;
      }
    }

    assert.equal(sum.req, dayData.events.length, `${k} req 须一致`);
    assert.equal(sum.hum, hum, `${k} hum 须一致`);
    assert.equal(sum.people, ppl.size, `${k} people 须一致`);
    assert.equal(sum.bot, bot, `${k} bot 须一致`);
    assert.equal(sum.scan, scan, `${k} scan 须一致`);
    assert.equal(sum.dcua, dcua, `${k} dcua 须一致`);
    assert.equal(sum.s4, s4, `${k} s4 须一致`);
    assert.equal(sum.s5, s5, `${k} s5 须一致`);
    assert.deepEqual(sum.h5, h5, `${k} h5 须一致`);
    assert.deepEqual(sum.hh, hh, `${k} hh 须一致`);
    assert.deepEqual(sum.sites, siteCounts, `${k} sites 须一致`);

    totalHuman += hum; totalBot += bot; totalScan += scan; totalDcua += dcua;
    if (sum.down.length > 0) {
      hasOutageDay = true;
      for (const inc of sum.down) {
        assert.equal(dayKey(inc.from), k, '故障记录应归属起始日');
        if (inc.to != null && dayKey(inc.to - 1) > k) hasCrossMidnightOutage = true;
      }
    } else if (many5xx(sum)) {
      hasMany5xxNoOutage = true;
      const bySite = {};
      for (const e of dayData.events) {
        const x = bySite[e.site] || (bySite[e.site] = { req: 0, s5: 0 });
        x.req++; if (e.st >= 500) x.s5++;
      }
      assert.ok(bad5xx(bySite).length > 0, '高 5xx 异常日需可定位到异常站点');
    }
  }

  assert.ok(totalHuman > 0 && totalBot > 0 && totalScan > 0 && totalDcua > 0, '须覆盖真人/爬虫/扫描/机房伪装四类流量');
  assert.ok(total2xx > 0 && total3xx > 0 && total4xx > 0 && total5xx > 0, '须覆盖 2xx/3xx/4xx/5xx 状态码');
  assert.ok(countries.size >= 8, '须覆盖多国家与地区访问');
  assert.ok(daytimeHuman / 13 > (nightHuman / 5) * 3, '上海白天真人流量应显著高于凌晨');
  assert.ok(hasOutageDay, '近 30 天须含停机与恢复记录');
  assert.ok(hasCrossMidnightOutage, '近 30 天须含跨上海零点停机记录');
  assert.ok(hasMany5xxNoOutage, '近 30 天须含高 5xx 异常日');
  assert.ok(hasScanStorm, '近 30 天须含同源扫描风暴');
});

await test('5. 资源曲线（metrics）与 state 实时指标一致且覆盖全天回放', async () => {
  const feed = createDemoFeed(() => BASE_NOW);
  const today = dayKey(BASE_NOW);
  const prev = addDays(today, -1);

  const prevM = await feed.metrics(prev);
  assert.equal(prevM.day, prev);
  assert.equal(prevM.points.length, 2880);
  for (const p of prevM.points) {
    assert.equal(p.length, 10);
    assert.ok(p[1] >= 0 && p[1] <= 100, 'cpu 0..100');
    assert.ok(p[2] >= 0 && p[2] <= 100, 'mem 0..100');
    assert.ok(p[3] >= 0 && p[4] >= 0, 'rx/tx 非负');
    assert.ok(p[9] > 0 && p[9] <= 100, 'disk_pct 有效');
  }

  const todayM = await feed.metrics(today);
  assert.ok(todayM.points.length > 0 && todayM.points.length < 2880);
  const lastPt = todayM.points[todayM.points.length - 1];
  assert.ok(lastPt[0] <= Math.floor(BASE_NOW));

  const st = await feed.state();
  assert.equal(st.ts, lastPt[0], 'state 采样时间戳与最新指标点精确对齐');
  assert.equal(st.server.cpu, lastPt[1], 'state CPU 与最新指标点精确一致');
  assert.equal(Math.round(100 * st.server.mem.used / st.server.mem.total), lastPt[2], 'state 内存占比与最新指标点一致');
  assert.equal(st.net.rx_bps, lastPt[3], 'state 下行网速与最新指标点精确一致');
  assert.equal(st.net.tx_bps, lastPt[4], 'state 上行网速与最新指标点精确一致');
  assert.equal(st.server.load1, lastPt[5], 'state load1 与最新指标点精确一致');
  assert.equal(st.server.io.r_bps, lastPt[6], 'state 磁盘读速与最新指标点精确一致');
  assert.equal(st.server.io.w_bps, lastPt[7], 'state 磁盘写速与最新指标点精确一致');
  assert.equal(st.server.swap_pct, lastPt[8], 'state swap_pct 与最新指标点精确一致');

  // 校核 state.sites 各站 req / ips 与当日事件流水精确一致
  const todayDay = await feed.day(today);
  for (const s of st.sites) {
    const evs = todayDay.events.filter(e => e.site === s.name);
    assert.equal(s.req, evs.length, `state.sites[${s.name}].req 与当日流水一致`);
    assert.equal(s.ips, new Set(evs.map(e => e.v)).size, `state.sites[${s.name}].ips 与当日独立访客一致`);
  }
});

await test('5b. 日内停机告警升级/恢复、容器故障与慢响应状态切换', async () => {
  const findDayByMod = (mod, rem) => {
    for (let i = 0; i < 30; i++) {
      const k = addDays(dayKey(BASE_NOW), -i);
      if (Math.floor((dayStart(k) + 8 * 3600) / 86400) % mod === rem) return k;
    }
    throw new Error(`未找到 mod=${mod} rem=${rem}`);
  };

  // 日内服务停机（14:20 -> 15:12）：ok -> firing -> escalated -> resolved
  const outageDay = findDayByMod(11, 3);
  const t0 = dayStart(outageDay);
  let clock = t0 + 14 * 3600 + 19 * 60;
  const f1 = createDemoFeed(() => clock);
  assert.equal((await f1.state()).sites.find(s => s.name === 'api').state, 'ok');

  clock = t0 + 14 * 3600 + 24 * 60; // 停机 4 分钟 -> firing
  let st = await f1.state();
  assert.equal(st.sites.find(s => s.name === 'api').state, 'down');
  assert.ok(st.system.failed.includes('aurora-api'));
  assert.ok(st.alerts.some(a => a.site === 'api' && a.event === 'firing'));

  clock = t0 + 14 * 3600 + 35 * 60; // 停机 15 分钟 -> escalated
  st = await f1.state();
  assert.ok(st.alerts.some(a => a.site === 'api' && a.event === 'escalated'));

  clock = t0 + 15 * 3600 + 15 * 60; // 恢复后 -> ok + resolved
  st = await f1.state();
  assert.equal(st.sites.find(s => s.name === 'api').state, 'ok');
  assert.equal(st.system.failed.includes('aurora-api'), false);
  assert.ok(st.alerts.some(a => a.site === 'api' && a.event === 'resolved'));

  // 日内容器停机（10:15 -> 10:38）
  const ctrDay = findDayByMod(13, 9);
  const ctrT0 = dayStart(ctrDay);
  const f2 = createDemoFeed(() => ctrT0 + 10 * 3600 + 20 * 60);
  const ctrSt = await f2.state();
  assert.equal(ctrSt.sites.find(s => s.name === 'media').state, 'down');
  assert.equal(ctrSt.system.containers.find(c => c.name === 'solstice-media').up, false);

  // 慢响应窗口（11:00 -> 11:25）
  const slowDay = findDayByMod(4, 0);
  const slowT0 = dayStart(slowDay);
  const f3 = createDemoFeed(() => slowT0 + 11 * 3600 + 10 * 60);
  const slowSt = await f3.state();
  const slowApi = slowSt.sites.find(s => s.name === 'api');
  if (slowApi.state !== 'down') {
    assert.equal(slowApi.state, 'slow');
    assert.ok(slowApi.ms > 1500);
  }
});

await test('6. 上海零点跨日、实时游标推进与跨午夜故障因果（无未来泄露）', async () => {
  // 找一个确定性的跨上海午夜故障日（dn % 17 === 5）
  let crossDay = dayKey(BASE_NOW);
  for (let i = 0; i < 30; i++) {
    const k = addDays(dayKey(BASE_NOW), -i);
    if (Math.floor((dayStart(k) + 8 * 3600) / 86400) % 17 === 5) {
      crossDay = k;
      break;
    }
  }
  const nextDay = addDays(crossDay, 1);
  const midnight = dayStart(nextDay); // nextDay 00:00:00 +08:00

  let clock = midnight - 600; // crossDay 23:50:00 +08:00（处于 23:35 -> 次日 00:25 停机中）
  const feed = createDemoFeed(() => clock);

  // 跨午夜前：api 停机中，告警 firing/escalated，days 中 to 为 null（不泄露次日恢复时间）
  const stBefore = await feed.state();
  const apiBefore = stBefore.sites.find(s => s.name === 'api');
  assert.equal(apiBefore.state, 'down');
  assert.equal(apiBefore.down_since, midnight - 25 * 60);
  assert.ok(stBefore.alerts.some(a => a.site === 'api' && (a.event === 'firing' || a.event === 'escalated')));

  const daysBefore = (await feed.days()).days;
  const incBefore = daysBefore[crossDay].down.find(x => x.site === 'api');
  assert.ok(incBefore && incBefore.to === null, '尚未恢复前 to 必须为 null');

  const dBefore = await feed.day(crossDay);
  const liveAcc = dBefore.events.slice();
  let cursor = dBefore.cursor;
  assert.ok(cursor && cursor.startsWith(crossDay + ':'));

  // 推进到上海零点整：00:00:00 +08:00
  clock = midnight;
  const dAtMid = await feed.day(nextDay);
  assert.equal(dAtMid.events.length, 0, '上海零点 00:00:00 新日事件初始为空');
  assert.equal(dAtMid.cursor, `${nextDay}:0`);
  const mAtMid = await feed.metrics(nextDay);
  assert.equal(mAtMid.points.length, 0, '上海零点 00:00:00 新日指标初始为空');
  const stAtMid = await feed.state();
  assert.equal(stAtMid.sites.find(s => s.name === 'api').state, 'down', '跨午夜零点仍在停机中');
  assert.equal(stAtMid.net.ssh_fail_today, 0, '上海零点 SSH 失败计数归零');

  // 通过 live(cursor) 从旧日末尾追到新日开头
  const step1 = await feed.live(cursor);
  liveAcc.push(...step1.events);
  cursor = step1.cursor;
  assert.equal(cursor, `${nextDay}:0`, '读完旧日后游标应推进到次日开头');
  const fullCrossDay = await feed.day(crossDay);
  assert.equal(fullCrossDay.cursor, null, '跨过后旧日游标变为 null');
  assert.deepEqual(liveAcc, fullCrossDay.events, 'day + live 拼接必须与整日事件完全一致');

  // 推进到次日 00:30:00 +08:00（故障于 00:25 恢复）
  clock = midnight + 1800;
  const stAfter = await feed.state();
  assert.equal(stAfter.sites.find(s => s.name === 'api').state, 'ok', '00:25 后应已恢复');
  assert.equal(stAfter.sites.find(s => s.name === 'api').down_since, null);
  assert.ok(stAfter.alerts.some(a => a.site === 'api' && a.event === 'resolved'), '恢复后应记录 resolved 告警');

  const daysAfter = (await feed.days()).days;
  const incAfter = daysAfter[crossDay].down.find(x => x.site === 'api');
  assert.equal(incAfter.to, midnight + 25 * 60, '恢复后旧日故障记录补齐恢复时间戳');

  const nextLiveAcc = [];
  for (let round = 0; round < 20; round++) {
    const step2 = await feed.live(cursor);
    if (step2.events.length === 0) break;
    nextLiveAcc.push(...step2.events);
    cursor = step2.cursor;
  }
  assert.ok(nextLiveAcc.length > 0);
  const nextDayNow = await feed.day(nextDay);
  assert.deepEqual(nextLiveAcc, nextDayNow.events, '新日 live 增量与 day(nextDay) 完全一致');

  // UTC 00:00（上海 08:00）不得切日
  const utcMid = Date.UTC(2026, 11, 27, 0, 0, 0) / 1000;
  assert.equal(dayKey(utcMid - 1), '2026-12-27');
  assert.equal(dayKey(utcMid), '2026-12-27');
});

await test('7. 空数据、非法参数、异常游标与调用方原地修改隔离', async () => {
  const today = dayKey(BASE_NOW);
  const emptyDay = addDays(today, -2);
  const feed = createDemoFeed(() => BASE_NOW, { emptyDays: [emptyDay] });

  // 显式空数据日
  const emptyRes = await feed.day(emptyDay);
  assert.deepEqual(emptyRes, { day: emptyDay, events: [], cursor: null });
  assert.deepEqual(await feed.metrics(emptyDay), { day: emptyDay, points: [] });
  const daysAll = (await feed.days()).days;
  assert.equal(daysAll[emptyDay].req, 0);
  assert.equal(daysAll[emptyDay].people, 0);
  assert.deepEqual(daysAll[emptyDay].sites, {});

  // 窗口外过去日 & 未来日返回空数据
  const tooOld = addDays(today, -60);
  const future = addDays(today, 3);
  assert.deepEqual(await feed.day(tooOld), { day: tooOld, events: [], cursor: null });
  assert.deepEqual(await feed.day(future), { day: future, events: [], cursor: null });
  assert.deepEqual(await feed.metrics(tooOld), { day: tooOld, points: [] });
  assert.deepEqual(await feed.metrics(future), { day: future, points: [] });

  // 非法日期参数抛 400
  await assert.rejects(() => feed.day('not-a-date'), err => err.status === 400);
  await assert.rejects(() => feed.day('2026-02-30'), err => err.status === 400);
  await assert.rejects(() => feed.metrics('2026/12/27'), err => err.status === 400);

  // 非法/过旧/超界游标安全处理
  const liveBad = await feed.live('bad-cursor');
  assert.equal(liveBad.events.length, 0);
  assert.ok(liveBad.cursor.startsWith(today + ':'));

  const liveOld = await feed.live('2020-01-01:0');
  assert.equal(liveOld.events.length, 0);
  assert.equal(liveOld.cursor, `${addDays(today, -29)}:0`);

  const liveOver = await feed.live(`${today}:9999999`);
  assert.equal(liveOver.events.length, 0);

  // 调用方原地 prepare/mutate 不得污染缓存
  const firstRead = await feed.day(today);
  const originalLen = firstRead.events.length;
  prepare(firstRead.events);
  if (firstRead.events.length > 0) firstRead.events[0].site = 'tampered';
  firstRead.events.push({ t: 0, v: 999 });
  const secondRead = await feed.day(today);
  assert.equal(secondRead.events.length, originalLen);
  if (secondRead.events.length > 0) {
    assert.notEqual(secondRead.events[0].site, 'tampered');
    assert.equal('tp' in secondRead.events[0], false);
  }
});

await test('8. 内存上限与长跨度遍历稳定性', async () => {
  let clock = BASE_NOW;
  const feed = createDemoFeed(() => clock, { maxCachedDays: 3 });

  // 连续模拟跨 90 天查询 days / day / metrics / live，验证堆占用受控且耗时极低
  const t0 = performance.now();
  const heapBefore = process.memoryUsage().heapUsed;
  for (let step = 0; step < 90; step++) {
    clock = BASE_NOW + step * 86400;
    const today = dayKey(clock);
    const dRes = await feed.day(today);
    const mRes = await feed.metrics(today);
    assert.ok(dRes.events.length <= 120000);
    assert.ok(mRes.points.length <= 2880);
    if (step % 15 === 0) {
      const ds = await feed.days();
      assert.equal(Object.keys(ds.days).length, 30);
    }
  }
  const elapsedMs = performance.now() - t0;
  const heapDeltaMB = (process.memoryUsage().heapUsed - heapBefore) / (1024 * 1024);
  assert.ok(elapsedMs < 15000, `90 天遍历耗时过长: ${elapsedMs.toFixed(1)} ms`);
  assert.ok(heapDeltaMB < 220, `内存增长超过上限: ${heapDeltaMB.toFixed(2)} MB`);
});

await test('8b. 实时无间断连续流动、多层次起伏与全天 24 小时无截断校验', async () => {
  const feed = createDemoFeed(() => BASE_NOW);
  const prev = addDays(dayKey(BASE_NOW), -1);
  const { events } = await feed.day(prev);
  assert.ok(events.length >= 45000 && events.length <= 120000, `单日事件数异常，当前 ${events.length}`);
  // 防止单日上限截断晚间尾部：全天 24 个小时（含 23:00–23:59）均必须有事件
  const t0 = dayStart(prev);
  const byHour = new Array(24).fill(0);
  let maxGapSec = 0;
  for (let i = 0; i < events.length; i++) {
    byHour[Math.floor((events[i].t - t0) / 3600)]++;
    if (i > 0) {
      const gap = events[i].t - events[i - 1].t;
      if (gap > maxGapSec) maxGapSec = gap;
    }
  }
  for (let h = 0; h < 24; h++) {
    assert.ok(byHour[h] > 0, `第 ${h} 小时为空，疑似发生尾部截断`);
  }
  assert.ok(maxGapSec <= 8, `全天任意两次请求间隔不应出现长时间静默，当前最大空档 ${maxGapSec}s`);
  // 统计每 10 秒滑窗的最大并发数与偶发大爆发窗数量（>= 30 条）
  let max10s = 0, majorBursts = 0;
  let left = 0;
  for (let right = 0; right < events.length; right++) {
    while (events[right].t - events[left].t > 10) left++;
    const count = right - left + 1;
    if (count > max10s) max10s = count;
    if (count >= 30) majorBursts++;
  }
  assert.ok(max10s >= 40, `10 秒窗口峰值应包含偶发大爆发，当前 ${max10s}`);
  assert.ok(majorBursts >= 50, `全天应包含多波随机大小起伏中的大爆发，当前 ${majorBursts}`);
});

await test('9. 本机回环 HTTP 接口兼容验证（仅 127.0.0.1）', async () => {
  const feed = createDemoFeed(() => BASE_NOW);
  const today = dayKey(BASE_NOW);
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    try {
      let body;
      if (u.pathname === '/api/state') body = await feed.state();
      else if (u.pathname === '/api/traffic/days') body = await feed.days();
      else if (u.pathname === '/api/traffic/day') body = await feed.day(u.searchParams.get('d'));
      else if (u.pathname === '/api/metrics/day') body = await feed.metrics(u.searchParams.get('d'));
      else if (u.pathname === '/api/traffic/live') body = await feed.live(u.searchParams.get('cursor') || '');
      else { res.writeHead(404); res.end(); return; }
      const raw = Buffer.from(JSON.stringify(body));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': raw.length });
      res.end(raw);
    } catch (e) {
      const raw = Buffer.from(JSON.stringify({ ok: false, error: e.message }));
      res.writeHead(e.status || 500, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': raw.length });
      res.end(raw);
    }
  });

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const getJson = async p => {
      const r = await fetch(base + p);
      return { status: r.status, json: await r.json() };
    };
    const [st, ds, dy, mt, bad] = await Promise.all([
      getJson('/api/state'),
      getJson('/api/traffic/days'),
      getJson(`/api/traffic/day?d=${today}`),
      getJson(`/api/metrics/day?d=${today}`),
      getJson('/api/traffic/day?d=bad'),
    ]);
    // 按游标分批追平当日全部事件（兼容 LIVE_BATCH_LIMIT 分页）
    let cur = `${today}:0`;
    let liveTotal = 0;
    for (let round = 0; round < 80; round++) {
      const lv = await getJson(`/api/traffic/live?cursor=${encodeURIComponent(cur)}`);
      assert.equal(lv.status, 200);
      if (lv.json.events.length === 0) break;
      liveTotal += lv.json.events.length;
      cur = lv.json.cursor;
    }
    assert.equal(st.status, 200);
    assert.equal(ds.status, 200);
    assert.equal(dy.status, 200);
    assert.equal(mt.status, 200);
    assert.equal(bad.status, 400);
    assert.equal(liveTotal, dy.json.events.length);
    assert.equal(ds.json.days[today].req, dy.json.events.length);
  } finally {
    await new Promise(r => server.close(r));
  }
});

console.log(`\n全部 showcase 合成数据验收通过：${passed} 项`);
