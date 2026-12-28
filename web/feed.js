// 面板数据源与轮询调度：仅连接服务器真实接口（/api/state、/api/traffic/*、/api/metrics/*），不包含内置演示数据。
// 状态每 30 秒轮询、实时访问每 2 秒增量轮询；接口失败按 2/4/8…60 秒指数退避；
// 标签页切到后台自动降频（实时 15 秒、状态 120 秒），切回前台立即同步最新数据。
// 未登录（401）时返回 locked 状态展示星空登录框；登录后会话失效再遇 401 时刷新回到锁屏。
import { PLACE } from './sites.js';

export const HOST = { name: '服务器', short: '主机' };
export const DEMO_LOGIN = null;

const OFF = PLACE.tzOff;
export const dayKey = t => new Date((t + OFF) * 1000).toISOString().slice(0, 10);
export const dayStart = k => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)) / 1000 - OFF;
export const addDays = (k, n) => dayKey(dayStart(k) + n * 86400);

// 自动化流量口径（与后端 traffic.py 一致）
export const isBot = e => e.ua === 'bot' || e.kind === 'scan' || e.site === 'bare' || !!e.dc;

// 同秒多条事件按哈希平滑展开，避免逐秒扎堆
export function playTime(e) {
  const h = (Math.imul(e.v | 0, 2654435761) ^ Math.imul((e.b | 0) + 1, 40503) ^ Math.imul(e.st | 0, 9973)) >>> 0;
  return e.t + h / 4294967296;
}
export const byTp = (a, b) => a.tp - b.tp;
export function prepare(events) {
  for (const e of events) e.tp = playTime(e);
  return events.sort(byTp);
}

// 5xx 异常日判定门槛（全天 >=20 次且占比 >=0.5%）
export const S5_MIN = 20, S5_RATE = 0.005;
export const many5xx = d => !!d && d.s5 >= S5_MIN && d.s5 >= d.req * S5_RATE;
export function bad5xx(sites) {
  return Object.entries(sites || {}).map(([id, d]) => ({ id, s5: d.s5 || 0, req: d.req || 0, pct: d.req ? Math.round(100 * (d.s5 || 0) / d.req) : 0 }))
    .filter(d => many5xx(d) || (d.s5 >= 5 && d.s5 >= d.req * 0.3)).sort((a, b) => b.s5 - a.s5);
}

// ───────── 真实接口 ─────────
class Unauth extends Error {}
let unlocked = false;

async function get(path, options = {}) {
  const r = await fetch('api/' + path, { ...options, credentials: 'same-origin', cache: 'no-store' });
  if (r.status === 401) {
    if (unlocked) location.reload();
    throw new Unauth('未登录');
  }
  if (!r.ok) {
    const err = new Error('HTTP ' + r.status);
    err.status = r.status;
    throw err;
  }
  const ct = r.headers.get('content-type') || '';
  if (!ct.includes('json')) throw new Error('响应不是 JSON');
  return r.json();
}

const real = {
  mode: 'real',
  async state() {
    const data = await get('state');
    if (data && typeof data === 'object') data._fetchedAt = Date.now() / 1000;
    return data;
  },
  days: () => get('traffic/days'),
  day: d => get('traffic/day?d=' + d),
  metrics: (d, options) => get('metrics/day?d=' + d, options),
  live: cursor => get('traffic/live' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')),
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function load(f) {
  const [state, days] = await Promise.all([f.state(), f.days()]);
  if (!state || typeof state !== 'object') throw new Error('状态格式不对');
  const now = +state.now || Date.now() / 1000;
  const day = await f.day(dayKey(now));
  if (!day || !Array.isArray(day.events)) throw new Error('流水格式不对');
  unlocked = true;
  return { feed: f, state, days: (days && days.days) || {}, day, now };
}
const lockedData = () => ({ feed: real, locked: true, state: {}, days: {}, day: { events: [], cursor: null }, now: Date.now() / 1000 });

export async function boot(onWait) {
  for (let i = 0; ; i++) {
    try { return await load(real); } catch (e) {
      if (e instanceof Unauth) return lockedData();
      onWait?.(e);
      await sleep(Math.min(60, 2 ** Math.min(i + 1, 6)) * 1000);
    }
  }
}

export async function login(user, password, remember) {
  try {
    const r = await fetch('api/login', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user, password, remember }),
    });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok && !!j.ok, status: r.status, error: j.error, retryAfter: j.retry_after };
  } catch {
    return { ok: false, status: 0 };
  }
}

export async function logout() {
  try { const r = await fetch('api/logout', { method: 'POST', credentials: 'same-origin' }); return r.ok; } catch { return false; }
}

export async function unlock(onWait) {
  for (let i = 0; ; i++) {
    try { return await load(real); } catch (e) {
      onWait?.(e);
      await sleep(Math.min(60, 2 ** Math.min(i + 1, 6)) * 1000);
    }
  }
}

// ───────── 轮询 ─────────
function poller(run, everyMs, onStatus, hiddenMs = 0) {
  let timer = 0, fails = 0, busy = false, stopped = false, started = false, needImmediate = false;
  const isHidden = () => document.visibilityState === 'hidden' || document.hidden;
  const sched = ms => {
    clearTimeout(timer); timer = 0;
    if (stopped || !started) return;
    if (isHidden() && !hiddenMs) return;
    timer = setTimeout(tick, ms);
  };
  async function tick() {
    if (busy || stopped) return;
    busy = true;
    needImmediate = false;
    let again = false;
    try {
      again = await run();
      if (fails) onStatus?.(true);
      fails = 0;
    } catch {
      fails++;
      if (fails === 2) onStatus?.(false);
    }
    busy = false;
    if (stopped) return;
    if (needImmediate && !isHidden()) { needImmediate = false; sched(0); return; }
    const hidden = isHidden();
    const baseMs = hidden ? hiddenMs : everyMs;
    const nextMs = (!hidden && again) ? 50
      : fails ? Math.max(hidden ? hiddenMs : 0, Math.min(60000, 1000 * 2 ** Math.min(fails, 6)))
      : baseMs;
    sched(nextMs);
  }
  const onVis = () => {
    if (stopped || !started) return;
    if (isHidden()) {
      if (hiddenMs) sched(hiddenMs);
      else { clearTimeout(timer); timer = 0; }
    } else if (busy) {
      needImmediate = true;
    } else {
      sched(0);
    }
  };
  document.addEventListener('visibilitychange', onVis);
  return {
    start() { started = true; sched(isHidden() && hiddenMs ? hiddenMs : 0); },
    poke() { started = true; sched(0); },
    stop() { stopped = true; clearTimeout(timer); timer = 0; document.removeEventListener('visibilitychange', onVis); },
  };
}

export function startLive(feed, cursor, h) {
  let cur = cursor;
  const p = poller(async () => {
    const r = await feed.live(cur);
    if (!r || !Array.isArray(r.events)) throw new Error('格式不对');
    cur = r.cursor || cur;
    h.onLive(r.events, +r.now || 0);
    return r.events.length > 2000;
  }, 2000, h.onStatus, 15000);
  p.start();
  return p;
}

export function startState(feed, h) {
  const p = poller(async () => { h.onState(await feed.state()); }, 30000, h.onStatus, 120000);
  setTimeout(p.start, 30000);
  return p;
}

export function startDays(feed, h) {
  const p = poller(async () => { const d = await feed.days(); h.onDays((d && d.days) || {}); }, 600000);
  setTimeout(p.start, 600000);
  return p;
}
