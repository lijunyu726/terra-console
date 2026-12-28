// tc 服务器监控面板：WebGL 地球、实时与回放、两种画法。
// v2 的能力：NASA 真实城市灯光、地表明暗、暖色晨昏带、海面反光、真实亮星、自动导演镜头和字幕、彗星弧、
// 机房伪装的“暖壳冷芯”、点城市 / 上海下钻、人 / 机器两张榜、开场推近。
// 引擎不认识具体风格：海、陆地、城市灯、光点、弧、大气、后期都是风格给的着色器片段，HUD 和页面样式也按风格取（styles.js，接口见 STYLES.md）。
// 颜色一律存“含义”（哪个站、哪一类、有没有被挡），画的时候按当前风格取色，切换风格不用改任何状态。
// “来一条请求”只走 ingest(event)：今天的由实时接口喂（晚几秒按各自的时刻放出来），别的日子由那天的日志回放喂；数据源见 feed.js。
import { STYLES, styleById } from './styles.js';
import { SKY, SKY_GMST, SKY_RECT, skyBasis } from './sky.js';
import { hitArc } from './arc-hit.js';
import { emptyDay, countEvent, siteChanges } from './live-summary.js';
import { boot as bootFeed, unlock as unlockFeed, logout, startLive, startState, startDays, dayKey, dayStart, prepare, byTp, playTime, isBot, many5xx, bad5xx, HOST } from './feed.js';
import { createBoard, liveRows, siteStatus, span, whyDown } from './board.js';
import { createCalendar } from './calendar.js';
import { BARE, PLACE, setSites, seeSites, setPrivacy, siteName, siteIndex, sitesVer } from './sites.js';
import { createRig, ipLine, upFor } from './rig.js';
import { createLock, flipTo } from './lock.js';
import { setFavicon } from './favicon.js';

const D2R = Math.PI / 180, PI = Math.PI, TAU = Math.PI * 2;
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const Q = new URLSearchParams(location.search);

// ───────────────────────── 名字 ─────────────────────────
// 有哪些站不写在这里：名册在 sites.js，跟着 /api/state 和历史数据走
const css = c => `rgb(${c.map(v => Math.round(v * 255)).join(',')})`;
const rgbaA = (c, a) => `rgba(${c.join(',')},${a})`;

const REGION = { HK: '中国香港', MO: '中国澳门', TW: '中国台湾', CN: '中国' };
const CITY_ZH = {
  Jinan: '济南', Haidian: '北京', 'Shibuya City': '东京', Tokyo: '东京', Chicago: '芝加哥', Brussels: '布鲁塞尔', Stockholm: '斯德哥尔摩',
  Amsterdam: '阿姆斯特丹', Mumbai: '孟买', 'Navi Mumbai': '新孟买', Lappeenranta: '拉彭兰塔', Doha: '多哈', Ashburn: '阿什本',
  Columbus: '哥伦布', Zurich: '苏黎世', 'Andorra la Vella': '安道尔城', London: '伦敦', Nanjing: '南京', Shanghai: '上海',
  'Sheung Wan': '香港', 'Hong Kong': '香港', 'Chai Wan': '香港', Central: '香港', 'Kowloon': '香港', 'Tsuen Wan': '香港', Jakarta: '雅加达', Shijiazhuang: '石家庄', Secaucus: '锡考克斯',
  Montreal: '蒙特利尔', 'Bella Vista': '贝拉维斯塔', 'Los Angeles': '洛杉矶', Atlanta: '亚特兰大', 'Council Bluffs': '康瑟尔布拉夫斯',
  'North Charleston': '北查尔斯顿', 'Frankfurt am Main': '法兰克福', Charlottesville: '夏洛茨维尔', 'San Jose': '圣何塞',
  Guangzhou: '广州', Hangzhou: '杭州', Hanover: '汉诺威', Bern: '伯尔尼', Lelystad: '莱利斯塔德', Kyiv: '基辅', 'New York': '纽约',
  Dublin: '都柏林', 'Ann Arbor': '安娜堡', Moscow: '莫斯科', Singapore: '新加坡', Clifton: '克利夫顿', Pleasanton: '普莱森顿',
  Yerevan: '埃里温', Boardman: '博德曼', Richardson: '理查森', Warsaw: '华沙', Dallas: '达拉斯', Leeds: '利兹', Groningen: '格罗宁根',
  Taipei: '台北', Taoyuan: '桃园', 'Chuncheon-si': '春川', 'North Bergen': '北卑尔根', Dulles: '杜勒斯', 'Des Moines': '得梅因',
  Beijing: '北京', Chaowai: '北京', Jinrongjie: '北京', Hefei: '合肥', Liuzhou: '柳州', Chengde: '承德', Qingdao: '青岛',
  Qingyuan: '清远', Paris: '巴黎', Aubervilliers: '巴黎', Massy: '巴黎', Helsinki: '赫尔辛基', Seattle: '西雅图', Portland: '波特兰',
  Toronto: '多伦多', Oslo: '奥斯陆', Newark: '纽瓦克', 'Buenos Aires': '布宜诺斯艾利斯', 'Washington D.C.': '华盛顿', Tehran: '德黑兰',
  Nuremberg: '纽伦堡', 'São Paulo': '圣保罗', 'Phnom Penh': '金边', 'Mountain View': '山景城', 'Santa Clara': '圣克拉拉',
  Phoenix: '凤凰城', 'San Antonio': '圣安东尼奥', Bochum: '波鸿', Strasbourg: '斯特拉斯堡', 'Mexico City': '墨西哥城',
  Minneapolis: '明尼阿波利斯', Manila: '马尼拉', 'St Petersburg': '圣彼得堡', Fremont: '弗里蒙特', Sofia: '索非亚',
  'New Cairo': '新开罗', 'Las Vegas': '拉斯维加斯', Seoul: '首尔', 'Yongsan-dong': '首尔', Osaka: '大阪', Sydney: '悉尼',
  Thebarton: '阿德莱德', Oberengstringen: '苏黎世', Eygelshoven: '克尔克拉德', Hauzenberg: '豪岑贝格', Sogndal: '松达尔',
  Falkenstein: '法尔肯施泰因', Gravelines: '格拉沃利讷', Hillsboro: '希尔斯伯勒', Quincy: '昆西',
  Wilmington: '威尔明顿', Boydton: '博伊德顿', Springfield: '斯普林菲尔德', Shenzhen: '深圳', Chengdu: '成都', Wuhan: '武汉',
  Tianjin: '天津', Chongqing: '重庆', Suzhou: '苏州', Changsha: '长沙', Zhengzhou: '郑州', "Xi'an": '西安', Xiamen: '厦门',
  Bangkok: '曼谷', 'Phaya Thai': '曼谷', 'Kuala Lumpur': '吉隆坡', Berlin: '柏林', Madrid: '马德里', Rome: '罗马', Milan: '米兰',
  Nanshi: '东阳', Wenquan: '福州', DeKalb: '迪卡尔布', 'Gotse Delchev': '戈采代尔切夫', 'Bad Königshofen im Grabfeld': '巴特柯尼希斯霍芬',
  'Itapoã': '伊塔波昂', 'Campo Formoso': '坎波福尔莫苏',
};
function place(e) {
  const base = (e.city || '').replace(/\s*\(.*\)\s*$/, '').trim();
  const name = e.cc === 'HK' || e.cc === 'MO' ? REGION[e.cc] : CITY_ZH[base] || base || '位置不明';   // 港澳整片就是一个地名
  const region = REGION[e.cc] || e.country || e.cc || '';
  return { key: name + '|' + e.cc, name, region };
}
const ORG_ZH = [
  [/google/i, '谷歌云'], [/amazon|aws/i, '亚马逊 AWS'], [/oracle/i, '甲骨文云'], [/microsoft/i, '微软 Azure'],
  [/akamai|linode/i, 'Akamai'], [/digitalocean/i, 'DigitalOcean'], [/tencent/i, '腾讯云'], [/alibaba|aliyun/i, '阿里云'],
  [/huawei/i, '华为云'], [/ucloud/i, 'UCloud'], [/ovh/i, 'OVH'], [/hetzner/i, 'Hetzner'], [/cloudflare/i, 'Cloudflare'],
  [/china mobile/i, '中国移动'], [/china unicom|china169/i, '中国联通'], [/china telecom|chinanet/i, '中国电信'],
  [/censys/i, 'Censys'], [/driftnet/i, 'Driftnet'], [/hurricane/i, 'Hurricane Electric'], [/m247/i, 'M247'],
];
function orgZh(org) {
  if (!org) return '网络不明';
  for (const [re, zh] of ORG_ZH) if (re.test(org)) return zh;
  const n = org.replace(/[,.]?\s*(inc|llc|ltd|limited|gmbh|srl|sas|s\.a|co|corp|corporation|company|sp\. z o\.o|cjsc|ug.*)\.?$/i, '').replace(/[,.]\s*$/, '').trim();
  return n.length > 18 ? n.slice(0, 17).trim() + '…' : n;
}
// 分类：扫描器（扫路径或直连 IP）、爬虫（UA 自报是机器）、伪装（UA 像浏览器，IP 却在机房）、人。
// 机器 = ua==='bot' || kind==='scan' || site==='bare' || dc===true，也就是除了“人”以外的三类
const kindOf = e => (e.kind === 'scan' || e.site === 'bare') ? 'scan' : e.ua === 'bot' ? 'crawler' : e.dc ? 'disguise' : 'human';
const KIND_ZH = { scan: '扫描', crawler: '爬虫', disguise: '伪装', human: '人' };
const fmtB = b => b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB` : `${(b / 1048576).toFixed(1)} MB`;
const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const n0 = n => n.toLocaleString('en-US');
const siteZh = siteName;

// ───────────────────────── 向量 / 矩阵 ─────────────────────────
const ll2v = (lat, lon) => { const a = lat * D2R, o = lon * D2R; return [Math.cos(a) * Math.sin(o), Math.sin(a), Math.cos(a) * Math.cos(o)]; };
const v2ll = v => [Math.asin(Math.max(-1, Math.min(1, v[1]))) / D2R, Math.atan2(v[0], v[2]) / D2R];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
function slerp(a, b, t) {
  const om = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
  if (om < 1e-4) return a.slice();
  const s = Math.max(1e-4, Math.sin(om));      // 正对面（对跖点）时 sin 趋 0，别除出无穷大
  return add(scale(a, Math.sin((1 - t) * om) / s), scale(b, Math.sin(t * om) / s));
}
function perspective(fovy, asp, n, f) {
  const t = 1 / Math.tan(fovy / 2);
  return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]);
}
function lookAt(e, c, up) {
  const z = norm([e[0] - c[0], e[1] - c[1], e[2] - c[2]]), x = norm(cross(up, z)), y = cross(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]);
}
function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s;
  }
  return o;
}
const ease = t => t * t * (3 - 2 * t);
const greatKm = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 6371;

// ───────────────────────── 天文：太阳、恒星时 ─────────────────────────
// 地球固定不动（经纬度 → 向量），天上的东西按格林尼治恒星时转：赤经 α 的星此刻在经度 α − GMST 的正上方
const gmstDeg = ms => (((18.697374558 + 24.06570982441908 * (ms / 864e5 - 10957.5)) % 24 + 24) % 24) * 15;
function sunDir(ms) {     // NOAA 简化公式，误差一度上下
  const d = ms / 864e5 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * D2R, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * D2R, e = (23.439 - 3.6e-7 * d) * D2R;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  return ll2v(dec / D2R, ((ra / D2R - gmstDeg(ms)) % 360 + 540) % 360 - 180);
}

// ───────────────────────── 数据 ─────────────────────────
// 访问数据（feed.js）和地图素材一起取；线上接口暂时拿不到时 feed 自己退避重试，刊头先说一声
const waitNote = () => { for (const n of [document.querySelector('.deck .note'), document.getElementById('boot')]) if (n) n.textContent = '无法连接服务器，正在重试…'; };
// 深空的地表（NASA Blue Marble 当月那张，tools/globe/earth.mjs）和地图素材一起先下，图到了再传给 GPU（earthTex）
const EARTH_SRC = `earth-${String(new Date().getUTCMonth() + 1).padStart(2, '0')}.webp`;
const earthImg = new Image(); earthImg.src = EARTH_SRC;
const CLOUD_SRC = 'clouds-4k.webp';
let cloudImg = new Image();
const [B, landBuf, attrBuf, toneBuf, lightBuf, starBuf, elevBuf] = await Promise.all([
  bootFeed(waitNote).then(b => { if (!b.locked) cloudImg.src = CLOUD_SRC; return b; }),
  ...['land-points.bin', 'land-attr.bin', 'land-tone.bin', 'lights.bin', 'stars.bin', 'elev-d.bin'].map(f => fetch(f).then(r => r.arrayBuffer())),
]);
const ELEV = unpackElev(elevBuf);
// 没登录：锁着。地球照常按此刻转，HUD（外圈、上海、弧的标注）、上海的门、两栏、时间轴、计数都不画，刊头里是账号密码（lock.js）；
// 登录对了 openUp()：弧线先飞，落到上海那一刻（unlockT0）门和外圈淡入、计数从 0 数上去、两栏依次亮起
let locked = !!B.locked, unlockT0 = locked ? Infinity : -1e9, quietLabelsUntil = 0;
let earthOn = !locked;                     // 锁着时不画地球，只画天（星、银河、月）；登录对了地球从深空飞进来
document.documentElement.classList.toggle('locked', locked);
const unlockK = () => Math.max(0, Math.min(1, (clockNow - unlockT0 - 500) / 1600));   // 计数在落地后半秒露出来，从那时数上去
const hudK = () => { const k = Math.max(0, Math.min(1, (clockNow - unlockT0) / 1400)); return k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; };
// EV：正在看的这一天的事件（按播放时刻 tp 排好）；T0–T1：这一天的北京时间 00:00–24:00。换天时整体换掉
let EV = [], T0 = 0, T1 = 0;
let state = B.state || {};                 // /api/state 最新一份（采集器 30 秒一刷）
const SERVER = PLACE;                      // 服务器在哪（sites.js 的 PLACE）
const HOME = ll2v(SERVER.lat, SERVER.lon);
const SHIELD = 3.4 * D2R;                  // 上海外圈那道“门”的角半径：被挡回的请求在这里碎开
const DOWN = new Set();                    // 此刻停了的站（来自 /api/state），上海外面亮起红色警报圈
let DOWN_AT = new Set();                   // 回放时：那天的宕机时段覆盖到当前回放时刻的站（环、上海的警报都跟着它）

// 陆地点阵：Natural Earth 50m 陆地 + 10m 小岛 + 补点的南海诸岛（build_assets.py），没有国界
const land = new Int16Array(landBuf), NL = land.length / 2;
const landPos = new Float32Array(NL * 3);
const bucket = new Map(), CELL = 2;
for (let i = 0; i < NL; i++) {
  const la = land[i * 2] / 100, lo = land[i * 2 + 1] / 100, v = ll2v(la, lo);
  landPos.set(v, i * 3);
  const k = Math.floor((la + 90) / CELL) * 1000 + Math.floor((lo + 180) / CELL) % (360 / CELL);
  (bucket.get(k) || bucket.set(k, []).get(k)).push(i);
}
const MASK_W = 720, MASK_H = 360;     // 地表色小图的尺寸
const NLI = new Uint32Array(lightBuf, 0, 1)[0];
const lightPos = new Float32Array(NLI * 3), lightB = new Float32Array(NLI);
{
  const la = new Int16Array(lightBuf, 4, NLI), lo = new Int16Array(lightBuf, 4 + NLI * 2, NLI), b = new Uint8Array(lightBuf, 4 + NLI * 4, NLI);
  for (let i = 0; i < NLI; i++) { lightPos.set(ll2v(la[i] / 100, lo[i] / 100), i * 3); lightB[i] = b[i] / 255; }
}
const stars = new Float32Array(starBuf), NSTAR = stars.length / 4;

const heat = new Float32Array(NL * 2);    // 每个陆地点：暖（人）、冷（机器）
let heatDirty = true;
function neighbours(lat, lon, v) {
  const R = 1.7, idx = [], w = [];
  const r0 = Math.floor((lat - R + 90) / CELL), r1 = Math.floor((lat + R + 90) / CELL);
  const span = R / Math.max(Math.cos(lat * D2R), 0.15);
  const c0 = Math.floor((lon - span + 180) / CELL), c1 = Math.floor((lon + span + 180) / CELL);
  const cosR = Math.cos(R * D2R);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    const list = bucket.get(r * 1000 + ((c % 180) + 180) % 180); if (!list) continue;
    for (const i of list) {
      const d = landPos[i * 3] * v[0] + landPos[i * 3 + 1] * v[1] + landPos[i * 3 + 2] * v[2];
      if (d < cosR) continue;
      const ang = Math.acos(Math.min(1, d)) / D2R;
      idx.push(i); w.push(Math.pow(1 - ang / R, 1.6));
    }
  }
  return { idx, w };
}
const glowOf = n => n <= 0 ? 0 : Math.min(1, 0.22 + 0.26 * Math.log10(n + 1));

// 每座城市一整天的来访（给下钻卡片画时间条）：48 个半小时格，人 / 机器分开；换天时重建，实时来的一条条加
const DAY_BINS = 48, DAY_BIN = 86400 / DAY_BINS;
const CITY_DAY = new Map();
const halfHour = t => Math.max(0, Math.min(DAY_BINS - 1, Math.floor((t - T0) / DAY_BIN)));
function cityDayAdd(e) {
  const { key } = place(e);
  let d = CITY_DAY.get(key);
  if (!d) CITY_DAY.set(key, d = { h: new Uint32Array(DAY_BINS), b: new Uint32Array(DAY_BINS) });
  const i = halfHour(e.t);
  kindOf(e) === 'human' ? d.h[i]++ : d.b[i]++;
}

// ───────────────────────── 状态 ─────────────────────────
// 弧、光头、涟漪、碎片里记的都是“含义” m = {site, kind, blocked} 或 {bad}，颜色画的时候再按风格取
const BAD = { bad: true };
let cities, visitors, arcs, ripples, shards, marks, tally, siteStats, orgStats, flowQ, lastFlowAt, seenCC, bursts, seenDisguiseOrg, lastVisit;
function resetState() {
  cities = new Map(); visitors = new Map(); arcs = []; ripples = []; shards = []; marks = [];
  tally = { humans: new Set(), humanReq: 0, bot: 0, bad: 0 };
  siteStats = {};
  orgStats = new Map(); flowQ = []; lastFlowAt = 0; seenCC = new Set(); bursts = new Map(); seenDisguiseOrg = new Set(); lastVisit = null;
  // 回拨重放时由 ingest 一并重建两城单站索引，无需再扫一次当天事件。
  if (routeBins) for (const bins of routeBins.values()) bins.fill(0);
  heat.fill(0); heatDirty = true;
  if (flowEl) flowEl.innerHTML = '';
}
function cityOf(e) {
  const pl = place(e);
  let c = cities.get(pl.key);
  if (!c) {
    const v = ll2v(e.lat, e.lon);
    c = { ...pl, lat: e.lat, lon: e.lon, v, human: 0, bot: 0, humans: new Set(), orgs: new Map(), sites: new Map(), kinds: { scan: 0, crawler: 0, disguise: 0 },
      blocked: 0, last: -1e9, lastKind: 'human', nb: null, km: greatKm(v, HOME), home: Math.acos(Math.min(1, dot(v, HOME))) < SHIELD, lastSay: -1e12 };
    cities.set(pl.key, c);
  }
  return c;
}
function bump(c, bot) {
  const ch = bot ? 1 : 0, before = bot ? c.bot : c.human;
  bot ? c.bot++ : c.human++;
  const d = (glowOf(before + 1) - glowOf(before)) * (bot ? 0.75 : 1);
  if (d <= 0) return;
  c.nb = c.nb || neighbours(c.lat, c.lon, c.v);
  for (let k = 0; k < c.nb.idx.length; k++) heat[c.nb.idx[k] * 2 + ch] += d * c.nb.w[k];
  heatDirty = true;
}

// 颜色：含义 → 当前风格的颜色（每种风格各缓存一份）。人：站点色；扫描 / 爬虫：冷色；伪装：暖壳冷芯
// 站点色：直连 IP 有自己的颜色；其余按名册里的次序取画法的站点色表，表用完了按黄金角换色相接着配（明度、饱和度照表里的样子）
function siteCol(P, id) {
  if (id === BARE) return P.bare;
  const L = P.sites, i = Math.max(0, siteIndex(id));
  if (i < L.length || L.length < 2) return L[i % L.length];
  const h = ((i - L.length) * 137.508 + 200) % 360, f = n => { const k = (n + h / 30) % 12; return 0.78 - 0.17 * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0), f(8), f(4)];
}
function colorsOf(S, m) {
  const key = m.bad ? 'bad' : `${m.site}|${m.kind}|${m.blocked ? 1 : 0}`;
  if (S._ccv !== sitesVer()) { S._cc = new Map(); S._ccv = sitesVer(); }   // 名册变了（多了一个站）：站点色重新取
  const cache = S._cc;
  let r = cache.get(key);
  if (r) return r;
  const P = S.pal, site = siteCol(P, m.site);
  if (m.bad) r = { core: P.bad, shell: P.bad, line: P.bad };
  else if (m.kind === 'disguise') r = { core: P.scan, shell: mix3(site, P.warm, 0.5), line: mix3(P.scan, P.warm, 0.35) };
  else if (m.kind === 'scan' || m.kind === 'crawler') { const c = m.kind === 'crawler' ? P.crawl : P.scan; r = { core: c, shell: c, line: c }; }
  else r = { core: site, shell: site, line: site };
  if (m.blocked && !m.bad) r = { ...r, core: mix3(r.core, P.bad, 0.3) };
  cache.set(key, r);
  return r;
}
const siteRGB = (S, id) => {     // HUD / 卡片上的站点色（0–255）；浅底风格可以往字色压一点，免得太淡看不清
  const c = siteCol(S.pal, id).map(v => v * 255), k = S.hud.siteDarken || 0;
  return c.map((v, i) => Math.round(v + (S.hud.label[i] - v) * k));
};

// ───────────────────────── 来一条请求 ─────────────────────────
let clockNow = 0;                          // 真实时间（毫秒），动画都按它走，和回放倍速无关
function ingest(e, quiet = false) {
  const kind = kindOf(e), bot = kind !== 'human', c = cityOf(e), oz = orgZh(e.org);
  const firstHumanHere = !bot && c.human === 0, firstCC = !seenCC.has(e.cc);
  bump(c, bot);
  seenCC.add(e.cc);
  if (bot) { tally.bot++; c.kinds[kind]++; } else { tally.humans.add(e.v); tally.humanReq++; c.humans.add(e.v); }
  if (e.st >= 400) { tally.bad++; c.blocked++; }
  c.orgs.set(oz, (c.orgs.get(oz) || 0) + 1);
  c.sites.set(e.site, (c.sites.get(e.site) || 0) + 1);
  if (routeBins && e.site === routeSite) { const bins = routeBins.get(c.key); if (bins) bins[halfHour(e.t)]++; }
  const ss = siteStats[e.site] || (siteStats[e.site] = { req: 0, humans: new Set() }); ss.req++; if (!bot) ss.humans.add(e.v);
  if (bot) {
    let o = orgStats.get(oz);
    if (!o) orgStats.set(oz, o = { name: oz, n: 0, cities: new Map(), kinds: { scan: 0, crawler: 0, disguise: 0 }, last: -1e9 });
    o.n++; o.kinds[kind]++; o.cities.set(c.name, (o.cities.get(c.name) || 0) + 1);
    if (!quiet) o.last = clockNow;
  }
  // 扫描风暴：同一台机器连续不断地撞 404，停下来之后由导演讲一句
  if (bot && e.st === 404) {
    let b = bursts.get(e.v);
    if (!b || e.t - b.last > 60) bursts.set(e.v, b = { t0: e.t, last: e.t, n: 0, c, org: oz, told: false, quiet });
    b.n++; b.last = e.t; if (quiet) b.quiet = true;
  }
  if (e.kind !== 'asset') lastVisit = { t: e.t, c, kind, oz };
  if (quiet) return;
  c.last = clockNow; c.lastKind = kind;
  director(e, c, kind, oz, firstHumanHere, firstCC);
  launch(e, c, kind);
  if (e.kind !== 'asset') flowQ.push({ e, c, kind, oz });
}

const MAX_ARCS = 60, MAX_HEADS = 4, MIN_SHOW = 3500;   // MIN_SHOW：一条弧至少亮多久（真实毫秒）才许被新来的挤掉
function travelMs(om) { return REDUCED ? 60 : 1400 + 2700 * om / PI; }
let routeSite = null;
function launch(e, c, kind) {
  if (routeSite !== null && e.site !== routeSite) return;
  const bot = kind !== 'human', blocked = e.st >= 400, m = { site: e.site, kind };
  if (c.home) {                            // 就在上海：没有弧，直接在门口泛一圈
    blocked ? hitShield() : arriveRing(e.site, bot, e.b);
    if (!bot) mark(e.site, blocked);
    return;
  }
  // 人：一位访客一条弧。机器：按所属网络聚合——同一个网络从同一座城市来的请求合成一条弧，来得越密越粗越亮，
  // 源头每 15 次往外推一圈脉冲，HUD 在源头标“×N”；扫描爆发时每分钟几百条，在球上就是一条粗弧加一串脉冲，而不是几百条看不见的细线
  const key = bot ? 'n|' + orgZh(e.org) + '|' + c.key : e.v;
  let a = visitors.get(key);
  if (a && a.fadeAt != null && clockNow - a.fadeAt > 4000) a = null;
  // 弧满了（回放 600× 时一秒进来几百条）：先并到同一座城市来的现成弧上（同源合并），
  // 再不行才挤掉一条已经在褪、而且至少亮过 MIN_SHOW 的；都没有就这条不画弧（城市光点、榜单、流水照记）。
  // 以前是来一条挤一条，倍速下一条弧只活几帧，只剩球边的标签看不出来路
  if (!a && arcs.length >= MAX_ARCS) {
    a = arcs.find(x => x.c === c && x.bot === bot) || null;
    if (!a) {
      let old = null;
      for (const x of arcs) if (x.fadeAt != null && clockNow - x.born > MIN_SHOW && (!old || x.fade < old.fade)) old = x;
      if (!old) return;
      arcs.splice(arcs.indexOf(old), 1); if (visitors.get(old.v) === old) visitors.delete(old.v);
    }
  }
  if (!a) {
    const om = Math.acos(Math.max(-1, Math.min(1, dot(c.v, HOME))));
    a = { v: key, c, from: c.v, om, h: 0.025 + 0.30 * Math.pow(om / PI, 0.9), bot, kind, m, heads: [], drawn: 0, fadeAt: null, fade: 1, energy: 0, b: 0, born: clockNow, seed: Math.random() * 10, n: 0, rate: 0, oz: bot ? orgZh(e.org) : '' };
    arcs.push(a); visitors.set(key, a);
    ripple(m, false, c.v, 0.9 * D2R);
  }
  a.n++; a.rate += 1;
  // 同一条弧可合并多次请求。只保留最近一条已播放记录的可展示字段。
  if (!a.sample || e.t >= a.sample.t) a.sample = { site:e.site, t:e.t, st:e.st, b:e.b };
  if (bot && a.n % 15 === 0) ripple(m, false, c.v, Math.min(3.4, 1 + 0.4 * Math.log2(a.n / 7)) * D2R);
  a.fadeAt = null; a.m = m; a.kind = kind; a.energy = Math.min(1, a.energy + 0.12);
  a.b = Math.max(a.b * 0.8, e.b);
  const last = a.heads[a.heads.length - 1];
  if (last && clockNow - last.t0 < 160) { last.n++; last.b += e.b; if (blocked && !last.blocked) { last.blocked = true; last.m = { ...last.m, blocked: true }; } return; }
  if (a.heads.length >= MAX_HEADS) { a.energy = Math.min(1, a.energy + 0.2); return; }
  // 被挡回的只飞到门口（离上海 SHIELD 的地方）
  const stop = blocked ? Math.max(0.45, Math.min(0.985, 1 - SHIELD / a.om)) : 1;
  a.heads.push({ t0: clockNow, dur: travelMs(a.om) * stop, stop, m: { site: e.site, kind, blocked }, site: e.site, blocked, b: e.b, n: 1, cur: 0, k: 1 });
}
function arcPoint(a, t, lift = 0) { return scale(norm(slerp(a.from, HOME, t)), 1 + lift + a.h * Math.sin(PI * t)); }
function arrive(a, hd) {
  if (hd.blocked) {
    const p = arcPoint(a, hd.stop), q = arcPoint(a, Math.max(0, hd.stop - 0.02));
    const back = norm([q[0] - p[0], q[1] - p[1], q[2] - p[2]]);
    for (let i = 0; i < 9 + Math.min(10, hd.n * 2); i++) {
      const r = norm([Math.random() - .5, Math.random() - .5, Math.random() - .5]);
      shards.push({ p: p.slice(), v: add(scale(back, 0.05 + Math.random() * 0.07), scale(r, 0.035)), t0: clockNow, life: 700 + Math.random() * 700, m: Math.random() < .5 ? BAD : hd.m });
    }
    hitShield();
  } else arriveRing(hd.site, a.bot, hd.b);
  if (!a.bot) mark(hd.site, hd.blocked);
}
// 到站：从上海往外推一道站色的涟漪
function arriveRing(site, bot, bytes) {
  if (ripples.length > 70) ripples.shift();
  ripples.push({ m: { site, kind: 'human' }, bot, t0: clockNow, dur: 1300 + Math.min(900, 120 * Math.log2(1 + (bytes || 0) / 512)), size: SHIELD * 0.6, kind: 'arrive', at: HOME, ...frameOf(HOME) });
}
function ripple(m, shield, at = HOME, fixed = 0) {
  if (ripples.length > 70) ripples.shift();
  ripples.push({ m, t0: clockNow, dur: shield ? 900 : 1500 + Math.random() * 300, size: fixed || SHIELD * 0.9, kind: shield ? 'shield' : 'spot', at, ...frameOf(at) });
}
function frameOf(p) { const e1 = norm(cross(Math.abs(p[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0], p)); return { e1, e2: cross(p, e1) }; }
let shieldFlash = 0, markSlot = 0;
function hitShield() { shieldFlash = Math.min(1.4, shieldFlash + 0.55); ripple(BAD, true); }
function mark(site, blocked) {             // 真人到站：给愿意“盖章”的风格（水墨的朱印）记一笔
  marks.push({ t0: clockNow, site, slot: markSlot++, rot: (Math.random() - .5) * 0.32, blocked: !!blocked });
  if (marks.length > 10) marks.shift();
}

// 推进模拟（到站、褪色、清理）：和画法无关，切换风格时一帧画两遍也不会重复到站
function update(dt) {
  for (let i = arcs.length - 1; i >= 0; i--) {
    const a = arcs[i];
    for (let j = a.heads.length - 1; j >= 0; j--) {
      const hd = a.heads[j];
      if (clockNow - hd.t0 >= hd.dur) { a.drawn = Math.max(a.drawn, hd.stop); arrive(a, hd); a.heads.splice(j, 1); }
    }
    for (const hd of a.heads) {
      const p = Math.max(0, Math.min(1, (clockNow - hd.t0) / hd.dur)), e = p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      hd.cur = e * hd.stop; a.drawn = Math.max(a.drawn, hd.cur);
      hd.k = 0.7 + 0.3 * Math.min(3, Math.log2(1 + hd.n)) / 3 + 0.35 * Math.min(1, Math.log10(1 + hd.b / 2048) / 2);
    }
    a.energy = Math.max(0, a.energy - dt * 0.25);
    a.rate *= Math.exp(-dt / 10);          // 最近十来秒的密度：稳定时约等于“每秒几条 × 10”
    if (!a.heads.length && a.fadeAt == null) a.fadeAt = clockNow;
    a.fade = a.fadeAt == null ? 1 : 1 - (clockNow - a.fadeAt) / 6500;
    if (a.fade <= 0) { arcs.splice(i, 1); if (visitors.get(a.v) === a) visitors.delete(a.v); }
  }
  for (let i = ripples.length - 1; i >= 0; i--) if (clockNow - ripples[i].t0 >= ripples[i].dur) ripples.splice(i, 1);
  for (let i = shards.length - 1; i >= 0; i--) if (clockNow - shards[i].t0 >= shards[i].life) shards.splice(i, 1);
  shieldFlash = Math.max(0, shieldFlash - dt * 1.8);
}

// ───────────────────────── 导演：值得看的时刻，转过去，说一句 ─────────────────────────
// 候选按优先级排；两句之间至少隔 10 秒，同一座城市 20 分钟（回放时间）里只说一次；排太久的候选作废
let pending = null, lastSay = -1e9, caption = null, directorFocus = null;
const catLast = {}, CAT_GAP = { first: 0, far: 30000, storm: 0, disguise: 80000, country: 60000, down: 0 };   // 同一类字幕至少隔多久（真实毫秒）
const capEl = document.getElementById('cap');
function propose(cat, pri, kicker, text, c) {
  if (clockNow - (catLast[cat] ?? -1e9) < CAT_GAP[cat]) return;
  if (pending && pending.pri > pri && clockNow - pending.at < 5000) return;
  pending = { cat, pri, kicker, text, c, at: clockNow };
}
const sp = x => (/^[\x21-\x7e]/.test(x) ? ' ' : '') + x + (/[\x21-\x7e]$/.test(x) ? ' ' : '');   // 中文里夹英文名，两边留空格
function kmWord(km) { return km >= 1000 ? `${n0(Math.round(km / 100) * 100)} 公里` : `${Math.round(km / 10) * 10} 公里`; }
function director(e, c, kind, oz, firstHumanHere, firstCC) {
  if (c.home) return;
  const simGap = e.t - c.lastSay;
  if (kind === 'human') {
    if (firstHumanHere) propose('first', c.km > 3000 ? 3.2 : 2.4, '首次来访', `${DAYW()}首次有真人从${sp(c.name)}访问「${siteZh(e.site)}」。`, c);
    else if (c.km > 5000 && simGap > 1200) propose('far', 2, '远距离访问', `${c.name}有真人访问「${siteZh(e.site)}」，距${PLACE.city}约 ${kmWord(c.km)}。`, c);
  } else if (kind === 'disguise' && !seenDisguiseOrg.has(oz) && c.km > 500) {
    seenDisguiseOrg.add(oz);
    propose('disguise', 1.4, '伪装', `${c.name}的请求使用浏览器标识，但来自${sp(oz)}机房网络，计为机器。`, c);
  } else if (firstCC && c.km > 1500) {
    propose('country', 1, '新来源', `${DAYW()}首次收到来自${sp(c.region || c.name)}的机器请求。`, c);
  }
}
function directorTick() {
  for (const [v, b] of bursts) {            // 扫描风暴：停下来 45 秒（回放时间）以后讲
    if (b.told || b.quiet) { if (simT - b.last > 600) bursts.delete(v); continue; }
    if (simT - b.last > 45) {
      b.told = true;
      if (b.n >= 60) {
        const dur = b.last - b.t0, span = dur < 90 ? `${Math.max(1, Math.round(dur))} 秒` : `${Math.round(dur / 60)} 分钟`;
        propose('storm', 2.8, '路径扫描', `${b.c.name}的一台${sp(b.org)}机器在 ${span}内发出 ${n0(b.n)} 次扫描请求。`, b.c);
      }
    }
  }
  if (caption && clockNow - caption.at > caption.dur) { caption = null; capEl.classList.remove('on'); }
  if (!pending) return;
  if (clockNow - pending.at > 6000) { pending = null; return; }
  if (caption || clockNow - lastSay < 10000) return;
  const p = pending; pending = null; lastSay = clockNow; catLast[p.cat] = clockNow;
  caption = { ...p, dur: 6200 };
  if (p.c) p.c.lastSay = simT;
  capEl.innerHTML = `<span class="k">${esc(p.kicker)}</span><span class="t">${esc(p.text).replace(/「[^」]+」|\d[\d,]* (秒|分钟|个|公里)/g, '<nobr>$&</nobr>')}</span>`;   // 站名、数字和单位不拆行
  capEl.classList.remove('on'); void capEl.offsetWidth; capEl.classList.add('on');
  if (p.c && !REDUCED) directorFocus = { v: p.c.v, t0: clockNow, far: Math.acos(Math.min(1, dot(p.c.v, HOME))) };
}

// ───────────────────────── WebGL（不可用时安全降级为纯状态运维视图，不阻断登录/导航/告警/诊断） ─────────────────────────
const cv = document.getElementById('gl');
const realGl = cv.getContext('webgl2', { antialias: false, alpha: false, depth: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
const GL_OK = !!realGl;
let glLost = !GL_OK;
const gl = realGl || new Proxy({}, {
  get(_, k) {
    if (k === 'getProgramParameter' || k === 'getShaderParameter') return () => true;
    if (k === 'getParameter') return () => 0;
    if (k === 'getAttribLocation') return () => -1;
    if (k === 'getInternalformatParameter') return () => [0];
    if (k === 'getExtension') return () => null;
    return () => null;
  },
});
if (!GL_OK) {
  document.documentElement.classList.add('no-webgl');
  const note = document.createElement('p');
  note.id = 'gl-fallback';
  note.style.cssText = 'position:fixed;left:50%;top:46%;transform:translate(-50%,-50%);margin:0;padding:8px 14px;border:1px solid var(--ui-edge,rgba(255,255,255,.16));font:12px/1.6 var(--sans);color:var(--dim,#9ab);pointer-events:none;text-align:center;z-index:2';
  note.textContent = '浏览器无法绘制地球，仍可查看访问与主机数据';
  document.body.append(note);
} else {
  cv.addEventListener('webglcontextlost', e => { e.preventDefault(); glLost = true; });
  cv.addEventListener('webglcontextrestored', () => { glLost = false; location.reload(); });
}

// 编译和链接都不立刻查结果：有 KHR_parallel_shader_compile 时驱动在后台编，第一次真用到（取 uniform / attribute）时才等它、查错
gl.getExtension('KHR_parallel_shader_compile');
// 各向异性过滤：球边上的地表、云是斜着看的，只靠 mipmap 会整片取到粗的一层、发糊；有这个扩展就开到驱动给的上限（最多 16）
const ANISO = gl.getExtension('EXT_texture_filter_anisotropic');
const ANISO_MAX = ANISO ? Math.min(16, gl.getParameter(ANISO.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 0;   // 只问一次：getParameter 要等显卡回话，会卡主线程
const aniso = () => { if (ANISO) gl.texParameterf(gl.TEXTURE_2D, ANISO.TEXTURE_MAX_ANISOTROPY_EXT, ANISO_MAX); };
function program(vs, fs) {
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, '#version 300 es\nprecision highp float;\n' + src); gl.compileShader(s); return [s, src]; };
  const p = gl.createProgram(), parts = [sh(gl.VERTEX_SHADER, vs), sh(gl.FRAGMENT_SHADER, fs)];
  for (const [s] of parts) gl.attachShader(p, s);
  gl.linkProgram(p);
  let ok = false;
  const check = () => {
    if (ok) return; ok = true;
    if (gl.getProgramParameter(p, gl.LINK_STATUS)) return;
    for (const [s, src] of parts) if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src);
    throw new Error(gl.getProgramInfoLog(p));
  };
  const cache = {};
  return { p, check, u: n => (n in cache ? cache[n] : (check(), cache[n] = gl.getUniformLocation(p, n))) };
}
function vao(prog, attrs) {   // attrs: [{name, buf, size, stride, offset, type, normalized}]
  prog.check();
  const v = gl.createVertexArray(); gl.bindVertexArray(v);
  for (const a of attrs) {
    const loc = gl.getAttribLocation(prog.p, a.name); if (loc < 0) continue;
    gl.bindBuffer(gl.ARRAY_BUFFER, a.buf); gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, a.size, a.type || gl.FLOAT, !!a.normalized, a.stride || 0, a.offset || 0);
  }
  gl.bindVertexArray(null); return v;
}
const buf = (data, usage = gl.STATIC_DRAW) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage); return b; };

const sphere = (() => {                   // 海洋、叠加层、大气壳共用
  const LA = 96, LO = 192, pos = [], idx = [];
  for (let i = 0; i <= LA; i++) for (let j = 0; j <= LO; j++) pos.push(...ll2v(90 - 180 * i / LA, -180 + 360 * j / LO));
  for (let i = 0; i < LA; i++) for (let j = 0; j < LO; j++) {
    const a = i * (LO + 1) + j, b = a + LO + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.STATIC_DRAW);
  return { vb: buf(new Float32Array(pos)), ib, n: idx.length };
})();
const landPosBuf = buf(landPos), landAttrBuf = buf(new Uint8Array(attrBuf)), landToneBuf = buf(new Uint8Array(toneBuf)), landHeatBuf = buf(heat, gl.DYNAMIC_DRAW);
const lightPosBuf = buf(lightPos), lightBBuf = buf(lightB), quadBuf = buf(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));

// 地表色：每个陆地点的 Blue Marble 颜色摊到同样 720×360 的图上，再按纬度放宽模糊（归一化卷积：只在有点的地方取平均，海岸不发黑）。
// 给“点阵下面垫一层极淡的连续地表”用；a 是这里有多少陆地点（覆盖度）
const toneTex = gl.createTexture();
{
  const tone = new Uint8Array(toneBuf), N = MASK_W * MASK_H, acc = new Float32Array(N * 4), tmp = new Float32Array(N * 4);
  for (let i = 0; i < NL; i++) {
    const la = land[i * 2] / 100, lo = land[i * 2 + 1] / 100;
    const j = (Math.min(MASK_H - 1, Math.floor((90 - la) * 2)) * MASK_W + ((Math.floor((lo + 180) * 2) % MASK_W) + MASK_W) % MASK_W) * 4;
    acc[j] += tone[i * 3]; acc[j + 1] += tone[i * 3 + 1]; acc[j + 2] += tone[i * 3 + 2]; acc[j + 3] += 1;
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < MASK_H; y++) {
      const R = Math.min(30, Math.ceil(1.5 / Math.max(Math.cos((90 - (y + .5) / 2) * D2R), 0.05)));
      for (let x = 0; x < MASK_W; x++) for (let c = 0; c < 4; c++) {
        let s = 0; for (let d = -R; d <= R; d++) s += acc[(y * MASK_W + ((x + d) % MASK_W + MASK_W) % MASK_W) * 4 + c];
        tmp[(y * MASK_W + x) * 4 + c] = s / (2 * R + 1);
      }
    }
    for (let y = 0; y < MASK_H; y++) for (let x = 0; x < MASK_W; x++) for (let c = 0; c < 4; c++) {
      let s = 0; for (let d = -1; d <= 1; d++) s += tmp[(Math.min(MASK_H - 1, Math.max(0, y + d)) * MASK_W + x) * 4 + c] * (d ? 1 : 2);
      acc[(y * MASK_W + x) * 4 + c] = s / 4;
    }
  }
  const out = new Uint8Array(N * 4);
  for (let j = 0; j < N * 4; j += 4) {
    const w = acc[j + 3];
    if (w > 1e-3) for (let c = 0; c < 3; c++) out[j + c] = Math.min(255, acc[j + c] / w);
    out[j + 3] = Math.min(255, w * 255 * 1.6);
  }
  gl.bindTexture(gl.TEXTURE_2D, toneTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, MASK_W, MASK_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, out);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}
// 云：NASA Blue Marble 的云图（Solar System Scope 的 8K 版，CC BY 4.0），灰度 4096×2048（tools/globe/earth.mjs 处理）。
// 只有风格要（S.clouds）才去取；没取到之前是一张全黑的 1×1，等于没有云；第一帧之后才到的 1.5 秒淡入（cloudT0），之前到的直接全显（framed）
const cloudTex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, cloudTex);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
let cloudState = 0, cloudFails = 0, cloudRetryAt = 0, cloudT0 = 0, cloudReady = null, framed = false;
function ensureClouds() {
  if (cloudState || performance.now() < cloudRetryAt) return cloudReady; cloudState = 1;
  if (!cloudImg.src) cloudImg.src = CLOUD_SRC;
  return cloudReady = cloudImg.decode().then(() => {
    gl.bindTexture(gl.TEXTURE_2D, cloudTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, cloudImg);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); aniso();
    cloudState = 2; cloudT0 = framed ? performance.now() : -1e9;
  }, () => {                                                   // 下坏了换个新的再试：2 秒起逐次翻倍，最长 60 秒
    cloudState = 0; cloudImg = new Image();
    cloudRetryAt = performance.now() + Math.min(60000, 2000 * 2 ** cloudFails++);
  });
}
// 地表：没到之前 uEarthK = 0，深空用原来的地色（toneAt）和按海拔切的海岸；第一帧之后才到的 1 秒内换过去（earthT0），之前到的直接用
const earthTex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, earthTex);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([2, 6, 20]));
let earthT0 = 0;
const earthReady = earthImg.decode().then(() => {
  gl.bindTexture(gl.TEXTURE_2D, earthTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, earthImg);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); aniso();
  earthT0 = framed ? performance.now() : -1e9;
}, () => {});

// elev-d.bin：1440×721 的海拔（米），每行按经度做差分、低字节和高字节分开存（无损，gzip 后小四分之一；tools/globe/elev_pack.py）。这里还原成 Int16
function unpackElev(buf) {
  const b = new Uint8Array(buf), n = b.length >> 1, e = new Int16Array(n);
  for (let y = 0; y < 721; y++) { let p = 0; for (let i = y * 1440, end = i + 1440; i < end; i++) e[i] = p = (p + (b[i] | b[n + i] << 8)) << 16 >> 16; }
  return e;
}
// 海拔纹理：Int16（米）→ 半精度浮点，线性过滤（只有用到的风格才建）
let elevTex = null;
function ensureElev() {
  if (elevTex) return elevTex;
  // 先做两遍 [1 2 1] 模糊：0.25° 的格子直接画等高线会有台阶，模糊一下海岸线就顺了；
  // 但每个格点的“是陆是海”保持原样，不然琼州海峡这种窄海峡会被抹平，海南岛就和大陆连上了
  const NX = 1440, NY = 721, orig = ELEV, src = Float32Array.from(orig), tmp = new Float32Array(src.length);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) { const i = y * NX; tmp[i + x] = (src[i + (x + NX - 1) % NX] + 2 * src[i + x] + src[i + (x + 1) % NX]) / 4; }
    for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) { const a = Math.max(0, y - 1), b = Math.min(NY - 1, y + 1); src[y * NX + x] = (tmp[a * NX + x] + 2 * tmp[y * NX + x] + tmp[b * NX + x]) / 4; }
  }
  for (let i = 0; i < src.length; i++) if ((orig[i] >= 0) !== (src[i] >= 0)) src[i] = orig[i];
  return elevTex = halfTex(src, 1440, 721);
}
function halfTex(src, w, h) {                     // float32 → float16 的单通道纹理，线性过滤、经向绕回
  const half = new Uint16Array(src.length);
  const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
  for (let i = 0; i < src.length; i++) {
    f32[0] = src[i]; const x = u32[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 112, m = (x >>> 13) & 0x3ff;
    half[i] = e <= 0 ? s : e >= 31 ? s | 0x7c00 : s | (e << 10) | m;
  }
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, w, h, 0, gl.RED, gl.HALF_FLOAT, half);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}
// 离海岸线的距离（度，海上为正、陆上为负），和海拔同一张 0.25° 网格；水墨岸边那道清墨靠它。
// 先在每一行里找最近的海岸格（经向绕回），再在上下 4° 里合起来（经向按所在纬度的 cos 缩短），只到 4° 为止
// 一口气算要占主线程约 90 毫秒：写成能分段跑的（数值和一次算完完全一样）。开场后预热时一小段一小段算（warmCoast），
// 还没算完就切到水墨，ensureCoast 当场把剩下的补完
let coastTex = null, coastJob = null;
function* coastSteps() {
  const NX = 1440, NY = 721, N = NX * NY, e = ELEV, B = new Uint8Array(N), g = new Float32Array(N), out = new Float32Array(N);
  for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
    const i = y * NX + x, l = e[i] >= 0;
    if ((e[y * NX + (x + 1) % NX] >= 0) !== l || (e[y * NX + (x + NX - 1) % NX] >= 0) !== l || (y > 0 && (e[i - NX] >= 0) !== l) || (y < NY - 1 && (e[i + NX] >= 0) !== l)) B[i] = 1;
    if (x === NX - 1 && (y & 127) === 127) yield;
  }
  for (let y = 0; y < NY; y++) {
    if ((y & 127) === 127) yield;
    const o = y * NX; let last = -1e6;
    for (let k = 0; k < 2 * NX; k++) { const x = k % NX; if (B[o + x]) last = k; if (k >= NX) g[o + x] = k - last; }
    last = 1e6;
    for (let k = 2 * NX - 1; k >= 0; k--) { const x = k % NX; if (B[o + x]) last = k; if (k < NX) g[o + x] = Math.min(g[o + x], last - k); }
  }
  const R = 16, cx = new Float32Array(NY);
  for (let y = 0; y < NY; y++) cx[y] = 0.25 * Math.max(0.02, Math.cos((-90 + y * 0.25) * D2R));
  for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
    let best = (R * 0.25) ** 2;
    for (let dy = -R; dy <= R; dy++) {
      const yy = y + dy; if (yy < 0 || yy >= NY) continue;
      const gx = g[yy * NX + x] * cx[yy], v = gx * gx + dy * dy * 0.0625; if (v < best) best = v;
    }
    const i = y * NX + x, d = Math.sqrt(best) + 0.125;
    out[i] = e[i] >= 0 ? -d : d;
    if (x === NX - 1 && (y & 15) === 15) yield;
  }
  coastTex = halfTex(out, NX, NY);
}
function ensureCoast() {
  if (!coastTex) { coastJob ||= coastSteps(); while (!coastJob.next().done); coastJob = null; }
  return coastTex;
}
function warmCoast(done) {                 // 每次最多占 6 毫秒，让出去给画面，下一拍接着算
  if (!coastTex) {
    coastJob ||= coastSteps();
    const t0 = performance.now();
    while (performance.now() - t0 < 6) if (coastJob.next().done) { coastJob = null; break; }
    if (!coastTex) { setTimeout(warmCoast, 0, done); return; }
  }
  done();
}

// ── 风格着色器的公共头：风格片段里可以直接用这些（说明见 STYLES.md）──
const GLSL_CONST = `const float PI = 3.14159265; const float LITE = ${REDUCED ? '1.' : '0.'};   // LITE：用户要求减少动态效果`;
const LIB = `
vec2 lonlat(vec3 n){ return vec2(atan(n.x, n.z), asin(clamp(n.y, -1., 1.))); }
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float h3(vec3 p){ p = fract(p * 0.3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1., 0., 0.)), f.x), mix(h3(i + vec3(0., 1., 0.)), h3(i + vec3(1., 1., 0.)), f.x), f.y),
             mix(mix(h3(i + vec3(0., 0., 1.)), h3(i + vec3(1., 0., 1.)), f.x), mix(h3(i + vec3(0., 1., 1.)), h3(i + vec3(1., 1., 1.)), f.x), f.y), f.z); }
float fbm(vec3 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++){ s += a * n3(p); p *= 2.03; a *= .5; } return s; }
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2(i), h2(i + vec2(1., 0.)), f.x), mix(h2(i + vec2(0., 1.)), h2(i + vec2(1., 1.)), f.x), f.y); }`;
const LIB_FS = `
float grid(vec2 g){ vec2 gd = abs(fract(g - .5) - .5) / max(fwidth(g), vec2(1e-4)); return 1. - min(min(gd.x, gd.y), 1.); }
float line(float x, float px){ return 1. - smoothstep(0., px, abs(fract(x - .5) - .5) / max(fwidth(x), 1e-5)); }
float hatch(float x, float w){ float fw = max(fwidth(x), 1e-5), d = abs(fract(x + .5) - .5); float ww = max(w, .32 * fw); return clamp((ww - d) / fw + .5, 0., 1.) * smoothstep(0., .03, w); }`;
const HEAD_VS = `${GLSL_CONST}\n${LIB}`, HEAD_FS = `${GLSL_CONST}\n${LIB}\n${LIB_FS}`;

const SURF_VS = `uniform mat4 uVP; in vec3 aPos; out vec3 vN; void main(){ vN = aPos; gl_Position = uVP * vec4(aPos, 1.); }`;
// 球面上的几张图：海拔、陆地遮罩、地表色（toneAt：rgb 是 Blue Marble 的地色，a 是陆地覆盖度）、云（cloudAt，drift 是经向漂移，0–1 一圈）、
// 离海岸的距离（coastAt：度，海上正、陆上负；风格 needsCoast 时才有）、实拍地表（earthAt：sRGB 的颜色；uEarthK 是图到了没有，0–1 淡入）、
// 按地表颜色判的水（waterOf：Blue Marble 的深海是统一的 (2, 6, 20)，浅海、湖泊各色但都是蓝明显多过红、整体偏暗；森林、沙漠、苔原、冰雪都不是）
const GEO_LIB = `uniform sampler2D uElev, uTone, uCloud, uCoast, uEarth; uniform float uEarthK, uCloudK;
float elevAt(vec2 ll){ return texture(uElev, vec2(ll.x / (2. * PI) + .5, ll.y / PI + .5)).r; }
float coastAt(vec3 n){ vec2 ll = lonlat(n); return texture(uCoast, vec2(ll.x / (2. * PI) + .5, ll.y / PI + .5)).r; }
vec2 eqUV(vec3 n){ vec2 ll = lonlat(n); return vec2(ll.x / (2. * PI) + .5, .5 - ll.y / PI); }
vec4 toneAt(vec3 n){ return texture(uTone, eqUV(n)); }
vec4 eqTex(sampler2D t, vec2 uv){           // 经度 ±180° 那条缝上导数会跳，取两种展开里导数小的那个，免得采到最粗的一层
  vec2 u2 = vec2(fract(uv.x + .5), uv.y);
  vec2 dx = dFdx(uv), dy = dFdy(uv), dx2 = dFdx(u2), dy2 = dFdy(u2);
  if (dot(dx2, dx2) + dot(dy2, dy2) < dot(dx, dx) + dot(dy, dy)) { dx = dx2; dy = dy2; }
  return textureGrad(t, uv, dx, dy);
}
float cloudAt(vec3 n, float drift){ vec2 uv = eqUV(n); uv.x += drift; return eqTex(uCloud, uv).r * uCloudK; }
vec3 earthAt(vec3 n){ return eqTex(uEarth, eqUV(n)).rgb; }
float waterOf(vec3 c){ float l = dot(c, vec3(.3, .55, .15)); return smoothstep(1.25, 1.9, (c.b + .004) / (c.r + .004)) * (1. - smoothstep(.2, .3, l)); }`;
const SURF_HEAD = `uniform vec3 uCam, uSun, uHome; uniform float uTime; in vec3 vN; out vec4 o; ${HEAD_FS}
${GEO_LIB}`;
const surfFS = (fn, name) => `${SURF_HEAD}\n${fn}\nvoid main(){ vec3 n = normalize(vN), v = normalize(uCam - n); o = ${name}(n, v, dot(n, uSun)); }`;
const LAND_VS = vs => `uniform mat4 uVP; uniform vec3 uCam, uSun, uHome; uniform float uSize, uTime, uGap, uLift; uniform vec2 uRes; uniform sampler2D uElev;
in vec3 aPos; in vec2 aHeat; in vec4 aAttr; in vec3 aTone; out vec3 vCol; out float vA; out vec2 vRot; out float vX;
vec2 OFF = vec2(0.); float XV = 0.;     // landV 可以写：OFF 屏幕偏移（设备像素），XV 传给 landF 的 vX
float uGapL;                            // landV 可以读：这个点附近相邻两点在屏幕上实际隔多少设备像素（算上透视，拉近时画面中间比 uGap 大）
${HEAD_VS}
float elevAt(vec2 ll){ return textureLod(uElev, vec2(ll.x / (2. * PI) + .5, ll.y / PI + .5), 0.).r; }   // 风格 needsElev 时才有
${vs}
void main(){
  vec3 p = aPos * (1.0012 + uLift); gl_Position = uVP * vec4(p, 1.);
  float facing = dot(aPos, normalize(uCam - p)), sd = dot(aPos, uSun);
  vCol = vec3(0.); vA = 0.; vRot = vec2(1., 0.); vX = 0.;
  if (facing < -0.03) { gl_PointSize = 0.; gl_Position = vec4(2., 2., 2., 1.); return; }   // 背面的点不光栅化
  vec3 col = vec3(1.); float a = smoothstep(0.0, 0.32, facing), size = uSize * (0.5 + 0.5 * smoothstep(0., .65, facing));
  vec3 east = normalize(cross(vec3(0., 1., 0.), aPos) + 1e-5);          // 屏幕上“沿纬线”的方向，给扫描线 / 排线用
  vec4 q = uVP * vec4(p + east * 0.01, 1.);
  vRot = normalize((q.xy / q.w - gl_Position.xy / gl_Position.w) * uRes + 1e-6);
  vec3 tv = cross(normalize(p - uCam), aPos); tv = dot(tv, tv) > 1e-6 ? normalize(tv) : east;
  vec4 g4 = uVP * vec4(p + tv * 0.00873, 1.);
  uGapL = length((g4.xy / g4.w - gl_Position.xy / gl_Position.w) * uRes);
  landV(aPos, facing, sd, aHeat, aAttr, col, a, size);
  gl_Position.xy += OFF / uRes * gl_Position.w;
  vCol = col; vA = a; vX = XV; gl_PointSize = a < 0.003 ? 0. : size;
}`;
const LAND_FS = (fs, depth) => `uniform float uDz; in vec3 vCol; in float vA; in vec2 vRot; in float vX; out vec4 o; ${HEAD_FS}
${fs}
void main(){ vec2 pc = gl_PointCoord - .5; vec2 d = vec2(vRot.x, -vRot.y); vec2 lp = vec2(dot(pc, d), dot(pc, vec2(-d.y, d.x))); o = landF(lp, pc, vCol, vA);${depth ? ' gl_FragDepth = gl_FragCoord.z - landZ(pc) * uDz;' : ''} }`;
const LIGHT_VS = vs => `uniform mat4 uVP; uniform vec3 uCam, uSun, uHome; uniform float uPx, uTime, uK, uLift; in vec3 aPos; in float aB; out vec3 vC; out float vA; ${HEAD_VS}
${vs}
void main(){
  vec3 p = aPos * (1.0016 + uLift); gl_Position = uVP * vec4(p, 1.);
  float sd = dot(aPos, uSun), night = 1. - smoothstep(-0.14, 0.03, sd), facing = dot(aPos, normalize(uCam - p));
  vec3 col = vec3(1.); float a = night * smoothstep(0.0, 0.28, facing) * uK, size = uPx;
  if (a > 0.002) lightV(aPos, aB, night, facing, col, a, size);
  vC = col; vA = a; gl_PointSize = a < 0.004 ? 0. : size;
}`;
const LIGHT_FS = fs => `in vec3 vC; in float vA; out vec4 o; ${HEAD_FS}\n${fs}\nvoid main(){ o = lightF(gl_PointCoord - .5, vC, vA); }`;
const GLOW_VS = vs => `uniform mat4 uVP; uniform vec3 uCam, uSun; uniform float uPx, uTime, uLift, uDayDim, uScale, uA; in vec3 aPos; in vec3 aCol; in vec3 aR;
out vec3 vC; out float vA; out float vRole; out vec2 vK; out float vSeed; ${HEAD_VS}
${vs}
void main(){
  gl_Position = uVP * vec4(aPos, 1.);
  vec3 n = normalize(aPos);
  float facing = dot(n, normalize(uCam - aPos)), day = smoothstep(-0.1, 0.25, dot(n, uSun));
  float surf = length(aPos) > 1.02 + uLift ? 0. : 1.;                    // 贴在地面上的（城市、上海）：背面藏起来，白天淡一点
  vec3 col = aCol; float a = 0., size = 0.; vec2 k = vec2(0.);
  glowV(aR.z, aR.x, aR.y, col, a, size, k);
  a *= mix(1., smoothstep(0.0, 0.22, facing), surf) * (1. - uDayDim * day * surf) * uA;
  vC = col; vA = a; vRole = aR.z; vK = k; vSeed = fract(dot(aPos, vec3(91.7, 13.3, 57.1)));
  gl_PointSize = a < 0.003 ? 0. : uPx * size * uScale;
}`;
const GLOW_FS = fs => `uniform float uInk; in vec3 vC; in float vA; in float vRole; in vec2 vK; in float vSeed; out vec4 o; ${HEAD_FS}\n${fs}\nvoid main(){ o = glowF(gl_PointCoord - .5, vC, vA, vRole, vK, vSeed); }`;
const ARC_VS = `uniform mat4 uVP; uniform vec3 uA, uB; uniform float uOm, uH, uW, uLift, uTaper, uBot, uCase; uniform vec2 uRes; in vec2 aTS; out float vT; out float vS;
vec3 arc(float t){ vec3 p = (sin((1. - t) * uOm) * uA + sin(t * uOm) * uB) / sin(uOm); return normalize(p) * (1. + uLift + uH * sin(3.14159265 * t)); }
void main(){
  float t = aTS.x; vec3 p = arc(t);
  vec4 c = uVP * vec4(p, 1.), cq = uVP * vec4(arc(min(t + .004, 1.)), 1.), cr = uVP * vec4(arc(max(t - .004, 0.)), 1.);
  vec2 dir = normalize((cq.xy / cq.w - cr.xy / cr.w) * uRes + 1e-6);
  float w = uW;
  if (uTaper > .5 && uBot < .5) w *= 1.35 - 0.95 * smoothstep(0., 1., t) + 0.5 * exp(-t * 26.);   // 毛笔：起笔重、收笔轻
  c.xy += vec2(-dir.y, dir.x) * aTS.y * w * uCase / uRes * c.w;     // uCase > 1：带子加宽，多出来的两边给衬底
  gl_Position = c; vT = t; vS = aTS.y;
}`;
// 浅底的画法（水墨）在弧两边垫一道纸色的衬底（地图上公路的“衬线”）：弧压在深色陆地、夜面网点、排线上都读得清。
// 风格的 arcF 只管中间那条（vs 仍是 −1…1）；衬底只垫在已经画出来的那段（t ≤ uDraw）
const ARC_FS = fs => `uniform float uDraw, uFade, uEnergy, uBot, uInk, uBase, uSeed, uCase, uCaseA, uOm, uW, uPxRad, uTime, uRate; uniform float uHead[4], uHeadK[4]; uniform vec3 uHeadC[4], uHeadS[4]; uniform vec3 uCol, uCaseC;
in float vT; in float vS; out vec4 o; ${HEAD_FS}\n${fs}
void main(){
  float vc = vS * uCase;
  vec4 c = abs(vc) <= 1. ? arcF(vT, vc) : vec4(0.);
  if (uCaseA > 0.) { float k = uCaseA * step(vT, uDraw) * (1. - smoothstep(.72, 1., abs(vS))); c += vec4(uCaseC * k, k) * (1. - c.a); }
  o = c * (uFade * smoothstep(0., .035, vT));
}`;
const POST_VS = `out vec2 vUV; void main(){ vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); vUV = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;
const POST_FS = fs => `uniform sampler2D uTex; uniform float uTime, uMode, uFeather, uFade, uNoise; uniform vec3 uMask, uSeam; uniform vec4 uGlobe; in vec2 vUV; out vec4 o; ${HEAD_FS}
${fs}
void main(){
  float a = 1., d = 0.;
  if (uMode > 1.5 && uMode < 2.5) a = uFade;
  else if (uMode > .5) {                                   // 切换：从上海那里漾开的一圈，边上一道细缝；uNoise 让边缘像墨一样化开
    vec2 dp = gl_FragCoord.xy - uMask.xy, dir = dp / max(length(dp), 1.);
    float wob = (n2(dir * 2.6 + vec2(1.7, uTime * .3)) - .5) * 2. + (n2(dir * 9. + 4.1) - .5) * .8;
    d = length(dp) - uMask.z + wob * uNoise * uFeather * 2.4;
    if (uMode > 2.5) { if (d < -uFeather * 1.02) { o = vec4(0., 0., 0., 1.); return; } }   // 旧风格：新风格已经完全盖住的地方不用算
    else { a = 1. - smoothstep(-uFeather, 0., d); if (a <= 0.) { o = vec4(0.); return; } }  // 新风格：圈外不用算
  }
  vec3 c = post(uTex, vUV);
  if (uMode > .5 && uMode < 1.5) c = mix(c, uSeam, exp(-pow((d + uFeather * .5) / (1.4 * uFeather / 28.), 2.)) * .85 * (1. - .6 * uNoise));
  o = vec4(c * a, a);
}`;

// 每个风格的专属程序，第一次用到时才编译
const progCache = new Map();
function progs(S) {
  if (progCache.has(S.id)) return progCache.get(S.id);
  const g = S.glsl, P = {};
  P.surface = program(SURF_VS, surfFS(g.surface, 'surface'));
  P.land = g.land.map(pass => ({ p: program(LAND_VS(pass.vs), LAND_FS(pass.fs, pass.depth)), blend: pass.blend, depth: !!pass.depth, v: null }));
  if (g.atmoRay) P.atmo = program(`uniform mat4 uVP; uniform float uAR; in vec3 aPos; out vec3 vP; void main(){ vP = aPos * uAR; gl_Position = uVP * vec4(vP, 1.); }`,
    `uniform vec3 uCam, uSun, uHome; uniform float uTime, uAR; in vec3 vP; out vec4 o; ${HEAD_FS}\n${GEO_LIB}\n${g.atmoRay}
void main(){ o = atmoRay(uCam, normalize(vP - uCam)); }`);
  else if (g.atmo) P.atmo = program(`uniform mat4 uVP; in vec3 aPos; out vec3 vP; void main(){ vP = aPos * 1.16; gl_Position = uVP * vec4(vP, 1.); }`,
    `uniform vec3 uCam, uSun; in vec3 vP; out vec4 o; ${HEAD_FS}\n${g.atmo}
void main(){ vec3 d = normalize(vP - uCam), c = uCam + d * dot(-uCam, d); o = atmo(length(c), dot(normalize(c), uSun)); }`);
  P.lights = program(LIGHT_VS(g.lights.vs), LIGHT_FS(g.lights.fs));
  P.glow = program(GLOW_VS(g.glowV), GLOW_FS(g.glowF));
  P.arc = program(ARC_VS, ARC_FS(g.arc));
  P.post = program(POST_VS, POST_FS(g.post));
  progCache.set(S.id, P);
  return P;
}
// 顶点数组等到第一次画时再建（建的时候要查 attribute 位置，会等编译完）
const sphereAttr = [{ name: 'aPos', buf: sphere.vb, size: 3 }];
function ready(P) {
  if (P.vSurface) return P;
  P.vSurface = vao(P.surface, sphereAttr);
  for (const L of P.land) L.v = vao(L.p, [{ name: 'aPos', buf: landPosBuf, size: 3 }, { name: 'aHeat', buf: landHeatBuf, size: 2 },
    { name: 'aAttr', buf: landAttrBuf, size: 4, type: gl.UNSIGNED_BYTE, normalized: true }, { name: 'aTone', buf: landToneBuf, size: 3, type: gl.UNSIGNED_BYTE, normalized: true }]);
  if (P.atmo) P.vAtmo = vao(P.atmo, sphereAttr);
  P.vLights = vao(P.lights, [{ name: 'aPos', buf: lightPosBuf, size: 3 }, { name: 'aB', buf: lightBBuf, size: 1 }]);
  P.vGlow = vao(P.glow, [{ name: 'aPos', buf: glowBuf, size: 3, stride: 36, offset: 0 }, { name: 'aCol', buf: glowBuf, size: 3, stride: 36, offset: 12 }, { name: 'aR', buf: glowBuf, size: 3, stride: 36, offset: 24 }]);
  P.vArc = vao(P.arc, [{ name: 'aTS', buf: arcBuf, size: 2 }]);
  P.post.check();
  return P;
}

// ── 所有风格共用的：真实亮星（色调、墨 / 光由风格给）、地面上的圈 ──
const pStar = program(`uniform mat4 uVP; uniform float uPx, uGmst; in vec4 aS; out vec3 vC; out float vB;
void main(){
  float ra = radians(aS.x) - uGmst, dec = radians(aS.y);
  vec4 p = uVP * vec4(cos(dec) * sin(ra), sin(dec), cos(dec) * cos(ra), 0.);     // 画在无穷远（w = 0）
  p.z = p.w * 0.99999; gl_Position = p;
  float b = clamp(pow(10., -0.2 * (aS.z - 1.0)), 0.06, 1.2);      // 压一点动态范围：暗星也看得见，亮星不刺眼
  vB = b; gl_PointSize = uPx * (1.3 + 1.5 * sqrt(b));
  float bv = clamp(aS.w, -0.3, 1.8);
  vC = bv < 0.4 ? mix(vec3(0.70, 0.80, 1.0), vec3(1.0, 0.98, 0.95), (bv + 0.3) / 0.7) : mix(vec3(1.0, 0.98, 0.95), vec3(1.0, 0.80, 0.58), (bv - 0.4) / 1.4);
}`, `uniform float uK, uInk, uTintK, uLin; uniform vec3 uTint; in vec3 vC; in float vB; out vec4 o;
void main(){ float d = length(gl_PointCoord - .5); float a = exp(-d * d * 22.) * min(vB, 1.) * uK; vec3 c = mix(vC, uTint, uTintK);
  if (uLin > .5) { c = pow(c, vec3(2.2)); a = a * a * 1.4; }
  if (uInk > .5) { a = clamp(exp(-d * d * 12.) * smoothstep(.1, .45, vB) * uK * 2.4, 0., 1.); o = vec4(c * a, a); }   // 墨：只有亮星点成墨点，暗星不上纸
  else o = vec4(c * a, 0.); }`);
const vStar = vao(pStar, [{ name: 'aS', buf: buf(stars), size: 4 }]);

// 天：NASA SVS Deep Star Maps 2020（8K）按天空镜头预渲染好的图（tools/globe/milkyway.mjs）。画法用哪张由 sky.src 定：
// 深空 starfield.webp（先上 1600 宽的 starfield-s.webp；星和银河都是图里的真实测量，sRGB 编码，解回线性加上去），水墨 milkyway.webp（去了点状星，只留银河的光）。
// 天空镜头固定，图的坐标就是镜头的切平面坐标：每个像素按投影算出 (x, y) 直接取图，不用换赤经赤纬。水墨只要亮度，晕开后按浓淡上墨
const pSky = program(`void main(){ vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); gl_Position = vec4(p, 0.99999, 1.); }`,
`uniform vec2 uRes; uniform vec4 uPr, uRect; uniform vec3 uTint; uniform float uK, uInk, uLin; uniform sampler2D uMW; out vec4 o;
void main(){
  vec2 n = gl_FragCoord.xy / uRes * 2. - 1., t = vec2((n.x + uPr.z) / uPr.x, (n.y + uPr.w) / uPr.y);
  vec2 uv = vec2((t.x - uRect.x) / (uRect.y - uRect.x), (uRect.w - t.y) / (uRect.w - uRect.z));
  float edge = smoothstep(0., .02, min(min(uv.x, 1. - uv.x), min(uv.y, 1. - uv.y)));     // 万一屏幕比图还宽，边上淡出去
  if (uInk < .5) { vec3 c = texture(uMW, uv).rgb; if (uLin > .5) c = pow(c, vec3(2.2)); o = vec4(c * uK * edge, 0.); return; }
  vec2 r = vec2(.0028, .0062);                                           // 约 0.6° 一圈，取 8 个样平均：墨晕开，暗尘带糊成一道道淡痕
  float s = 0.;
  for (int i = 0; i < 8; i++) { float a = float(i) * .7854; s += dot(texture(uMW, uv + r * vec2(cos(a), sin(a))).rgb, vec3(.3, .55, .15)); }
  float a = smoothstep(.06, .8, s / 8.) * uK * edge;
  o = vec4(uTint * a, a);
}`);
const skyTex = new Map();                   // 文件名 → { tex, t0 }；第一次用到才下，t0 是第一张图到了的时刻：之后 1.5 秒淡入
let skyBusy = false;                        // 一次只下一套：预热会画到别的画法，别让它的图和眼前要用的抢带宽
function skyMap(sky) {
  let m = skyTex.get(sky.src);
  if (!m) {
    if (skyBusy) return null;
    skyTex.set(sky.src, m = { tex: gl.createTexture(), t0: 0 });
    skyBusy = true;
    (async () => {
      for (const src of [sky.lo, sky.src].filter(Boolean)) {      // 有小图先上小图，大图到了直接换掉
        const img = new Image(); img.src = src;
        try { await img.decode(); } catch { continue; }
        gl.bindTexture(gl.TEXTURE_2D, m.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);   // 小屏上星图要缩小取样，没有 mipmap 暗星会一颗颗丢掉
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        m.t0 ||= performance.now();
      }
      skyBusy = false;
    })();
  }
  return m.t0 ? m : null;
}

// 地面上的圈：涟漪、“门”。uDry：枯笔（一圈断断续续）
const pRing = program(`uniform mat4 uVP; uniform vec3 uP, uE1, uE2; uniform float uR, uLift; in vec2 aC; out vec2 vC;
void main(){ vec3 p = normalize(uP + (uE1 * aC.x + uE2 * aC.y) * tan(uR)) * (1.0025 + uLift); gl_Position = uVP * vec4(p, 1.); vC = aC; }`,
`uniform float uK, uA, uTh, uFill, uInk, uDry; uniform vec3 uCol; in vec2 vC; out vec4 o;
void main(){ float d = length(vC); if (d > 1.) discard; float ring = exp(-pow((d - uK) / uTh, 2.)), fill = (1. - smoothstep(0., uK, d)) * uFill; float I = (ring + fill) * uA;
  if (uDry > 0.) { float dry = fract(sin(floor(atan(vC.y, vC.x) * 34.) * 91.7) * 4375.85); I *= mix(1., step(.22, dry) * (0.55 + 0.45 * dry), uDry); }
  if (uInk > .5) { float a = clamp(I, 0., 1.); o = vec4(uCol * a, a); } else o = vec4(uCol * I, 0.); }`);
const vRing = vao(pRing, [{ name: 'aC', buf: quadBuf, size: 2 }]);
const E1 = norm(cross([0, 1, 0], HOME)), E2 = cross(HOME, E1);

// 光点：城市、上海、彗星头、碎片。每个 9 个数：位置、颜色、(x, y, 角色)，大小和亮度由风格的 glowV 按角色算
const GLOW_MAX = 2600, glowData = new Float32Array(GLOW_MAX * 9), glowBuf = buf(glowData, gl.DYNAMIC_DRAW);
// 弧：一条共用的 (t, 侧) 带子，形状全在顶点着色器里按大圆算
const SEG = 140, arcTS = new Float32Array((SEG + 1) * 4);
for (let i = 0; i <= SEG; i++) arcTS.set([i / SEG, -1, i / SEG, 1], i * 4);
const arcBuf = buf(arcTS);

// ── 离屏：多重采样画场景 → 解析到纹理 → 每个风格自己的后期合到屏幕。切换时 A、B 各一张 ──
// 两套缓冲按需建：一般风格用 RGBA8；要高动态范围的风格（S.hdr，深空）用 RGBA16F，解析后的纹理带 mip，后期从粗的几层取光晕
const SAMPLES = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);
const HDR_OK = !!gl.getExtension('EXT_color_buffer_float');
const TG = {};
function makeTargets() {             // 尺寸变了：全部作废，下次用到再建
  for (const k of Object.keys(TG)) {
    const t = TG[k];
    gl.deleteFramebuffer(t.ms); gl.deleteRenderbuffer(t.color); gl.deleteRenderbuffer(t.depth);
    t.tex.forEach(x => gl.deleteTexture(x)); t.fbo.forEach(x => gl.deleteFramebuffer(x));
    delete TG[k];
  }
}
function targets(S) {
  const key = S.hdr && HDR_OK ? 'hdr' : 'ldr';
  if (TG[key]) return TG[key];
  const w = cv.width, h = cv.height, hdr = key === 'hdr', IF = hdr ? gl.RGBA16F : gl.RGBA8;
  const levels = hdr ? Math.min(8, Math.floor(Math.log2(Math.max(w, h))) + 1) : 1;
  const ns = hdr ? Math.min(SAMPLES, Math.max(0, ...(gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) || [0]))) : SAMPLES;
  const t = { hdr, levels, tex: [], fbo: [] };
  t.ms = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, t.ms);
  t.color = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, t.color);
  gl.renderbufferStorageMultisample(gl.RENDERBUFFER, ns, IF, w, h);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, t.color);
  t.depth = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, t.depth);
  gl.renderbufferStorageMultisample(gl.RENDERBUFFER, ns, gl.DEPTH_COMPONENT24, w, h);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, t.depth);
  for (let i = 0; i < 2; i++) {
    const x = t.tex[i] = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x);
    gl.texStorage2D(gl.TEXTURE_2D, levels, IF, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    t.fbo[i] = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo[i]);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x, 0);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return TG[key] = t;
}

// ───────────────────────── 布局和镜头 ─────────────────────────
const hud = document.getElementById('hud'), hx = hud.getContext('2d');
let W = 0, H = 0, DPR = 1, mobile = false, layout = { cx: 0, cy: 0, r: 0 };
const FOV = 26 * D2R;
// 桌面：球连同外圈（最大 1.26 倍半径）和圈外的站名，上下都要让开刊头之外的说明行（底部 96px）；
// 手机按实际可见区域居中，短屏会折叠下方的机器榜。
let mastBottom = 0, sideTop = 0;
function relayout() {
  if (mobile) {
    mastBottom = document.querySelector('.mast')?.getBoundingClientRect().bottom || 150;
    sideTop = document.querySelector('.side').getBoundingClientRect().top;
    const top = mastBottom + 6, bottom = sideTop;
    const r = Math.max(64, Math.min(W * 0.39, (W / 2 - 26) / 1.26, (bottom - top) / 2.16 - 6));
    layout = { cx: W / 2, cy: (top + bottom) / 2, r };
  } else {
    // 左栏（刊头 + 服务器，到 360px）和右栏（站、人，宽 300 + 边距）中间是地球：
    // 上沿让出顶中排印导航，下沿让出单一底部时间轴 .deck，重心微调使上下净空对称
    const L = 360, Rt = W - 356, half = (Rt - L) / 2;
    const r = Math.max(120, Math.min(H * 0.365, half - 24, (H - 210) / 2));
    layout = { cx: L + half, cy: (H - 36) / 2, r };
    placeRig();
  }
}
// 右侧贴边 Inspector 打开时（桌面）地球的去处：左栏右沿和 Inspector 左沿的正中，上让出顶中排印导航，下到单一时间轴 .deck 上沿；
let curCx = 0, curCy = 0, curR = 0, layoutSnap = true, zoomCap = 3.2;     // 当前生效的圆心、半径、推近上限，朝目标平滑过去；resize 或首帧直接对齐
const layoutTarget = () => layout;
function resize() {
  DPR = Math.min(devicePixelRatio || 1, Number(document.documentElement.dataset.globeDpr) || 2);
  W = cv.clientWidth || innerWidth; H = cv.clientHeight || innerHeight; mobile = W < 760;
  document.documentElement.classList.toggle('rig-compact', !mobile && H < 860);   // 矮屏：左栏服务器的曲线和行距收一点
  for (const c of [cv, hud]) { c.width = Math.round(W * DPR); c.height = Math.round(H * DPR); }
  relayout();
  layoutSnap = true;                       // 窗口尺寸变了：地球直接到位，不从旧位置滑过来
  makeTargets();
  drawHist();
}
addEventListener('resize', resize);
// Windows 125%/150% DPI 缩放及跨屏切换分辨率防黑边：同时监听画布实际尺寸与设备像素比变化
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => {
    const nw = cv.clientWidth || innerWidth, nh = cv.clientHeight || innerHeight;
    if (nw !== W || nh !== H) resize();
  }).observe(cv);
}
{
  let dprMQ = null;
  const onDprChange = () => { resize(); watchDpr(); };
  const watchDpr = () => {
    if (dprMQ) dprMQ.removeEventListener('change', onDprChange);
    dprMQ = matchMedia(`(resolution: ${devicePixelRatio || 1}dppx)`);
    dprMQ.addEventListener('change', onDprChange);
  };
  watchDpr();
}

const cam = { lat: 24, lon: 112, zoom: 1 };
let ctrlCamActive = false, ctrlZoom = 1;   // 控制中心打开时的原生 3D 镜头微距呼吸缩放（星空始终满屏零黑边）
let dragging = false, userUntil = 0, pick = null, returnUntil = 0;     // pick：点中的城市或上海（下钻）
const userActive = () => dragging || clockNow < userUntil;
const INTRO_MS = REDUCED || Q.has('nointro') ? 0 : 4200;
let introMs = INTRO_MS, introFrom = 0.10;   // 开场推近的时长、起始大小；登录对了重来一遍，从一个光点那么小开始（openUp）
let introT0 = null, VP, V, CAM, rpx = 1, camDist = 3, lift = 0, nav = null;
// 天空（星、银河、月）用固定的视角画，不跟着拖动和镜头漂移转：转的是地球，背景不动。取景常数在 sky.js（固定对着银心，不按恒星时转）。
// 天空的视场比地球镜头宽（64° 对 26°）：银河是一道光带而不是一团，同屏的星也多
const SKY_B = skyBasis(), SKY_FOV = SKY.fov * D2R;
let SKY_V, SKY_VP, SKY_PR;
function autoTarget() {
  const s = clockNow / 1000;
  const la = SERVER.lat - 7.23, lo = SERVER.lon - 13.47;      // 镜头在服务器西南一点来回摆（服务器在上海时是北纬 24°、东经 108° 一带）
  return ll2v(REDUCED ? la + 2 : la + 8 * Math.sin(s * 0.029), REDUCED ? lo + 4 : lo + 34 * Math.sin(s * 0.021));
}
function camera(dt) {
  const T = layout;
  const capT = 3.2;
  let zoomT = 1, target = null, k = 1 - Math.exp(-dt * 0.9);
  if (pick) {                                        // 下钻：飞到这座城市（或上海）正上方，推近
    target = pick.v; zoomT = pick.home ? (mobile ? 2.3 : 1) : (mobile ? 1.45 : 1.25);   // 桌面推近有限度：地球不滑到两栏文字底下（字底下不垫底色）
    k = 1 - Math.exp(-dt * 1.8);
  } else if (!userActive()) {
    target = autoTarget();
    if (directorFocus) {
      const age = (clockNow - directorFocus.t0) / 1000, w = age < 2 ? age / 2 : Math.max(0, 1 - (age - 4.2) / 3);
      const mid = slerp(HOME, directorFocus.v, directorFocus.far > 1.6 ? 0.62 : 0.5);
      target = norm(slerp(target, mid, 0.7 * ease(Math.min(1, w))));
      zoomT = 1 + 0.16 * ease(Math.min(1, w)) * (directorFocus.far > 1.6 ? 0.4 : 1);
      if (age > 7.2) directorFocus = null;
    }
    if (clockNow - userUntil < 4000) k = 1 - Math.exp(-dt * 0.45);
    if (clockNow < returnUntil) k = 1 - Math.exp(-dt * 1.3);          // 刚从下钻回来：快一点回到全景
  } else zoomT = cam.zoom;
  if (target) {
    const [tl, to] = v2ll(target);
    cam.lat += (tl - cam.lat) * k;
    cam.lon += ((((to - cam.lon) % 360) + 540) % 360 - 180) * k;
  }
  if (!userActive() || pick) cam.zoom += (zoomT - cam.zoom) * (1 - Math.exp(-dt * (pick || clockNow < returnUntil ? 1.8 : 0.8)));
  // 圆心、半径朝目标平滑过去：开合工作空间时地球一边挪一边缩；推近上限跟着一起变（用户自己缩放时不设限，松手后再收回）
  const kL = REDUCED || layoutSnap ? 1 : 1 - Math.exp(-dt * 5.2);
  curCx += (T.cx - curCx) * kL; curCy += (T.cy - curCy) * kL; curR += (T.r - curR) * kL;
  if (userActive() && !pick) zoomCap = Math.max(capT, cam.zoom); else zoomCap += (capT - zoomCap) * kL;
  layoutSnap = false;
  let zoom = cam.zoom, lat = cam.lat, lon = cam.lon;
  if (introT0 != null && clockNow - introT0 < introMs) {          // 开场：从深空推近，同时转过来
    const u = (clockNow - introT0) / introMs, e3 = 1 - Math.pow(1 - u, 3);
    zoom = Math.exp(Math.log(introFrom) * (1 - e3) + Math.log(cam.zoom) * e3);
    lat = cam.lat - 22 * (1 - e3); lon = cam.lon + 64 * (1 - e3);
  }
  zoom = Math.min(zoom, zoomCap);
  const ctrlZoomT = REDUCED ? 1 : (ctrlCamActive ? 0.96 : 1);
  if (REDUCED) ctrlZoom = 1;
  else ctrlZoom += (ctrlZoomT - ctrlZoom) * (1 - Math.exp(-dt * (ctrlCamActive ? 6.2 : 8.4)));
  rpx = curR * zoom * ctrlZoom;
  const tanA = rpx / (H / 2) * Math.tan(FOV / 2), dist = 1 / Math.sin(Math.atan(tanA));
  camDist = dist;
  CAM = scale(ll2v(lat, lon), dist);
  const P = perspective(FOV, W / H, 0.05, 400);
  P[8] -= curCx / W * 2 - 1; P[9] -= 1 - curCy / H * 2;
  const sky9 = P[9]; lift += ((mobile ? 0 : +document.documentElement.dataset.globeLift || 0) - lift) * (REDUCED ? 1 : 1 - Math.exp(-dt * 2)); P[9] -= lift * 2;   // 沉浸时地球抬高一点（占屏高的比例，terra-studio.js 写），天空不动
  V = lookAt(CAM, [0, 0, 0], [0, 1, 0]);
  VP = mul(P, V);
  const PS = perspective(SKY_FOV, W / H, 0.05, 400);
  PS[8] = P[8]; PS[9] = sky9;
  SKY_V = lookAt(scale(SKY_B.Z, dist), [0, 0, 0], SKY_B.Y);
  SKY_VP = mul(PS, SKY_V);
  SKY_PR = [PS[0], PS[5], PS[8], PS[9]];
}
function project(p) {
  const x = VP[0] * p[0] + VP[4] * p[1] + VP[8] * p[2] + VP[12], y = VP[1] * p[0] + VP[5] * p[1] + VP[9] * p[2] + VP[13];
  const w = VP[3] * p[0] + VP[7] * p[1] + VP[11] * p[2] + VP[15];
  return [(x / w * 0.5 + 0.5) * W, (1 - (y / w * 0.5 + 0.5)) * H];
}
const facing = v => dot(v, CAM) - 1;       // > 0：在看得见的这半球
const introDone = () => introT0 != null && clockNow - introT0 >= introMs;

// ───────────────────────── 交互：拖、缩放、点 ─────────────────────────
const ptrs = new Map(); let pinch0 = 0, zoom0 = 1, moved = 0;
function hitTest(x, y, includeArc = false) {
  if (!VP) return null;
  const [hx0, hy0] = project(HOME);
  if (facing(HOME) > 0.02 && Math.hypot(x - hx0, y - hy0) < Math.max(16, rpx * Math.sin(SHIELD))) return null;   // 上海不能点（服务器的事在左栏；手机从 IP 那行升起服务器单子）
  let best = null, bd = mobile ? 22 : 15;
  for (const c of cities.values()) {
    if (c.home || facing(c.v) < 0.04) continue;
    const [px, py] = project(c.v), d = Math.hypot(x - px, y - py);
    const w = d - Math.min(6, Math.log2(1 + c.human * 4 + c.bot));      // 来得多的城市更好点中
    if (w < bd) { bd = w; best = c; }
  }
  if (best) return { home: false, v: best.v, c: best };
  if (!includeArc || locked || !arcs.length) return null;
  const lift = SD().lift?.arc || 0;
  const arc = hitArc(arcs, x, y, mobile ? 12 : 7, (a,t) => {
    const v = arcPoint(a, t, lift);
    return occluded(v) ? null : project(v);
  });
  return arc ? {home:false, v:arc.c.v, c:arc.c, sample:arc.sample} : null;
}
cv.addEventListener('pointerdown', e => {
  cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); moved = 0;
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); zoom0 = cam.zoom; }
});
cv.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId)) { hoverAt(e.clientX, e.clientY); return; }
  const [px, py] = ptrs.get(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  moved += Math.abs(e.clientX - px) + Math.abs(e.clientY - py);
  if (moved < 5) return;
  if (!dragging) { dragging = true; cv.classList.add('drag'); }
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; cam.zoom = Math.max(0.7, Math.min(3.2, zoom0 * Math.hypot(a[0] - b[0], a[1] - b[1]) / (pinch0 || 1))); return; }
  const k = 57.3 / rpx * 0.85;
  cam.lon -= (e.clientX - px) * k; cam.lat = Math.max(-70, Math.min(75, cam.lat + (e.clientY - py) * k));
});
const up = e => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (!ptrs.size) {
    if (e.type === 'pointerup' && !dragging && moved < 5 && introDone()) {
      const h = hitTest(e.clientX, e.clientY, true);
      if (h) choose(h); else if (pick) choose(null);
    }
    if (dragging) { pick = null; hideCard(); showPin(); userUntil = clockNow + 4500; }
    dragging = false; cv.classList.remove('drag');
  }
};
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('wheel', e => { if (e.target !== cv) return; e.preventDefault(); cam.zoom = Math.max(0.7, Math.min(3.2, cam.zoom * Math.exp(-e.deltaY * 0.0013))); userUntil = clockNow + 4500; }, { passive: false });
// 侧栏和面板里的滚轮只滚它们自己：冒泡到这里就停（被动监听、不拦默认滚动，滚动仍由浏览器合成器做），地球的缩放只认画布本身
for (const s of ['#rig', '.side', '#ctrl-pop', '#cal', '#card']) document.querySelector(s)?.addEventListener('wheel', e => e.stopPropagation(), { passive: true });
let hover = null, lastHover = 0;
function hoverAt(x, y) {
  const n = performance.now(); if (n - lastHover < 50) return; lastHover = n;
  hover = introDone() ? hitTest(x, y) : null;
  cv.style.cursor = hover ? 'pointer' : '';
}
addEventListener('keydown', e => {
  if (e.target.closest?.('dialog') || document.documentElement.classList.contains('ctrl-tide')) return;
  if (e.code === 'Escape' && (pick || pinned)) choose(null);
});
function choose(h) {
  if (locked && h) return;                 // 锁着：没有数据可看，点地球不下钻
  if (!h || h.home) forgetPin();
  if (document.activeElement === otherCity) otherCity.blur();
  pinBox.hidden = true;
  pick = h && { ...h, at: clockNow }; directorFocus = null;
  if (!h) { hideCard(); userUntil = 0; returnUntil = clockNow + 3500; return; }
  showCard();
}

// ───────────────────────── 风格：当前、切换 ─────────────────────────
// SA 是正在显示的风格；切换时 SB 是要换成的，TR_MS 内从上海那里漾开盖过去（减少动态效果时整屏淡入淡出）
for (const S of STYLES) if (S.cssText) document.head.insertAdjacentHTML('beforeend', `<style data-for="${S.id}">${S.cssText}</style>`);
const TR_MS = REDUCED ? 320 : 1600;
const store = { get() { try { return localStorage.getItem('tc-globe-style'); } catch { return null; } }, set(v) { try { localStorage.setItem('tc-globe-style', v); } catch {} } };
let SA = styleById([Q.get('style'), store.get()].find(id => STYLES.some(S => S.id === id))), SB = null, trT0 = 0;
const wantS = SA;                          // 锁着时一律画深空（登录页是星空）；登录后要是平时用的是别的画法，地球飞进来时再换过去
if (locked) SA = styleById('deep');
const SD = () => SB || SA;                  // 文字层跟着“要换成的”走
progs(SA);
const swEl = document.getElementById('styles');
const GROUPS = [['night', '夜'], ['day', '昼']];
swEl.innerHTML = GROUPS.map(([g, zh]) => `<div class="grp" data-g="${g}" aria-label="${zh}">${STYLES.filter(S => S.group === g).map(S =>
  `<button type="button" data-id="${S.id}" title="${S.zh} · ${S.en}（按 ${S.key}）" aria-pressed="false"><i style="--a:${S.swatch[0]};--b:${S.swatch[1]};--c:${S.swatch[2]}"></i><span>${S.zh}</span><kbd>${S.key}</kbd></button>`).join('')}</div>`).join('');
const swBtns = [...swEl.querySelectorAll('button')];
swEl.onclick = e => { const b = e.target.closest('button'); if (b) setStyle(b.dataset.id); };
addEventListener('keydown', e => { if (e.target.closest?.('dialog')) return;
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.target.closest?.('input,textarea,.lock')) return;
  const S = STYLES.find(s => s.key === e.key); if (S) setStyle(S.id);
});
let domSwap = 0;
function applyDom(S, animate) {
  const go = () => {
    document.documentElement.dataset.style = S.id;
    setFavicon({ style: S.id });
    document.querySelector('meta[name=color-scheme]').content = S.light ? 'light' : 'dark';
    { const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), m = /^#([0-9a-f]{6})$/i.exec(bg);   // HUD 文字底衬用当前画法的底色
      if (m) { const v = parseInt(m[1], 16); S._plate = `rgba(${v >> 16},${(v >> 8) & 255},${v & 255},${S.light ? 0.9 : 0.9})`; } }
    legendEl.innerHTML = S.legend || '';
    refreshText(); drawHist(); refreshLists(); restylePanels();
    for (const li of flowEl.children) tintFlowDot(li.querySelector('i'), JSON.parse(li.dataset.m), S);
    if (pick && !pick.home) renderCityCard();
    const metaEl = document.getElementById('hostmeta');
  if (metaEl) {
    const cores = Array.isArray(state?.server?.core_pct) ? state.server.core_pct.length : 0;
    metaEl.textContent = cores ? `${PLACE.city} · ${cores} 核` : PLACE.city;
  }
  updRig();
  };
  clearTimeout(domSwap);
  for (const b of swBtns) { const on = b.dataset.id === S.id; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
  if (!animate) { go(); return; }
  document.body.classList.add('swap');
  domSwap = setTimeout(() => { go(); document.body.classList.remove('swap'); }, REDUCED ? TR_MS * 0.5 : TR_MS * 0.62);   // 新风格铺过大半屏再换文字
}
function setStyle(id) {
  const S = styleById(id);
  if (S === SD()) return;
  if (SB) { SA = SB; SB = null; }
  progs(S);
  if (S === SA) { applyDom(S, false); return; }
  SB = S; trT0 = clockNow;
  applyDom(S, true);
  store.set(S.id);
  const u = new URL(location.href); u.searchParams.set('style', S.id); history.replaceState(null, '', u);
}

// ───────────────────────── 回放与实时 ─────────────────────────
// 时间轴永远是一整天（北京时间 00:00–24:00）。今天默认“此刻”：simT = 现在 − LAG，新来的访问按自己的时刻晚 LAG 秒放出来，
// 不会每两秒涌进来一坨；“现在”往右是空着的未来，过了午夜自然换成新的一天。
// 别的日子（日历里点）从 00:00 回放那天的日志，倍速、暂停、拖动照旧；在今天往回拖或点倍速是“回放今天”，追上现在就接回实时。
const LAG = 6;                             // 比“写日志 + 轮询”的延迟（最多三四秒）长一点
const feed = B.feed;
let skew = B.now ? B.now - Date.now() / 1000 : 0;          // 服务器时钟 − 本机时钟（实时接口每次都带 now，跟着校）
const nowS = () => Date.now() / 1000 + skew;
let simT = 0, cursor = 0, speed = 600, playing = true, live = false, viewKey = null, loadingKey = null, liveOk = true;
// 今天：实时轮询一直在跑（看别的日子时也跑），事件攒在 today.events；next 里是已经属于明天、等过了午夜再用的
const today = { key: dayKey(B.now || Date.now() / 1000), events: prepare(B.day.events || []), next: [], sum: null, ppl: null };
const seeDays = d => { for (const v of Object.values(d || {})) seeSites(Object.keys(v.sites || {})); return d || {}; };   // 历史里出现过的站记进名册
let daysSum = seeDays(B.days);             // /api/traffic/days 的 days（日历用）
const histCache = new Map();               // 最近看过的几天的事件
const isToday = () => viewKey === today.key;
const liveEdge = () => Math.min(T1, nowS() - LAG);
const lightT = () => live ? nowS() : simT;
const DAYW = () => isToday() ? '今天' : '当天';
const upper = (a, t) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m].tp <= t) lo = m + 1; else hi = m; } return lo; };
const mdOf = k => `${+k.slice(5, 7)}月${+k.slice(8, 10)}日`;

// 今天的汇总（日历今天那一格、状态层的“今日请求”）：按 traffic.py 的口径自己数，不等十分钟一次的 days.json
function addSum(s, ppl, e) {
  if (!(e.site in s.sites)) seeSites([e.site]);
  countEvent(s, ppl, e, isBot(e), PLACE.tzOff);
}
function sumToday() {
  today.sum = emptyDay(); today.ppl = new Set();
  for (const e of today.events) addSum(today.sum, today.ppl, e);
}

// 换天：直方图、城市的一天、宕机条全部按这一天重建，再 seek 到 at
// CPU / 内存历史（采集器 30 秒一点）：取正在看的那一天；看今天时每分钟补一次
const METRICS = { key: null, pts: [] };
async function loadMetrics(key) {
  try {
    const r = await feed.metrics(key);
    if (key === viewKey && Array.isArray(r?.points)) { METRICS.key = key; METRICS.pts = r.points; panelsDirty = true; }
  } catch {}
}
setInterval(() => { if (!document.hidden && viewKey === today.key) loadMetrics(viewKey); }, 60000);
function setDay(key, events, at) {
  if (key !== viewKey && (pinned || pick?.c)) choose(null);
  if (key !== viewKey && routeSite !== null) focusRoutes(null);
  if (key !== METRICS.key) { METRICS.key = null; METRICS.pts = []; loadMetrics(key); }
  viewKey = key; T0 = dayStart(key); T1 = T0 + 86400; EV = events;
  binH.fill(0); binB.fill(0); bin5.fill(0); binMax = 1; CITY_DAY.clear(); daySites = {}; day5 = 0;
  for (const e of EV) { binAdd(e); cityDayAdd(e); }
  for (let i = 0; i < NB; i++) binNight[i] = dot(sunDir((T0 + (i + .5) * BIN) * 1000), HOME);
  dayMarks();
  seek(at);
  panelsDirty = true; syncUi();
}
function seek(t) {
  resetState();
  simT = Math.max(T0, Math.min(isToday() ? liveEdge() : T1, t));
  cursor = 0;
  while (cursor < EV.length && EV[cursor].tp <= simT) ingest(EV[cursor++], true);
  for (const c of cities.values()) c.last = -1e9;
  for (const o of orgStats.values()) o.last = -1e9;
  refreshLists();
  refreshDownAt(); prefillFlow(); refreshQuiet();
  if (pinned && !cities.has(pinned.key)) forgetPin();
  if (pick?.c) {
    const c = cities.get(pick.c.key);
    if (c) { pick = { ...pick, c, sample:null }; renderCityCard(); }
    else choose(null);
  } else if (pinned) showPin();
}
// 每一帧推进（frame 里调）
function advance(dt) {
  if (nowS() - LAG >= dayStart(today.key) + 86400) rollToday();
  if (!playing || scrubbing) return;
  if (live) {
    const t = nowS() - LAG;
    if (t - simT > 20) {                   // 标签页藏了一阵、或者卡住了：前面那段静静补上，只放最后几秒
      while (cursor < EV.length && EV[cursor].tp <= t - 3) ingest(EV[cursor++], true);
      refreshLists();
    }
    simT = Math.max(simT, Math.min(T1, t));
  } else {
    simT += dt * speed;
    if (isToday() && simT >= liveEdge()) { simT = liveEdge(); setLive(true); }   // 回放今天追上了现在：接回实时
    else if (simT >= T1) { simT = T1; setPlaying(false); }                      // 这一天放完了
  }
  while (cursor < EV.length && EV[cursor].tp <= simT) ingest(EV[cursor++]);
}
// 过了午夜：今天变成昨天；正在看实时就跟着换到新的一天，正在回放的那天照放
function rollToday() {
  const key = dayKey(nowS() - LAG);
  if (key <= today.key) return;
  const follow = isToday() && live;
  daysSum = { ...daysSum, [today.key]: { ...(daysSum[today.key] || { down: [] }), ...today.sum } };
  today.key = key; today.events = prepare(today.next.filter(e => dayKey(e.t) === key)); today.next = [];
  sumToday();
  if (follow) setDay(key, today.events, nowS() - LAG);
  panelsDirty = true; syncUi();
}
// 实时接口来的新事件
function onLive(evs, now) {
  if (now) skew = now - Date.now() / 1000;
  if (!liveOk) { liveOk = true; syncUi(); }
  if (!evs.length) return;
  const t0 = dayStart(today.key), t1 = t0 + 86400, fresh = [];
  for (const e of evs) {
    e.tp = playTime(e);
    if (e.t >= t1) today.next.push(e); else if (e.t >= t0) fresh.push(e);   // 更早的（跨午夜的零星几行）在昨天的文件里，不管
  }
  if (!fresh.length) return;
  for (const e of fresh) addSum(today.sum, today.ppl, e);
  if (isToday()) {                         // EV 就是 today.events：已经放过去的静静记上，没到的排进队里
    for (const e of fresh) { if (e.tp <= simT) ingest(e, true); binAdd(e); cityDayAdd(e); EV.push(e); }
    EV.sort(byTp); cursor = upper(EV, simT);
  } else { for (const e of fresh) today.events.push(e); today.events.sort(byTp); }
  panelsDirty = true;
}
// 日历里点了某一天
let dayReqSeq = 0;
async function pickDay(key, offset = null) {     // offset：从这天 00:00 往后多少秒开始放（默认从头）
  if (!key) return;
  if (key === today.key) { setLive(true); return; }
  const seq = ++dayReqSeq;
  loadingKey = key; syncUi();
  try {
    let evs = histCache.get(key);
    if (!evs) {
      const d = await feed.day(key);
      evs = prepare((d && d.events) || []);
      histCache.set(key, evs); if (histCache.size > 4) histCache.delete(histCache.keys().next().value);
    }
    if (seq !== dayReqSeq || loadingKey !== key) return;
    loadingKey = null; live = false;
    const t0 = performance.now();
    setDay(key, evs, dayStart(key) + (offset || 0));
    lastDayMs = performance.now() - t0;
    setPlaying(true);
  } catch {
    if (seq === dayReqSeq && loadingKey === key) { loadingKey = null; noteFlash = { text: `${mdOf(key)}的数据加载失败，请稍后重试`, until: performance.now() + 5000 }; }
  }
  syncUi();
}
let lastDayMs = 0, noteFlash = null;
const playBtn = document.getElementById('play');
function setPlaying(p) {
  playing = p; if (!p) live = false;
  playBtn.classList.toggle('paused', !p); playBtn.setAttribute('aria-label', p ? '暂停' : '播放');
  syncUi();
}
function togglePlay() {
  if (!playing && !isToday() && simT >= T1 - 1) seek(T0);   // 放完了再按：从头来
  setPlaying(!playing);
}
playBtn.onclick = togglePlay;
addEventListener('keydown', e => { if (e.target.closest?.('dialog')) return; if (e.code === 'Space' && !e.target.closest('button,a,input,select')) { e.preventDefault(); togglePlay(); } });
function setLive(on) {
  if (on) { ++dayReqSeq; loadingKey = null; }
  if (on && !isToday()) { live = true; setDay(today.key, today.events, nowS() - LAG); }
  else live = on;
  if (on) { playing = true; playBtn.classList.remove('paused'); playBtn.setAttribute('aria-label', '暂停'); }
  syncUi();
  nav?.notifyTimeChange();
}
function setSpeed(s) {
  speed = s;
  if (live) { live = false; seek(T0); }    // 此刻没法快进：点倍速 = 从今天 00:00 回放
  if (!playing) setPlaying(true);
  syncUi();
}
const spdEl = document.getElementById('spd');
spdEl.onclick = e => { const v = e.target.closest('button')?.dataset.s; if (v === 'live') setLive(true); else if (v === 'replay') setSpeed(speed); else if (+v) setSpeed(+v); };

// ───────────────────────── 时间轴（带流量直方图）─────────────────────────
// 十分钟一格，暖色人、冷色机器；柱顶的红色是这一格里的 5xx（占多少画多高）。
// 宕机单独画在轴下面的细带上（一个站一道，起止各一道短竖线）：一个站停了一整天时细带横贯全天，柱顶的红照样能指出哪一段出过 5xx。
// 今天“现在”往右是虚线（还没到）
const histEl = document.getElementById('hist'), hc = histEl.getContext('2d');
const BIN = 600, NB = 144, binH = new Float32Array(NB), binB = new Float32Array(NB), bin5 = new Float32Array(NB), binNight = new Float32Array(NB);
let binMax = 1, downBars = [], daySites = {}, day5 = 0;
function binAdd(e) {
  const i = Math.max(0, Math.min(NB - 1, Math.floor((e.t - T0) / BIN)));
  kindOf(e) === 'human' ? binH[i]++ : binB[i]++;
  if (e.st >= 500) { bin5[i]++; day5++; }
  if (binH[i] + binB[i] > binMax) binMax = binH[i] + binB[i];
  if (!daySites[e.site]) seeSites([e.site]);
  const d = daySites[e.site] || (daySites[e.site] = { req: 0, s5: 0, ppl: new Set(), h: new Array(24).fill(0) });   // 状态层用：这一天各站的请求、5xx、真人、每小时的请求数
  d.req++; if (e.st >= 500) d.s5++; if (!isBot(e)) d.ppl.add(e.v);
  d.h[Math.max(0, Math.min(23, Math.floor((e.t - T0) / 3600)))]++;
}
// 这一天里有站停着的时段：宕机记录（跨天的也算）+ 此刻还停着、记录里还没有的（从它停下的时刻算起，哪一天都算）
function dayMarks() {
  downBars = [];
  for (const d of Object.values(daysSum)) for (const x of d.down || []) {
    const a = Math.max(T0, x.from), b = Math.min(T1, x.to ?? nowS());
    if (b > a && !downBars.some(y => y.site === x.site && y.a === a)) downBars.push({ site: x.site, a, b, open: x.to == null });
  }
  for (const id of DOWN) {
    const since = siteState[id]?.down_since;
    if (!since || downBars.some(x => x.site === id && x.open)) continue;
    const a = Math.max(T0, since), b = Math.min(T1, nowS());
    if (b > a) downBars.push({ site: id, a, b, open: true });
  }
  refreshDownAt();
}
// 回放时刻停着的站；变了就重建外圈刻度
function refreshDownAt() {
  const t = simT, next = new Set(downBars.filter(d => t >= d.a && t < d.b + (d.open ? 60 : 0)).map(d => d.site));
  const same = next.size === DOWN_AT.size && [...next].every(x => DOWN_AT.has(x));
  DOWN_AT = next;
}
const downShown = () => live ? DOWN : DOWN_AT;
// 离 t 最近的一点（隔得超过 2 分钟就算没有）：指着时间轴的提示里写那一刻的 CPU / 内存
function metricAt(t) {
  const a = METRICS.pts; if (!a.length || METRICS.key !== viewKey) return null;
  let lo = 0, hi = a.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m][0] < t) lo = m + 1; else hi = m; }
  const p = lo > 0 && Math.abs(a[lo - 1][0] - t) < Math.abs(a[lo][0] - t) ? a[lo - 1] : a[lo];
  return Math.abs(p[0] - t) <= 120 ? p : null;
}
const tipEl = document.getElementById('tip');
let hoverT = null;
function drawHist() {
  const r = histEl.getBoundingClientRect(); if (!r.width || !T0) return;
  const w = r.width, h = r.height, dpr = DPR, S = SD(), P = S.hist, pa = P.pastA || [0.95, 0.42], fa = P.futA || [0.25, 0.13];
  if (histEl.width !== Math.round(w * dpr) || histEl.height !== Math.round(h * dpr)) { histEl.width = Math.round(w * dpr); histEl.height = Math.round(h * dpr); }
  hc.setTransform(dpr, 0, 0, dpr, 0, 0); hc.clearRect(0, 0, w, h);
  const base = h - 19, top = 4, bw = w / NB, X = t => (t - T0) / 86400 * w, xNow = X(simT);
  const xEdge = isToday() ? X(nowS() - LAG) : w, bad = S.hud.st.down;
  for (let i = 0; i < NB; i++) {                       // 上海的夜：底下压一层更深的条
    const n = 1 - Math.min(1, Math.max(0, (binNight[i] + 0.1) / 0.2));
    if (n > 0) { hc.fillStyle = rgbaA(P.night, (P.nightA || 0.05) * n * (i * bw > xEdge ? 0.5 : 1)); hc.fillRect(i * bw, top, bw + .5, base - top); }
  }
  for (let i = 0; i < NB; i++) {
    const past = (i + 1) * bw <= xNow + 0.5, total = binH[i] + binB[i]; if (!total) continue;
    const ht = Math.sqrt(total / binMax) * (base - top - 2), hh = binH[i] ? Math.max(1.5, ht * binH[i] / total) : 0;
    hc.fillStyle = rgbaA(P.bot, past ? pa[1] : fa[1]); hc.fillRect(i * bw + .5, base - ht, Math.max(1, bw - 1), ht - hh);
    if (hh) { hc.fillStyle = rgbaA(P.human, past ? pa[0] : fa[0]); hc.fillRect(i * bw + .5, base - hh, Math.max(1, bw - 1), hh); }
    if (bin5[i]) {                                     // 5xx：压在柱顶，占多少画多高，至少 2 像素
      const h5 = Math.max(2, ht * bin5[i] / total);
      hc.fillStyle = rgbaA(bad, past ? 0.95 : 0.4); hc.fillRect(i * bw + .5, base - ht, Math.max(1, bw - 1), Math.min(ht, h5));
      hc.beginPath(); hc.arc(i * bw + bw / 2, Math.max(top, base - ht - 3.5), 1.3, 0, 6.283); hc.fill();   // 柱顶上再点一个点：有的画法“人”的柱子本身就是红的，靠点分得开
    }
  }
  hc.fillStyle = P.axis; hc.fillRect(0, base, Math.min(w, xEdge), 1);
  if (xEdge < w) {                                     // 还没到的未来：虚线
    for (let x = xEdge + 3; x < w; x += 6) hc.fillRect(x, base, 2.5, 1);
  }
  // 宕机：轴下一个站一道细带（最多三道），起止各一道短竖线；还没恢复的右端不封口
  const lanes = [...new Set(downBars.map(d => d.site))].slice(0, 3);
  for (const d of downBars) {
    const k = lanes.indexOf(d.site); if (k < 0) continue;
    const y = base + 3 + k * 3, x0 = X(d.a), x1 = X(d.b);
    hc.fillStyle = rgbaA(bad, 0.55); hc.fillRect(x0, y, Math.max(2, x1 - x0), 1.6);
    hc.fillStyle = rgbaA(bad, 0.95);
    if (d.a > T0 + 1) hc.fillRect(x0, y - 2, 1.2, 5.6);
    if (!d.open && d.b < T1 - 1) hc.fillRect(x1 - 1.2, y - 2, 1.2, 5.6);
  }
  hc.font = `10px ${S.hud.mono}`; hc.textBaseline = 'alphabetic';
  for (let k = 0, step = w < 280 ? 12 : w < 560 ? 6 : 3; k <= 24; k += step) {
    const x = k / 24 * w;
    hc.fillStyle = P.tick; hc.fillRect(Math.min(w - 1, x), base, 1, 3);
    hc.fillStyle = P.label; hc.textAlign = k === 0 ? 'left' : k === 24 ? 'right' : 'center';
    hc.fillText(String(k).padStart(2, '0') + ':00', k === 0 ? 0 : x, h - 1);
  }
  if (isToday() && !live && xEdge - xNow > 24) {       // 回放今天时，标出“现在”在哪
    hc.fillStyle = P.label; hc.fillRect(Math.round(xEdge) - .5, top + 2, 1, base - top - 2);
  }
  if (hoverT != null) {                                // 鼠标指着的时刻：一道虚线
    const xh = X(hoverT); hc.fillStyle = P.label;
    for (let y = top - 3; y < base + 3; y += 4) hc.fillRect(Math.round(xh) - .5, y, 1, 2);
  }
  hc.fillStyle = P.cursor; hc.fillRect(Math.round(xNow) - .5, top - 3, 1.5, base - (top - 3) + 3);
  hc.beginPath(); hc.arc(xNow, top - 3, 2.5, 0, 6.283); hc.fill();
}
// 指着时间轴：小提示写那个时刻、那十分钟的人和机器、CPU；此刻模式下提示“点击从此处回放”
function histHover(e) {
  const r = histEl.getBoundingClientRect(), f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), t = T0 + f * 86400;
  const edge = isToday() ? nowS() - LAG : T1;
  if (t > edge) { histLeave(); return; }
  hoverT = t;
  const i = Math.max(0, Math.min(NB - 1, Math.floor((t - T0) / BIN))), p = metricAt(t);
  tipEl.innerHTML = `<b>${hmOf(t)}</b> · 真人 ${n0(binH[i])} · 机器 ${n0(binB[i])}${binH[i] + binB[i] ? '<small>（这 10 分钟）</small>' : ''}${p ? ` · CPU ${p[1]}% · 内存 ${p[2]}%` : ''}${live ? '<em>点击从此处回放</em>' : ''}`;
  tipEl.style.left = Math.round(Math.max(70, Math.min(r.width - 70, f * r.width))) + 'px';
  tipEl.classList.add('on'); document.body.classList.add('tl-hover');
  drawHist();
}
function histLeave() { if (hoverT == null && !tipEl.classList.contains('on')) return; hoverT = null; tipEl.classList.remove('on'); document.body.classList.remove('tl-hover'); drawHist(); }
let scrubbing = false, lastScrub = 0;
function scrubTo(e) {
  const r = histEl.getBoundingClientRect(), t = T0 + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * 86400;
  if (isToday() && t >= nowS() - LAG - 60) { if (!live) setLive(true); }       // 拖到“现在”或更右：接回实时
  else { if (live) { live = false; syncUi(); } seek(t); nav?.notifyTimeChange(); }
  drawHist();
}
histEl.addEventListener('pointerdown', e => { histEl.setPointerCapture(e.pointerId); scrubbing = true; scrubTo(e); });
histEl.addEventListener('pointermove', e => {
  if (!scrubbing) { if (e.pointerType === 'mouse') histHover(e); return; }
  const n = performance.now(); if (n - lastScrub > 70) { lastScrub = n; scrubTo(e); }
});
histEl.addEventListener('pointerleave', histLeave);
// ← →：前后跳 10 分钟（按住 Shift 跳 1 小时）；在此刻按 ← 就从 10 分钟前开始回放，跳过“现在”就接回实时
addEventListener('keydown', e => { if (e.target.closest?.('dialog')) return;
  if ((e.code !== 'ArrowLeft' && e.code !== 'ArrowRight') || e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input,textarea,select')) return;
  e.preventDefault();
  const step = (e.shiftKey ? 3600 : 600) * (e.code === 'ArrowLeft' ? -1 : 1), t = Math.max(T0, (live ? nowS() - LAG : simT) + step);
  if (isToday() && t >= nowS() - LAG - 60) { if (!live) setLive(true); }
  else { if (live) { live = false; syncUi(); } seek(t); if (!playing) setPlaying(true); nav?.notifyTimeChange(); }
  drawHist();
});
histEl.addEventListener('pointerup', e => { if (scrubbing) { scrubbing = false; scrubTo(e); } });
histEl.addEventListener('pointercancel', () => { scrubbing = false; });

// ───────────────────────── 文字层 ─────────────────────────
const clockEl = document.getElementById('clock'), tallyEl = document.getElementById('tally'), legendEl = document.getElementById('legend');
const humansEl = document.getElementById('humans'), botsEl = document.getElementById('bots'), flowEl = document.getElementById('flow');
const cardEl = document.getElementById('card');
const cardPos = {left:0, top:0, height:300};
new ResizeObserver(() => { cardPos.height = cardEl.offsetHeight; }).observe(cardEl);
const fmtClock = new Intl.DateTimeFormat('zh-CN', { timeZone: PLACE.tz, month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
let lastText = 0, lastHist = 0, lastClock = '';
function refreshText() {
  const lt = lightT();
  const p = Object.fromEntries(fmtClock.formatToParts(new Date(lt * 1000)).map(x => [x.type, x.value]));
  // 大时钟：此刻是墨色的时刻；回放时前面加上那天的日期、换成冷色、底下一道虚线（像一段录像带），两种一眼分得开
  const ck = live ? `${p.hour}:${p.minute}:${p.second}` : `<span class="cd">${p.month}/${p.day}</span>${p.hour}:${p.minute}:${p.second}`;
  if (ck !== lastClock) { lastClock = ck; clockEl.innerHTML = ck; nav?.sync(); }
  const wt = `${p.month}月${p.day}日 ${p.weekday}`; if (whenT.textContent !== wt) whenT.textContent = wt;
  // 第二行：网站拦下（请求回了 4xx / 5xx，多是扫描器在试 /.env 之类）和 SSH 拦下（今天登录失败的连接数，只许密钥登录）。
  // SSH 的数采集器只给到此刻为止的总数，回放时不显示
  const sshF = live ? state?.net?.ssh_fail_today : null;
  const k = easeIO(unlockK()), c = v => n0(Math.round(v * k));   // 刚解锁：从 0 数上去
  const th = `<p><span class="h"><b>${c(tally.humans.size)}</b>位真人</span><span class="m"><b>${c(tally.bot)}</b>次机器</span></p>`
    + `<p><span class="x" title="HTTP 错误（4xx / 5xx）"><b>${c(tally.bad)}</b>次 HTTP 错误</span>`
    + (sshF != null ? `<span class="x" title="今天 SSH 登录失败的连接数。服务器只接受密钥登录，失败多来自扫描器尝试密码"><b>${c(sshF)}</b>次 SSH 登录失败</span>` : '') + '</p>';
  if (th !== lastTally) tallyEl.innerHTML = lastTally = th;
}
let lastTally = '';
const KIND_TAG = k => k.disguise >= Math.max(k.scan, k.crawler) ? '伪装' : k.scan >= k.crawler ? '扫描' : '爬虫';
let lastH = '', lastB = '';
function refreshLists() {
  const all = [...cities.values()];
  const hs = all.filter(c => c.human).sort((a, b) => b.human - a.human).slice(0, mobile ? 4 : 7);
  const hh = hs.map(c => `<li class="${clockNow - c.last < 2500 && c.lastKind === 'human' ? 'new' : ''}"><span>${located(c) ? `<button type="button" class="n city-target" data-key="${esc(c.key)}" title="查看城市详情">${esc(c.name)}</button>` : `<span class="n">${esc(c.name)}</span>`}<span class="r">${c.region === c.name ? '' : esc(c.region)}${c.humans.size > 1 ? `${c.region === c.name ? '' : ' · '}${c.humans.size} 位` : ''}</span></span><span class="c">${n0(c.human)}</span><i style="width:${(100 * Math.sqrt(c.human / hs[0].human)).toFixed(1)}%"></i></li>`).join('')
    || '<li><span class="n" style="color:var(--faint)">暂无真人访问</span></li>';
  const os = [...orgStats.values()].sort((a, b) => b.n - a.n).slice(0, mobile ? 3 : 6);
  const bh = os.map(o => {
    const top = [...o.cities.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]).join('、');
    return `<li class="${clockNow - o.last < 2500 ? 'new' : ''}"><span><span class="n">${esc(o.name)}</span><span class="r">${esc(top)}</span></span><span class="c"><em>${KIND_TAG(o.kinds)}</em>${n0(o.n)}</span><i style="width:${(100 * Math.sqrt(o.n / os[0].n)).toFixed(1)}%"></i></li>`;
  }).join('')
    || '<li><span class="n" style="color:var(--faint)">暂无机器访问</span></li>';
  // 内容没变就不重写、不重新量高度：原来每 0.4 秒整段重写一遍，逼浏览器同步排版
  if (hh !== lastH) { lastH = hh; humansEl.innerHTML = hh; fitList(humansEl); }
  if (bh !== lastB) { lastB = bh; botsEl.innerHTML = bh; fitList(botsEl); }
}
// 右栏高度有限：两张榜各自放得下几行就显示几行，放不下的整行藏掉（不会截出半行）
function fitList(ol) {
  const lis = [...ol.children]; for (const li of lis) li.style.display = '';
  const h = ol.clientHeight; if (!h) return;
  for (const li of lis) if (li.offsetTop + li.offsetHeight > h + 1) li.style.display = 'none';
}
// 榜的高度会在两次刷新之间变（流水多一行、状态层展开收起），变了就当场重新截，不等下一次刷新
if (window.ResizeObserver) { const ro = new ResizeObserver(() => { fitList(humansEl); fitList(botsEl); }); ro.observe(humansEl); ro.observe(botsEl); }
function tintFlowDot(i, m, S) {
  const cc = colorsOf(S, m);
  if (m.kind === 'disguise') { i.style.borderColor = css(cc.shell); i.style.background = css(cc.core); } else i.style.background = css(cc.core);
}
// 流水：一行一次来访（资源请求不单列）。同源（同一座城市的人，或同一个网络）连着来的合成一行，行尾写“×N”；
// 换天、拖动之后先用这一刻之前的几条垫上（时刻代替状态码，淡一些），安静时下面一行写“最近一次来访多久以前、来自哪”
const flowKey = (e, c, kind, oz) => `${kind === 'human' ? 'h' : 'b'}|${c.key}|${kind === 'human' ? '' : oz}|${e.site}`;
function flowRow(it, n, past) {
  const { e, c, kind, oz } = it, m = { site: e.site, kind };
  const li = document.createElement('li'); li.className = kind + (past ? ' past' : ''); li.dataset.m = JSON.stringify(m); li.dataset.k = flowKey(e, c, kind, oz); li.dataset.n = n;
  const who = kind === 'human' ? esc(c.name) : `${esc(c.name)}<span class="o">${esc(oz)}</span>`;
  li.innerHTML = `<i${kind === 'disguise' ? ' class="dg"' : ''}></i><b>${who}</b><span class="to">→ ${esc(siteZh(e.site))}</span><em class="x">${n > 1 ? '×' + n0(n) : ''}</em><span class="m${e.st >= 400 && !past ? ' bad' : ''}">${past ? hmOf(e.t) : `${e.st} · ${fmtB(e.b)}`}</span>`;
  tintFlowDot(li.firstChild, m, SD());
  return li;
}
function flowFade() {
  while (flowEl.children.length > 8) flowEl.lastChild.remove();
  [...flowEl.children].forEach((x, i) => { x.style.opacity = String(Math.max(0.12, (x.classList.contains('past') ? 0.6 : 1) - i * 0.12)); });
}
// 同源连着的分成一组；只留最后 3 组（太快时更早的那几组跳过，和原来“只留最新一条”一个意思）
function groupFlow(items) {
  const g = [];
  for (const it of items) { const k = flowKey(it.e, it.c, it.kind, it.oz), l = g[g.length - 1]; if (l && l.k === k) { l.n++; l.it = it; } else g.push({ k, n: 1, it }); }
  return g;
}
function pumpFlow() {
  if (!flowQ.length || clockNow - lastFlowAt < (mobile ? 600 : 260)) return;
  lastFlowAt = clockNow;
  for (const g of groupFlow(flowQ.splice(0)).slice(-3)) {
    const top = flowEl.firstElementChild;
    if (top && top.dataset.k === g.k && !top.classList.contains('past')) {     // 和最上面那行同源：只把次数加上去
      const n = +top.dataset.n + g.n; top.dataset.n = n;
      top.querySelector('.x').textContent = '×' + n0(n);
      const mEl = top.querySelector('.m'); mEl.textContent = `${g.it.e.st} · ${fmtB(g.it.e.b)}`; mEl.classList.toggle('bad', g.it.e.st >= 400);
      top.classList.remove('bump'); void top.offsetWidth; top.classList.add('bump');
    } else flowEl.prepend(flowRow(g.it, g.n, false));
  }
  flowFade();
}
function prefillFlow() {
  flowEl.innerHTML = '';
  const groups = [];                      // 从这一刻往前倒着找，凑够 6 组同源的（扫描爆发时几百条可能都是同一组）
  for (let i = cursor - 1, seen = 0; i >= 0 && seen < 5000; i--, seen++) {
    const e = EV[i]; if (e.kind === 'asset') continue;
    const c = cityOf(e), kind = kindOf(e), oz = orgZh(e.org), k = flowKey(e, c, kind, oz), l = groups[groups.length - 1];
    if (l && l.k === k) { l.n++; continue; }
    if (groups.length >= 6) break;
    groups.push({ k, n: 1, it: { e, c, kind, oz } });
  }
  for (const g of groups.reverse()) flowEl.prepend(flowRow(g.it, g.n, true));
  flowFade();
}
const quietEl = document.getElementById('quiet');
function refreshQuiet() {
  const gap = lastVisit ? simT - lastVisit.t : null;
  let t = '';
  if (!lastVisit) t = isToday() ? '今天暂无访问' : '截至该时刻暂无访问';
  else if (gap > 60) {
    const { c, kind, oz } = lastVisit;
    t = `最近一次访问：${span(gap)}前 · 来自${/^[\x21-\x7e]/.test(c.name) ? ' ' : ''}${kind === 'human' ? c.name + '（真人）' : `${c.name}（机器，${oz}）`}`;
  }
  if (quietEl.textContent !== t) quietEl.textContent = t;
  quietEl.hidden = !t;
}

// 下钻：城市是浮在城市旁边的卡片（过去 24 小时）。上海：地球转过去（桌面不推近），各站的名字排到地球外面，左栏的服务器闪一下；
// 手机上没有左栏，升起服务器单子
function showCard() {
  if (pick.home) { cardEl.classList.remove('on'); if (mobile) { board.close(); cal.close(); rig.open(); document.body.classList.add('rig-open'); } }
  else { closeRig(); cardEl.classList.add('on'); renderCityCard(); }
}
function closeRig() { rig.close(); document.body.classList.remove('rig-open'); }
function hideCard() { cardEl.classList.remove('on'); closeRig(); }
const BEARING = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
function bearingWord(v) {
  const [la1, lo1] = v2ll(HOME), [la2, lo2] = v2ll(v), f1 = la1 * D2R, f2 = la2 * D2R, dl = (lo2 - lo1) * D2R;
  const b = Math.atan2(Math.sin(dl) * Math.cos(f2), Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl)) / D2R;
  return BEARING[Math.round(((b + 360) % 360) / 45) % 8];
}
// 固定城市只保存名册键，回拨后重新读取当前播放头的统计。
let pinned = null, routeBins = null, cardStamp = '';
const pinBox = document.createElement('div');
pinBox.hidden = true;
pinBox.className = 'city-pin';
pinBox.innerHTML = '<span></span><select aria-label="第二座城市"></select><button type="button" aria-label="取消城市对比">×</button>';
document.body.append(pinBox);
const otherCity = pinBox.querySelector('select');
humansEl.addEventListener('click', e => {
  const target = e.target.closest('.city-target');
  const c = target && cities.get(target.dataset.key);
  if (c) choose({ c, v:c.v, home:false });
});
otherCity.onchange = () => {
  const c = cities.get(otherCity.value);
  if (c && pinned && c.key !== pinned.key) choose({ c, v: c.v, home: false });
};
pinBox.lastElementChild.onclick = () => choose(null);
function forgetPin() {
  pinned = routeBins = null;
  pinBox.hidden = true;
  otherCity.replaceChildren();
}
const located = c => c.name !== '位置不明' && Number.isFinite(c.lat) && Number.isFinite(c.lon);
function showPin() {
  if (!pinned) return;
  const options = [...cities.values()].filter(c => c.key !== pinned.key && located(c));
  options.sort((a,b) => b.human + b.bot - a.human - a.bot);
  pinBox.firstElementChild.textContent = pinned.name;
  otherCity.replaceChildren(new Option('点地球或选另一城', ''));
  for (const c of options) otherCity.add(new Option(c.name + (c.region && c.region !== c.name ? ' · ' + c.region : ''), c.key));
  pinBox.hidden = false;
}

// 全站复用每日聚合，只取播放头前的完整半小时；当前格用累计量扣除前面各格，避免提前显示未来请求。
// 单站对比仅为选中的两个城市建索引，后续请求从 ingest 增量补入。
function citySeries(c) {
  if (routeSite !== null) return routeBins.get(c.key);
  const day = CITY_DAY.get(c.key), bins = new Uint32Array(DAY_BINS);
  let rest = c.human + c.bot;
  const active = halfHour(simT);
  for (let i = 0; i < active; i++) {
    bins[i] = (day?.h[i] || 0) + (day?.b[i] || 0);
    rest -= bins[i];
  }
  bins[active] = Math.max(0, rest);
  return bins;
}
function renderPair(a,b) {
  const pair = [a,b];
  if (routeSite !== null && !(routeBins?.has(a.key) && routeBins.has(b.key))) {
    routeBins = new Map(pair.map(c => [c.key, new Uint32Array(DAY_BINS)]));
    for (let i = 0; i < cursor; i++) {
      const e = EV[i];
      if (e.site !== routeSite) continue;
      const bins = routeBins.get(place(e).key);
      if (bins) bins[halfHour(e.t)]++;
    }
  }
  const trends = pair.map(citySeries);
  const max = Math.max(1,...trends[0],...trends[1]);
  const lines = pair.map((c,j) => {
    const bins = trends[j], peak = Math.max(...bins), i = bins.indexOf(peak);
    const req = routeSite === null ? c.human + c.bot : c.sites.get(routeSite) || 0;
    const sites = routeSite === null ? [...c.sites.keys()].filter(s => s !== BARE).length : Number(req > 0 && routeSite !== BARE);
    const bars = Array.from(bins, (n,k) => {
      const height = Math.max(.6, n / max * 28);
      return n ? `<rect x="${k*3}" width="2" y="${28-height}" height="${height}"><title>${hmOf(T0+k*DAY_BIN)} · ${n0(n)} 次</title></rect>` : '';
    }).join('');
    const top = peak ? hmOf(T0 + i * DAY_BIN) + ' · ' + n0(peak) : '—';
    return `<section><strong>${esc(c.name)}</strong><b>${n0(req)}</b><span>请求 · ${sites} 个站点</span>
      <svg role="img" aria-label="每半小时请求趋势" viewBox="0 0 144 28" preserveAspectRatio="none">${bars}</svg>
      <span>高峰 ${top}</span></section>`;
  }).join('');
  cardEl.innerHTML = `<button type="button" class="x" aria-label="关闭">×</button>
    <div class="ch"><b>双城对比</b></div>
    <div class="pair-scope">${routeSite === null ? '全部站点' : esc(siteZh(routeSite))} · 00:00 – ${simT >= T1 ? '24:00' : hmOf(simT)}</div>
    <div class="pair-grid">${lines}</div>
    <div class="cf">每格 30 分钟 · 同一纵轴 · ${esc(PLACE.tz)}</div>
    <div class="pair-actions"><button type="button" class="pair-again">更换城市</button>
    <button type="button" class="pair-stop">退出对比</button></div>`;
  cardEl.querySelector('.x').onclick = () => choose(null);
  cardEl.querySelector('.pair-stop').onclick = () => { forgetPin(); renderCityCard(); };
  cardEl.querySelector('.pair-again').onclick = pauseForCity;
}
function pauseForCity() {
  if (!pinned) pinned = { key: pick.c.key, name: pick.c.name };
  pick = null;
  hideCard();
  showPin();
  otherCity.focus({preventScroll:true});
}
function renderCityCard(onlyChanges = false) {
  const c = pick.c; if (!c) return;
  const a = pinned && cities.get(pinned.key);
  const stamp = [c.human + c.bot, a ? a.human + a.bot : 0, Math.floor(simT/60), live, sitesVer(), routeSite].join('|');
  if (onlyChanges && stamp === cardStamp) return;
  cardStamp = stamp;
  if (a && a.key !== c.key) return renderPair(a,c);
  const S = SD(), day = CITY_DAY.get(c.key);
  const orgs = [...c.orgs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const sites = [...c.sites.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const kinds = Object.entries(c.kinds).filter(([, n]) => n).map(([k, n]) => `${KIND_ZH[k]} ${n0(n)}`).join(' · ');
  cardEl.innerHTML = `
    <button type="button" class="x" aria-label="关闭">×</button>
    <div class="ch"><b>${esc(c.name)}</b><span>${c.region === c.name ? '' : esc(c.region)}</span></div>
    ${pick.sample ? `<div class="ck arc-info">弧线最近请求 · ${hmOf(pick.sample.t)} · ${esc(siteZh(pick.sample.site))} · HTTP ${Number(pick.sample.st)} · ${fmtB(Number(pick.sample.b) || 0)}</div>` : ''}
    <div class="cs">距${PLACE.city} ${n0(Math.round(c.km))} 公里 · 在${PLACE.city}的${bearingWord(c.v)}方</div>
    <div class="cn"><span class="h"><b>${n0(c.humans.size)}</b>位真人 · ${n0(c.human)} 次</span><span class="m"><b>${n0(c.bot)}</b>次机器${c.blocked ? ` · HTTP 错误 ${n0(c.blocked)}` : ''}</span></div>
    ${kinds ? `<div class="ck">${esc(kinds)}</div>` : ''}
    <canvas class="ct"></canvas>
    <div class="cl"><span>网络</span>${orgs.map(([o, n]) => `<em>${esc(o)} <i>${n0(n)}</i></em>`).join('')}</div>
    <div class="cl"><span>站点</span>${sites.map(([s, n], i) => `<button class="route-city" data-route="${i}" title="只看这个站点的轨迹"><em><s style="background:rgb(${siteRGB(S, s).join(',')})"></s>${esc(siteZh(s))} <i>${n0(n)}</i></em></button>`).join('')}</div>
    ${located(c) ? '<button type="button" class="pair-pin">对比城市</button>' : ''}
    <div class="cf">${live ? '截至此刻' : `截至 ${hmOf(simT)}`} · 时间条为${DAYW()} 0–24 点 · IP 位置：DB-IP</div>`;
  cardEl.querySelector('.x').onclick = () => choose(null);
  const pin = cardEl.querySelector('.pair-pin');
  if (pin) pin.onclick = pauseForCity;
  for (const btn of cardEl.querySelectorAll('.route-city')) btn.onclick = () => {
    focusRoutes(sites[Number(btn.dataset.route)][0]);
    choose(null);
  };
  drawCardTimeline(day);
}
function drawCardTimeline(day) {
  const c = cardEl.querySelector('.ct'); if (!c || !day) return;
  const P = SD().hist, w = c.clientWidth || 260, h = 40, d = DPR;
  c.width = w * d; c.height = h * d; const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0);
  const mx = Math.max(1, ...day.h, ...day.b), bw = w / DAY_BINS, mid = h / 2, xNow = (simT - T0) / (T1 - T0) * w;
  for (let i = 0; i < DAY_BINS; i++) {
    const past = (i + 1) * bw <= xNow + .5;
    if (day.h[i]) { const hh = Math.max(1.5, Math.sqrt(day.h[i] / mx) * (mid - 2)); g.fillStyle = rgbaA(P.human, past ? .95 : .28); g.fillRect(i * bw + .5, mid - hh, bw - 1, hh); }
    if (day.b[i]) { const hb = Math.max(1.5, Math.sqrt(day.b[i] / mx) * (mid - 2)); g.fillStyle = rgbaA(P.bot, past ? .6 : .18); g.fillRect(i * bw + .5, mid + 1, bw - 1, hb); }
  }
  g.fillStyle = P.axis; g.fillRect(0, mid, w, 1);
  g.fillStyle = P.cursor; g.fillRect(Math.round(xNow) - .5, 0, 1.2, h);
}
// 左栏服务器和刊头标题下的 IP 行
const ipEl = document.getElementById('hostip'); let lastIp = null, rigT = null;
// 桌面：服务器那一栏接在刊头下面。刊头会变高（字体到了、有站停了、回放时），所以盯着它的尺寸
function placeRig() {
  if (mobile) return;
  const m = document.querySelector('.mast')?.getBoundingClientRect(); if (!m) return;
  const top = Math.round(m.bottom + 22) + 'px'; if (rigEl.style.top !== top) rigEl.style.top = top;
  rig.fit();                               // 每次都量：窗口变矮、内容变多时刊头不一定变，左栏的滚动和上下渐隐也要跟着更新
}
new ResizeObserver(() => mobile ? relayout() : placeRig()).observe(document.querySelector('.mast'));
ipEl.addEventListener('click', () => { if (mobile) choose({ home: true, v: HOME }); });   // 手机：点 IP 那行和点上海一样，升起服务器单子
function updRig() {
  rigT = simT;
  rig.update({ state, pub: PUB, live, simT, dayLabel: isToday() ? '今天' : mdOf(viewKey), metrics: METRICS.key === viewKey ? { pts: METRICS.pts, T0, T1, end: isToday() ? nowS() : T1 } : null });
  const sv = state?.server, mem = sv?.mem ? Math.round(100 * sv.mem.used / sv.mem.total) : null;
  const mini = mobile && sv?.cpu != null ? `<em>CPU ${sv.cpu}% · 内存 ${mem}%<i>›</i></em>` : '';   // 手机上左栏不常驻：IP 后面带上此刻的 CPU / 内存
  const t = ipLine(state, PUB) + mini; if (t !== lastIp) { lastIp = t; ipEl.innerHTML = t; }
}
const siteState = {};                     // 站名 → /api/state 里那一站（随状态轮询原地更新）
function placeCard() {
  if (!cardEl.classList.contains('on') || mobile || !pick?.c) return;
  const [px, py] = project(pick.c.v);
  let x = Math.min(W - 310 - 290, px + 70); const y = Math.max(24, Math.min(H - cardPos.height - 105, py - cardPos.height / 2));
  if (x < px + 30) x = Math.max(360, px - 70 - 280);
  const left = Math.round(x), top = Math.round(y);
  if (left === cardPos.left && top === cardPos.top) return;
  cardPos.left = left; cardPos.top = top;
  cardEl.style.transform = `translate(${left}px,${top}px)`;
}

// ───────────────────────── 刊头的日子、状态层、日历、说明行 ─────────────────────────
const whenBtn = document.getElementById('when'), whenT = document.getElementById('whenT'), whenM = document.getElementById('whenM');
const backBtn = document.getElementById('back'), flowH = document.getElementById('flowh'), noteEl = document.querySelector('.deck .note'), calEl = document.getElementById('cal');
const fmtHM = new Intl.DateTimeFormat('zh-CN', { timeZone: PLACE.tz, hour: '2-digit', minute: '2-digit', hour12: false });
const hmOf = t => fmtHM.format(new Date(t * 1000));
const siteCss = id => `rgb(${siteRGB(SD(), id).join(',')})`;
const board = createBoard(document.getElementById('board'), {
  name: siteZh, color: siteCss, onPub: () => setPub(!PUB),
  onOpen: o => { document.body.classList.toggle('sheet', o); if (o) cal.close(); },
  onDossier: () => choose({ home: true, v: HOME }),       // 状态层最底下那行“服务器”（只在手机上有）：和点地球上的上海一样
});
// 筛选仅改变地球上的飞线，不重算全站统计、时间轴或告警。
const routePanel = document.createElement('div');
routePanel.className = 'route-focus';
routePanel.hidden = true;
routePanel.innerHTML = '<span></span><button type="button">重放最近轨迹</button><button type="button" aria-label="取消轨迹筛选">×</button>';
document.body.append(routePanel);
function routeLabel() {
  if (routeSite === null) return;
  const count = siteStats[routeSite]?.req || 0;
  routePanel.firstElementChild.textContent = '只看轨迹 · ' + siteZh(routeSite) + ' · ' + n0(count) + ' 次';
  routePanel.children[1].disabled = !count;
}
function focusRoutes(id) {
  if (id !== routeSite) routeBins = null;
  routeSite = id;
  if (pinned && pick?.c) renderCityCard();
  routePanel.hidden = id === null;
  document.body.classList.toggle('route-active', id !== null);
  visitors.clear(); arcs = []; marks = []; shards = []; ripples = [];
  routeLabel();
}
routePanel.lastElementChild.onclick = () => focusRoutes(null);
routePanel.children[1].onclick = () => {
  // 从播放头向前找每个城市的最后一条，仅重绘轨迹，避免重复计数。
  focusRoutes(routeSite);
  const seen = new Set();
  for (let i = cursor - 1; i >= 0 && seen.size < 24; i--) {
    const e = EV[i];
    if (e.site !== routeSite) continue;
    const c = cities.get(place(e).key);
    if (!c || seen.has(c.key)) continue;
    seen.add(c.key); launch(e, c, kindOf(e));
  }
};
document.getElementById('board').addEventListener('click', e => {
  const row = e.target.closest('li:not(.fold) > button[data-k][aria-expanded]');
  if (!row || locked) return;
  const id = row.dataset.k;
  if (row.getAttribute('aria-expanded') === 'false') focusRoutes(id);
  else if (id === routeSite) focusRoutes(null);
}, true);
const rigEl = document.getElementById('rig'), rig = createRig(rigEl, { onClose: () => choose(null), onPub: () => setPub(!PUB) });
new ResizeObserver(() => rig.fit()).observe(rigEl);     // 左栏自己的高度变了（窗口变矮、矮屏收紧）：重新判断能不能滚、哪头渐隐
const cal = createCalendar(calEl, {
  name: siteZh, color: siteCss, onPick: pickDay,
  onToggle: o => {
    whenBtn.setAttribute('aria-expanded', String(o)); document.body.classList.toggle('calopen', o);
    if (o) { board.close(); placeCal(); } else if (calEl.contains(document.activeElement)) whenBtn.focus();
  },
});
function placeCal() {                    // 桌面：挂在日期按钮下面，下沿不压时间轴（矮屏上日历自己滚）
  if (mobile) { calEl.style.top = calEl.style.maxHeight = ''; return; }
  const top = Math.round(whenBtn.getBoundingClientRect().bottom + 10);
  calEl.style.top = top + 'px'; calEl.style.maxHeight = Math.max(220, innerHeight - 80 - top) + 'px';
}
whenBtn.onclick = () => cal.toggle();
backBtn.onclick = () => setLive(true);
addEventListener('keydown', e => { if (e.target.closest?.('dialog')) return; if (e.code === 'Escape') { cal.close(); board.close(); } });
const outBtn = document.getElementById('out');
outBtn.hidden = false;
outBtn.onclick = async () => {
  outBtn.disabled = true; outBtn.textContent = '退出中…';
  if (await logout()) return location.reload();
  outBtn.disabled = false; outBtn.textContent = '退出失败，请重试';
};
let panelsDirty = true, lastPanels = 0;
function panels() {
  panelsDirty = false;
  const now = nowS();
  const sites = Object.fromEntries(Object.entries(daySites).map(([k, v]) => [k, { req: v.req, s5: v.s5, ppl: v.ppl.size }]));
  board.update({ mode: live ? 'live' : 'replay', state, today: today.sum, now, pub: PUB, compact: !mobile && innerHeight < 680,   // 很矮的屏（680 以下）：正常的站合成一行
    ppl: Object.fromEntries(Object.entries(sites).map(([k, v]) => [k, v.ppl])),      // 各站今天的真人数（此刻那张表的“真人”列）
    hours: Object.fromEntries(Object.entries(daySites).map(([k, v]) => [k, v.h])),   // 各站这一天每小时的请求数（站表里的小柱）
    hourNow: live || isToday() ? Math.floor((Math.min(simT, now) - T0) / 3600) : 23,  // 小柱画到第几个小时（之后的还没到）
    day: live ? null : { label: mdOf(viewKey), sites, downs: downBars, T0, T1, s5: day5 },
    metrics: METRICS.key === viewKey ? { pts: METRICS.pts, T0, T1, now } : null });
  const metaEl = document.getElementById('hostmeta');
  if (metaEl) {
    const cores = Array.isArray(state?.server?.core_pct) ? state.server.core_pct.length : 0;
    metaEl.textContent = cores ? `${PLACE.city} · ${cores} 核` : PLACE.city;
  }
  updRig();
  refreshAlert(now);
  const bEl = document.getElementById('board');                       // 状态层在右栏里放不下、要滚动时，底边渐隐一下，看得出下面还有
  bEl.classList.toggle('over', !mobile && bEl.scrollHeight > bEl.clientHeight + 2 && bEl.scrollTop + bEl.clientHeight < bEl.scrollHeight - 2);
  cal.update({ days: daysSum, today: today.key, viewing: viewKey, todaySum: today.sum, now, nowDown: [...DOWN].map(id => ({ site: id, since: siteState[id]?.down_since })) });
}
// 日历的热度色：默认用直方图的“人”色；它要是和“出事”的红色色相太近（水墨的朱砂），就改用“机器”色，免得深浅和红点撞语义
function hueSat([r, g, b]) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return [0, 0];
  const hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(hh * 60 + 360) % 360, d / mx];
}
function calHeat(S) {
  const [h1, s1] = hueSat(S.hist.human), [h2] = hueSat(S.hud.st.down), dh = Math.min(Math.abs(h1 - h2), 360 - Math.abs(h1 - h2));
  return s1 > 0.25 && dh < 40 ? S.hist.bot : S.hist.human;
}
document.getElementById('board').addEventListener('scroll', e => { const b = e.currentTarget; b.classList.toggle('over', b.scrollTop + b.clientHeight < b.scrollHeight - 2); }, { passive: true });
function restylePanels() {
  document.documentElement.style.setProperty('--hist-h', calHeat(SD()).join(','));
  board.restyle(); cal.restyle();
}
// 说明行（只写状态：演示、正在取、实时连不上、回放哪天，加 DB-IP 署名；不写操作说明）、刊头的“此刻 / 回放”、倍速按钮
let lastMode = '';
const CREDIT = '<a href="https://db-ip.com" target="_blank" rel="noopener">IP 位置：DB-IP</a>';
let lastNote = '';
function syncUi() {
  const parts = [];
  if (false) parts.push('');
  if (loadingKey) parts.push(`正在加载${mdOf(loadingKey)}的访问数据…`);
  else if (live) { if (!liveOk) parts.push('实时数据暂时中断，正在重试'); }
  else if (!isToday()) parts.push(`回放 ${mdOf(viewKey)}${simT >= T1 ? ' · 已播完' : ''}`);
  if (noteFlash && performance.now() < noteFlash.until) parts.push(`<em>${esc(noteFlash.text)}</em>`);
  const html = parts.map(x => x + ' · ').join('') + CREDIT;
  if (html !== lastNote) { lastNote = html; noteEl.innerHTML = html; }
  const deckEl = noteEl.closest('.deck');
  if (deckEl) {
    deckEl.classList.toggle('replaying', !live);
    deckEl.classList.toggle('degraded', !liveOk || !!loadingKey || !!(noteFlash && performance.now() < noteFlash.until));
  }
  whenM.textContent = live ? '此刻' : loadingKey ? '加载中…' : '回放';
  mastEl.classList.toggle('past', !live);
  const mode = live ? 'live' : 'replay:' + viewKey;
  if (mode !== lastMode) { lastMode = mode; panels(); refreshText(); }
  flowH.textContent = live ? '此刻' : '访问记录';
  whenBtn.classList.toggle('live', live);
  backBtn.hidden = live;
  for (const b of spdEl.children) b.classList.toggle('on', b.dataset.s === 'live' ? live : !live && +b.dataset.s === speed);
  spdEl.classList.toggle('live', live);
  nav?.sync();
}
// 刊头的主位：此刻有站停了，这是页面上最大的一行字（红），时钟让到下面变小；都正常时只有一句“正常站点 7/7”。
// 采集数据停了是另一种严重度：琥珀色，单独一行，和停站分开。回放时这里换成那一天的情况，此刻还停着的另起一小行、标明「此刻」
const alertEl = document.getElementById('alert'), mastEl = document.querySelector('.mast');
let lastAlert = '';
function refreshAlert(now = nowS()) {
  const rs = liveRows(state, today.sum, now), down = rs.filter(r => r.st === 'down'), slow = rs.filter(r => r.st === 'slow');
  const names = l => l.map(r => esc(siteZh(r.id))).join('、');
  const age = state?.ts ? now - state.ts : null;
  let html = '', alarm = false;
  if (live) {
    if (down.length) {
      alarm = true;
      html = `<p class="al-down"><b>${names(down)} 停机</b>${down[0].s.down_since ? `<span>已持续 ${span(now - down[0].s.down_since)}</span>` : ''}</p><p class="al-why">${esc(whyDown(down[0].s, true))}${down.length > 1 ? ` · 另有 ${down.length - 1} 个站点停机` : ''}</p>`;
    } else if (state?.sites) html = `<p class="al-ok"><i></i>${siteStatus(rs)}${slow.length ? `<span class="warn"> · ${names(slow)} 响应慢</span>` : ''}</p>`;
    if (DOWN.size > down.length) html += '<p class="al-stale">此前停机的站点仍待复测</p>';
    if (age != null && age > 180) html += `<p class="al-stale">最近一次采集在 ${span(age)}前<span>，站点状态可能已过时</span></p>`;
  } else {
    const ids = [...new Set(downBars.map(d => d.site))];
    const secs = id => downBars.filter(d => d.site === id).reduce((a, d) => a + d.b - d.a, 0);
    const s5 = day5, req = EV.length;
    const b5 = bad5xx(daySites);             // 哪个站 5xx 偏多、占它自己请求的多少（一个站整天 502 时，总数里看不出是谁）
    if (ids.length) html = `<p class="al-past bad"><b>${ids.map(id => esc(siteZh(id))).join('、')} 当天有停机</b><span>${ids.length > 1 ? esc(siteZh(ids[0])) + ' ' : ''}累计停机 ${span(secs(ids[0]))}</span></p>`;
    else if (b5.length) {
      const w = b5[0], more = b5.slice(1).map(d => `${esc(siteZh(d.id))} ${n0(d.s5)} 次`).join('、');
      html = `<p class="al-past bad"><b>${esc(siteZh(w.id))} 当天 5xx ${n0(w.s5)} 次</b><span>占该站请求的 ${w.pct}%${more ? ` · 另有 ${more}` : ''}</span></p>`
        + `<p class="al-why past">没有停机记录</p>`;
    }
    else if (many5xx({ s5, req })) html = `<p class="al-past bad"><b>当天 5xx ${n0(s5)} 次</b><span>占全部请求的 ${Math.round(100 * s5 / Math.max(1, req))}% · 没有停机记录</span></p>`;
    else html = `<p class="al-ok past"><i></i>当日未记录停机${s5 ? `<span> · 5xx ${n0(s5)} 次</span>` : ''}</p>`;
    if (down.length) html += `<p class="al-now"><em>此刻</em>${names(down)} ${esc(down[0].word)}</p>`;
  }
  if (html === lastAlert) return;
  lastAlert = html; alertEl.innerHTML = html;
  mastEl.classList.toggle('alarm', alarm);
  relayout();                              // 刊头高度变了：球重新让位
}
// 隐私模式：开着时状态层不显示私人数字（聊天条数、花费、SSH 失败数……），只留站点状态。按钮在状态层标题右边，键 P
const pubStore = { get() { try { return localStorage.getItem('tc-globe-pub') === '1'; } catch { return false; } }, set(v) { try { localStorage.setItem('tc-globe-pub', v ? '1' : '0'); } catch {} } };
let PUB = pubStore.get();
function setPub(v) {
  PUB = !!v; pubStore.set(PUB); setPrivacy(PUB); document.documentElement.classList.toggle('pub', PUB);
  if (PUB) { pending = caption = null; capEl.classList.remove('on'); capEl.textContent = ''; }   // 字幕里可能有真实站名
  routeLabel();
  if (pick?.c && !pick.home) renderCityCard();
  for (const li of flowEl.children) { const to = li.querySelector('.to'); if (to && li.dataset.m) to.textContent = '→ ' + siteZh(JSON.parse(li.dataset.m).site); }   // 流水里已经写上去的站名也换掉
  panels();
  nav?.sync();
}
setPrivacy(PUB); document.documentElement.classList.toggle('pub', PUB);
addEventListener('keydown', e => { if (e.target.closest?.('dialog')) return;
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.target.closest?.('input,textarea,select,.lock')) return;
  if (e.key === 'p' || e.key === 'P') setPub(!PUB);
});
// /api/state 来了一份新的：站点状态、停了的站（地球上那一圈变红）、外圈刻度；新停的 / 刚恢复的让导演说一句
function downText(id) {
  return `「${siteZh(id)}」停机，原因：${whyDown(siteState[id]).replace(/，站点按停机处理.*$/, '')}。`;
}
const ttlSub = document.querySelector('.ttl span');
ttlSub.textContent = PLACE.city;
function applyState(st, quiet) {
  if (!st || typeof st !== 'object') return;
  state = st;
  if (st.server?.cores) ttlSub.textContent = `${PLACE.city} · ${st.server.cores} 核`;
  setSites(st.sites);
  for (const k of Object.keys(siteState)) delete siteState[k];
  for (const s of st.sites || []) siteState[s.name] = s;
  const was = new Set(DOWN), next = siteChanges(was, st.sites);
  DOWN.clear();
  for (const id of next.down) DOWN.add(id);
  setFavicon({ bad: DOWN.size > 0 });
  if (!quiet) {
    for (const id of DOWN) if (!was.has(id)) propose('down', 5, '停机', downText(id), null);
    for (const id of next.restored) propose('down', 4, '恢复', `「${siteZh(id)}」已恢复。`, null);
  }
  if (T0) dayMarks();
  panelsDirty = true;
}

// ───────────────────────── HUD（2D 层）─────────────────────────
// 文字底衬：用当前画法的底色（读页面的 --bg，换画法时记下）垫一块，压在灯光、排线、云上也读得清
function plate(S, x, y, w, h) {
  if (S.hud.halo) return;                  // 画法有描边色就不垫底色块，字靠 text() 的描边（垫底块用户嫌丑）
  hx.save(); hx.fillStyle = S._plate || (S.light ? 'rgba(242,238,230,.9)' : 'rgba(3,5,10,.86)');
  const r = 3; hx.beginPath(); hx.roundRect ? hx.roundRect(x, y, w, h, r) : hx.rect(x, y, w, h); hx.fill(); hx.restore();
}
// 弧的出处。从背面来的弧在它冒出球边的地方标出处（城市 · 国家地区）；
// 同一网络成串来的机器（≥ 10 次）在源头标“网络 ×N”，字大一号。返回已经标过的城市（普通的城市名就不再重复标）
function occluded(p) {               // 相机到 p 的视线被地球挡住了吗
  const d = [p[0] - CAM[0], p[1] - CAM[1], p[2] - CAM[2]], aa = dot(d, d), b = dot(CAM, d), c = dot(CAM, CAM) - 1, disc = b * b - aa * c;
  if (disc <= 0) return false;
  const s = (-b - Math.sqrt(disc)) / aa; return s > 0 && s < 0.999;
}
// 弧的源头在屏幕上的锚点：源头在这半球就是源头本身；在背面就是弧冒出球边的那一点，dir 是弧在那里往上海去的方向
function arcAnchor(a) {
  if (facing(a.c.v) > 0.05) return { vis: true, at: project(a.c.v) };
  for (let i = 1; i <= 32; i++) {
    const t = i / 32; if (t > a.drawn) break;
    const p = arcPoint(a, t);
    if (occluded(p)) continue;
    const at = project(p), nx = project(arcPoint(a, Math.min(1, t + 1 / 32))), dx = nx[0] - at[0], dy = nx[1] - at[1], l = Math.hypot(dx, dy) || 1;
    return { vis: false, at, dir: [dx / l, dy / l] };
  }
  return null;
}
const overlaps = (box, placed) => placed.some(b => box[0] < b[0] + b[2] && box[0] + box[2] > b[0] && box[1] < b[1] + b[3] && box[1] + box[3] > b[1]);
function arcLabels(G, placed) {
  const { h, text, cx, cy } = G, done = new Set();
  if (pick || clockNow < quietLabelsUntil) return done;   // 解锁时那一捆弧不标出处
  const cand = [];
  for (const a of arcs) {
    if (a.fade < 0.2 || !a.c) continue;
    const an = arcAnchor(a); if (!an) continue;
    // 源头的记号（画法给的 origin 钩子）：浅底的画法在这里点一粒，背面来的在冒出球边的地方画一个顺着弧的箭头
    if (h.origin) { hx.save(); hx.globalAlpha *= Math.min(1, a.fade * 1.8); h.origin(G, an.at[0], an.at[1], { vis: an.vis, dir: an.dir, bot: a.bot, burst: a.bot && a.n >= 10, fresh: Math.max(0, 1 - (clockNow - a.born) / 900) }); hx.restore(); }
    if (a.fade < 0.35 || (an.vis && !(a.bot && a.n >= 10))) continue;
    cand.push({ a, at: an.at, vis: an.vis, score: (a.bot ? Math.min(400, a.n) : 60) + (clockNow - a.born < 4000 ? 40 : 0) });
  }
  cand.sort((p, q) => q.score - p.score);
  hx.save(); if (h.shadow) { hx.shadowColor = h.shadow; hx.shadowBlur = 6; }
  hx.textBaseline = 'middle';
  let k = 0;
  for (const { a, at, vis } of cand) {
    if (k >= (mobile ? 2 : 5) || done.has(a.c)) continue;
    const c = a.c, [x, y] = at, dx0 = x - cx, dy0 = y - cy, l = Math.hypot(dx0, dy0) || 1, ux = dx0 / l, uy = dy0 / l;
    let name = vis ? c.name : `${c.name}${c.region && c.region !== c.name ? ' · ' + c.region : ''}`;
    if (mobile && name.length > 16) name = name.slice(0, 15) + '…';         // 手机：长地名截短，网络名不写（列表里有）
    const cnt = a.bot && a.n > 1 ? `${vis && !mobile ? a.oz + ' ' : ''}×${n0(a.n)}` : '';
    hx.font = `${vis ? 600 : 400} ${vis ? 12.5 : 11}px ${h.font}`; const wN = hx.measureText(name).width;
    const burst = a.bot && a.n >= 10, cf = `${burst ? 600 : 400} ${burst ? 12.5 : 10.5}px ${h.mono}`;
    hx.font = cf; const wC = cnt ? hx.measureText(cnt).width + 6 : 0, wTot = wN + wC;
    // 几个备选位置，挑第一个不压别的字的：源头在这半球——右上 / 左上 / 右下 / 左下；
    // 背面来的——球边外面（顺着半径往外）/ 球边里面（垫底）/ 沿球边往两边挪一点。都压着就不标（记号还在）
    const opts = vis
      ? [[1, -18], [-1, -18], [1, 18], [-1, 18]].map(([d, oy]) => ({ left: (x > cx + rpx * 0.55) !== (d < 0), oy }))
      : [[10, 0], [-18, 0], [10, 1], [10, -1]].map(([o, tg]) => ({ o, tg }));
    let pos = null;
    for (const op of opts) {
      let left, ax, ay;
      if (vis) { left = op.left; const dir = left ? -1 : 1; ax = x + dir * 24; ay = y + op.oy; }
      else { const tx = -uy * op.tg * 24, ty = ux * op.tg * 24; ax = x + ux * op.o + tx; ay = y + uy * op.o + ty; left = op.o > 0 ? ux < 0 : ux > 0; }
      const box = [left ? ax - wTot - 4 : ax - 4, ay - 10, wTot + 8, 20];
      const gut = mobile ? 10 : 4, sh = Math.max(0, gut - box[0]) - Math.max(0, box[0] + box[2] - (W - gut));   // 手机上球边贴着屏幕边：整条往里挪，别被截掉
      ax += sh; box[0] += sh;
      if (!overlaps(box, placed)) { pos = { left, ax, ay, box, oy: op.oy || 0 }; break; }
    }
    if (!pos) continue;
    const { left, ay, box } = pos; let { ax } = pos; const dir = left ? -1 : 1;
    placed.push(box); done.add(c); k++;
    const col = a.bot ? (burst && h.cityBurst) || h.cityBot : h.cityHuman, al = Math.min(1, a.fade * 1.3);   // cityBurst：淡色机器字压不住时，成串来的那条用深一点的字
    hx.globalAlpha *= al;
    hx.strokeStyle = rgbaA(col, 0.6); hx.lineWidth = 1; hx.beginPath();
    if (vis) { const sy = Math.sign(pos.oy) || -1; hx.moveTo(x + dir * 4, y + sy * 4); hx.lineTo(x + dir * 14, ay); hx.lineTo(ax - dir * 2, ay); }
    else { if (!h.origin) hx.arc(x, y, 2.4, 0, TAU); const lx = left ? ax + 2 : ax - 2; if (Math.hypot(lx - x, ay - y) > 6) { hx.moveTo(x + (lx - x) * 0.25, y + (ay - y) * 0.25); hx.lineTo(lx, ay); } }
    hx.stroke();
    if (!vis || burst) { hx.save(); hx.shadowColor = 'transparent'; plate(G.S, ...box); hx.restore(); }   // 球边外面压着画法的外圈，垫底才读得清；成串来的那条字长、常横过外圈，也垫
    hx.textAlign = left ? 'right' : 'left';
    hx.font = `${vis ? 600 : 400} ${vis ? 12.5 : 11}px ${h.font}`; hx.fillStyle = rgbaA(col, 0.95);
    text(name, left ? ax - wC : ax, ay);
    if (cnt) { hx.font = cf; hx.fillStyle = rgbaA(col, burst ? 1 : 0.8); text(cnt, left ? ax : ax + wN + 6, ay); }
    if (burst && a.rate > 12 && !REDUCED) {       // 正在成串来：在源头（或冒出球边的地方）一圈圈往外扩，缩略图里也看得见
      for (let j = 0; j < 2; j++) {
        const ph = ((clockNow / 900) + j / 2) % 1;
        hx.strokeStyle = rgbaA(col, 0.7 * (1 - ph)); hx.lineWidth = 1.5; hx.beginPath(); hx.arc(x, y, 4 + ph * 18, 0, TAU); hx.stroke();
      }
    }
    hx.globalAlpha /= al;
  }
  hx.restore();
  return done;
}
// clip = null（整屏）| {x, y, r, inside}（切换时只画圈里 / 圈外）
function drawHud(S, clip) {
  const intro = introT0 == null ? 0 : Math.min(1, (clockNow - introT0) / Math.max(1, introMs));
  const hudA = (introMs ? Math.max(0, (intro - 0.55) / 0.45) : 1) * hudK();
  if (hudA <= 0) return;
  const h = S.hud;
  hx.save();
  if (clip) {
    hx.beginPath();
    if (clip.inside) hx.arc(clip.x, clip.y, Math.max(0, clip.r), 0, TAU);
    else { hx.rect(0, 0, W, H); hx.arc(clip.x, clip.y, Math.max(0, clip.r), 0, TAU, true); }
    hx.clip('evenodd');
  }
  hx.globalAlpha *= hudA;
  const [cx, cy] = project([0, 0, 0]), R = rpx * (h.ringR || 1.17);
  const [hx0, hy0] = project(HOME), homeVis = facing(HOME) > 0.02;
  const text = (s, x, y) => { if (h.halo) { hx.save(); hx.strokeStyle = h.halo; hx.lineWidth = 3; hx.lineJoin = 'round'; hx.strokeText(s, x, y); hx.restore(); } hx.fillText(s, x, y); };
  // 这一刻停着的站（此刻按 /api/state，回放按回放时刻，downShown）：上海的警报和标签用它
  const dn = [...downShown()].filter(id => id !== BARE);
  // alarmR：上海警报红圈呼吸到最大时的半径，画法在上海旁边放东西（水墨的印）要让开它
  const G = { hx, h, S, cx, cy, r: rpx, R, t: clockNow / 1000, lite: REDUCED, mobile, W, H, dpr: DPR, marks, clockNow,
    home: { x: hx0, y: hy0, visible: homeVis }, alarmR: dn.length ? (mobile ? 27 : 40) : 0, pick, text, rgbaA };
  h.under?.(G);
  let homeBox = [hx0 - 10, hy0 - 40, 140, 52];     // 上海标签占的地方：后面的城市名、弧的出处都让开
  if (homeVis) {
    h.homeMark?.(G, hx0, hy0);
    if (dn.length) {                       // 有站停着：上海外面两道红圈一呼一吸，缩略图里也看得见
      const ph = REDUCED ? 0.5 : (clockNow / 1600) % 1, col = h.st.down;
      hx.save(); hx.lineWidth = mobile ? 2 : 2.6;
      hx.strokeStyle = rgbaA(col, 0.95); hx.beginPath(); hx.arc(hx0, hy0, mobile ? 11 : 15, 0, TAU); hx.stroke();
      hx.lineWidth = 1.6; hx.strokeStyle = rgbaA(col, 0.75 * (1 - ph)); hx.beginPath(); hx.arc(hx0, hy0, (mobile ? 13 : 18) + ph * (mobile ? 14 : 22), 0, TAU); hx.stroke();
      hx.restore();
    }
    if (!(pick && pick.home)) {
      const lx = hx0 + 38, ly = hy0 - 26;
      const name = mobile && h.homeNameShort || h.homeName;
      const sub = dn.length ? `${dn.map(siteZh).join('、')} ${live ? '停机' : '停机中'}` : live ? (upFor(state.server) || '—') : `${mdOf(viewKey)} 回放`;   // 回放时不写此刻的运行天数
      hx.font = `${h.homeWeight || 500} ${h.homeSize || 11.5}px ${h.font}`; const w1 = hx.measureText(name).width;
      hx.font = dn.length ? `600 ${mobile ? 11.5 : 13}px ${h.font}` : `10px ${h.mono}`; const w2 = hx.measureText(sub).width;
      const pb = [lx - 6, ly - 12, Math.max(w1, w2) + 12, dn.length ? 38 : 34];   // 标签底：画法有自己的（纸底、图框）就用它的，没有就垫一块底色
      plate(S, ...pb);
      homeBox = [hx0 - 10, pb[1] - 4, pb[0] + pb[2] + 4 - (hx0 - 10), hy0 + 12 - (pb[1] - 4)];
      hx.strokeStyle = dn.length ? rgbaA(h.st.down, .8) : h.homeLine; hx.lineWidth = 1;
      hx.beginPath(); hx.moveTo(hx0 + (dn.length ? 12 : 9), hy0 - (dn.length ? 12 : 9)); hx.lineTo(hx0 + 26, hy0 - 26); hx.lineTo(hx0 + 33, hy0 - 26); hx.stroke();
      hx.font = `${h.homeWeight || 500} ${h.homeSize || 11.5}px ${h.font}`; hx.fillStyle = h.homeText; hx.textAlign = 'left'; hx.textBaseline = 'middle';
      text(name, lx, ly);
      hx.font = dn.length ? `600 ${mobile ? 11.5 : 13}px ${h.font}` : `10px ${h.mono}`; hx.fillStyle = dn.length ? rgbaA(h.st.down, 1) : h.homeSub;
      text(sub, lx, ly + (dn.length ? 15 : 14));
    }
  }
  h.marks?.(G);
  // 点中的城市：一根线连到卡片
  if (pick && !pick.home && pick.c && facing(pick.c.v) > 0.02 && !mobile) {
    const [x, y] = project(pick.c.v), r = cardPos;
    hx.strokeStyle = h.pickLine; hx.lineWidth = 1;
    hx.beginPath(); hx.arc(x, y, 6, 0, TAU); hx.stroke();
    const ex = r.left - 1, ey = r.top + 22;
    hx.beginPath(); hx.moveTo(x + 6, y); hx.lineTo(ex - 14, ey); hx.lineTo(ex, ey); hx.stroke();
  }
  // 刚有人来的城市：标个名字（机器带上网络名）
  const placed = [homeBox], mb = homeVis && h.markBox?.(G);
  if (mb) placed.push(mb);                 // 画法在上海旁边放的东西（水墨的印）：弧的出处和城市名都让开
  if (!mobile) placed.push([W - 330, 0, 330, H], [0, 0, 330, 260]);
  else placed.push([0, 0, W, mastBottom + 4], [0, sideTop - 14, W, H]);
  const labeled = arcLabels(G, placed);
  hx.save(); if (h.shadow) { hx.shadowColor = h.shadow; hx.shadowBlur = 6; }
  const recent = clockNow < quietLabelsUntil ? [] : [...cities.values()].filter(c => !c.home && !labeled.has(c) && (clockNow - c.last < 5200 || (hover && hover.c === c)) && facing(c.v) > 0.05 && !(pick && pick.c === c))
    .sort((a, b) => (hover && hover.c === b) - (hover && hover.c === a) || (b.human * 6 + b.bot) - (a.human * 6 + a.bot)).slice(0, mobile ? 3 : 6);
  hx.textBaseline = 'middle';
  for (const c of recent) {
    const hov = hover && hover.c === c;
    const [x, y] = project(c.v), age = hov ? 0.3 : (clockNow - c.last) / 5200, a = age < .08 ? age / .08 : 1 - Math.max(0, (age - .55) / .45);
    const bot = hov ? c.human === 0 : c.lastKind !== 'human';
    const sub = bot ? `${[...c.orgs.entries()].sort((p, q) => q[1] - p[1])[0]?.[0] || ''} ×${n0(c.bot)}` : `${n0(c.human)}`;   // 机器的次数和弧的出处一样写 ×N
    const left = x > cx + rpx * 0.55, dx = left ? -1 : 1, box = [left ? x - 160 : x, y - 30, 160, 24];
    if (!hov && placed.some(b => box[0] < b[0] + b[2] && box[0] + box[2] > b[0] && box[1] < b[1] + b[3] && box[1] + box[3] > b[1])) continue;
    placed.push(box);
    const col = bot ? h.cityBot : h.cityHuman;
    hx.globalAlpha = hudA * a;
    hx.strokeStyle = rgbaA(col, 0.45); hx.lineWidth = 1;
    hx.beginPath(); hx.moveTo(x + dx * 4, y - 4); hx.lineTo(x + dx * 14, y - 16); hx.lineTo(x + dx * 22, y - 16); hx.stroke();
    hx.textAlign = left ? 'right' : 'left';
    hx.font = `${h.cityWeight || 400} ${h.citySize || 11}px ${h.font}`;
    const w = hx.measureText(c.name).width;
    hx.fillStyle = rgbaA(col, 0.92);
    text(c.name, x + dx * 26, y - 16);
    hx.font = `10px ${h.mono}`; hx.fillStyle = rgbaA(h.cityNum, 0.7);
    text(sub, x + dx * (26 + w + 6), y - 16);
  }
  hx.restore();
  hx.globalAlpha = hudA;
  h.over?.(G);
  hx.restore();
}

// ───────────────────────── 画一帧场景（一种风格）─────────────────────────
const NOLIFT = { land: 0, arc: 0, ring: 0, glow: 0, lights: 0 };
function fillGlow(S) {
  let n = 0;
  const put = (p, c, x, y, role) => { if (n >= GLOW_MAX) return; glowData.set([p[0], p[1], p[2], c[0], c[1], c[2], x, y, role], n * 9); n++; };
  const t = clockNow / 1000, P = S.pal, L = S.lift || NOLIFT;
  for (const c of cities.values()) {
    if (c.home) continue;
    const fresh = Math.max(0, 1 - (clockNow - c.last) / 2200), p = scale(c.v, 1.004 + L.glow), hum = c.lastKind === 'human';
    if (c.human) put(p, P.heat ? P.heat(glowOf(c.human), false) : P.cityHuman, glowOf(c.human), fresh * hum, 0);
    if (c.bot) put(p, P.heat ? P.heat(glowOf(c.bot), true) : P.cityBot, glowOf(c.bot), fresh * !hum, 1);
    if (pick && pick.c === c) put(p, c.human ? P.cityHuman : P.cityBot, REDUCED ? 0.8 : 0.6 + 0.25 * Math.sin(t * 3), 0, 9);
  }
  for (const a of arcs) for (const hd of a.heads) {        // 彗星头：大小按字节
    const p = arcPoint(a, hd.cur, L.arc), k = Math.min(1, Math.log10(10 + hd.b / 64) / 3.2), cc = colorsOf(S, hd.m);
    if (a.kind === 'human') put(p, cc.shell, k, 0, 2);
    else if (a.kind === 'disguise') { put(p, cc.shell, k, 0, 3); put(p, cc.core, k, 0, 4); }
    else put(p, cc.core, k, 0, 5);
  }
  const br = REDUCED ? 0.8 : 0.75 + 0.15 * Math.sin(t * 1.3), hp = scale(HOME, 1.005 + L.glow), hk = hudK();   // 锁着时上海不亮
  if (hk > 0) { put(hp, P.home, br * hk, 0, 6); put(hp, P.home, hk, 0, 7); }   // 有的画法芯的透明度是写死的，只能不画
  for (const s of shards) {
    const age = (clockNow - s.t0) / s.life, k = 1 - Math.pow(1 - age, 2.2);
    put(add(s.p, scale(s.v, k)), colorsOf(S, s.m).core, 1 - age, 0, 8);
  }
  return n;
}
const ADD = [1, 1], OVER = [1, 0x0303];     // gl.ONE / gl.ONE_MINUS_SRC_ALPHA
const blendOf = k => k === 'add' ? ADD : OVER;
const headU = new Float32Array(4), headK = new Float32Array(4), headC = new Float32Array(12), headS = new Float32Array(12);
// 切换时两种风格各画一整屏太贵：先在深度里把“反正看不见”的那块（旧风格的圈内、新风格的圈外）填成最近，后面的东西在那里都过不了深度测试
const pCull = program(`void main(){ vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); gl_Position = vec4(p, -1., 1.); }`,
  `uniform vec3 uC; uniform float uIn; out vec4 o; void main(){ float d = length(gl_FragCoord.xy - uC.xy) - uC.z; if ((uIn > .5) == (d > 0.)) discard; o = vec4(0.); }`);
function depthCull(c) {
  gl.useProgram(pCull.p); gl.uniform3f(pCull.u('uC'), c.x, c.y, c.r); gl.uniform1f(pCull.u('uIn'), c.inside ? 1 : 0);
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.ALWAYS); gl.depthMask(true); gl.colorMask(false, false, false, false); gl.disable(gl.BLEND);
  gl.bindVertexArray(null); gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.colorMask(true, true, true, true); gl.depthFunc(gl.LEQUAL);
}
function renderScene(S, sun, ms, cull) {
  if (!GL_OK || glLost) return;
  const P = ready(progs(S)), ink = S.ink ? 1 : 0, t = clockNow / 1000, L = S.lift || NOLIFT, R = S.rings || {};
  const mixB = ink ? OVER : ADD;
  gl.viewport(0, 0, cv.width, cv.height);
  gl.depthMask(true); gl.clearColor(...S.clear, S.clearA ?? 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);   // 离屏缓冲不会自动清，深度写开着才清得掉
  if (cull) depthCull(cull);
  const common = p => { gl.useProgram(p.p); gl.uniformMatrix4fv(p.u('uVP'), false, VP); gl.uniform3fv(p.u('uCam'), CAM); gl.uniform3fv(p.u('uSun'), sun); gl.uniform3fv(p.u('uHome'), locked ? [0, 0, 0] : HOME); gl.uniform1f(p.u('uTime'), t); };
  const textures = p => {
    if (S.needsElev) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, ensureElev()); gl.uniform1i(p.u('uElev'), 0); }
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, toneTex); gl.uniform1i(p.u('uTone'), 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, cloudTex); gl.uniform1i(p.u('uCloud'), 3);
    if (S.needsCoast) { gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, ensureCoast()); gl.uniform1i(p.u('uCoast'), 4); }
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, earthTex); gl.uniform1i(p.u('uEarth'), 6);
    gl.uniform1f(p.u('uEarthK'), earthT0 ? Math.min(1, (clockNow - earthT0) / 1000) : 0);
    gl.uniform1f(p.u('uCloudK'), cloudT0 ? Math.min(1, (clockNow - cloudT0) / 1500) : 0);
    gl.activeTexture(gl.TEXTURE0);
  };
  if (S.clouds && (earthOn || !skyBusy && skyTex.size)) ensureClouds();     // 锁着不画地球：云图等星空图下完再下
  const lin = c => S.linear ? c.map(v => v ** 2.2) : c;     // 线性光照的风格（深空）：调色板是显示色，进场景前换成线性
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD);
  // 天的图，再上面是亮星（真实星表，只有水墨画）
  const mw = S.sky && skyMap(S.sky);
  if (mw) {
    gl.depthMask(false); gl.blendFunc(...mixB); gl.useProgram(pSky.p);
    gl.uniform2f(pSky.u('uRes'), cv.width, cv.height); gl.uniform4fv(pSky.u('uPr'), SKY_PR);
    gl.uniform4f(pSky.u('uRect'), SKY_RECT.x0, SKY_RECT.x1, SKY_RECT.y0, SKY_RECT.y1);
    gl.uniform1f(pSky.u('uK'), S.sky.a * Math.min(1, (clockNow - mw.t0) / 1500));
    gl.uniform1f(pSky.u('uInk'), ink); gl.uniform1f(pSky.u('uLin'), S.linear ? 1 : 0); gl.uniform3fv(pSky.u('uTint'), S.sky.tint || [1, 1, 1]);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, mw.tex); gl.uniform1i(pSky.u('uMW'), 5); gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(null); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  if (S.stars.a > 0) {
    gl.depthMask(false); gl.blendFunc(...mixB);
    gl.useProgram(pStar.p); gl.uniformMatrix4fv(pStar.u('uVP'), false, SKY_VP); gl.uniform1f(pStar.u('uPx'), DPR);
    gl.uniform1f(pStar.u('uGmst'), SKY_GMST); gl.uniform1f(pStar.u('uK'), S.stars.a); gl.uniform1f(pStar.u('uInk'), ink);
    gl.uniform3fv(pStar.u('uTint'), S.stars.tint || [1, 1, 1]); gl.uniform1f(pStar.u('uTintK'), S.stars.tint ? 1 : 0); gl.uniform1f(pStar.u('uLin'), S.linear ? 1 : 0);
    gl.bindVertexArray(vStar); gl.drawArrays(gl.POINTS, 0, NSTAR);
  }
  const drawSurface = under => {
    gl.depthMask(true); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
    if (under) gl.blendFunc(gl.ONE_MINUS_DST_ALPHA, gl.ONE); else gl.disable(gl.BLEND);      // 垫在下面：dst + src·(1 − dst.a)
    common(P.surface); textures(P.surface);
    gl.bindVertexArray(P.vSurface); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sphere.ib);
    gl.drawElements(gl.TRIANGLES, sphere.n, gl.UNSIGNED_INT, 0);
    gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND);
  };
  const drawLand = () => {
    if (heatDirty) { gl.bindBuffer(gl.ARRAY_BUFFER, landHeatBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, heat); heatDirty = false; }
    const dd = Math.max(0.05, camDist - 1);
    for (const Lp of P.land) {
      if (Lp.blend === 'max') { gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE); } else { gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(...blendOf(Lp.blend)); }
      gl.depthMask(Lp.depth);
      common(Lp.p); if (S.needsElev) textures(Lp.p); gl.uniform1f(Lp.p.u('uSize'), Math.max(1.6, Math.min(3.4, rpx / 150)) * DPR); gl.uniform2f(Lp.p.u('uRes'), cv.width / 2, cv.height / 2);
      gl.uniform1f(Lp.p.u('uGap'), rpx * DPR * 0.5 * D2R); gl.uniform1f(Lp.p.u('uLift'), L.land);
      gl.uniform1f(Lp.p.u('uDz'), 0.0135 * 0.05 / (dd * dd));     // 鼓包高度（一个点的世界半径）换算成深度差
      gl.bindVertexArray(Lp.v); gl.drawArrays(gl.POINTS, 0, NL);
    }
    gl.blendEquation(gl.FUNC_ADD); gl.depthMask(false);
  };
  // 海和陆地：一般先海后陆；水墨是先在空画布上叠陆地的墨，再把海（纸）垫到下面
  if (!earthOn) {}                         // 锁着：只有天
  else if (S.surfaceUnder) { gl.disable(gl.DEPTH_TEST); drawLand(); gl.enable(gl.DEPTH_TEST); drawSurface(true); }
  else { drawSurface(false); drawLand(); }
  gl.depthMask(false);
  if (!earthOn) { gl.bindVertexArray(null); return; }
  // 城市夜光：NASA Black Marble，只在夜半边亮，黄昏里慢慢点起来；长什么样由风格定
  gl.blendFunc(...blendOf(S.glsl.lights.blend));
  common(P.lights); gl.uniform1f(P.lights.u('uPx'), DPR * Math.max(0.9, Math.min(2.4, rpx / 260))); gl.uniform1f(P.lights.u('uK'), 0.85); gl.uniform1f(P.lights.u('uLift'), L.lights);
  gl.bindVertexArray(P.vLights); gl.drawArrays(gl.POINTS, 0, NLI);
  // 大气：画大气壳的背面
  if (P.atmo && S.glsl.atmoRay) {            // 大气 + 云：按视线穿过大气壳算（壳在相机外面时画正面，钻进壳里时画背面）
    const AR = S.glsl.atmoR || 1.08;
    gl.blendFunc(...OVER); gl.enable(gl.CULL_FACE); gl.cullFace(camDist > AR * 1.01 ? gl.BACK : gl.FRONT);
    common(P.atmo); textures(P.atmo); gl.uniform1f(P.atmo.u('uAR'), AR); gl.bindVertexArray(P.vAtmo); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sphere.ib);
    gl.drawElements(gl.TRIANGLES, sphere.n, gl.UNSIGNED_INT, 0);
    gl.disable(gl.CULL_FACE);
  } else if (P.atmo) {
    gl.blendFunc(...blendOf(S.glsl.atmoBlend || 'add')); gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT);
    common(P.atmo); gl.bindVertexArray(P.vAtmo); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sphere.ib);
    gl.drawElements(gl.TRIANGLES, sphere.n, gl.UNSIGNED_INT, 0);
    gl.disable(gl.CULL_FACE);
  }
  // 地面上的圈：门 + 涟漪
  gl.blendFunc(...mixB);
  gl.useProgram(pRing.p); gl.uniformMatrix4fv(pRing.u('uVP'), false, VP); gl.uniform1f(pRing.u('uInk'), ink); gl.uniform1f(pRing.u('uLift'), L.ring); gl.uniform1f(pRing.u('uDry'), R.dry || 0);
  gl.bindVertexArray(vRing);
  const at = (p, e1, e2) => { gl.uniform3fv(pRing.u('uP'), p); gl.uniform3fv(pRing.u('uE1'), e1); gl.uniform3fv(pRing.u('uE2'), e2); };
  const ring = (r, k, a, th, fill, col) => {
    gl.uniform1f(pRing.u('uR'), r); gl.uniform1f(pRing.u('uK'), k); gl.uniform1f(pRing.u('uA'), a);
    gl.uniform1f(pRing.u('uTh'), th); gl.uniform1f(pRing.u('uFill'), fill); gl.uniform3fv(pRing.u('uCol'), lin(col));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  const thK = R.th || 1, aK = R.a || 1, Pl = S.pal, hk = hudK();
  const flashCol = clockNow < quietLabelsUntil ? Pl.gate : Pl.bad;   // 解锁那一捆弧落地时门亮一下，不用报警的红
  at(HOME, E1, E2);
  ring(SHIELD * 1.06, 0.943, ((Pl.gateA ?? 0.30) + 0.9 * shieldFlash) * hk, R.gateTh || 0.012, 0, mix3(Pl.gate, flashCol, Math.min(1, shieldFlash)));   // 门
  for (const r of ripples) {
    const age = (clockNow - r.t0) / r.dur, af = r.bot ? 0.42 : 1;
    const bk = R.bounce ? 1 - Math.exp(-age * 7) * Math.cos(age * 14) : -1;     // 黏土：圈先冲过头再弹回来
    at(r.at, r.e1, r.e2);
    if (r.kind === 'shield') ring(SHIELD * 1.06 * (1 + age * 0.25), 0.943, (1 - age) * 0.9, 0.02, 0, flashCol);
    else if (r.kind === 'arrive') { const k = bk >= 0 ? bk : 1 - Math.pow(1 - Math.min(1, age * 1.6), 3); ring(r.size, Math.max(0.04, Math.min(0.97, k * 0.96)), Math.pow(1 - age, 1.2) * 1.2 * af * aK, 0.035 * thK, 0.05 * (1 - age), siteCol(Pl, r.m.site)); }
    else { const k = bk >= 0 ? bk : 1 - Math.pow(1 - age, 2.4); ring(r.size, Math.max(0.04, Math.min(0.97, k * 0.92)), Math.pow(1 - age, 1.4) * 0.7 * aK, 0.05 * thK, 0.10, colorsOf(S, r.m).shell); }
  }
  // 弧
  gl.blendFunc(...mixB);
  gl.useProgram(P.arc.p); gl.uniformMatrix4fv(P.arc.u('uVP'), false, VP);
  gl.uniform2f(P.arc.u('uRes'), cv.width / 2, cv.height / 2); gl.uniform3fv(P.arc.u('uB'), HOME);
  gl.uniform1f(P.arc.u('uInk'), ink); gl.uniform1f(P.arc.u('uBase'), S.arc.base ?? 1);
  gl.uniform1f(P.arc.u('uLift'), L.arc); gl.uniform1f(P.arc.u('uTaper'), S.arc.taper ? 1 : 0);
  gl.uniform1f(P.arc.u('uPxRad'), rpx * DPR); gl.uniform1f(P.arc.u('uTime'), REDUCED ? 0 : t % 3600);   // 给按像素画的画法（深空）：每弧度多少设备像素、时间
  gl.bindVertexArray(P.vArc);
  const arcDim = 1 - 0.4 * Math.min(1, Math.max(0, (cam.zoom - 1.3) / 1.2)), [w0, w1] = S.arc.w, [b0, b1] = S.arc.wb || [0, 0];
  const caseA = S.arc.caseA || 0, casePx = (S.arc.casePx || 2) * DPR, hold = S.arc.hold || 0;
  gl.uniform1f(P.arc.u('uCaseA'), caseA); gl.uniform3fv(P.arc.u('uCaseC'), S.arc.caseC || [1, 1, 1]);
  for (const a of arcs) {
    if (a.fade <= 0) continue;
    headU.fill(-1); headK.fill(0); headC.fill(0); headS.fill(0);
    for (let j = 0; j < a.heads.length && j < 4; j++) {
      const hd = a.heads[j], cc = colorsOf(S, hd.m);
      headU[j] = hd.cur; headK[j] = hd.k; headC.set(cc.core, j * 3); headS.set(cc.shell, j * 3);
    }
    const born = Math.min(1, (clockNow - a.born) / 250), bw = Math.min(1, Math.log10(1 + a.b / 1024) / 2.5);     // 弧的粗细按字节
    gl.uniform3fv(P.arc.u('uA'), a.from); gl.uniform1f(P.arc.u('uOm'), a.om); gl.uniform1f(P.arc.u('uH'), a.h);
    const dense = a.bot ? Math.log2(1 + a.rate / 3) : 0;          // 机器按网络聚合后，来得越密弧越粗越亮
    const wPx = (a.bot ? w1 + b1 * bw : w0 + b0 * bw) * DPR * Math.min(S.arc.denseW || 3.2, 1 + 0.45 * dense);
    gl.uniform1f(P.arc.u('uW'), wPx); gl.uniform1f(P.arc.u('uCase'), caseA ? (wPx + casePx) / wPx : 1);
    const fv = hold ? Math.min(1, a.fade * hold) : a.fade * a.fade;   // 浅底的画法：褪色前一段保持全亮，再一路淡掉（不然弧一停就只剩一抹影子）
    gl.uniform1f(P.arc.u('uDraw'), a.drawn); gl.uniform1f(P.arc.u('uFade'), fv * born * arcDim * Math.min(1.7, 1 + 0.2 * dense)); gl.uniform1f(P.arc.u('uEnergy'), Math.min(1, a.energy + 0.15 * dense));
    gl.uniform1f(P.arc.u('uBot'), a.bot ? 1 : 0); gl.uniform1f(P.arc.u('uSeed'), a.seed);
    gl.uniform1f(P.arc.u('uRate'), a.fadeAt == null ? Math.min(1, Math.max(0, a.rate - 1) / 14) : 0);      // 这条线上最近十来秒来了多少：只有一条时不出粒子，越密越多；没有包在飞了就停
    gl.uniform1fv(P.arc.u('uHead'), headU); gl.uniform1fv(P.arc.u('uHeadK'), headK); gl.uniform3fv(P.arc.u('uHeadC'), headC); gl.uniform3fv(P.arc.u('uHeadS'), headS);
    gl.uniform3fv(P.arc.u('uCol'), colorsOf(S, a.m).line);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, (SEG + 1) * 2);
  }
  // 光点
  const ng = fillGlow(S), Gs = S.glow || {};
  gl.bindBuffer(gl.ARRAY_BUFFER, glowBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, glowData, 0, ng * 9);
  common(P.glow); gl.uniform1f(P.glow.u('uPx'), DPR * Math.max(0.8, Math.min(1.6, rpx / 300))); gl.uniform1f(P.glow.u('uInk'), ink);
  gl.uniform1f(P.glow.u('uLift'), L.glow); gl.uniform1f(P.glow.u('uDayDim'), Gs.dayDim ?? 0.55); gl.uniform1f(P.glow.u('uScale'), Gs.scale || 1); gl.uniform1f(P.glow.u('uA'), Gs.a || 1);
  gl.bindVertexArray(P.vGlow); gl.drawArrays(gl.POINTS, 0, ng);
  gl.bindVertexArray(null);
}
// 画一种风格的场景到它那套缓冲的第 i 张纹理（高动态范围的顺手生成 mip，给后期的光晕用）
function drawTo(S, i, sun, ms, cull) {
  const t = targets(S);
  gl.bindFramebuffer(gl.FRAMEBUFFER, t.ms); renderScene(S, sun, ms, cull);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fbo[i]);
  gl.blitFramebuffer(0, 0, cv.width, cv.height, 0, 0, cv.width, cv.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  if (t.levels > 1) { gl.bindTexture(gl.TEXTURE_2D, t.tex[i]); gl.generateMipmap(gl.TEXTURE_2D); }
}
function composite(S, i, mode, mask) {
  const p = progs(S).post, [gx, gy] = project([0, 0, 0]);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, cv.width, cv.height);
  gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
  if (mode) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); } else gl.disable(gl.BLEND);
  gl.useProgram(p.p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, targets(S).tex[i]); gl.uniform1i(p.u('uTex'), 0);
  gl.uniform1f(p.u('uTime'), clockNow / 1000); gl.uniform1f(p.u('uMode'), mode);
  gl.uniform4f(p.u('uGlobe'), gx * DPR, (H - gy) * DPR, earthOn ? rpx * DPR : 0, DPR);     // 地球在屏幕上的圆心、半径（设备像素，y 朝上）
  if (mask) {
    gl.uniform3f(p.u('uMask'), mask.x * DPR, (H - mask.y) * DPR, mask.r * DPR); gl.uniform1f(p.u('uFeather'), mask.f * DPR);
    gl.uniform3fv(p.u('uSeam'), mask.seam); gl.uniform1f(p.u('uFade'), mask.fade ?? 1); gl.uniform1f(p.u('uNoise'), mask.noise || 0);
  }
  gl.bindVertexArray(null); gl.drawArrays(gl.TRIANGLES, 0, 3);
}

// 预热：编好的风格按真实的状态在屏幕外画一遍（剪到 1 个像素），驱动趁这时把各个渲染管线建好，第一次切过去就不会顿一下
// 顺带把这种风格要的字体（画布和网页里）、它自己存着的大图先备好
const warmQ = [], fontProbe = document.createElement('div'), fontCtx = document.createElement('canvas').getContext('2d');
fontProbe.setAttribute('aria-hidden', 'true'); fontProbe.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none';
document.body.append(fontProbe);
function warm(S, sun, ms) {
  for (const f of [S.hud.font, S.hud.mono]) {
    fontCtx.font = `12px ${f}`; fontCtx.fillText('服务器监控 ' + PLACE.city + ' ' + HOST.short + ' 0123', 0, 12);
    const sp = document.createElement('span'); sp.style.fontFamily = f; sp.textContent = '服务器监控 ' + PLACE.city + ' ' + HOST.short + ' 0123'; fontProbe.append(sp);
  }
  S.warm?.(DPR, mobile);
  gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, 1, 1);
  drawTo(S, 1, sun, ms, { x: 0, y: 0, r: 0, inside: true });
  composite(S, 1, 0); composite(S, 1, 1, { x: 0, y: 0, r: 0, f: 1, seam: [0, 0, 0], noise: 0 });
  gl.disable(gl.SCISSOR_TEST);
}

// ───────────────────────── 每一帧 ─────────────────────────
let prevFrame = performance.now(), lastCard = 0, rafId = 0, hiddenAt = 0, frameGap = 0;
const ECO_GAP = 48, REDUCED_GAP = 42;   // 省电 ~20.8fps；减弱动画静止 ~24fps
const isPageHidden = () => document.visibilityState === 'hidden' || document.hidden;
function targetFrameGap() {
  if (document.documentElement.classList.contains('inspecting')) return ECO_GAP;
  if (document.body.classList.contains('economy')) return ECO_GAP;
  const interacting = dragging || ptrs.size > 0 || userActive();
  const T = layoutTarget(), capT = 3.2;
  const targetLift = mobile ? 0 : +document.documentElement.dataset.globeLift || 0;
  const ctrlZoomT = REDUCED ? 1 : (ctrlCamActive ? 0.96 : 1);
  const settled = Math.abs(T.cx - curCx) < 0.5 && Math.abs(T.cy - curCy) < 0.5 && Math.abs(T.r - curR) < 0.5
    && Math.abs(capT - zoomCap) < 0.002 && Math.abs(targetLift - lift) < 0.001
    && Math.abs(ctrlZoomT - ctrlZoom) < 0.0005;
  if (interacting || SB || !introDone() || !settled) return 0;
  if (REDUCED) return REDUCED_GAP;
  return 0;
}
function scheduleFrame() {
  if (rafId || isPageHidden()) return;
  rafId = requestAnimationFrame(frame);
}
function pauseLoop() {
  if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  if (!hiddenAt) hiddenAt = performance.now();
}
function resumeLoop() {
  if (isPageHidden()) return;
  const awayMs = hiddenAt ? performance.now() - hiddenAt : 0;
  hiddenAt = 0;
  prevFrame = performance.now();
  frameGap = 0;
  lastText = 0; lastHist = 0;
  if (awayMs > 1000) panelsDirty = true;
  if (awayMs > 60000 && viewKey === today.key) loadMetrics(viewKey);
  scheduleFrame();
}
document.addEventListener('visibilitychange', () => {
  if (isPageHidden()) pauseLoop();
  else resumeLoop();
});

const easeIO = k => k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
function frame(now) {
  rafId = 0;
  if (isPageHidden()) return;
  const wantGap = targetFrameGap();
  if (wantGap <= 0) frameGap = 0;
  else if (wantGap < frameGap || document.body.classList.contains('economy')) frameGap = wantGap;
  else frameGap = Math.min(wantGap, frameGap + Math.max(4, (wantGap - frameGap) * 0.25));
  if (frameGap > 0 && now - prevFrame < frameGap) { scheduleFrame(); return; }
  const dt = Math.min(0.1, (now - prevFrame) / 1000); prevFrame = now; clockNow = now;
  if (introT0 == null) { introT0 = now; framed = true; document.getElementById('boot')?.remove(); }
  const started = clockNow - introT0 > introMs * 0.55;
  if (started) advance(dt);
  directorTick();
  camera(dt);
  const zoomed = cam.zoom > 1.25 || !!pick;
  if (zoomed !== document.body.classList.contains('zoomed')) document.body.classList.toggle('zoomed', zoomed);
  update(dt);
  const ms = lightT() * 1000, sun = sunDir(ms);

  let k = SB ? (clockNow - trT0) / TR_MS : 0;
  if (SB && k >= 1) { SA = SB; SB = null; k = 0; }
  if (warmQ.length && !SB) warm(warmQ.shift(), sun, ms);
  hx.setTransform(DPR, 0, 0, DPR, 0, 0); hx.clearRect(0, 0, W, H);
  if (!SB) { drawTo(SA, 0, sun, ms); composite(SA, 0, 0); drawHud(SA, null); }
  else {
    const [hx0, hy0] = facing(HOME) > 0 ? project(HOME) : project([0, 0, 0]);
    const far = Math.max(Math.hypot(hx0, hy0), Math.hypot(W - hx0, hy0), Math.hypot(hx0, H - hy0), Math.hypot(W - hx0, H - hy0));
    const noise = SB.trans?.noise ?? 0.12, f = REDUCED ? 1 : 28 * (1 + noise), r = easeIO(Math.min(1, k)) * (far + f * (1.2 + 2.4 * noise));
    const seam = SB.accent || SB.pal.home, mask = { x: hx0, y: hy0, r, f, seam, noise };
    // 圈的边缘随噪声最多进出 3.36·noise·f；再留 16 个设备像素给后期里取邻近像素的效果（色散、辉光）
    const cx = hx0 * DPR, cy = (H - hy0) * DPR, wob = 3.36 * noise * f * DPR + 16, rIn = (r - f) * DPR - wob, rOut = r * DPR + wob;
    drawTo(SA, 0, sun, ms, !REDUCED && rIn > 0 && { x: cx, y: cy, r: rIn, inside: true });
    drawTo(SB, 1, sun, ms, !REDUCED && { x: cx, y: cy, r: rOut, inside: false });
    if (REDUCED) { composite(SA, 0, 0); composite(SB, 1, 2, { x: 0, y: 0, r: 0, f: 1, seam, fade: Math.min(1, k) }); }
    else { composite(SA, 0, 3, mask); composite(SB, 1, 1, mask); }
    if (REDUCED) { hx.globalAlpha = 1 - k; drawHud(SA, null); hx.globalAlpha = k; drawHud(SB, null); hx.globalAlpha = 1; }
    else { drawHud(SA, { x: hx0, y: hy0, r: r - f * 0.5, inside: false }); drawHud(SB, { x: hx0, y: hy0, r: r - f * 0.5, inside: true }); }
  }
  placeCard();
  pumpFlow();
  if (now - lastText > 120) { lastText = now; refreshText(); }
  if (now - lastHist > 400) { lastHist = now; routeLabel(); drawHist(); refreshLists(); refreshQuiet(); if (!live) refreshDownAt(); }
  if (now - lastPanels > (panelsDirty ? 1000 : 15000)) { lastPanels = now; panels(); syncUi(); }
  else if (!live && Math.abs(simT - rigT) >= 30) updRig();     // 回放：左栏的数字和曲线上的竖线跟着播放头走（播放头走 30 秒换一次）   // 状态层的“停了多久”也要走
  if (pick?.c && now - lastCard > 600) {
    lastCard = now;
    if (!cardEl.contains(document.activeElement)) renderCityCard(true);
  }
  scheduleFrame();
}

resize();
// 开场就是此刻：今天到现在为止的访问先静静地过一遍（城市灯先亮起来），之后来一条放一条。
// 测试和截图用：?d=YYYY-MM-DD 放那一天，?t=小时 从今天的那个钟点回放，?speed= 倍速
sumToday(); applyState(B.state, true);
speed = +Q.get('speed') || (REDUCED ? 60 : 600);
live = true; setDay(today.key, today.events, nowS() - LAG);
applyDom(SA, false);
catLast.disguise = catLast.country = performance.now() - 20000;   // 开场先让人和扫描器说话，机器的“第一次”晚一点再讲
// 有数据了：处理 ?d= ?t=、开轮询。不锁时开场就调，锁着时登录对了（openUp）再调
function goLive(cursor, delay) {
  // ?d= 和 ?t= 一起用：先换到那一天，再跳到那天的那个钟点（pickDay 带上时刻，不会被重置回 00:00）
  const qd = /^\d{4}-\d{2}-\d{2}$/.test(Q.get('d') || '') ? Q.get('d') : null, qt = Q.has('t') ? +Q.get('t') * 3600 : null;
  if (qd && qd !== today.key) pickDay(qd, qt);
  else if (qt != null) { live = false; seek(T0 + qt); syncUi(); }
  setTimeout(() => { clockNow = performance.now(); const id = [...DOWN].find(k => siteState[k]?.state === 'down'); if (id) propose('down', 5, '停机', downText(id), null); }, delay);
  startLive(feed, cursor, { onLive, onStatus: ok => { liveOk = ok; syncUi(); } });
  startState(feed, { onState: st => applyState(st) });
  startDays(feed, { onDays: updateDays });
}
function updateDays(d) { daysSum = seeDays(d); dayMarks(); panelsDirty = true; }
// 解锁那一刻：最近一小时（人少就放宽到今天）每座城市最近的一次来访，同时飞向上海。远的先起飞、近的后起飞，
// 算好让它们在同一刻落到上海（最多等 3.2 秒，更远的晚一点到）。只画弧（launch），统计在 setDay 里已经静静算过了，不重复计。
// 返回落地的毫秒数
function converge(cap = 2800) {
  if (REDUCED) return 0;
  const now = nowS(), pick1 = since => {
    const by = new Map();
    for (const e of today.events) if (e.t >= since && e.kind !== 'asset') by.set(place(e).key, e);
    return [...by.values()];
  };
  let evs = pick1(now - 3600); if (evs.length < 8) evs = pick1(0);
  evs = evs.map(e => ({ e, c: cityOf(e), kind: kindOf(e) })).filter(x => !x.c.home)
    .map(x => ({ ...x, ms: travelMs(Math.acos(Math.min(1, dot(x.c.v, HOME)))) })).sort((a, b) => b.ms - a.ms).slice(0, MAX_ARCS - 10);
  const land = Math.min(evs[0]?.ms || 0, cap) + 400;
  for (const x of evs) setTimeout(() => launch(x.e, x.c, x.kind), Math.max(0, land - x.ms));
  return evs.length ? land : 0;
}
// 登录对了（lock.js 里登录栏对开、两半让开一道缝时调）：取真实数据，换掉开场时那份空的。地球从两半中间推近（重放一遍开场，压到 3 秒）；
// 推近过半，IP 翻出来、弧线起飞（opening，落地最多等 1.6 秒）；落地那一刻（unlockT0）门、外圈、状态、计数、两栏、时间轴依次出来（unlocking）
let unlockP = null;                        // 服务器认了账号密码就先去取数据（lock.js 的 onVerified），栏裂开时多半已经到了
const FLY_MS = REDUCED ? 0 : 3000;
async function openUp() {
  const R = await (unlockP || unlockFeed(waitNote)), root = document.documentElement;
  if (R.now) skew = R.now - Date.now() / 1000;
  today.key = dayKey(R.now); today.events = prepare(R.day.events || []); today.next = []; daysSum = seeDays(R.days);
  sumToday(); applyState(R.state, true);
  live = true; setDay(today.key, today.events, nowS() - LAG);
  earthOn = true; introFrom = 0.05; introMs = FLY_MS; introT0 = performance.now();
  if (wantS !== SD()) setStyle(wantS.id);  // 平时用水墨：宣纸从地球的位置晕开
  setTimeout(() => {
    root.classList.replace('locked', 'opening');
    flipTo(ipEl, ipEl.innerHTML);
    const land = converge(1200), t0 = performance.now();
    unlockT0 = t0 + land; quietLabelsUntil = t0 + land + 3000;
    goLive(R.day.cursor, land + 1800);
    panelsDirty = true; syncUi();
    setTimeout(() => {
      locked = false; lstEl.hidden = true;
      root.classList.replace('opening', 'unlocking');
      nav?.sync();
      setTimeout(() => root.classList.remove('unlocking'), 3400);
    }, land);
  }, FLY_MS * 0.5);
}
const lockEl = document.getElementById('lock'), lstEl = document.getElementById('lst');
// 登录栏对开时两半滑去的地方：左右两栏的中线（手机上两栏不在左右，就滑出屏幕）
function lockTargets() {
  if (mobile) return {};
  const c = el => { const r = el?.getBoundingClientRect(); return r && r.width ? r.left + r.width / 2 : undefined; };
  return { left: c(document.querySelector('.rig')), right: c(document.querySelector('.side')) };
}
// 登录着打开：第一帧等深空的地表和云都到了再出来，地球一露面就是完整的（不先出模糊的旧地色、云再晚一两秒补上）；最多等 15 秒
if (!locked && SA.clouds) await Promise.race([Promise.all([earthReady, ensureClouds()]), new Promise(r => setTimeout(r, 15000))]);
if (!locked) goLive(B.day.cursor, INTRO_MS * 0.8 + 300);
else { lstEl.hidden = false; createLock(lockEl, lstEl, { onVerified: () => { unlockP = unlockFeed(waitNote); }, onOk: openUp, targets: lockTargets }); }
document.body.classList.toggle('intro', !!INTRO_MS); document.body.classList.toggle('ready', !INTRO_MS);   // 页面一开始就是 intro（刊头侧栏先藏着），省得闪一下
setTimeout(() => document.body.classList.replace('intro', 'ready'), INTRO_MS * 0.6);
if (!isPageHidden()) rafId = requestAnimationFrame(t => { rafId = 0; prevFrame = t; frame(t); });
else hiddenAt = performance.now();
// 其余风格的着色器趁空闲先编好，第一次切换时就不会卡一下；要海拔的风格顺便把海拔纹理做好
const idle = window.requestIdleCallback || (f => setTimeout(f, 200));
if (GL_OK) STYLES.forEach((S, i) => setTimeout(() => idle(() => { ready(progs(S)); if (S.needsElev) ensureElev(); if (S.needsCoast) warmCoast(() => warmQ.push(S)); else warmQ.push(S); }), 1500 + i * 350));
// look：测试和截图用，把镜头停在某处
const look = (lat, lon, zoom = 1) => { cam.lat = lat; cam.lon = lon; cam.zoom = zoom; userUntil = Infinity; directorFocus = null; };
window.__globe = {
  ingest, seek, setSpeed, setPlaying, setStyle, look, choose, hitTest, project, cities: () => cities, home: HOME,
  pickDay, setLive, openCalendar: () => cal.open(), get day() { return viewKey; }, get live() { return live; }, get events() { return EV.length; }, get dayMs() { return lastDayMs; },
  get style() { return SD().id; }, get simT() { return simT; }, get speed() { return speed; }, get arcs() { return arcs.length; }, get caption() { return caption && caption.text; },
  get disc() { const [x, y] = project([0, 0, 0]); return { x, y, r: rpx }; },     // 测试用：地球此刻在屏幕上的圆心和半径（不含大气）
};

// 暗房字幕无框纯文字控制层（方案 D · 《潮退见石》双向两拍零叠字动效）：画法、隐私、画质、自动沉浸、沉浸保留、辅助、进入沉浸、安装应用与退出登录。
{
  const { installStudio, TIERS } = await import('./terra-studio.js');
  const studio = installStudio(terraContext());
  const ctrlBtn = document.getElementById('ctrl-btn');
  const terraBtn = document.getElementById('terra');
  const ctrlPop = document.getElementById('ctrl-pop');
  const eyebrowEl = document.getElementById('osd-eyebrow');
  const installBtn = document.getElementById('osd-install');
  const rootEl = document.documentElement;
  const CTRL_PHASE_CLASSES = ['ctrl-tide', 'ctrl-scrim', 'ctrl-show', 'ctrl-exit', 'ctrl-return'];
  const ctrlTimers = new Set();
  let fpsVal = null, fpsRun = 0, ctrlGen = 0, ctrlState = 'closed';

  function clearCtrlTimers() {
    for (const id of ctrlTimers) clearTimeout(id);
    ctrlTimers.clear();
  }

  function scheduleCtrl(fn, delayMs, token) {
    const id = setTimeout(() => {
      ctrlTimers.delete(id);
      if (token !== ctrlGen) return;
      fn();
    }, delayMs);
    ctrlTimers.add(id);
    return id;
  }

  function renderEyebrow() {
    if (!eyebrowEl) return;
    const q = studio.quality || {};
    const tierName = TIERS?.[q.tier]?.name || '精细';
    const ratioTxt = q.ratio ? `${+Number(q.ratio).toFixed(2)}×` : '';
    const fpsTxt = q.eco ? '20 fps' : (fpsVal != null ? `${Math.round(fpsVal)} fps` : '');
    const parts = [tierName, ratioTxt, fpsTxt].filter(Boolean);
    eyebrowEl.textContent = parts.join('  ');
  }

  async function runFpsLoop(token) {
    if (typeof studio.measureFps !== 'function') return;
    while (token === fpsRun && ctrlPop && !ctrlPop.hidden && !locked) {
      const f = await studio.measureFps();
      if (token !== fpsRun || !ctrlPop || ctrlPop.hidden) break;
      if (f != null) { fpsVal = f; renderEyebrow(); }
      else await new Promise(r => setTimeout(r, 1000));
    }
  }

  function closeControl({ instant = false } = {}) {
    if (!ctrlPop) return;
    if (ctrlState === 'closed' && ctrlPop.hidden) return;
    if (ctrlState === 'closing' && !instant) return;
    clearCtrlTimers();
    const token = ++ctrlGen;
    fpsRun++;
    ctrlBtn?.setAttribute('aria-expanded', 'false');

    if (REDUCED || instant) {
      ctrlCamActive = false;
      rootEl.classList.remove('ctrl-open', ...CTRL_PHASE_CLASSES);
      ctrlPop.hidden = true;
      ctrlPop.dataset.state = 'closed';
      ctrlState = 'closed';
      return;
    }

    // 第 1 拍（0–110ms）：居中设置项逆序快速收净透明，首页 HUD 仍完全隐藏（零叠字）
    ctrlState = 'closing';
    ctrlPop.dataset.state = 'closing';
    rootEl.classList.remove('ctrl-show', 'ctrl-return');
    rootEl.classList.add('ctrl-open', 'ctrl-tide', 'ctrl-scrim', 'ctrl-exit');

    // 呼吸留白（110–160ms）：文字归零后径向暗幕散开、地球平滑回位
    scheduleCtrl(() => {
      rootEl.classList.remove('ctrl-scrim');
      ctrlCamActive = false;
    }, 110, token);

    // 第 2 拍（160–270ms）：首页周边按外圈到内圈安静归潮
    scheduleCtrl(() => {
      rootEl.classList.remove('ctrl-tide');
      rootEl.classList.add('ctrl-return');
    }, 160, token);

    // 收尾（270ms）：彻底隐藏设置层并移除 ctrl-open 与过渡态类
    scheduleCtrl(() => {
      ctrlPop.hidden = true;
      ctrlPop.dataset.state = 'closed';
      ctrlState = 'closed';
      rootEl.classList.remove('ctrl-open', ...CTRL_PHASE_CLASSES);
    }, 270, token);
  }

  function openControl() {
    if (locked || !ctrlPop) return;
    if (ctrlState === 'open' || ctrlState === 'opening') return;
    clearCtrlTimers();
    const token = ++ctrlGen;
    const wasTide = rootEl.classList.contains('ctrl-tide');
    const wasScrim = rootEl.classList.contains('ctrl-scrim');
    sync();
    ctrlBtn?.setAttribute('aria-expanded', 'true');
    ctrlPop.hidden = false;
    rootEl.classList.add('ctrl-open');
    ctrlCamActive = true;

    if (REDUCED) {
      rootEl.classList.remove('ctrl-exit', 'ctrl-return');
      rootEl.classList.add('ctrl-tide', 'ctrl-scrim', 'ctrl-show');
      ctrlState = 'open';
      ctrlPop.dataset.state = 'open';
      runFpsLoop(++fpsRun);
      return;
    }

    // 锁定居中文字为隐藏初态并提交一次布局，确保暗幕与两拍过渡不跳帧
    ctrlState = 'opening';
    ctrlPop.dataset.state = 'opening';
    rootEl.classList.remove(...CTRL_PHASE_CLASSES);
    if (wasTide) rootEl.classList.add('ctrl-tide');
    if (wasScrim) rootEl.classList.add('ctrl-scrim');
    void ctrlPop.offsetWidth;

    // 第 1 拍（0–120ms）：首页周边轻漂 6px 彻底归零透明 + 径向暗幕稳稳压暗 + 地球平滑退远 4%
    rootEl.classList.add('ctrl-tide', 'ctrl-scrim');

    // 呼吸留白（120–170ms）后进入第 2 拍（170–340ms）：居中设置项按组/行温和浮现
    scheduleCtrl(() => {
      rootEl.classList.add('ctrl-show');
    }, 170, token);

    scheduleCtrl(() => {
      ctrlState = 'open';
      ctrlPop.dataset.state = 'open';
    }, 340, token);

    runFpsLoop(++fpsRun);
  }

  function toggleControl() {
    if (locked || !ctrlPop) return;
    if (ctrlState === 'open' || ctrlState === 'opening') closeControl();
    else openControl();
  }

  function sync() {
    if (locked) { closeControl({ instant: true }); return; }
    const p = studio.prefs || {};
    if (ctrlPop) {
      for (const btn of ctrlPop.querySelectorAll('.osd-opt[data-osd]')) {
        const k = btn.dataset.osd, v = btn.dataset.val;
        let on = false;
        if (k === 'privacy') on = String(!!PUB) === v;
        else if (k === 'quality') on = p.quality === v;
        else if (k === 'idle') on = String(p.idle) === v;
        else if (k === 'keep') on = p.keep === v;
        else if (k === 'wake') on = !!p.wake;
        else if (k === 'awake') on = !!p.awake;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', String(on));
      }
    }
    if (installBtn) {
      const showInstall = !!studio.canInstall && !studio.standalone && !!studio.installable;
      installBtn.hidden = !showInstall;
    }
    if (outBtn) outBtn.hidden = !!locked;
    renderEyebrow();
  }

  studio.watch(sync);
  ctrlBtn?.addEventListener('click', e => { e.stopPropagation(); toggleControl(); });
  terraBtn?.addEventListener('click', e => { e.stopPropagation(); toggleControl(); });
  ctrlPop?.addEventListener('click', e => {
    const opt = e.target.closest?.('.osd-opt[data-osd]');
    if (opt) {
      const k = opt.dataset.osd, v = opt.dataset.val;
      if (k === 'privacy') { setPub(v === 'true'); sync(); }
      else if (k === 'quality') { studio.set('quality', v); sync(); }
      else if (k === 'idle') { studio.set('idle', Number(v)); sync(); }
      else if (k === 'keep') { studio.set('keep', v); sync(); }
      else if (k === 'wake') { studio.set('wake', !studio.prefs.wake); sync(); }
      else if (k === 'awake') { studio.set('awake', !studio.prefs.awake); sync(); }
      return;
    }
    const actBtn = e.target.closest?.('.osd-act[data-act]');
    if (actBtn) {
      const act = actBtn.dataset.act;
      if (act === 'rest') { closeControl({ instant: true }); studio.rest(); }
      else if (act === 'install') { studio.install(); }
      return;
    }
    // 点击任意非交互空白处关闭设置页并返回实时地球
    if (!e.target.closest?.('button, a, input')) closeControl();
  });
  addEventListener('keydown', e => {
    if (locked || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (e.key === 'Escape' && ctrlPop && ctrlState !== 'closed') { e.preventDefault(); closeControl(); return; }
    if (e.target.closest?.('input,textarea,select,.lock,dialog')) return;
    if (e.key === '.') { e.preventDefault(); toggleControl(); }
    else if (e.key === 'f' || e.key === 'F') { e.preventDefault(); closeControl({ instant: true }); studio.rest(); }
  });

  nav = { openControl, closeControl, toggleControl, sync, notifyTimeChange() {} };
  window.__globe.ctrl = nav;
  sync();
}

// 保持首屏只加载地球。分析层使用已有采集快照，只有磁盘页按需读取多天指标。
{
  const launch = document.getElementById('inspect-launch');
  launch.querySelector('kbd').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';
  let inspector, opening = false;
  const access = terraContext();
  async function open(view) {
    if (opening || locked || document.documentElement.matches('.ts-rest,.ctrl-open,.opening') || document.querySelector('dialog[open]')) return;
    opening = true;
    try {
      if (!inspector) {
        const { createInspector } = await import('./inspector.js');
        inspector = createInspector(access, {
          updateDays,
          pauseReplay() {
            if (live || !playing) return null;
            setPlaying(false);
            return () => setPlaying(true);
          },
          settings: () => nav.openControl(),
          privacy: () => setPub(!PUB),
          routes(id) {
            focusRoutes(id);
            if (id && !routePanel.children[1].disabled) routePanel.children[1].click();
          },
          async replay(day, offset, site) {
            if (day !== viewKey) await pickDay(day, offset);
            if (day !== viewKey) return;
            ++dayReqSeq; loadingKey = null;
            live = false;
            seek(dayStart(day) + offset);
            focusRoutes(site ?? null);
            setPlaying(true);
          }
        });
      }
      if (locked || document.documentElement.matches('.ts-rest,.ctrl-open,.opening')) return;
      cal.close(); board.close();
      if (pick || pinned) choose(null);
      inspector.open(view);
    } catch {
      noteFlash = { text:'分析页面加载失败，请刷新后重试', until:performance.now()+5000 };
      syncUi();
    } finally { opening = false; }
  }
  launch.addEventListener('click', e => {
    const button = e.target.closest('button[data-view]');
    if (button) open(button.dataset.view);
  });
  addEventListener('keydown', e => {
    if (locked || e.repeat || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k' ||
        e.target.closest?.('dialog,input,textarea,select,.lock')) return;
    e.preventDefault(); open('find');
  });
}

// 视图按需读取播放头之前的事件；状态和隐私偏好始终跟随当前会话。
function terraContext() {
  return {
    get state() { return state; }, feed,
    get privacy() { return PUB; },
    get day() { return viewKey; },
    get now() { return nowS(); },
    get live() { return live; },
    get playhead() { return simT; },
    get days() { return daysSum; },
    get events() { return EV.slice(0,cursor); },
    get locked() { return locked; }
  };
}
