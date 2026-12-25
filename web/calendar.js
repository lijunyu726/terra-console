// 日历：一格一天。底色深浅 = 当天的真人数（颜色由 globe.js 从当前画法里挑一个不是红色系的，免得和“出事”的红撞）；右上角的红点 = 那天有站停过，或 5xx 明显偏多（门槛见 feed.js 的 many5xx）；
// 格子底下一排小格，一个站一格（有哪些站、什么顺序见 sites.js，直连 IP 在最后），空着的表示那天还没有这个站的日志（日志起始日之前）。
// 点哪天就放哪天；今天那一格就是“此刻”。颜色都取页面的 CSS 变量和当前画法的直方图配色。
import { dayKey, dayStart, addDays, many5xx, S5_MIN, S5_RATE } from './feed.js';
import { siteIds, PLACE } from './sites.js';

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n0 = n => (n ?? 0).toLocaleString('en-US');
const wd = k => WEEK[(new Date((dayStart(k) + PLACE.tzOff) * 1000).getUTCDay() + 6) % 7];
const md = k => `${+k.slice(5, 7)}月${+k.slice(8, 10)}日`;
function dur(s) {
  s = Math.max(60, s);
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  return h >= 48 ? `${Math.floor(h / 24)} 天` : h ? `${h} 小时${m ? ` ${m} 分` : ''}` : `${m} 分钟`;
}

export function createCalendar(root, opts) {
  const { name, color, onPick } = opts;
  let days = {}, today = null, viewing = null, todaySum = null, nowDown = [], month = null, hover = null, now = 0;
  let first = null, siteFrom = {}, downOn = new Map();

  // 各站第一天有日志的日子；每一天有哪些站停过（一段宕机跨了几天，每一天都算）
  function index() {
    const keys = Object.keys(days).sort();
    first = keys[0] || today;
    siteFrom = {};
    for (const k of keys) for (const [s, n] of Object.entries(days[k].sites || {})) if (n > 0 && !(s in siteFrom)) siteFrom[s] = k;
    downOn = new Map();
    const mark = (k, rec) => { const l = downOn.get(k) || downOn.set(k, []).get(k); l.push(rec); };
    for (const k of keys) for (const d of days[k].down || []) {
      const end = d.to ?? now;
      for (let x = dayKey(d.from); x <= dayKey(Math.max(d.from, end - 1)) && x <= today; x = addDays(x, 1)) mark(x, d);
    }
    // 此刻还停着、但宕机记录里还没有的（比如部署之前就停了）：从停下那天到今天每天都算
    for (const s of nowDown) {
      if ((downOn.get(today) || []).some(d => d.site === s.site && d.to == null)) continue;
      const rec = { site: s.site, from: s.since || now, to: null };
      for (let x = dayKey(rec.from); x <= today; x = addDays(x, 1)) mark(x, rec);
    }
  }
  const sumOf = k => (k === today && todaySum) ? { ...(days[k] || {}), ...todaySum } : days[k];
  const bad = k => (downOn.get(k) || []).length > 0 || many5xx(sumOf(k));

  function info(k) {
    if (!k) return '';
    const s = sumOf(k), parts = [`<b>${md(k)} 周${wd(k)}</b>${k === today ? ' · 今天' : ''}`];
    if (!s) return parts[0] + ' · 没有数据';
    parts.push(`${n0(s.people)} 位真人`, `${n0(s.req)} 次请求`);
    const downs = downOn.get(k) || [];
    for (const d of downs) {
      const a = Math.max(d.from, dayStart(k)), b = Math.min(d.to ?? now, dayStart(k) + 86400);
      // 口径：这里只算这一天之内停了多久（“当天停了”）；状态层说的是从停下到现在一共多久（“已经停了”）
      parts.push(`<em class="bad">${esc(name(d.site))} 累计停机 <span class="nw">${dur(b - a)}</span>${d.to == null ? (k === today ? '，至今未恢复' : '，当天结束时仍未恢复') : ''}</em>`);
    }
    if (s.s5) parts.push(many5xx(s) ? `<em class="bad">5xx ${n0(s.s5)} 次</em>` : `5xx ${n0(s.s5)} 次`);
    const miss = siteIds().filter(id => !siteFrom[id] || siteFrom[id] > k);
    if (miss.length) parts.push(`没有日志的站点：${miss.map(id => esc(name(id))).join('、')}`);
    return parts.join(' · ');
  }

  // 图例：各站颜色分得开就用色块；画法里各站同一个颜色（水墨全是墨）时改画一排小格、点亮这个站所在的那一格，按位置认
  function legendKeys() {
    const ids = siteIds(), cols = ids.map(id => color(id)), mono = new Set(cols).size < ids.length;
    return ids.map((id, k) => `<li><i${mono ? ` class="slot" style="--k:${k}"` : ` style="--c:${cols[k]}"`}></i>${esc(name(id))}</li>`).join('');
  }
  function render() {
    if (!today) return;
    if (!month) month = (viewing || today).slice(0, 7);
    const y = +month.slice(0, 4), m = +month.slice(5, 7);
    const k1 = `${month}-01`, lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7, nd = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const mx = Math.max(1, ...Object.keys(days).map(k => sumOf(k)?.people || 0));
    const cells = [], ids = siteIds();
    for (let i = 0; i < lead; i++) cells.push('<span class="d pad"></span>');
    for (let i = 1; i <= nd; i++) {
      const k = `${month}-${String(i).padStart(2, '0')}`, s = sumOf(k), has = !!s && k <= today;
      if (!has) { cells.push(`<span class="d off${k > today ? ' fut' : ''}"><span class="n">${i}</span></span>`); continue; }
      const a = s.people ? 0.1 + 0.7 * Math.sqrt(s.people / mx) : 0.03;
      const tk = ids.map(id => `<i${siteFrom[id] && siteFrom[id] <= k ? ` style="--c:${color(id)}"` : ' class="no"'}></i>`).join('');
      const cls = ['d', 'has', k === today && 'now', k === viewing && 'on', a > 0.5 && 'deep', bad(k) && 'bad'].filter(Boolean).join(' ');
      cells.push(`<button type="button" class="${cls}" data-d="${k}" style="--a:${a.toFixed(3)}" aria-label="${md(k)}：${n0(s.people)} 位真人${bad(k) ? '，有异常' : ''}${k === today ? '（此刻）' : ''}"${k === viewing ? ' aria-current="date"' : ''}><span class="n">${i}</span>${k === today ? '<span class="lv">此刻</span>' : ''}<span class="tk">${tk}</span></button>`);
    }
    const prev = first && month > first.slice(0, 7), next = month < today.slice(0, 7);
    root.style.setProperty('--n', Math.max(1, ids.length));   // 小格的列数跟着站数走
    root.innerHTML = `
      <div class="ch"><button type="button" class="pv" aria-label="上个月"${prev ? '' : ' disabled'}>‹</button><b>${y} 年 ${m} 月</b><button type="button" class="nx" aria-label="下个月"${next ? '' : ' disabled'}>›</button>
        <button type="button" class="x" aria-label="关闭日历">×</button></div>
      <div class="wk" aria-hidden="true">${WEEK.map(w => `<span>${w}</span>`).join('')}</div>
      <div class="gr">${cells.join('')}</div>
      <p class="info" aria-live="polite">${info(hover || viewing)}</p>
      <div class="lg"><p><i class="sw"></i>颜色深浅：当天真人数</p><p><i class="rd"></i>有站点停机，或 5xx 至少 ${S5_MIN} 次且占请求 ${S5_RATE * 100}% 以上</p>
        <p class="lgs">日期下方的小格，从左到右：</p>
        <ol class="lgk">${legendKeys()}</ol>
        <p class="lgs">空白小格表示当天没有该站点的日志</p></div>
      <p class="fo">${viewing !== today ? '<button type="button" class="go-now">回到此刻</button><span> · </span>' : ''}<span>IP 位置：<a href="https://db-ip.com" target="_blank" rel="noopener">DB-IP</a>（CC BY 4.0）</span></p>`;
  }

  root.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.classList.contains('x')) return api.close();
    if (b.classList.contains('pv') || b.classList.contains('nx')) {
      const [y, m] = month.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + (b.classList.contains('pv') ? -1 : 1), 1));
      month = d.toISOString().slice(0, 7); render(); root.querySelector(b.classList.contains('pv') ? '.pv' : '.nx')?.focus(); return;
    }
    if (b.classList.contains('go-now')) { api.close(); onPick(today); return; }
    if (b.dataset.d) { api.close(); onPick(b.dataset.d); }
  });
  const setHover = k => { if (k === hover) return; hover = k; const p = root.querySelector('.info'); if (p) p.innerHTML = info(hover || viewing); };
  root.addEventListener('pointerover', e => setHover(e.target.closest('[data-d]')?.dataset.d || null));
  root.addEventListener('pointerleave', () => setHover(null));
  root.addEventListener('focusin', e => setHover(e.target.closest('[data-d]')?.dataset.d || null));
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); api.close(); return; }
    const b = e.target.closest('[data-d]'); if (!b) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]; if (!step) return;
    e.preventDefault();
    const k = addDays(b.dataset.d, step);
    if (k.slice(0, 7) !== month && k >= (first || k) && k <= today) { month = k.slice(0, 7); render(); }
    root.querySelector(`[data-d="${k}"]`)?.focus();
  });

  const api = {
    get isOpen() { return !root.hidden; },
    update(d) {
      ({ days, today, viewing, todaySum, now } = { ...d });
      nowDown = d.nowDown || [];
      index();
      if (!root.hidden) render();
    },
    open() { month = (viewing || today).slice(0, 7); hover = null; render(); root.hidden = false; opts.onToggle?.(true); root.querySelector('.on,.now')?.focus({ preventScroll: true }); },
    close() { if (root.hidden) return; root.hidden = true; opts.onToggle?.(false); },
    toggle() { root.hidden ? api.open() : api.close(); },
    restyle() { if (!root.hidden) render(); },
  };
  return api;
}
