// 仅用于单元测试的合成访问事件夹具（不随生产前端 web/ 分发）
import { dayKey, dayStart, addDays } from '../../web/feed.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CITIES = [
  ['Shanghai', 'CN', '中国', 31.23, 121.47, 'China Telecom', 'CloudNet'],
  ['Tokyo', 'JP', '日本', 35.68, 139.69, 'NTT', 'CloudNet'],
  ['Frankfurt am Main', 'DE', '德国', 50.11, 8.68, 'Deutsche Telekom', 'Hetzner'],
  ['Ashburn', 'US', '美国', 39.04, -77.49, 'Comcast', 'AWS'],
];

export function sampleFeed() {
  const now = Math.floor(Date.now() / 1000);
  const today = dayKey(now);
  const days = {};
  const byDay = new Map();
  const sites = ['www', 'api', 'docs'];

  for (let off = 20; off >= 0; off--) {
    const k = addDays(today, -off);
    const t0 = dayStart(k);
    const span = off === 0 ? Math.max(3600, now - t0) : 86400;
    const r = rng(20261225 + off * 97);
    const evs = [];
    const h5 = Array(24).fill(0), hh = Array(24).fill(0);
    const siteCnt = {};
    const people = new Set();
    let hum = 0, bot = 0, scan = 0, dcua = 0, s4 = 0, s5 = 0;

    for (let i = 0; i < 60; i++) {
      const t = t0 + Math.floor(r() * span);
      const hr = Math.min(23, Math.floor((t - t0) / 3600));
      const c = CITIES[Math.floor(r() * CITIES.length)];
      const roll = r();
      const isBare = roll < 0.08;
      const isScan = !isBare && roll < 0.22;
      const isCrawler = !isBare && !isScan && roll < 0.36;
      const isDc = !isBare && !isScan && !isCrawler && roll < 0.48;
      const site = isBare ? 'bare' : sites[Math.floor(r() * sites.length)];
      const kind = isScan ? 'scan' : isBare ? 'page' : (r() < 0.3 ? 'api' : 'page');
      const ua = isCrawler ? 'bot' : 'human';
      const dc = isBare || isScan || isCrawler || isDc;
      const st = isScan ? 404 : (r() < 0.03 ? 502 : r() < 0.12 ? 404 : 200);
      const v = 1 + Math.floor(r() * 18);
      evs.push({ t, v, site, kind, st, b: 800, ua, lat: c[3], lon: c[4], city: c[0], cc: c[1], country: c[2], org: dc ? c[6] : c[5], dc });
      siteCnt[site] = (siteCnt[site] || 0) + 1;
      if (st >= 500) { s5++; h5[hr]++; }
      else if (st >= 400) s4++;
      if (ua === 'bot') bot++;
      else if (kind === 'scan' || site === 'bare') scan++;
      else if (dc) dcua++;
      else { hum++; hh[hr]++; people.add(v); }
    }
    evs.sort((a, b) => a.t - b.t);
    byDay.set(k, evs);
    days[k] = { req: evs.length, hum, people: people.size, bot, scan, dcua, s4, s5, h5, hh, sites: siteCnt, down: [] };
  }

  return {
    days: async () => ({ updated: now, days }),
    day: async k => ({ day: k, events: byDay.get(k) || [], cursor: k === today ? `${today}:0` : null }),
  };
}
