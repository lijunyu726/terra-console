// 状态层：机器上的每个站一行（有哪些站见 sites.js，不写在这里）；手机上最底下多一行这台服务器（点开是服务器单子，rig.js；桌面上服务器在左栏）。两种模式：
//   此刻（live）：停了的、慢的站排在最上面（红 / 黄，停了的下面一行写原因）；其余的站一行一个：今天每小时的请求（24 根小柱）、响应、真人、今日请求。
//   证书天数平时不占一列（在点开的详情里），剩不到 15 天才在响应后面标出来。
//   回放（replay）：整层换成那一天——各站当天的请求、5xx、真人数和当天的宕机时段；此刻的状态缩成最底下单独一小段，标明「此刻」。
// “正常站点数”“哪个站停了”的大字只在左上的刊头说一遍，这里不重复；CPU / 内存在左栏（手机上是服务器单子），指着时间轴的提示里也有那一刻的。
// 隐私模式（pub）开着时，站名换成“Site A、Site B……”、不点名依赖的服务，不显示自定义业务数字，IP 只留前两段，只留站点状态。
// 只管文字，颜色全用页面的 CSS 变量（跟着当前画法走），站点色由 globe.js 按风格给。
// 桌面上是右栏最上面一段；手机上收成一行摘要，点开是底部的一张单子。

import { bad5xx, HOST } from './feed.js';
import { maskIp } from './rig.js';
import { BARE, PLACE, siteIds, liveIds, isLive, isPrivate } from './sites.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n0 = n => (n ?? 0).toLocaleString('en-US');
export function span(secs) {
  secs = Math.max(0, secs);
  if (secs < 60) return `${Math.round(secs)} 秒`;
  if (secs < 3600) return `${Math.floor(secs / 60)} 分钟`;
  if (secs < 86400) { const h = Math.floor(secs / 3600), m = Math.floor(secs % 3600 / 60); return m ? `${h} 小时 ${m} 分` : `${h} 小时`; }
  const d = Math.floor(secs / 86400), h = Math.floor(secs % 86400 / 3600);
  return h ? `${d} 天 ${h} 小时` : `${d} 天`;
}
const fmtMDHM = new Intl.DateTimeFormat('zh-CN', { timeZone: PLACE.tz, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const fmtHM = new Intl.DateTimeFormat('zh-CN', { timeZone: PLACE.tz, hour: '2-digit', minute: '2-digit', hour12: false });
const hm = t => fmtMDHM.format(new Date(t * 1000)), hhmm = t => fmtHM.format(new Date(t * 1000));

// 此刻的站点状态（状态层和 globe.js 的刊头共用这一套口径）
export function liveRows(state, today, now) {
  const S = Object.fromEntries((state?.sites || []).map(s => [s.name, s]));
  // 现在机器上的站 + 直连 IP；已经撤掉的站今天还有请求进来（日志里）也列出来。还没拿到状态时先按名册全列
  const ids = state?.sites ? [...liveIds(), ...siteIds().filter(id => id !== BARE && !isLive(id) && today?.sites?.[id])] : siteIds();
  return [...ids.filter(id => id !== BARE), ...ids.filter(id => id === BARE)].map(id => {
    const s = S[id], req = today?.sites?.[id] ?? s?.req ?? 0;
    if (id === BARE) return { id, st: 'none', word: '不探测', cert: null, req, s: null };
    if (!s) return { id, st: 'none', word: state?.sites ? '未探测' : '暂无数据', cert: null, req, s: null };
    if (!['ok','slow','down'].includes(s.state)) return { id, st:'none', word:'暂无数据', cert:null, req, s };
    const st = s.state;
    const word = st === 'down' ? (s.down_since ? `已停机 ${span(now - s.down_since)}` : '停机')
      : st === 'slow' ? `慢 ${s.ms >= 1000 ? (s.ms / 1000).toFixed(1) + ' s' : s.ms + ' ms'}` : s.ms != null ? `${s.ms} ms` : '正常';
    return { id, st, word, cert: s.cert_days, req, s };
  });
}
// 依赖是哪一种：采集器在每个依赖上标了 kind（unit = systemd 服务，container = docker 容器）
const kindZh = d => d?.kind === 'container' ? '容器' : '服务';
// 停站的原因写成一句因果：采集器给的是“停了：api-worker”这种短语，这里说清是依赖的哪个容器 / 服务停了
export function whyDown(s, short = false) {
  const err = s?.err || '';
  const m = /^(?:停了|停机|已停止|未运行)[：:](.+)$/.exec(err);
  if (m) {
    if (isPrivate()) return '依赖的服务未运行，站点按停机处理';      // 隐私模式：不点名是哪个服务
    const names = m[1].split(/[、,，]\s*/).filter(Boolean);
    const depKind = n => kindZh(s.deps?.find(d => d.name === n));
    const kinds = [...new Set(names.map(depKind))];
    const what = kinds.length === 1 ? `依赖的${kinds[0]} ${names.join('、')}` : `依赖的 ${names.map(n => depKind(n) + ' ' + n).join('、')}`;
    return `${what} 未运行，站点按停机处理${!short && s.code != null && s.code < 500 ? `（网页仍有响应，状态码 ${s.code}）` : ''}`;   // short：刊头那一行不写状态码
  }
  return err || '探测无响应';
}
// 依赖一行：停了的排前面；在跑的写“已运行 N 天”，不到一天写“运行不到 1 天”，不写“运行 0 天”，免得和“已停 1 天”摆在一起像矛盾
function depLine(deps) {
  const one = d => `<span class="dep">${kindZh(d)} ${esc(d.name)} ${d.ok ? (d.up_days == null ? '运行中' : d.up_days < 1 ? '运行不到 1 天' : `已运行 ${d.up_days} 天`) : '<em class="bad">未运行</em>'}</span>`;
  const all = [...deps.filter(d => !d.ok), ...deps.filter(d => d.ok)];
  return '依赖：' + all.map((d, i) => one(d) + (i < all.length - 1 ? ' ·' : '')).join(' ');
}
// “正常站点数”：有探测结果的站里正常的个数；直连 IP 不探测，不算
export function siteStatus(rs) {
  const total = rs.filter(r => r.s).length;
  const ok = rs.filter(r => r.s && r.st === 'ok').length;
  return total ? `正常站点 ${ok}/${total}` : '暂无站点数据';
}

function bizLines(id, b) {
  // 可选自定义站点业务信息展示钩子：默认空，按需返回简短状态文案数组
  return Array.isArray(b?.lines) ? b.lines.map(String) : [];
}

export function createBoard(root, opts) {
  const { name, color } = opts;          // name(id)：站名；color(id)：当前画法下的站点色（css 字符串）
  const open = new Set();                 // 展开了哪几行（重画时保留）
  let last = '', data = null;

  function siteMore(r, state, now, pub) {
    const s = r.s, out = [];
    if (r.id === BARE) return ['未经域名、直接访问服务器 IP 的请求，多数来自扫描器。不做健康探测，没有证书信息。'];
    if (!s) return ['暂无该站点的探测结果。'];
    if (s.state === 'down') { if (s.down_since) out.push(`停机开始于 ${hm(s.down_since)}`); }     // 原因已经写在站名下面那行，这里不重复
    else out.push(`状态码 ${s.code ?? '—'} · 响应 ${s.ms ?? '—'} ms${s.err ? ` · ${esc(s.err)}` : ''}`);
    out.push(s.cert_days != null ? `证书剩余 ${s.cert_days} 天` : '证书有效期未知');
    out.push(`今天 ${n0(r.req)} 次请求${s.ips != null ? ` · ${n0(s.ips)} 个来源` : ''}`);
    if (s.deps?.length && !pub) out.push(depLine(s.deps));
    if (!pub) {                              // 这个站背后是什么：反代到本机哪个端口（没人在听的标红），或者是静态目录。隐私模式不显示
      const up = (s.up || []).map(u => `${u.p}${u.on === false ? ' <em class="bad">无服务监听</em>' : ''}`).join('、');
      const back = [up ? `反代到本机端口 ${up}` : '', s.root ? `${up ? '静态目录' : '静态站点，目录'} ${esc(s.root)}` : ''].filter(Boolean).join(' · ');
      if (back) out.push(back);
    }
    if (!pub) for (const l of bizLines(r.id, state?.biz?.[r.id])) out.push(esc(l));
    return out;
  }

  // 最底下一行：这台服务器。IP、对外开放几个端口；点开是服务器档案（和点地球上的上海一样）
  function hostRow(state, pub) {
    const ip = state?.host?.ip, open = (state?.ports || []).filter(e => e.x === 'open').length;
    const what = [ip ? (pub ? maskIp(ip) : ip) : null, state?.ports ? `对外开放 ${open} 个端口` : null].filter(Boolean).join(' · ') || '服务器详情';
    return `<button type="button" class="bhost" data-k="dossier" aria-haspopup="dialog"><s></s><b>${esc(HOST.name)}</b><span>${esc(what)}</span><i aria-hidden="true">›</i></button>`;
  }

  const dots = rs => `<span class="bdots">${rs.map(r => `<i class="${r.st}" style="--c:${color(r.id)}"></i>`).join('')}</span>`;
  const head = (title, pub) => `<div class="bh"><h3>${title}</h3><button type="button" class="pub" data-k="pub" aria-pressed="${pub}" title="隐私模式：隐藏站名、消息条数、费用、IP 后两段和内部端口（按 P 切换）">隐私</button></div>`;
  const certWarn = c => c == null ? '' : c < 5 ? ' bad' : c < 15 ? ' warn' : '';
  // 一站这一天每小时的请求数：24 根小柱，各站按自己的最大值撑满（看的是节奏，量在最右一列）；还没到的小时不画
  const bars = (h, c, upto = 23) => {
    if (!h) return '<span class="hr"></span>';
    const max = Math.max(1, ...h);
    return `<span class="hr" style="--c:${c}"><svg viewBox="0 0 72 12" preserveAspectRatio="none" aria-hidden="true">${h.map((v, i) => i > upto || !v ? '' : `<rect x="${i * 3}" y="${(12 - Math.max(1, 11 * v / max)).toFixed(1)}" width="2" height="${Math.max(1, 11 * v / max).toFixed(1)}"/>`).join('')}</svg></span>`;
  };
  // 矮屏（compact）：正常的站合成一行“其余 N 站正常”，点开再一行一行列出来；停站、慢站和服务器总在看得见的地方
  const fold = (list, row, isOk, word, compact) => {
    const ok = list.filter(isOk);
    if (!compact || ok.length < 2) return list.map(row).join('');
    const sum = `<li class="fold${open.has('fold') ? ' open' : ''}"><button type="button" data-k="fold" aria-expanded="${open.has('fold')}"><s></s><b>${word(ok.filter(r => r.st === 'ok').length || ok.length)}</b><span class="st">${ok.map(r => esc(name(r.id))).join(' · ')}</span></button></li>`;
    return list.filter(r => !isOk(r)).map(row).join('') + sum + (open.has('fold') ? ok.map(row).join('') : '');
  };
  const moreOf = (id, lines) => open.has(id) ? `<div class="more">${lines.map(l => `<p>${l}</p>`).join('')}</div>` : '';

  // ── 此刻 ──
  function renderLive(d) {
    const { state, today, now, pub, ppl = {}, hours = {} } = d;
    const rs = liveRows(state, today, now), down = rs.filter(r => r.st === 'down'), slow = rs.filter(r => r.st === 'slow');
    const list = [...down, ...rs.filter(r => r.st !== 'down')];     // 停了的排最前
    const sum = down.length ? `<b class="bad">${down.map(r => esc(name(r.id))).join('、')} 停机</b>`
      : slow.length ? `<b class="warn">${slow.map(r => esc(name(r.id))).join('、')} 响应慢</b>` : state?.sites ? '站点和服务器' : '暂无数据';   // 都好时刊头已经说了“正常站点数”，这里不再说一遍
    const row = r => `<li class="${r.st}${open.has(r.id) ? ' open' : ''}">
        <button type="button" data-k="${esc(r.id)}" aria-expanded="${open.has(r.id)}">
          <s style="--c:${color(r.id)}"></s><b>${esc(name(r.id))}</b>${r.st === 'down' ? '' : bars(hours[r.id], color(r.id), d.hourNow)}
          <span class="st">${esc(r.word)}${certWarn(r.cert) && r.st !== 'down' ? `<em class="ce${certWarn(r.cert)}">证书 ${r.cert} 天</em>` : ''}</span><span class="pp">${r.id === BARE ? '—' : n0(ppl[r.id])}</span><span class="rq">${n0(r.req)}</span>
        </button>${r.st === 'down' ? `<p class="why">${esc(whyDown(r.s))}</p>` : ''}${moreOf(r.id, siteMore(r, state, now, pub))}</li>`;
    return `
      <button type="button" class="bsum" data-k="sum" aria-expanded="${root.classList.contains('open')}">${dots(rs)}<span>${sum}</span></button>
      <div class="bbody">
        <button type="button" class="bx" data-k="sum" aria-label="收起">×</button>
        ${head('站点 · 此刻', pub)}
        <ol class="bl">
          <li class="hd" aria-hidden="true"><span></span><span></span><span>0–24 时</span><span>响应</span><span>真人</span><span>今日</span></li>
          ${fold(list, row, r => r.st === 'ok' || r.st === 'none', n => `其余 ${n} 个站点正常`, d.compact)}
        </ol>
        ${hostRow(state, pub)}
      </div>`;
  }

  // ── 回放某一天 ──
  function renderReplay(d) {
    const { state, today, now, day } = d;
    const downs = day.downs || [];
    // 那一天有请求或停过的站，加上现在机器上的站；顺序照名册
    const rows = siteIds().filter(id => id === BARE || isLive(id) || day.sites[id] || downs.some(x => x.site === id)).map(id => {
      const v = day.sites[id] || { req: 0, s5: 0, ppl: 0 }, dd = downs.filter(x => x.site === id);
      return { id, ...v, dd, secs: dd.reduce((a, x) => a + (x.b - x.a), 0), st: dd.length ? 'down' : v.s5 >= 20 ? 'slow' : 'ok' };
    }).sort((a, b) => (b.st === 'down') - (a.st === 'down') || (b.st === 'slow') - (a.st === 'slow'));
    const bad = rows.filter(r => r.st === 'down');
    const live = liveRows(state, today, now), liveDown = live.filter(r => r.st === 'down');
    const b5 = bad5xx(day.sites), w5 = b5[0];      // 没停过、但某站 5xx 占了它自己请求的一大截：别说成“都好”
    const sum = bad.length ? `<b class="bad">${bad.map(r => esc(name(r.id))).join('、')} 当天有停机</b>`
      : w5 ? `<b class="bad">${esc(name(w5.id))} 5xx 占 ${w5.pct}%</b>` : '当天站点状态';
    const spanOf = x => `${x.a <= day.T0 + 1 ? '前一天' : hhmm(x.a)}–${x.b >= day.T1 - 1 ? (x.open ? '未恢复' : '24:00') : hhmm(x.b)}`;
    const row = r => `<li class="${r.st}${open.has(r.id) ? ' open' : ''}">
        <button type="button" data-k="${esc(r.id)}" aria-expanded="${open.has(r.id)}">
          <s style="--c:${color(r.id)}"></s><b>${esc(name(r.id))}</b>${bars((d.hours || {})[r.id], color(r.id))}<span class="rq">${n0(r.req)}</span><span class="f5${r.s5 ? ' on' : ''}">${r.s5 ? n0(r.s5) : '—'}</span><span class="pp">${r.id === BARE ? '—' : n0(r.ppl)}</span>
        </button>${r.dd.length ? `<p class="why">累计停机 ${span(r.secs)}：${r.dd.map(spanOf).join('，')}</p>` : ''}${moreOf(r.id, [r.dd.length ? `累计停机 ${span(r.secs)}（${r.dd.map(spanOf).join('，')}）` : '当天无停机记录', `${n0(r.req)} 次请求 · 5xx ${n0(r.s5)} 次 · ${n0(r.ppl)} 位真人`])}</li>`;
    return `
      <button type="button" class="bsum" data-k="sum" aria-expanded="${root.classList.contains('open')}">${dots(rows)}<span>${esc(day.label)} · ${sum}</span></button>
      <div class="bbody">
        <button type="button" class="bx" data-k="sum" aria-label="收起">×</button>
        ${head(`站点 · ${esc(day.label)} 全天`, d.pub)}
        <ol class="bl day">
          <li class="hd" aria-hidden="true"><span></span><span></span><span>0–24 时</span><span>请求</span><span>5xx</span><span>真人</span></li>
          ${fold(rows, row, r => r.st === 'ok', n => `其余 ${n} 个站点正常`, d.compact)}
        </ol>
        ${hostRow(state, d.pub)}
        <section class="bnow" aria-label="此刻的状态">
          <h4>此刻的状态</h4>
          <p>${dots(live)}${liveDown.length ? `<b class="bad">${liveDown.map(r => esc(name(r.id))).join('、')} ${esc(liveDown[0].word)}</b>` : state?.sites ? `<span>${siteStatus(live)}</span>` : '<span>暂无数据</span>'}</p>
        </section>
      </div>`;
  }

  function render() {
    if (!data) return;
    root.classList.toggle('replay', data.mode === 'replay');
    const html = data.mode === 'replay' && data.day ? renderReplay(data) : renderLive(data);
    if (html === last) return;
    const focused = root.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    last = html; root.innerHTML = html;
    if (focused) root.querySelector(`[data-k="${focused}"]`)?.focus();
  }

  root.addEventListener('click', e => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    const k = b.dataset.k;
    if (k === 'pub') { opts.onPub?.(); return; }
    if (k === 'dossier') { opts.onDossier?.(); return; }
    if (k === 'sum') { root.classList.toggle('open'); opts.onOpen?.(root.classList.contains('open')); }
    else open.has(k) ? open.delete(k) : open.add(k);
    last = ''; render();
    if (open.has(k)) {                     // 刚展开的那一行（连同依赖、业务数字）整段滚进来，别落在底边的渐隐里
      const li = root.querySelector(`[data-k="${k}"]`)?.closest('li, .srv');
      if (li && root.scrollHeight > root.clientHeight) {
        const rb = root.getBoundingClientRect(), lb = li.getBoundingClientRect(), over = lb.bottom - (rb.bottom - 40);
        if (over > 0) root.scrollTop += Math.min(over, lb.top - rb.top);
      }
    }
  });
  return {
    update(d) { data = d; render(); },
    restyle() { last = ''; render(); },
    close() { if (root.classList.contains('open')) { root.classList.remove('open'); last = ''; render(); } },
  };
}
