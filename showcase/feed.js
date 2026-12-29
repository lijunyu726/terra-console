// 公开展示包专用数据源：完全离线接入同目录 ./scenarios.js 导出的 createDemoFeed，不请求任何 /api/ 接口。
// 体验态仅在 sessionStorage 写入无敏感信息的局部标记，无需账号口令，不写入持久化凭据。
import { createDemoFeed } from './scenarios.js';
import { PLACE } from './sites.js';

export const HOST = { name: '公开演示节点', short: '演示' };

// 公开展示包无需登录凭据，保持与生产 web/feed.js 一致的 null 声明
export const DEMO_LOGIN = null;
export const DEMO_SESSION_KEY = 'terra_demo_session';

const OFF = PLACE.tzOff;
export const dayKey = t => new Date((t + OFF) * 1000).toISOString().slice(0, 10);
export const dayStart = k => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)) / 1000 - OFF;
export const addDays = (k, n) => dayKey(dayStart(k) + n * 86400);

// 自动化流量口径（与生产 web/feed.js 一致）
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

// 5xx 异常日判定门槛（与生产 web/feed.js 一致）
export const S5_MIN = 20, S5_RATE = 0.005;
export const many5xx = d => !!d && d.s5 >= S5_MIN && d.s5 >= d.req * S5_RATE;
export function bad5xx(sites) {
  return Object.entries(sites || {}).map(([id, d]) => ({ id, s5: d.s5 || 0, req: d.req || 0, pct: d.req ? Math.round(100 * (d.s5 || 0) / d.req) : 0 }))
    .filter(d => many5xx(d) || (d.s5 >= 5 && d.s5 >= d.req * 0.3)).sort((a, b) => b.s5 - a.s5);
}

// ───────── 局部会话标记（仅存 '1'，绝不保存口令） ─────────
function readSessionFlag() {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(DEMO_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSessionFlag(active) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (active) sessionStorage.setItem(DEMO_SESSION_KEY, '1');
    else sessionStorage.removeItem(DEMO_SESSION_KEY);
  } catch {
    // 无痕或受限环境下退回内存会话态
  }
}

let unlocked = readSessionFlag();
let demoInstance = null;

function getDemoFeed() {
  if (demoInstance) return demoInstance;
  const nowFn = () => Date.now() / 1000;
  const raw = createDemoFeed(nowFn);
  if (!raw || typeof raw !== 'object') throw new Error('createDemoFeed 返回值无效');
  for (const fn of ['state', 'days', 'day', 'metrics', 'live']) {
    if (typeof raw[fn] !== 'function') throw new Error(`演示数据源缺少 ${fn}() 方法`);
  }
  demoInstance = {
    mode: raw.mode || 'demo',
    async state() {
      const data = await Promise.resolve(raw.state());
      if (data && typeof data === 'object' && data._fetchedAt == null) {
        data._fetchedAt = Date.now() / 1000;
      }
      return data;
    },
    // 只接受当前展示窗口内、已经发生的停机时刻。故障恢复的那一秒已不在区间内。
    // 单独生成该秒的合成快照，保留正在播放的时间、缓存及实时游标。
    async exampleAt(t) {
      const now = nowFn();
      if (!Number.isFinite(t) || t > now || t < dayStart(addDays(dayKey(now), -29))) {
        throw new RangeError('请选择最近 30 天内已发生的停机时刻');
      }
      const {days} = await raw.days();
      const day = dayKey(t);
      const active = [day, addDays(day, -1)].some(key =>
        days[key]?.down?.some(d => d.from <= t && (d.to == null || t < d.to)));
      if (!active) throw new RangeError('该时刻没有停机记录');
      return createDemoFeed(() => t).state();
    },
    days: () => Promise.resolve(raw.days()),
    day: d => Promise.resolve(raw.day(d)),
    metrics: d => Promise.resolve(raw.metrics(d)),
    live: cursor => Promise.resolve(raw.live(cursor)),
  };
  return demoInstance;
}

async function load(f) {
  const [state, days] = await Promise.all([f.state(), f.days()]);
  if (!state || typeof state !== 'object') throw new Error('演示状态格式不对');
  const now = +state.now || Date.now() / 1000;
  const day = await f.day(dayKey(now));
  if (!day || !Array.isArray(day.events)) throw new Error('演示流水格式不对');
  return { feed: f, state, days: (days && days.days) || {}, day, now };
}

const lockedData = () => ({
  feed: getDemoFeed(),
  locked: true,
  state: {},
  days: {},
  day: { events: [], cursor: null },
  now: Date.now() / 1000,
});

export async function boot() {
  const f = getDemoFeed();
  if (!unlocked) return lockedData();
  return load(f);
}

export async function enterDemo() {
  unlocked = true;
  writeSessionFlag(true);
  return { ok: true, status: 200 };
}

export async function login() {
  return enterDemo();
}

export async function logout() {
  unlocked = false;
  demoInstance = null;
  writeSessionFlag(false);
  return true;
}

export async function unlock() {
  const f = getDemoFeed();
  if (!unlocked) return lockedData();
  return load(f);
}

// ───────── 轮询（与生产 web/feed.js 节奏一致，仅驱动本地合成数据源） ─────────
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
  }, 1000, h.onStatus, 15000);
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
