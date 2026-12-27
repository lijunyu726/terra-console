// 观赏与画面：闲置后界面淡去只留地球、有异常时叫回来、画质与省电、统一沉浸、装成应用。
// 本机只记 5 个显示偏好（localStorage 的 terra-studio）；访问数据、站点状态、告警都不落盘，也没有 Service Worker。
import { PLACE } from './sites.js';

const KEY = 'terra-studio';
const root = globalThis.document?.documentElement;
const TICK = 5000;                         // 看闲置、看异常的间隔
const STATE_WAIT = 50000;                  // 面板自己 30 秒取一次状态；超过这么久没换新的，沉浸时由这里补取
const STALE = 180;                         // 采集停了多少秒算中断（采集 30 秒一轮）
const SUMMARY_MIN = 180;                   // 离开不到这么多秒，回来不说期间的事
const GRACE = 1500;                        // 刚淡去时手还没离开鼠标，这段时间的移动不算回来

// ───────── 纯逻辑（tests/terra-studio.mjs 直接测）─────────
export const CHOICES = {
  idle: [1, 3, 5, 10, 30, 0],              // 分钟，0 是不自动沉浸
  keep: ['none', 'clock'],                 // 仅地球 / 地球 + 时间
  wake: [true, false],
  quality: ['auto', 'fine', 'balanced', 'saver'],
  awake: [true, false],
};
const DEFAULTS = { idle: 5, keep: 'clock', wake: true, quality: 'auto', awake: true };
export function normalizePrefs(raw) {
  const out = { ...DEFAULTS };
  if (raw && typeof raw === 'object') {
    for (const k of Object.keys(CHOICES)) {
      // 历史存量的 keep: 'status' 不在 CHOICES.keep 内，自动平滑回退为默认 'clock'
      if (CHOICES[k].includes(raw[k])) out[k] = raw[k];
    }
  }
  return out;
}

// cap：一个页面像素最多画几个画布像素（引擎自己封顶 2）；eco：引擎的低功耗节拍（每秒约 20 帧）
export const TIERS = {
  fine: { name: '精细', cap: Infinity, eco: false },
  balanced: { name: '均衡', cap: 1.5, eco: false },
  saver: { name: '省电', cap: 1.25, eco: true },
};
const LADDER = ['fine', 'balanced', 'saver'];
// 自动：电量低直接省电；画不动就一档一档往下（slow 是已经降了几档）。只降不回升，免得两档之间来回跳
export function resolveTier(quality, { battery = null, slow = 0 } = {}) {
  if (quality !== 'auto') return { tier: quality, why: '' };
  if (battery && battery.charging === false && battery.level <= 0.2) return { tier: 'saver', why: '电量较低' };
  const n = Math.max(0, Math.min(LADDER.length - 1, slow));
  return { tier: LADDER[n], why: n ? '当前设备使用精细画质时帧率不足' : '' };
}

// 此刻的异常：键 → { text, safe }。safe 是隐私模式下的说法，不带站名和告警标题
export function findTrouble(state) {
  const out = new Map();
  if (!state || typeof state !== 'object') return out;
  for (const s of Array.isArray(state.sites) ? state.sites : [])
    if (s?.state === 'down') out.set('site:' + s.name, { text: `${s.label || s.name} 停机`, safe: '有站点停机' });
  for (const a of Array.isArray(state.alerts) ? state.alerts : [])
    if (a?.event === 'firing' || a?.event === 'escalated')
      out.set(`alert:${a.ts}:${a.event}:${a.title}`, { text: String(a.title || '有新告警').slice(0, 60), safe: '有新告警' });
  if (state.ts > 0 && state.now - state.ts > STALE) out.set('stale', { text: '状态采集中断', safe: '状态采集中断' });
  return out;
}
// 和上一轮比出新冒出来的。告警记录只增不减；站点这一轮没采到（sites 为 null）时沿用上一轮，不把老毛病当新的
export function diffTrouble(seen, state) {
  const now = findTrouble(state), next = new Set(now.keys());
  for (const k of seen) if (k.startsWith('alert:') || (k.startsWith('site:') && !Array.isArray(state?.sites))) next.add(k);
  return { fresh: [...now].filter(([k]) => !seen.has(k)).map(([, v]) => v), seen: next };
}
export const troubleText = (list, privacy) => {
  const words = [...new Set(list.map(x => privacy === false ? x.text : x.safe))];
  return words.slice(0, 3).join('，') + (words.length > 3 ? `，另有 ${words.length - 3} 项` : '');
};

const local = t => new Date((t + PLACE.tzOff) * 1000).toISOString();
export const dayOf = t => local(t).slice(0, 10);
export const clockOf = t => local(t).slice(11, 16);
const D2R = Math.PI / 180;
// 这一天（'YYYY-MM-DD'）服务器所在地的日出和日落，用当地钟点的小时数；极昼是 [0, 24]，极夜是 null。误差一两分钟
export function sunTimes(day, { lat, lon, tzOff } = PLACE) {
  const d = Date.parse(day + 'T12:00:00Z') / 864e5 - tzOff / 86400 - 10957.5;       // 当地正午，从 J2000 算起的天数
  const g = (357.529 + 0.98560028 * d) * D2R, q = 280.459 + 0.98564736 * d, e = 23.439 * D2R;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * D2R, dec = Math.asin(Math.sin(e) * Math.sin(L));
  const eot = ((q - Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / D2R) % 360 + 540) % 360 - 180;    // 时差，度
  const c = (Math.sin(-0.833 * D2R) - Math.sin(lat * D2R) * Math.sin(dec)) / (Math.cos(lat * D2R) * Math.cos(dec));
  if (c <= -1) return [0, 24];
  if (c >= 1) return null;
  const noon = 12 + tzOff / 3600 - (lon + eot) / 15, half = Math.acos(c) / D2R / 15;
  return [noon - half, noon + half];
}
const n0 = n => n.toLocaleString('en-US');
// 沉浸时地球下面那一行（保留纯函数导出兼容单测）：只有个数，没有站名
export function captionLine({ state, day, events, now }) {
  if (day && day !== dayOf(now)) return { text: `正在回放 ${+day.slice(5, 7)}月${+day.slice(8, 10)}日`, bad: '' };
  const sites = Array.isArray(state?.sites) ? state.sites : [], down = sites.filter(s => s?.state === 'down').length;
  const parts = [];
  if (sites.length) parts.push(down ? `${down} 个站点停机` : `正常站点 ${sites.filter(s => s?.state === 'ok').length}/${sites.length}`);
  if (Array.isArray(events)) parts.push(`今天 ${n0(events.length)} 个请求`);
  return { text: parts.join('　'), bad: down ? parts[0] : '' };
}
export function awayText(sec, visits) {
  const m = Math.round(sec / 60), span = m < 60 ? `${m} 分钟` : `${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分` : ''}`;
  return `已离开 ${span}` + (visits == null ? '' : `，期间有 ${n0(visits)} 个请求`);
}

// ───────── 小工具 ─────────
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
let cssReady = null;
function ensureCss() {
  return cssReady ||= new Promise(done => {
    const link = el('link'); link.rel = 'stylesheet'; link.href = new URL('./terra-studio.css', import.meta.url).href;
    link.onload = link.onerror = done; setTimeout(done, 1500);
    document.head.append(link);
  });
}
function loadPrefs() { try { return normalizePrefs(JSON.parse(localStorage.getItem(KEY))); } catch { return normalizePrefs(null); } }
// 仅在 HTTP(S) 页面提供安装入口
const canInstall = () => /^https?:$/.test(location.protocol);
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

// 数一秒多里浏览器给了几帧；切到后台、窗口被挡住（中间断了半秒以上）这次不算
export function measureFps(ms = 1200) {
  return new Promise(done => {
    let n = 0, t0 = 0, last = 0;
    const guard = setTimeout(() => done(null), ms + 2500);
    const step = t => {
      if (!t0) t0 = t; else { n++; if (t - last > 500) { clearTimeout(guard); return done(null); } }
      last = t;
      if (t - t0 < ms) requestAnimationFrame(step); else { clearTimeout(guard); done(n * 1000 / (t - t0)); }
    };
    requestAnimationFrame(step);
  });
}

// ───────── 运行时（整页只有一份）─────────
let runtime = null;

export function installStudio(ctx) {
  if (runtime) { runtime.update(ctx); return runtime; }
  let prefs = loadPrefs(), onChange = null;
  const read = k => { try { return ctx?.[k]; } catch { return undefined; } };
  const nowS = () => { const n = +read('now'); return n > 0 ? n : Date.now() / 1000; };
  const css = ensureCss();

  // ── 画质 ──
  let battery = null, slow = 0, slowHits = 0, applied = null, cap = Infinity, why = '';
  // 仅调整地球画布，保留浏览器原生像素比给其余视图使用。
  function setCap(v) {
    if (v === cap) return;
    cap = v;
    document.documentElement.dataset.globeDpr = String(v);
    dispatchEvent(new Event('resize'));
  }
  function applyQuality() {
    const r = resolveTier(prefs.quality, { battery, slow }); why = r.why;
    if (r.tier !== applied) {
      applied = r.tier; setCap(TIERS[applied].cap);
      document.body.classList.toggle('economy', TIERS[applied].eco);
    }
    onChange?.();
  }
  navigator.getBattery?.().then(b => {
    const upd = () => { battery = { level: b.level, charging: b.charging }; applyQuality(); };
    b.addEventListener('levelchange', upd); b.addEventListener('chargingchange', upd); upd();
  }).catch(() => {});
  async function watchFps() {
    if (prefs.quality !== 'auto' || document.hidden || applied === 'saver' || blocked()) return;
    const fps = await measureFps();
    if (fps == null || prefs.quality !== 'auto') return;
    slowHits = fps < (slow ? 24 : 40) ? slowHits + 1 : 0;
    if (slowHits >= 2) { slowHits = 0; slow++; applyQuality(); }
  }

  // ── 屏幕常亮（沉浸期间按 prefs.awake 申请 Wake Lock）──
  let lock = null;
  async function holdScreen() {
    if (!prefs.awake || !mode || document.hidden || lock) return;
    try {
      const l = await navigator.wakeLock?.request('screen');
      if (!l) return;
      if (!mode || !prefs.awake || lock) return void l.release();
      lock = l; l.addEventListener('release', () => { if (lock === l) lock = null; });
    } catch { /* 省电模式或系统不许时，按系统设置熄屏 */ }
  }
  function freeScreen() { lock?.release().catch(() => {}); lock = null; }

  // ── 沉浸：mode 是 null / idle（闲置自动进，动鼠标即退）/ still（手动进，点击或按键退）──
  let mode = null, since = 0, sinceDay = '', lastActive = Date.now(), backTimer = 0, focusWas = null, moved = null;
  let seen = new Set(), primed = false, lastState, stateAt = 0, polled = null, polling = false, pollFails = 0;
  const veil = el('div', 'ts-veil'), cap1 = el('div', 'ts-cap'), time = el('time'), hint = el('p', 'ts-hint');
  hint.setAttribute('role', 'status'); veil.hidden = true;
  cap1.append(time); veil.append(cap1, hint);
  document.body.append(veil);

  const blocked = () => read('locked') === true || /\b(locked|opening|unlocking)\b/.test(root.className) || document.body.classList.contains('intro');
  const busy = () => blocked() || document.hidden || document.body.classList.contains('ambient') || !!document.querySelector('dialog[open],.ts-toast.ask')
    || !!document.activeElement?.matches?.('input,textarea,select,[contenteditable=true]');
  // 面板的状态和这里补取的，谁新用谁
  function currentState() {
    const s = read('state');
    if (s && s !== lastState) { lastState = s; stateAt = Date.now(); polled = null; pollFails = 0; }
    return polled || s;
  }
  async function poll() {
    const feed = read('feed');
    if (polling || typeof feed?.state !== 'function') return;
    polling = true;
    try { polled = await feed.state(); pollFails = 0; } catch { pollFails++; }
    stateAt = Date.now(); polling = false;
  }
  function drawCaption() {
    cap1.hidden = prefs.keep === 'none';
    if (cap1.hidden) return;
    const now = nowS();
    time.textContent = clockOf(now);
    // 长时间亮屏防烧屏：每分钟微幅漂移 ±2px
    const step = Math.floor(now / 60) % 8;
    const dx = [0, 1, 2, 1, 0, -1, -2, -1][step];
    const dy = [0, 1, 0, -1, -2, -1, 0, 1][step];
    time.style.transform = `translate(${dx}px, ${dy}px)`;
  }
  addEventListener('resize', () => { if (mode) drawCaption(); });
  let hintTimer = 0;
  function say(text) { hint.textContent = text; hint.classList.add('on'); clearTimeout(hintTimer); hintTimer = setTimeout(() => hint.classList.remove('on'), 3200); }

  function enter(how) {
    if (blocked()) return false;
    if (!mode) { focusWas = document.activeElement; focusWas?.blur?.(); }
    mode = how; since = nowS(); sinceDay = read('day') || ''; moved = null;
    const st = currentState(); seen = diffTrouble(new Set(), st).seen; primed = Array.isArray(st?.sites); pollFails = 0; stateAt = Date.now();
    clearTimeout(backTimer); document.querySelector('.ts-toast')?.remove();
    veil.hidden = false; veil.classList.remove('off');
    root.classList.remove('ts-back'); root.classList.add('ts-rest');
    root.dataset.globeLift = prefs.keep === 'none' ? '0' : '0.03';     // 地球抬高一点，给底下的时间让位（globe.js 读）
    hint.classList.remove('on');
    if (how === 'still') say('点击或按任意键返回');
    drawCaption();
    holdScreen();
    return true;
  }
  function exit({ tell = true } = {}) {
    if (!mode) return;
    const was = mode, sec = nowS() - since;
    mode = null; lastActive = Date.now(); moved = null;
    root.classList.remove('ts-rest'); root.classList.add('ts-back'); delete root.dataset.globeLift;
    veil.classList.add('off');                // 先留着不可见的一层接住这次点击，免得点回来时碰到下面的东西
    clearTimeout(backTimer);
    backTimer = setTimeout(() => { root.classList.remove('ts-back'); veil.hidden = true; }, 500);
    freeScreen();
    if (focusWas?.isConnected) focusWas.focus?.({ preventScroll: true });
    focusWas = null;
    if (tell && was === 'idle' && sec >= SUMMARY_MIN) {
      const today = dayOf(nowS()), evs = sinceDay === today && read('day') === today ? read('events') : null;
      toast(awayText(sec, Array.isArray(evs) ? evs.filter(e => e.t >= since).length : null));
    }
  }

  // ── 异常 ──
  function toast(text, again) {
    document.querySelector('.ts-toast')?.remove();
    const box = el('div', 'ts-toast' + (again ? ' ask' : ''));
    box.setAttribute('role', again ? 'alert' : 'status');
    box.append(el('p', '', text));
    if (again) {
      const ok = el('button', '', '关闭'); ok.type = 'button'; ok.onclick = () => { box.remove(); lastActive = Date.now(); };
      const go = el('button', '', again.label); go.type = 'button'; go.onclick = () => { box.remove(); again.run(); };
      box.append(go, ok);
    } else setTimeout(() => box.remove(), 7000);
    document.body.append(box);
  }
  function checkTrouble() {
    const st = currentState(), d = diffTrouble(seen, st);
    if (!primed && Array.isArray(st?.sites)) { primed = true; d.fresh = []; }        // 进来时还没拿到站点状态：第一份当底，不当新出的事
    if (pollFails >= 3) { if (!seen.has('offline')) d.fresh.push({ text: '服务器连接已断开', safe: '服务器连接已断开' }); d.seen.add('offline'); }
    seen = d.seen;
    if (!d.fresh.length || !prefs.wake) return;
    const text = `${clockOf(nowS())}　${troubleText(d.fresh, read('privacy'))}`;
    exit({ tell: false });
    toast(text, { label: '继续沉浸', run: () => enter('still') });
  }

  // ── 人在不在 ──
  const eat = e => { e.preventDefault(); e.stopImmediatePropagation(); };
  addEventListener('pointermove', e => {
    lastActive = Date.now();
    if (mode !== 'idle' || (nowS() - since) * 1000 < GRACE) return;
    moved ||= { x: e.clientX, y: e.clientY };
    if (Math.hypot(e.clientX - moved.x, e.clientY - moved.y) > 24) exit();       // 桌子震一下不算
  }, { capture: true, passive: true });
  addEventListener('pointerdown', e => {
    lastActive = Date.now();
    if (!mode) return;
    const inside = e.target.closest?.('dialog'); exit();
    if (!inside) eat(e);
  }, true);
  addEventListener('wheel', () => { lastActive = Date.now(); if (mode === 'idle') exit(); }, { capture: true, passive: true });
  addEventListener('keydown', e => {
    lastActive = Date.now();
    if (!mode || e.target.closest?.('dialog')) return;
    exit();
    if (!e.metaKey && !e.ctrlKey && !e.altKey) eat(e);
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    lastActive = Date.now();
    if (mode === 'idle') exit(); else if (mode) holdScreen();
  });
  addEventListener('storage', e => { if (e.key === KEY) { prefs = loadPrefs(); applyQuality(); } });

  setInterval(() => {
    if (document.hidden) return;
    if (!mode) {
      if (busy()) { lastActive = Date.now(); return; }
      if (prefs.idle && Date.now() - lastActive >= prefs.idle * 60000) enter('idle');
      return;
    }
    currentState();
    if (Date.now() - stateAt > STATE_WAIT) poll();
    checkTrouble();
    if (mode) drawCaption();
  }, TICK);
  setInterval(watchFps, 30000);

  // ── 装成应用：清单和图标都是公开的静态文件 ──
  let prompt = null;
  if (canInstall()) {
    addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; onChange?.(); });
    addEventListener('appinstalled', () => { prompt = null; onChange?.(); });
    const add = (tag, attr) => { const k = attr.rel ? `[rel="${attr.rel}"]` : `[name="${attr.name}"]`; let n = document.head.querySelector(tag + k); if (!n) { n = el(tag); Object.assign(n, attr); document.head.append(n); } return n; };
    add('link', { rel: 'apple-touch-icon', href: new URL('./studio/apple-touch-icon.png', import.meta.url).href });
    add('link', { rel: 'manifest', href: new URL('./studio/manifest.json', import.meta.url).href });
    add('meta', { name: 'apple-mobile-web-app-title', content: 'Terra' });
    const theme = add('meta', { name: 'theme-color', content: '#0a0a09' });
    const paint = () => { theme.content = getComputedStyle(root).getPropertyValue('--bg').trim() || '#0a0a09'; };   // 标题栏跟着画法走
    new MutationObserver(paint).observe(root, { attributes: true, attributeFilter: ['data-style'] }); paint();
  }

  const rest = () => enter('still');
  applyQuality();
  return runtime = {
    update(c) { if (c) ctx = c; },
    get prefs() { return { ...prefs }; },
    get mode() { return mode; },
    get quality() { return { tier: applied, why, ratio: Math.min(cap, devicePixelRatio), eco: document.body.classList.contains('economy') }; },
    get installable() { return !!prompt; },
    get standalone() { return standalone(); },
    get canInstall() { return canInstall(); },
    css,
    set(k, v) {
      prefs = normalizePrefs({ ...prefs, [k]: v });
      try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* 存不了就只管这一次 */ }
      if (k === 'quality') { slow = slowHits = 0; applied = null; }
      if (k === 'keep' && mode) {
        root.dataset.globeLift = prefs.keep === 'none' ? '0' : '0.03';
        drawCaption();
      }
      if (k === 'awake' && mode) {
        if (prefs.awake) holdScreen(); else freeScreen();
      }
      applyQuality();
    },
    watch(fn) { onChange = fn; },
    rest,
    demo: rest,
    exit,
    measureFps,
    async install() { const p = prompt; prompt = null; if (p) { p.prompt(); await p.userChoice.catch(() => {}); } onChange?.(); },
  };
}
