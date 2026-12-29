// Terra Console 合成演示数据源（独立 ES Module，零外部依赖、无网络请求、无凭据）。
// 导出 createDemoFeed(nowFn = () => Date.now() / 1000)，接口严格匹配 web/feed.js 的真实 feed：
//   { mode, state(), days(), day(d), metrics(d), live(cursor) }
// 特点：
//   1. 固定种子按上海时区（UTC+8）自然日生成近 30 天合成数据，可复现且跨午夜不漂移；
//   2. 覆盖合成站点（example.com）、RFC 5737 文档 IP、日夜流量节律、全球城市访问、
//      真人/爬虫/扫描/机房伪装、2xx–5xx 状态码、30 秒资源曲线、告警与宕机恢复、历史回放；
//   3. 日汇总（days）与当日/历史时间轴（day + live）由同一事件流精确聚合，严格一致；
//   4. 正确处理上海零点跨日、跨午夜故障因果、空数据日期与有界 LRU 内存上限。

const TZ_OFF = 8 * 3600;
const DAY_S = 86400;
const DEFAULT_SEED = 0x54657272; // "Terr"
const DEFAULT_WINDOW_DAYS = 30;
const DEFAULT_MAX_CACHED_DAYS = 4;
const MAX_EVENTS_PER_DAY = 120000;
const LIVE_BATCH_LIMIT = 2000;
const METRIC_STEP_S = 30;
const BARE = 'bare';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const CURSOR_RE = /^(\d{4}-\d{2}-\d{2}):(\d{1,12})$/;

// ───────── 时间与日期（严格按 Asia/Shanghai UTC+8）─────────

function dayKey(t) {
  return new Date((t + TZ_OFF) * 1000).toISOString().slice(0, 10);
}

function dayStart(k) {
  return Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)) / 1000 - TZ_OFF;
}

function addDays(k, n) {
  return dayKey(dayStart(k) + n * DAY_S);
}

function isValidDayKey(k) {
  if (typeof k !== 'string' || !DAY_RE.test(k)) return false;
  const y = +k.slice(0, 4), m = +k.slice(5, 7), d = +k.slice(8, 10);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function shanghaiDayNum(k) {
  return Math.floor((dayStart(k) + TZ_OFF) / DAY_S);
}

function shanghaiHour(t) {
  return Math.floor((((t + TZ_OFF) % DAY_S) + DAY_S) % DAY_S / 3600);
}

function shanghaiWeekday(k) {
  // 0 = 周日, 1 = 周一 ... 6 = 周六
  return new Date((dayStart(k) + TZ_OFF) * 1000).getUTCDay();
}

function badRequest(msg) {
  const err = new Error(msg);
  err.status = 400;
  return err;
}

// ───────── 固定种子 PRNG（32 位确定性）─────────

function hashSeed(seed, text) {
  let h = (2166136261 ^ (seed >>> 0)) >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function mulberry32(a) {
  let s = a >>> 0;
  return function rng() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickWeighted(rng, list, weightFn) {
  let total = 0;
  for (let i = 0; i < list.length; i++) total += Math.max(0, weightFn(list[i]));
  if (total <= 0) return list[0];
  let r = rng() * total;
  for (let i = 0; i < list.length; i++) {
    r -= Math.max(0, weightFn(list[i]));
    if (r <= 0) return list[i];
  }
  return list[list.length - 1];
}

// ───────── 合成拓扑：站点、服务、地理池（仅虚构名 + example.com + 文档 IP）─────────

const DEMO_HOST = Object.freeze({
  ip: '203.0.113.42', // RFC 5737 TEST-NET-3 文档地址
  region: 'cn-east-demo',
});

const SITE_SPECS = Object.freeze([
  {
    name: 'www',
    host: 'www.example.com',
    weight: 0.36,
    baseMs: 26,
    certBase: 64,
    root: '/srv/example/www',
    up: [{ p: 8080, svc: 'northwind-web' }],
    deps: [
      { name: 'nginx', kind: 'unit' },
      { name: 'northwind-web', kind: 'unit' },
    ],
  },
  {
    name: 'docs',
    host: 'docs.example.com',
    weight: 0.24,
    baseMs: 16,
    certBase: 52,
    root: '/srv/example/docs',
    up: [],
    deps: [{ name: 'nginx', kind: 'unit' }],
  },
  {
    name: 'api',
    host: 'api.example.com',
    weight: 0.20,
    baseMs: 44,
    certBase: 76,
    root: null,
    up: [{ p: 8081, svc: 'aurora-api' }],
    deps: [
      { name: 'aurora-api', kind: 'unit' },
      { name: 'cache-box', kind: 'container' },
    ],
  },
  {
    name: 'media',
    host: 'media.example.com',
    weight: 0.12,
    baseMs: 38,
    certBase: 41,
    root: '/srv/example/media',
    up: [{ p: 8082, svc: 'solstice-media' }],
    deps: [{ name: 'solstice-media', kind: 'container' }],
  },
  {
    name: 'status',
    host: 'status.example.com',
    weight: 0.08,
    baseMs: 19,
    certBase: 11, // < 15 天，用于演示证书临期提示
    root: null,
    up: [{ p: 8083, svc: 'beacon-probe' }],
    deps: [{ name: 'beacon-probe', kind: 'unit' }],
  },
]);

const UNIT_LABELS = Object.freeze({
  'northwind-web': '站 www',
  'aurora-api': '站 api',
  'solstice-media': '站 media',
  'beacon-probe': '站 status',
  'cache-box': '缓存容器',
  'metrics-agent': '采集代理',
  'terra-demo-core': '演示后端',
  nginx: 'Nginx 网关',
  sshd: 'SSH',
});

// 真人访问地理池：regionTag 用于按时区调制日夜权重（cn/apac/eu/us）
const HUMAN_GEO = Object.freeze([
  { city: 'Shanghai', lat: 31.23, lon: 121.47, cc: 'CN', country: '中国', org: 'China Telecom', zone: 'cn', w: 18 },
  { city: 'Beijing', lat: 39.90, lon: 116.41, cc: 'CN', country: '中国', org: 'China Unicom', zone: 'cn', w: 14 },
  { city: 'Shenzhen', lat: 22.54, lon: 114.06, cc: 'CN', country: '中国', org: 'China Telecom', zone: 'cn', w: 12 },
  { city: 'Hangzhou', lat: 30.27, lon: 120.15, cc: 'CN', country: '中国', org: 'China Mobile', zone: 'cn', w: 10 },
  { city: 'Guangzhou', lat: 23.13, lon: 113.26, cc: 'CN', country: '中国', org: 'China Unicom', zone: 'cn', w: 9 },
  { city: 'Chengdu', lat: 30.57, lon: 104.07, cc: 'CN', country: '中国', org: 'China Telecom', zone: 'cn', w: 7 },
  { city: 'Nanjing', lat: 32.06, lon: 118.80, cc: 'CN', country: '中国', org: 'China Mobile', zone: 'cn', w: 6 },
  { city: 'Wuhan', lat: 30.59, lon: 114.31, cc: 'CN', country: '中国', org: 'China Unicom', zone: 'cn', w: 5 },
  { city: "Xi'an", lat: 34.34, lon: 108.94, cc: 'CN', country: '中国', org: 'China Telecom', zone: 'cn', w: 4 },
  { city: 'Qingdao', lat: 36.07, lon: 120.38, cc: 'CN', country: '中国', org: 'China Unicom', zone: 'cn', w: 4 },
  { city: 'Hong Kong', lat: 22.32, lon: 114.17, cc: 'HK', country: '中国香港', org: 'PCCW Limited', zone: 'apac', w: 7 },
  { city: 'Taipei', lat: 25.03, lon: 121.57, cc: 'TW', country: '中国台湾', org: 'Chunghwa Telecom', zone: 'apac', w: 5 },
  { city: 'Tokyo', lat: 35.68, lon: 139.69, cc: 'JP', country: '日本', org: 'NTT Communications', zone: 'apac', w: 7 },
  { city: 'Singapore', lat: 1.35, lon: 103.82, cc: 'SG', country: '新加坡', org: 'Singtel', zone: 'apac', w: 6 },
  { city: 'Seoul', lat: 37.57, lon: 126.98, cc: 'KR', country: '韩国', org: 'KT Corporation', zone: 'apac', w: 4 },
  { city: 'Sydney', lat: -33.87, lon: 151.21, cc: 'AU', country: '澳大利亚', org: 'Telstra', zone: 'apac', w: 3 },
  { city: 'London', lat: 51.51, lon: -0.13, cc: 'GB', country: '英国', org: 'British Telecommunications', zone: 'eu', w: 5 },
  { city: 'Frankfurt am Main', lat: 50.11, lon: 8.68, cc: 'DE', country: '德国', org: 'Deutsche Telekom', zone: 'eu', w: 5 },
  { city: 'Paris', lat: 48.86, lon: 2.35, cc: 'FR', country: '法国', org: 'Orange', zone: 'eu', w: 4 },
  { city: 'Amsterdam', lat: 52.37, lon: 4.90, cc: 'NL', country: '荷兰', org: 'KPN', zone: 'eu', w: 3 },
  { city: 'Stockholm', lat: 59.33, lon: 18.07, cc: 'SE', country: '瑞典', org: 'Telia Company', zone: 'eu', w: 2 },
  { city: 'New York', lat: 40.71, lon: -74.01, cc: 'US', country: '美国', org: 'Verizon Business', zone: 'us', w: 6 },
  { city: 'San Jose', lat: 37.34, lon: -121.89, cc: 'US', country: '美国', org: 'Comcast Cable', zone: 'us', w: 5 },
  { city: 'Seattle', lat: 47.61, lon: -122.33, cc: 'US', country: '美国', org: 'Comcast Cable', zone: 'us', w: 4 },
  { city: 'Toronto', lat: 43.65, lon: -79.38, cc: 'CA', country: '加拿大', org: 'Rogers Communications', zone: 'us', w: 3 },
  { city: 'São Paulo', lat: -23.55, lon: -46.63, cc: 'BR', country: '巴西', org: 'Claro Brasil', zone: 'us', w: 2 },
]);

// 机房/云网段池：用于爬虫、路径扫描与机房伪装（dc: true）
const DC_GEO = Object.freeze([
  { city: 'Ashburn', lat: 39.04, lon: -77.49, cc: 'US', country: '美国', org: 'Amazon AWS', role: 'crawl', w: 12 },
  { city: 'Mountain View', lat: 37.39, lon: -122.08, cc: 'US', country: '美国', org: 'Google LLC', role: 'crawl', w: 11 },
  { city: 'Frankfurt am Main', lat: 50.11, lon: 8.68, cc: 'DE', country: '德国', org: 'Hetzner', role: 'scan', w: 10 },
  { city: 'Amsterdam', lat: 52.37, lon: 4.90, cc: 'NL', country: '荷兰', org: 'DigitalOcean', role: 'scan', w: 9 },
  { city: 'Singapore', lat: 1.35, lon: 103.82, cc: 'SG', country: '新加坡', org: 'Alibaba Cloud', role: 'disguise', w: 8 },
  { city: 'Dublin', lat: 53.35, lon: -6.26, cc: 'IE', country: '爱尔兰', org: 'Microsoft Azure', role: 'crawl', w: 8 },
  { city: 'Gravelines', lat: 50.99, lon: 2.13, cc: 'FR', country: '法国', org: 'OVH', role: 'scan', w: 7 },
  { city: 'Dallas', lat: 32.78, lon: -96.80, cc: 'US', country: '美国', org: 'Cloudflare', role: 'crawl', w: 7 },
  { city: 'Ann Arbor', lat: 42.28, lon: -83.74, cc: 'US', country: '美国', org: 'Censys', role: 'scan', w: 6 },
  { city: 'London', lat: 51.51, lon: -0.13, cc: 'GB', country: '英国', org: 'M247', role: 'scan', w: 5 },
  { city: 'Tokyo', lat: 35.68, lon: 139.69, cc: 'JP', country: '日本', org: 'Oracle Cloud', role: 'disguise', w: 6 },
  { city: 'Hong Kong', lat: 22.32, lon: 114.17, cc: 'HK', country: '中国香港', org: 'Tencent Cloud', role: 'disguise', w: 6 },
]);

// ───────── 上海日夜节律曲线 ─────────

// 各小时（上海时间 0..23）真人访问强度系数
const HUMAN_HOUR_FACTOR = Object.freeze([
  0.24, 0.16, 0.11, 0.09, 0.09, 0.13,
  0.24, 0.46, 0.78, 1.08, 1.24, 1.18,
  0.96, 1.06, 1.26, 1.30, 1.22, 1.08,
  0.95, 1.04, 1.18, 1.14, 0.86, 0.50,
]);

// 自动化流量全天更平稳，凌晨略有巡检与扫描小波峰
const AUTO_HOUR_FACTOR = Object.freeze([
  0.95, 1.02, 1.12, 1.18, 1.08, 0.96,
  0.92, 0.90, 0.94, 0.98, 1.00, 0.98,
  0.96, 0.98, 1.02, 1.04, 1.02, 0.98,
  0.96, 0.98, 1.00, 1.02, 0.98, 0.95,
]);

function zoneHourMultiplier(zone, shHour) {
  if (zone === 'cn') {
    return shHour >= 8 && shHour <= 23 ? 1.35 : 0.28;
  }
  if (zone === 'apac') {
    return shHour >= 7 && shHour <= 22 ? 1.15 : 0.45;
  }
  if (zone === 'eu') {
    // 欧洲白天对应上海 15:00–02:00
    return shHour >= 15 || shHour <= 2 ? 1.45 : 0.35;
  }
  // 美洲白天对应上海 21:00–10:00
  return shHour >= 21 || shHour <= 10 ? 1.50 : 0.32;
}

// ───────── 确定性故障 / 5xx / 慢响应 / 扫描风暴排程 ─────────

function dayPlan(k, seed, emptyDays) {
  const T0 = dayStart(k);
  const dn = shanghaiDayNum(k);
  const empty = emptyDays.has(k);
  const outages = [];

  if (!empty) {
    // 1. 日内停机与恢复（52 分钟）：api 依赖服务异常
    if (dn % 11 === 3) {
      outages.push({
        site: 'api',
        dep: 'aurora-api',
        depKind: 'unit',
        from: T0 + 14 * 3600 + 20 * 60,
        to: T0 + 15 * 3600 + 12 * 60,
        reason: '停了：aurora-api',
      });
    }
    // 2. 日内容器停机与恢复（23 分钟）：media 依赖容器异常
    if (dn % 13 === 9) {
      outages.push({
        site: 'media',
        dep: 'solstice-media',
        depKind: 'container',
        from: T0 + 10 * 3600 + 15 * 60,
        to: T0 + 10 * 3600 + 38 * 60,
        reason: '停了：solstice-media',
      });
    }
    // 3. 跨上海零点停机与恢复（23:35 -> 次日 00:25，50 分钟）
    if (dn % 17 === 5) {
      outages.push({
        site: 'api',
        dep: 'aurora-api',
        depKind: 'unit',
        from: T0 + 23 * 3600 + 35 * 60,
        to: T0 + 24 * 3600 + 25 * 60,
        reason: '停了：aurora-api',
      });
    }
  }

  // 高 5xx 异常时段（不伴随停机，触发 many5xx / bad5xx）
  const s5Spike = !empty && outages.length === 0 && (dn % 10 === 6)
    ? {
      site: dn % 20 === 6 ? 'media' : 'api',
      from: T0 + 19 * 3600 + 10 * 60,
      to: T0 + 20 * 3600 + 30 * 60,
      count: 540 + (hashSeed(seed, 's5:' + k) % 160),
    }
    : null;

  // 扫描风暴（~110 秒内 68–84 次 404，触发前端导演路径扫描提示）
  const scanStorm = !empty && (dn % 7 === 2)
    ? {
      from: T0 + ((dn % 2 === 0 ? 16 : 3) * 3600) + 18 * 60,
      dur: 105,
      count: 68 + (hashSeed(seed, 'storm:' + k) % 16),
      geo: DC_GEO[(hashSeed(seed, 'storm-geo:' + k) % 2 === 0) ? 2 : 8], // Hetzner / Censys
    }
    : null;

  // 慢响应窗口（无停机时触发 state: 'slow'）
  const slowWindows = !empty && (dn % 4 === 0)
    ? [
      { site: 'api', from: T0 + 11 * 3600, to: T0 + 11 * 3600 + 25 * 60, ms: 1840 },
      { site: 'www', from: T0 + 20 * 3600 + 30 * 60, to: T0 + 20 * 3600 + 55 * 60, ms: 1690 },
    ]
    : [];

  return { k, T0, dn, empty, outages, s5Spike, scanStorm, slowWindows };
}

function activeOutagesCoveringDay(k, seed, emptyDays) {
  const prev = dayPlan(addDays(k, -1), seed, emptyDays);
  const curr = dayPlan(k, seed, emptyDays);
  const T0 = curr.T0;
  const T1 = T0 + DAY_S;
  const out = [];
  for (const inc of prev.outages) {
    if (inc.to > T0) out.push(inc);
  }
  for (const inc of curr.outages) {
    if (inc.from < T1) out.push(inc);
  }
  return { curr, covering: out };
}

// ───────── 单日事件流生成（严格按自然日 + 固定种子）─────────

function generateDayEvents(k, seed, emptyDays) {
  const { curr: plan, covering } = activeOutagesCoveringDay(k, seed, emptyDays);
  if (plan.empty) return [];

  const T0 = plan.T0;
  const rng = mulberry32(hashSeed(seed, 'events:' + k));
  const wd = shanghaiWeekday(k);
  const weekendBoost = (wd === 0 || wd === 6) ? 0.86 : 1.04;
  const dayScale = (0.88 + rng() * 0.26) * weekendBoost;

  const events = [];
  let nextVisitorId = 1;

  // 预先为每个地区构建一组当日回访真人的访客编号池，模拟同一真人多次浏览
  const humanPools = HUMAN_GEO.map(g => {
    const count = Math.max(2, Math.round(g.w * 0.55));
    const ids = [];
    for (let i = 0; i < count; i++) ids.push(nextVisitorId++);
    return { geo: g, ids };
  });

  const dcPools = DC_GEO.map(g => {
    const count = 2 + Math.floor(rng() * 3);
    const ids = [];
    for (let i = 0; i < count; i++) ids.push(nextVisitorId++);
    return { geo: g, ids };
  });

  const isDownAt = (site, t) => {
    for (let i = 0; i < covering.length; i++) {
      const inc = covering[i];
      if (inc.site === site && t >= inc.from && t < inc.to) return true;
    }
    return false;
  };

  // 远端城市池（排除上海本地，用于爆发波次画出真正跨城飞向上海的并发弧线）
  const remoteHumanPools = humanPools.filter(p => p.geo.city !== 'Shanghai');

  // 辅助函数：构造单条真人或自动化请求事件
  const emitHuman = (t, h, siteOverride = null, poolOverride = null, freshVisitor = false) => {
    const pool = poolOverride || pickWeighted(
      rng,
      freshVisitor ? remoteHumanPools : humanPools,
      p => p.geo.w * zoneHourMultiplier(p.geo.zone, h),
    );
    const siteSpec = siteOverride || pickWeighted(rng, SITE_SPECS, s => s.weight * (s.name === 'docs' && h >= 9 && h <= 18 ? 1.25 : 1));
    // 爆发波次强制分配独立访客 ID，避免被 globe.js 按 v 合并成同一条弧线
    const v = (freshVisitor || rng() >= 0.72) ? nextVisitorId++ : pool.ids[Math.floor(rng() * pool.ids.length)];
    const kind = siteSpec.name === 'api' ? 'api' : (rng() < (freshVisitor ? 0.16 : 0.34) ? 'asset' : 'page');
    let st = 200;
    if (isDownAt(siteSpec.name, t)) {
      st = rng() < 0.78 ? 503 : 502;
    } else {
      const r = rng();
      if (r < 0.008) st = 404;
      else if (r < 0.012) st = 304;
      else if (r < 0.015) st = 301;
      else if (r < 0.017) st = 502;
    }
    const b = st >= 400 ? (220 + Math.floor(rng() * 480))
      : kind === 'asset' ? (siteSpec.name === 'media' ? 42000 + Math.floor(rng() * 260000) : 4800 + Math.floor(rng() * 48000))
      : kind === 'api' ? (420 + Math.floor(rng() * 4200))
      : (2400 + Math.floor(rng() * 26000));

    events.push({
      t, v, site: siteSpec.name, kind, st, b, ua: 'human',
      lat: pool.geo.lat, lon: pool.geo.lon, city: pool.geo.city,
      cc: pool.geo.cc, country: pool.geo.country, org: pool.geo.org, dc: false,
    });
  };

  const emitAuto = (t, modeOverride = null, poolOverride = null) => {
    let mode = modeOverride;
    if (!mode) {
      const roll = rng();
      mode = 'crawl';
      if (roll < 0.38) mode = 'scan';
      else if (roll < 0.62) mode = 'disguise';
    }
    const pool = poolOverride || pickWeighted(rng, dcPools, p => p.geo.w * (p.geo.role === mode ? 2.4 : 0.45));
    const v = pool.ids[Math.floor(rng() * pool.ids.length)];

    let site, kind, ua, st, b;
    if (mode === 'scan') {
      const directIp = rng() < 0.46;
      site = directIp ? BARE : pickWeighted(rng, SITE_SPECS, s => s.weight).name;
      kind = 'scan';
      ua = 'bot';
      st = rng() < 0.72 ? 404 : (rng() < 0.7 ? 403 : 400);
      b = 180 + Math.floor(rng() * 340);
    } else if (mode === 'crawl') {
      const spec = pickWeighted(rng, SITE_SPECS, s => s.name === 'docs' ? s.weight * 1.6 : s.weight);
      site = spec.name;
      kind = spec.name === 'api' ? 'api' : 'page';
      ua = 'bot';
      st = isDownAt(site, t) ? 503 : (rng() < 0.04 ? 304 : (rng() < 0.02 ? 404 : 200));
      b = st >= 400 ? 240 : (1600 + Math.floor(rng() * 14000));
    } else {
      // 机房伪装：UA 为 human 但来自 dc: true
      const spec = pickWeighted(rng, SITE_SPECS, s => s.weight);
      site = spec.name;
      kind = spec.name === 'api' ? 'api' : 'page';
      ua = 'human';
      st = isDownAt(site, t) ? 503 : (rng() < 0.08 ? 429 : (rng() < 0.03 ? 403 : 200));
      b = st >= 400 ? 310 : (1400 + Math.floor(rng() * 9800));
    }

    events.push({
      t, v, site, kind, st, b, ua,
      lat: pool.geo.lat, lon: pool.geo.lon, city: pool.geo.city,
      cc: pool.geo.cc, country: pool.geo.country, org: pool.geo.org, dc: true,
    });
  };

  for (let h = 0; h < 24; h++) {
    const hStart = T0 + h * 3600;
    const minSec = (h === 0) ? 5 : 0; // 上海零点 00:00:00 保留短空窗，便于零点边界检验
    const hf = HUMAN_HOUR_FACTOR[h];
    const af = AUTO_HOUR_FACTOR[h];

    // 1. 几乎不停的连续自然细流：每隔 1–3 秒随机到达 1 条、几条或一小撮，
    //    让地球无时无刻都在动，同时保持强弱自然起伏与日夜真人节律
    const humanShare = hf / (hf + af * 0.45);
    const trickleStepMax = hf >= 0.7 ? 2 : 3; // 白天 1..2 秒，深夜 1..3 秒，绝不长静默
    let sec = minSec + 1;
    while (sec < 3600) {
      const r = rng();
      let count;
      if (r < 0.56) count = 1;                    // 单条轻柔滑过
      else if (r < 0.88) count = 2 + Math.floor(rng() * 3); // 2..4 条
      else count = 5 + Math.floor(rng() * 5);     // 5..9 条小热闹

      for (let j = 0; j < count; j++) {
        const t = Math.min(hStart + 3599, hStart + sec);
        if (rng() < humanShare) {
          // 大多数实时细流也走跨城独立访客，确保地球持续有清晰飞线
          emitHuman(t, h, null, null, rng() < 0.78);
        } else {
          emitAuto(t);
        }
      }
      sec += 1 + Math.floor(rng() * trickleStepMax);
    }

    // 2. 叠加随机大小波动簇（指数随机间隔）：
    //    有时来十几条，偶尔冲出一波 35–60 条的大爆发，层次丰富不机械
    const meanGap = 28 + Math.round((1.3 - Math.min(1.3, hf)) * 38);
    let cursorSec = minSec + Math.floor(-Math.log(Math.max(0.05, rng())) * (meanGap * 0.5));
    while (cursorSec < 3580) {
      const tierRoll = rng();
      let waveDur, waveSize;
      if (tierRoll < 0.45) {
        // 小波起伏：6..12 条
        waveDur = 2 + Math.floor(rng() * 3);
        waveSize = 6 + Math.floor(rng() * 7);
      } else if (tierRoll < 0.80) {
        // 中等热闹：14..26 条
        waveDur = 3 + Math.floor(rng() * 4);
        waveSize = 14 + Math.floor(rng() * 13);
      } else {
        // 偶发大爆发：35..60 条
        waveDur = 3 + Math.floor(rng() * 4);
        waveSize = 35 + Math.floor(rng() * 26);
      }

      const burstSite = rng() < 0.55 ? pickWeighted(rng, SITE_SPECS, s => s.weight) : null;
      const waveTypeRoll = rng();

      if (waveTypeRoll < humanShare * 0.72) {
        for (let j = 0; j < waveSize; j++) {
          const t = Math.min(hStart + 3599, hStart + cursorSec + Math.floor(rng() * waveDur));
          emitHuman(t, h, burstSite, null, true);
        }
      } else if (waveTypeRoll < humanShare + 0.18) {
        const hRatio = Math.max(0.18, Math.min(0.85, humanShare));
        for (let j = 0; j < waveSize; j++) {
          const t = Math.min(hStart + 3599, hStart + cursorSec + Math.floor(rng() * waveDur));
          if (rng() < hRatio) emitHuman(t, h, burstSite, null, true);
          else emitAuto(t);
        }
      } else {
        const hotCount = 2 + Math.floor(rng() * 4);
        const hotPools = [];
        for (let p = 0; p < hotCount; p++) {
          hotPools.push(dcPools[Math.floor(rng() * dcPools.length)]);
        }
        const waveMode = rng() < 0.45 ? 'scan' : (rng() < 0.75 ? 'crawl' : 'disguise');
        for (let j = 0; j < waveSize; j++) {
          const t = Math.min(hStart + 3599, hStart + cursorSec + Math.floor(rng() * waveDur));
          const pool = hotPools[j % hotPools.length];
          emitAuto(t, waveMode, pool);
        }
      }

      const expGap = Math.max(6, Math.min(160, Math.round(-Math.log(Math.max(0.02, rng())) * meanGap)));
      cursorSec += waveDur + expGap;
    }
  }

  // 注入当日 5xx 突发异常（用于演示无停机但 5xx 偏高）
  if (plan.s5Spike) {
    const sp = plan.s5Spike;
    const span = Math.max(60, sp.to - sp.from);
    for (let i = 0; i < sp.count; i++) {
      const t = sp.from + Math.floor((i + rng()) * span / sp.count);
      const pool = pickWeighted(rng, humanPools, p => p.geo.w);
      const v = pool.ids[Math.floor(rng() * pool.ids.length)];
      events.push({
        t: Math.min(T0 + DAY_S - 1, t),
        v,
        site: sp.site,
        kind: sp.site === 'api' ? 'api' : 'page',
        st: rng() < 0.65 ? 502 : 504,
        b: 512 + Math.floor(rng() * 240),
        ua: 'human',
        lat: pool.geo.lat, lon: pool.geo.lon, city: pool.geo.city,
        cc: pool.geo.cc, country: pool.geo.country, org: pool.geo.org, dc: false,
      });
    }
  }

  // 注入当日路径扫描风暴（同源连续 404）
  if (plan.scanStorm) {
    const strm = plan.scanStorm;
    const stormV = nextVisitorId++;
    for (let i = 0; i < strm.count; i++) {
      const t = strm.from + Math.floor((i * strm.dur) / strm.count);
      events.push({
        t: Math.min(T0 + DAY_S - 1, t),
        v: stormV,
        site: i % 3 === 0 ? BARE : 'www',
        kind: 'scan',
        st: 404,
        b: 196 + Math.floor(rng() * 120),
        ua: 'bot',
        lat: strm.geo.lat, lon: strm.geo.lon, city: strm.geo.city,
        cc: strm.geo.cc, country: strm.geo.country, org: strm.geo.org, dc: true,
      });
    }
  }

  // 稳定排序并施加单日事件上限（超限时全天均匀抽稀，绝不截断晚间尾部）
  events.sort((a, b) => a.t - b.t || a.v - b.v);
  if (events.length > MAX_EVENTS_PER_DAY) {
    const sampled = new Array(MAX_EVENTS_PER_DAY);
    const step = events.length / MAX_EVENTS_PER_DAY;
    for (let i = 0; i < MAX_EVENTS_PER_DAY; i++) {
      sampled[i] = events[Math.floor(i * step)];
    }
    return sampled;
  }
  return events;
}

// ───────── 日汇总聚合（口径与 server/traffic.py 的 Day.add 100% 一致）─────────

function emptySummary(down = []) {
  return {
    req: 0, hum: 0, people: 0, bot: 0, scan: 0, dcua: 0, s4: 0, s5: 0,
    h5: new Array(24).fill(0),
    hh: new Array(24).fill(0),
    sites: {},
    down,
  };
}

function summarizeEvents(events, down) {
  const s = emptySummary(down);
  const ppl = new Set();
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    s.req += 1;
    s.sites[ev.site] = (s.sites[ev.site] || 0) + 1;
    const h = shanghaiHour(ev.t);
    if (ev.st >= 500) {
      s.s5 += 1;
      s.h5[h] += 1;
    } else if (ev.st >= 400) {
      s.s4 += 1;
    }
    if (ev.kind === 'scan' || ev.site === BARE) {
      s.scan += 1;
    } else if (ev.ua === 'bot') {
      s.bot += 1;
    } else if (ev.dc) {
      s.dcua += 1;
    } else {
      s.hum += 1;
      s.hh[h] += 1;
      ppl.add(ev.v);
    }
  }
  s.people = ppl.size;
  return s;
}

function visibleDownForDay(k, nowSec, seed, emptyDays) {
  const plan = dayPlan(k, seed, emptyDays);
  const out = [];
  for (let i = 0; i < plan.outages.length; i++) {
    const inc = plan.outages[i];
    if (inc.from > nowSec) continue; // 不泄露未来尚未发生的停机
    out.push({
      site: inc.site,
      from: inc.from,
      to: inc.to <= nowSec ? inc.to : null,
    });
  }
  return out;
}

// ───────── 资源曲线生成（[t, cpu, mem, rx, tx, ld, ior, iow, sw, disk_pct]）─────────

function sampleResourceAt(t, seed, emptyDays) {
  const k = dayKey(t);
  const { curr: plan, covering } = activeOutagesCoveringDay(k, seed, emptyDays);
  const T0 = plan.T0;
  const dn = plan.dn;
  const secOfDay = Math.max(0, Math.min(DAY_S - 1, t - T0));
  const hourF = secOfDay / 3600;
  const hIdx = Math.min(23, Math.floor(hourF));
  const hNext = (hIdx + 1) % 24;
  const frac = hourF - hIdx;
  const diurnal = HUMAN_HOUR_FACTOR[hIdx] * (1 - frac) + HUMAN_HOUR_FACTOR[hNext] * frac;

  // 平滑的确定性微扰
  const w1 = Math.sin((t + (seed & 0xffff)) / 1100);
  const w2 = Math.cos((t * 1.37 + (seed >>> 16)) / 310);
  const w3 = Math.sin((t * 0.73 + dn * 97) / 170);

  let inOutage = false;
  for (let i = 0; i < covering.length; i++) {
    if (t >= covering[i].from && t < covering[i].to) { inOutage = true; break; }
  }
  const inS5 = !!(plan.s5Spike && t >= plan.s5Spike.from && t < plan.s5Spike.to);
  const inStorm = !!(plan.scanStorm && t >= plan.scanStorm.from && t < plan.scanStorm.from + plan.scanStorm.dur);
  let inSlow = false;
  for (let i = 0; i < plan.slowWindows.length; i++) {
    if (t >= plan.slowWindows[i].from && t < plan.slowWindows[i].to) { inSlow = true; break; }
  }

  let cpu = 11 + diurnal * 24 + w1 * 4.5 + w2 * 3.2 + w3 * 2.1;
  if (inOutage) cpu += 18;
  if (inS5) cpu += 26;
  if (inStorm) cpu += 14;
  if (inSlow) cpu += 22;
  cpu = Math.max(3, Math.min(96, Math.round(cpu)));

  let mem = 47 + diurnal * 11 + ((dn % 7) - 3) * 0.8 + w1 * 2.2 + w2 * 1.1;
  if (inOutage) mem += 5;
  if (inS5) mem += 8;
  if (inSlow) mem += 6;
  mem = Math.max(28, Math.min(92, Math.round(mem)));

  let rx = 18000 + diurnal * 145000 + Math.abs(w2) * 32000;
  let tx = 34000 + diurnal * 290000 + Math.abs(w1) * 58000;
  if (inStorm) { rx += 185000; tx += 72000; }
  if (inS5) { rx += 64000; tx += 48000; }
  rx = Math.max(1200, Math.round(rx));
  tx = Math.max(2400, Math.round(tx));

  const ld = Math.max(0.08, Math.round(((cpu / 100) * 3.1 + (inSlow ? 0.55 : 0) + Math.abs(w3) * 0.14) * 100) / 100);
  const ior = Math.max(2048, Math.round(16000 + diurnal * 48000 + (inS5 ? 95000 : 0) + Math.abs(w3) * 18000));
  const iow = Math.max(4096, Math.round(32000 + diurnal * 86000 + (inOutage ? 120000 : 0) + (inStorm ? 140000 : 0) + Math.abs(w2) * 24000));
  const sw = Math.max(0, Math.min(45, Math.round(mem > 68 ? (mem - 65) * 0.9 : 2 + Math.max(0, w1) * 2)));

  // 磁盘随日期缓慢增长，并在 03:00 日志归档后略有回落
  const diskBase = 47.4 + ((dn % 30) * 0.16) + (hourF >= 3 ? (hourF - 3) * 0.012 : hourF * 0.012 + 0.18);
  const diskPct = Math.round(Math.min(82, diskBase) * 1000) / 1000;

  return { t, cpu, mem, rx, tx, ld, ior, iow, sw, diskPct };
}

function generateDayMetrics(k, seed, emptyDays) {
  if (emptyDays.has(k)) return [];
  const T0 = dayStart(k);
  const points = [];
  // 从 T0 + 15 开始每 30 秒采样一点（共 2880 点，均严格落在 [T0, T0 + 86400) 内；零点整 00:00:00 初始为空）
  for (let off = 15; off < DAY_S; off += METRIC_STEP_S) {
    const t = T0 + off;
    const s = sampleResourceAt(t, seed, emptyDays);
    points.push([s.t, s.cpu, s.mem, s.rx, s.tx, s.ld, s.ior, s.iow, s.sw, s.diskPct]);
  }
  return points;
}

// ───────── 有界 LRU 缓存 ─────────

function createLRU(limit) {
  const cap = Math.max(1, limit | 0);
  const map = new Map();
  return {
    get(k) {
      if (!map.has(k)) return undefined;
      const v = map.get(k);
      map.delete(k);
      map.set(k, v);
      return v;
    },
    set(k, v) {
      if (map.has(k)) map.delete(k);
      map.set(k, v);
      while (map.size > cap) {
        map.delete(map.keys().next().value);
      }
      return v;
    },
    get size() {
      return map.size;
    },
  };
}

// ───────── 深拷贝工具（防止调用方 prepare()/sort() 污染内部缓存）─────────

function cloneEvents(list) {
  const out = new Array(list.length);
  for (let i = 0; i < list.length; i++) out[i] = { ...list[i] };
  return out;
}

function clonePoints(list) {
  const out = new Array(list.length);
  for (let i = 0; i < list.length; i++) out[i] = list[i].slice();
  return out;
}

function cloneSummary(s) {
  return {
    req: s.req,
    hum: s.hum,
    people: s.people,
    bot: s.bot,
    scan: s.scan,
    dcua: s.dcua,
    s4: s.s4,
    s5: s.s5,
    h5: s.h5.slice(),
    hh: s.hh.slice(),
    sites: { ...s.sites },
    down: s.down.map(d => ({ ...d })),
  };
}

// ───────── 二分查找：找到最后一个 t <= cutoff 的后继索引 ─────────

function upperBoundByT(events, cutoff) {
  let lo = 0, hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (events[mid].t <= cutoff) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function upperBoundPointsByT(points, cutoff) {
  let lo = 0, hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid][0] <= cutoff) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ───────── 导出主入口：createDemoFeed ─────────

export function createDemoFeed(nowFn = () => Date.now() / 1000, options = {}) {
  const readNow = typeof nowFn === 'function' ? nowFn : () => Date.now() / 1000;
  const seed = Number.isFinite(options.seed) ? (options.seed >>> 0) : DEFAULT_SEED;
  const windowDays = Math.max(1, Math.min(90, Number.isFinite(options.windowDays) ? (options.windowDays | 0) : DEFAULT_WINDOW_DAYS));
  const maxCachedDays = Math.max(2, Math.min(16, Number.isFinite(options.maxCachedDays) ? (options.maxCachedDays | 0) : DEFAULT_MAX_CACHED_DAYS));
  const emptyDays = new Set(Array.isArray(options.emptyDays) ? options.emptyDays.filter(isValidDayKey) : []);

  // 三层有界缓存：整日事件与指标最多留 maxCachedDays 天；已完结历史日汇总最多留 windowDays + 2 天
  const eventCache = createLRU(maxCachedDays);
  const metricsCache = createLRU(maxCachedDays);
  const summaryCache = createLRU(windowDays + 2);

  function currentNow() {
    const raw = Number(readNow());
    return Number.isFinite(raw) ? raw : Date.now() / 1000;
  }

  function windowBounds(nowSec) {
    const today = dayKey(nowSec);
    const oldest = addDays(today, -(windowDays - 1));
    return { today, oldest };
  }

  function inWindow(d, bounds) {
    return d >= bounds.oldest && d <= bounds.today;
  }

  function getFullDayEvents(d) {
    let evs = eventCache.get(d);
    if (!evs) {
      evs = generateDayEvents(d, seed, emptyDays);
      eventCache.set(d, evs);
    }
    return evs;
  }

  function getVisibleDayEvents(d, nowSec, bounds) {
    if (!inWindow(d, bounds)) return [];
    const full = getFullDayEvents(d);
    if (d < bounds.today) return full;
    const end = upperBoundByT(full, nowSec);
    return end === full.length ? full : full.slice(0, end);
  }

  function getFullDayMetrics(d) {
    let pts = metricsCache.get(d);
    if (!pts) {
      pts = generateDayMetrics(d, seed, emptyDays);
      metricsCache.set(d, pts);
    }
    return pts;
  }

  function getPastDaySummary(d, nowSec) {
    // 若该日存在跨午夜且尚未在 nowSec 恢复的故障，则不复用旧的完结汇总
    const down = visibleDownForDay(d, nowSec, seed, emptyDays);
    const hasOpen = down.some(x => x.to == null);
    if (!hasOpen) {
      const hit = summaryCache.get(d);
      if (hit) return cloneSummary(hit);
    }
    // 汇总计算不挤占 eventCache 以外的内存：若未命中直接生成临时数组并在聚合后释放
    const evs = eventCache.get(d) || generateDayEvents(d, seed, emptyDays);
    const sum = summarizeEvents(evs, down);
    if (!hasOpen) summaryCache.set(d, sum);
    return cloneSummary(sum);
  }

  function buildState(nowFloat) {
    const nowSec = Math.floor(nowFloat);
    const bounds = windowBounds(nowSec);
    const today = bounds.today;
    const todayStart = dayStart(today);
    const elapsedSec = Math.max(0, nowSec - todayStart);
    const ts = elapsedSec >= 15
      ? todayStart + 15 + Math.floor((elapsedSec - 15) / METRIC_STEP_S) * METRIC_STEP_S
      : todayStart;
    const todayEvents = getVisibleDayEvents(today, nowSec, bounds);

    // 统计今日各站请求与独立来源数，确保与事件流水一致
    const siteReq = Object.create(null);
    const siteVis = Object.create(null);
    for (let i = 0; i < todayEvents.length; i++) {
      const e = todayEvents[i];
      siteReq[e.site] = (siteReq[e.site] || 0) + 1;
      (siteVis[e.site] || (siteVis[e.site] = new Set())).add(e.v);
    }

    const { curr: plan, covering } = activeOutagesCoveringDay(today, seed, emptyDays);
    const activeOutageBySite = Object.create(null);
    const failedUnits = new Set();
    const downContainers = new Set();
    const alerts = [];

    for (let i = 0; i < covering.length; i++) {
      const inc = covering[i];
      if (nowSec >= inc.from && nowSec < inc.to) {
        activeOutageBySite[inc.site] = inc;
        if (inc.depKind === 'unit') failedUnits.add(inc.dep);
        else downContainers.add(inc.dep);
        const escalated = nowSec - inc.from >= 600;
        alerts.push({
          ts: inc.from,
          event: escalated ? 'escalated' : 'firing',
          title: `${inc.site}.example.com 停机（${inc.dep} 未运行）`,
          site: inc.site,
          severity: 'critical',
        });
      } else if (inc.to <= nowSec && inc.to >= todayStart) {
        alerts.push({
          ts: inc.to,
          event: 'resolved',
          title: `${inc.site}.example.com 已恢复正常`,
          site: inc.site,
          severity: 'info',
        });
      }
    }

    const activeSlowBySite = Object.create(null);
    for (let i = 0; i < plan.slowWindows.length; i++) {
      const sw = plan.slowWindows[i];
      if (nowSec >= sw.from && nowSec < sw.to && !activeOutageBySite[sw.site]) {
        activeSlowBySite[sw.site] = sw;
        alerts.push({
          ts: sw.from,
          event: 'firing',
          title: `${sw.site}.example.com 响应偏慢（>${sw.ms} ms）`,
          site: sw.site,
          severity: 'warning',
        });
      }
    }

    if (plan.s5Spike && nowSec >= plan.s5Spike.from && nowSec < plan.s5Spike.to) {
      alerts.push({
        ts: plan.s5Spike.from,
        event: 'firing',
        title: `${plan.s5Spike.site}.example.com 5xx 异常升高`,
        site: plan.s5Spike.site,
        severity: 'warning',
      });
    } else if (plan.s5Spike && nowSec >= plan.s5Spike.to) {
      alerts.push({
        ts: plan.s5Spike.to,
        event: 'resolved',
        title: `${plan.s5Spike.site}.example.com 5xx 恢复正常`,
        site: plan.s5Spike.site,
        severity: 'info',
      });
    }

    const uptimeDays = 42 + (plan.dn % 37);
    const uptimeH = uptimeDays * 24 + shanghaiHour(nowSec);
    const jitterRng = mulberry32(hashSeed(seed, 'state:' + ts));

    const sites = SITE_SPECS.map(spec => {
      const inc = activeOutageBySite[spec.name];
      const slow = activeSlowBySite[spec.name];
      const deps = spec.deps.map(d => {
        const ok = !(failedUnits.has(d.name) || downContainers.has(d.name));
        const entry = { name: d.name, ok, kind: d.kind };
        if (ok) entry.up_days = uptimeDays;
        return entry;
      });
      const up = spec.up.map(u => ({
        p: u.p,
        on: !failedUnits.has(u.svc) && !downContainers.has(u.svc),
        svc: u.svc,
      }));
      let stateStr = 'ok', code = 200, ms = spec.baseMs + Math.floor(jitterRng() * 18), err = '', downSince = null;
      if (inc) {
        stateStr = 'down';
        code = 503;
        ms = 0;
        err = inc.reason;
        downSince = inc.from;
      } else if (slow) {
        stateStr = 'slow';
        code = 200;
        ms = slow.ms + Math.floor(jitterRng() * 340);
      }
      return {
        name: spec.name,
        host: spec.host,
        state: stateStr,
        code,
        ms,
        err,
        cert_days: spec.certBase,
        req: siteReq[spec.name] || 0,
        ips: siteVis[spec.name] ? siteVis[spec.name].size : 0,
        deps,
        down_since: downSince,
        up,
        root: spec.root,
      };
    });

    // 与最新资源曲线点完全同源
    const sampleT = Math.max(todayStart, Math.min(nowSec, ts));
    const m = sampleResourceAt(sampleT, seed, emptyDays);
    const memTotal = 8 * 1073741824;
    const memUsed = Math.round(memTotal * (m.mem / 100));
    const memCache = Math.round((memTotal - memUsed) * 0.58);
    const memFree = Math.max(0, memTotal - memUsed - memCache);
    const swapTotal = 2 * 1073741824;
    const swapUsed = Math.round(swapTotal * (m.sw / 100));
    const diskTotal = 80 * 1073741824;
    const diskUsed = Math.round(diskTotal * (m.diskPct / 100));

    const userCpu = Math.round(m.cpu * 0.68 * 10) / 10;
    const sysCpu = Math.round(m.cpu * 0.22 * 10) / 10;
    const ioWait = Math.round(m.cpu * 0.08 * 10) / 10;
    const steal = Math.max(0, Math.round((m.cpu - userCpu - sysCpu - ioWait) * 10) / 10);
    const corePct = [
      Math.max(1, Math.min(100, Math.round(m.cpu * 0.92 + (jitterRng() - 0.5) * 10))),
      Math.max(1, Math.min(100, Math.round(m.cpu * 1.08 + (jitterRng() - 0.5) * 10))),
      Math.max(1, Math.min(100, Math.round(m.cpu * 0.96 + (jitterRng() - 0.5) * 10))),
      Math.max(1, Math.min(100, Math.round(m.cpu * 1.04 + (jitterRng() - 0.5) * 10))),
    ];

    const elapsedToday = Math.max(0, nowSec - todayStart);
    const sshFailToday = plan.empty ? 0 : Math.floor((elapsedToday / 3600) * (1.8 + (plan.dn % 3) * 0.6));

    const services = [
      { name: 'terra-demo-core', st: 'run', up_days: uptimeDays, ports: [8741] },
      { name: 'northwind-web', st: failedUnits.has('northwind-web') ? 'failed' : 'run', ...(failedUnits.has('northwind-web') ? {} : { up_days: uptimeDays }), site: 'www', ports: [8080] },
      { name: 'aurora-api', st: failedUnits.has('aurora-api') ? 'failed' : 'run', ...(failedUnits.has('aurora-api') ? {} : { up_days: uptimeDays }), site: 'api', ports: [8081] },
      { name: 'beacon-probe', st: 'run', up_days: uptimeDays, site: 'status', ports: [8083] },
      { name: 'metrics-agent', st: 'run', up_days: uptimeDays, ports: [9100] },
      { name: 'nightly-archive', st: 'done' },
    ];

    const ports = [
      { p: 22, proto: 'tcp', x: 'open', svc: 'sshd' },
      { p: 80, proto: 'tcp', x: 'open', svc: 'nginx' },
      { p: 443, proto: 'tcp', x: 'open', svc: 'nginx' },
      { p: 443, proto: 'udp', x: 'open', svc: 'nginx' },
      { p: 9100, proto: 'tcp', x: 'fw', svc: 'metrics-agent' },
      { p: 6379, proto: 'tcp', x: 'local', svc: 'cache-box' },
      { p: 8080, proto: 'tcp', x: 'local', svc: 'northwind-web', site: 'www' },
      { p: 8081, proto: 'tcp', x: 'local', svc: 'aurora-api', site: 'api' },
      { p: 8082, proto: 'tcp', x: 'local', svc: 'solstice-media', site: 'media' },
      { p: 8083, proto: 'tcp', x: 'local', svc: 'beacon-probe', site: 'status' },
      { p: 8741, proto: 'tcp', x: 'local', svc: 'terra-demo-core' },
    ];

    const procTable = [
      { name: 'aurora-api', cpu: failedUnits.has('aurora-api') ? 0 : Math.round(m.cpu * 0.34 * 10) / 10, rss: 740 * 1048576 },
      { name: 'northwind-web', cpu: Math.round(m.cpu * 0.24 * 10) / 10, rss: 580 * 1048576 },
      { name: 'solstice-media', cpu: downContainers.has('solstice-media') ? 0 : Math.round(m.cpu * 0.16 * 10) / 10, rss: 490 * 1048576 },
      { name: 'cache-box', cpu: Math.round(m.cpu * 0.08 * 10) / 10, rss: 420 * 1048576 },
      { name: 'nginx', cpu: Math.round(m.cpu * 0.10 * 10) / 10, rss: 210 * 1048576 },
      { name: 'metrics-agent', cpu: Math.round(m.cpu * 0.04 * 10) / 10, rss: 135 * 1048576 },
    ];
    const top = procTable.slice().sort((a, b) => b.cpu - a.cpu || b.rss - a.rss);
    const memTop = [
      ...procTable.slice().sort((a, b) => b.rss - a.rss),
      { name: null, rss: 360 * 1048576, n: 18 },
    ];

    return {
      ts,
      now: nowSec,
      _fetchedAt: nowFloat,
      sites,
      server: {
        uptime_days: uptimeDays,
        uptime_h: uptimeH,
        cores: 4,
        cpu: m.cpu,
        cpu_parts: { user: userCpu, sys: sysCpu, iowait: ioWait, steal },
        core_pct: corePct,
        mem: {
          used: memUsed,
          total: memTotal,
          cache: memCache,
          free: memFree,
          swap: { used: swapUsed, total: swapTotal },
        },
        disk: { used: diskUsed, total: diskTotal },
        io: { r_bps: m.ior, w_bps: m.iow },
        inode_pct: 14,
        load1: m.ld,
        load: [m.ld, Math.round(m.ld * 0.92 * 100) / 100, Math.round(m.ld * 0.85 * 100) / 100],
        swap_pct: m.sw,
        procs: 118 + Math.floor(m.cpu / 5),
      },
      net: {
        rx_bps: m.rx,
        tx_bps: m.tx,
        rx_total: 420 * 1073741824 + elapsedToday * 45000,
        tx_total: 890 * 1073741824 + elapsedToday * 92000,
        tcp: 16 + Math.round(m.cpu * 0.9),
        ssh_fail_today: sshFailToday,
      },
      ports,
      services,
      top,
      mem_top: memTop,
      system: {
        os: 'ExampleOS 24.04 LTS (Demo)',
        kernel: '6.8.0-demo-generic',
        failed: [...failedUnits].sort(),
        failed_expected: [],
        containers: [
          { name: 'cache-box', up: !downContainers.has('cache-box') },
          { name: 'solstice-media', up: !downContainers.has('solstice-media') },
        ],
      },
      labels: { ...UNIT_LABELS },
      host: { ...DEMO_HOST },
      alerts,
      biz: { ts: nowSec },
    };
  }

  return {
    mode: 'demo',

    async state() {
      return buildState(currentNow());
    },

    async days() {
      const nowSec = Math.floor(currentNow());
      const bounds = windowBounds(nowSec);
      const out = {};
      for (let i = windowDays - 1; i >= 0; i--) {
        const d = addDays(bounds.today, -i);
        if (d < bounds.today) {
          out[d] = getPastDaySummary(d, nowSec);
        } else {
          const evs = getVisibleDayEvents(d, nowSec, bounds);
          const down = visibleDownForDay(d, nowSec, seed, emptyDays);
          out[d] = summarizeEvents(evs, down);
        }
      }
      return { updated: nowSec, days: out };
    },

    async day(d) {
      if (!isValidDayKey(d)) throw badRequest('d 要写成有效的 YYYY-MM-DD');
      const nowSec = Math.floor(currentNow());
      const bounds = windowBounds(nowSec);
      const isToday = d === bounds.today;
      const evs = getVisibleDayEvents(d, nowSec, bounds);
      return {
        day: d,
        events: cloneEvents(evs),
        cursor: isToday ? `${d}:${evs.length}` : null,
      };
    },

    async metrics(d) {
      if (!isValidDayKey(d)) throw badRequest('d 要写成有效的 YYYY-MM-DD');
      const nowSec = Math.floor(currentNow());
      const bounds = windowBounds(nowSec);
      if (!inWindow(d, bounds)) return { day: d, points: [] };
      const full = getFullDayMetrics(d);
      if (d < bounds.today) return { day: d, points: clonePoints(full) };
      const end = upperBoundPointsByT(full, nowSec);
      return { day: d, points: clonePoints(full.slice(0, end)) };
    },

    async live(cursor) {
      const nowSec = Math.floor(currentNow());
      const bounds = windowBounds(nowSec);
      const m = typeof cursor === 'string' ? CURSOR_RE.exec(cursor) : null;
      let d = bounds.today;
      let off = null;
      if (m && isValidDayKey(m[1]) && m[1] <= bounds.today) {
        d = m[1];
        off = Number(m[2]);
      }

      // 游标早于 30 天窗口时直接跳至窗口起点，避免无效空扫
      if (d < bounds.oldest) {
        return { events: [], cursor: `${bounds.oldest}:0`, now: nowSec };
      }

      const evs = getVisibleDayEvents(d, nowSec, bounds);
      const end = evs.length;
      const start = (off === null || off > end) ? end : off;
      const slice = evs.slice(start, Math.min(end, start + LIVE_BATCH_LIMIT));
      let nextDay = d;
      let nextOff = start + slice.length;

      // 跨过上海零点且旧日已读完时推进到次日开头（与 server/app.py traffic_live 一致）
      if (nextOff >= end && d < bounds.today) {
        nextDay = addDays(d, 1);
        nextOff = 0;
      }

      return {
        events: cloneEvents(slice),
        cursor: `${nextDay}:${nextOff}`,
        now: nowSec,
      };
    },
  };
}
