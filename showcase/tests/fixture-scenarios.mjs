// 仅用于 showcase/tests/demo-browser.mjs 在另组 showcase/scenarios.js 尚未合入时的离线测试夹具。
// 绝不替代 showcase/scenarios.js；合并后 demo-browser.mjs 会自动优先使用 showcase/scenarios.js。
// 全部为 RFC 5737 / .invalid 合成数据，不含任何真实域名、IP 或业务数据。

const TZ_OFF = 8 * 3600;
const dayKey = t => new Date((t + TZ_OFF) * 1000).toISOString().slice(0, 10);
const dayStart = k => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)) / 1000 - TZ_OFF;

const CITIES = [
  { lat: 31.23, lon: 121.47, city: 'Shanghai', cc: 'CN', country: '中国', org: 'Demo Telecom', dc: false },
  { lat: 35.68, lon: 139.69, city: 'Tokyo', cc: 'JP', country: '日本', org: 'Demo Fiber JP', dc: false },
  { lat: 1.35, lon: 103.82, city: 'Singapore', cc: 'SG', country: '新加坡', org: 'Demo IX SG', dc: false },
  { lat: 50.11, lon: 8.68, city: 'Frankfurt am Main', cc: 'DE', country: '德国', org: 'Demo Cloud EU', dc: true },
  { lat: 37.77, lon: -122.42, city: 'San Francisco', cc: 'US', country: '美国', org: 'Demo Net US', dc: false },
];

export function createDemoFeed(nowFn = () => Date.now() / 1000) {
  let seq = 100;

  function buildDayEvents(key, now) {
    const t0 = dayStart(key);
    const today = dayKey(now);
    const ceiling = key === today ? Math.max(t0 + 60, Math.floor(now) - 2) : t0 + 86000;
    const events = [];
    for (let i = 0; i < 18; i++) {
      const c = CITIES[i % CITIES.length];
      const isScan = i % 5 === 4;
      const t = Math.max(t0 + 10, ceiling - (18 - i) * 180);
      events.push({
        t,
        v: 10 + i,
        site: isScan ? 'bare' : (i % 2 === 0 ? 'portal' : 'docs'),
        kind: isScan ? 'scan' : 'page',
        st: isScan ? 404 : 200,
        b: isScan ? 240 : 1850 + i * 90,
        ua: isScan ? 'bot' : 'human',
        lat: c.lat,
        lon: c.lon,
        city: c.city,
        cc: c.cc,
        country: c.country,
        org: c.org,
        dc: c.dc,
      });
    }
    return events;
  }

  return {
    mode: 'demo',

    async state() {
      const now = Math.floor(nowFn());
      return {
        ts: now - 2,
        now,
        _fetchedAt: now,
        sites: [
          {
            name: 'portal',
            label: 'portal',
            host: 'portal.demo.invalid',
            state: 'ok',
            code: 200,
            ms: 24,
            err: '',
            cert_days: 72,
            req: 412,
            ips: 36,
            deps: [{ name: 'demo-web', ok: true, kind: 'unit', up_days: 19 }],
            up: [{ p: 8080, on: true, svc: 'demo-web' }],
            root: '/srv/demo-portal',
          },
          {
            name: 'docs',
            label: 'docs',
            host: 'docs.demo.invalid',
            state: 'ok',
            code: 200,
            ms: 31,
            err: '',
            cert_days: 64,
            req: 238,
            ips: 21,
            deps: [{ name: 'demo-docs', ok: true, kind: 'unit', up_days: 19 }],
            up: [{ p: 8081, on: true, svc: 'demo-docs' }],
            root: null,
          },
        ],
        server: {
          uptime_days: 19,
          cores: 4,
          cpu: 18,
          core_pct: [16, 21, 14, 20],
          mem: { used: 1.9e9, total: 4.0e9, cache: 5.2e8, free: 1.58e9, swap: { used: 0, total: 1.0e9 } },
          disk: { used: 18e9, total: 40e9 },
          io: { r_bps: 1800, w_bps: 2600 },
          inode_pct: 11,
          load1: 0.28,
          swap_pct: 0,
          procs: 96,
        },
        net: { rx_bps: 2400, tx_bps: 1650, rx_total: 2.1e9, tx_total: 1.4e9, tcp: 18, ssh_fail_today: 3 },
        ports: [
          { p: 443, proto: 'tcp', x: 'open', svc: 'nginx' },
          { p: 22, proto: 'tcp', x: 'open', svc: 'sshd' },
        ],
        services: [
          { name: 'demo-web', st: 'run', up_days: 19, site: 'portal', ports: [8080] },
          { name: 'demo-docs', st: 'run', up_days: 19, site: 'docs', ports: [8081] },
        ],
        host: { ip: '203.0.113.42', region: 'demo-east-1' },
        biz: { ts: now },
      };
    },

    async days() {
      const now = Math.floor(nowFn());
      const today = dayKey(now);
      const yesterday = dayKey(now - 86400);
      const h0 = Array(24).fill(0);
      return {
        updated: now,
        days: {
          [today]: { req: 18, hum: 14, people: 11, bot: 4, scan: 3, dcua: 1, s4: 3, s5: 0, h5: h0, hh: h0, sites: { portal: 8, docs: 7, bare: 3 }, down: [] },
          [yesterday]: { req: 42, hum: 31, people: 20, bot: 11, scan: 5, dcua: 2, s4: 5, s5: 0, h5: h0, hh: h0, sites: { portal: 22, docs: 15, bare: 5 }, down: [] },
        },
      };
    },

    async day(d) {
      const now = Math.floor(nowFn());
      const today = dayKey(now);
      const key = d || today;
      return {
        day: key,
        events: buildDayEvents(key, now),
        cursor: key === today ? `${today}:${seq}` : null,
      };
    },

    async metrics(d) {
      const now = Math.floor(nowFn());
      const today = dayKey(now);
      const key = d || today;
      const base = key === today ? now - 300 : dayStart(key) + 43200;
      return {
        day: key,
        points: [
          [base, 15, 46, 1800, 1200, 0.22, 1200, 1900, 0, 52.0],
          [base + 120, 18, 48, 2400, 1650, 0.28, 1800, 2600, 0, 53.2],
        ],
      };
    },

    async live(cursor) {
      const now = Math.floor(nowFn());
      const today = dayKey(now);
      seq += 1;
      const c = CITIES[seq % CITIES.length];
      return {
        events: [
          {
            t: now - 1,
            v: 1000 + seq,
            site: seq % 2 === 0 ? 'portal' : 'docs',
            kind: 'page',
            st: 200,
            b: 1620,
            ua: 'human',
            lat: c.lat,
            lon: c.lon,
            city: c.city,
            cc: c.cc,
            country: c.country,
            org: c.org,
            dc: false,
          },
        ],
        cursor: cursor ? `${today}:${seq}` : `${today}:${seq}`,
        now,
      };
    },
  };
}
