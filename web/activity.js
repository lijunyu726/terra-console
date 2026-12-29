// 访问分析和故障回看共用同一播放头。当前日按已播放事件计算，其余日期读按日汇总。
import { addDays, dayStart, isBot } from './feed.js';

const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const empty = () => ({ req: 0, s4: 0, s5: 0 });

// 只有打开分析页时才遍历已播放片段，结果不保留访客标识和原始事件。
export function activityAt(events, day, at) {
  const start = dayStart(day);
  const bins = Array.from({length: 24}, () => ({...empty(), human: 0})), totals = empty(), visitors = new Set(), sites = new Map();
  let human = 0;
  for (const e of events) {
    if (!Number.isFinite(e?.t) || !Number.isFinite(e.tp ?? e.t) || !Number.isFinite(at) ||
        e.t < start || e.t >= start + 86400 || e.t > at || (e.tp ?? e.t) > at) continue;
    const hour = Math.floor((e.t - start) / 3600);
    const id = typeof e.site === 'string' && e.site ? e.site : 'bare';
    if (id !== 'bare' && !isBot(e)) {
      human++; bins[hour].human++;
      if (e.v != null) visitors.add(e.v);
    }
    let site = sites.get(id);
    if (!site) { site = { id, ...empty() }; sites.set(id, site); }
    for (const part of [totals, bins[hour], site]) {
      part.req++;
      if (e.st >= 500) part.s5++;
      else if (e.st >= 400) part.s4++;
    }
  }
  const rows = [...sites.values()].sort((a,b) => b.req - a.req);
  const peak = bins.reduce((best,b,i) => b.req > (bins[best]?.req || 0) ? i : best, -1);
  return { ...totals, day, at, bins, sites:rows, peak, human, people:visitors.size };
}

export function dailyRows(days, snapshot, span) {
  const rows = [];
  for (let i = span - 1; i >= 0; i--) {
    const day = addDays(snapshot.day, -i);
    const d = i ? days?.[day] : snapshot;
    const req = count(d?.req);
    const field = key => req === null || d?.[key] > req ? null : count(d?.[key]);
    rows.push({day, req, people:field('people'), s4:field('s4'), s5:field('s5'),
      partial: i === 0 && snapshot.at < dayStart(day) + 86400 });
  }
  return rows;
}

// 允许跨午夜恢复。回拨后较晚的恢复时间不出现在报告里。
export function recentIncidents(days, day, at) {
  if (!Number.isFinite(at)) return [];
  const items = [], seen = new Set();
  for (let i = 0; i < 30; i++) {
    const key = addDays(day, -i);
    const source = days?.[key]?.down;
    if (!Array.isArray(source)) continue;
    const start = dayStart(key);
    for (const row of source) {
      if (typeof row?.site !== 'string' || !row.site || !Number.isFinite(row.from) ||
          row.from < start || row.from >= start + 86400 || row.from > at) continue;
      const id = JSON.stringify([row.site, row.from]);
      if (seen.has(id)) continue;
      seen.add(id);
      const to = Number.isFinite(row.to) && row.to >= row.from && row.to <= at ? row.to : null;
      items.push({ site:row.site, day:key, from:row.from, to });
    }
  }
  return items.sort((a,b) => b.from - a.from);
}

// 只导出日期和计数。空白表示缺测，0 保持为 0，不含域名、用户标识或自由文本。
export function dailyCsv(rows) {
  return '\ufeff日期,请求,估算访客,4xx,5xx,当日未完结\r\n' + rows.map(row => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(row.day) ? row.day : '';
    return [date, ...['req','people','s4','s5'].map(key => count(row[key]) ?? ''), row.partial ? 1 : 0].join(',');
  }).join('\r\n') + '\r\n';
}
