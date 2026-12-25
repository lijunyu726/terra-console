import { PLACE, isPrivate } from './sites.js';
// 左栏：这台服务器。刊头（标题和 IP）下面一直摆着，不用点开。
// 从上到下：CPU、内存、网络、磁盘四格（2×2，各带今天的小曲线；CPU 有每核和构成，内存有缓存、空闲、交换区，磁盘有读写），
// 内存占用（整机内存按服务切开），端口，系统（含自建服务、容器，给个数，点开再列）。
// 端口、服务、容器有哪些都是采集器现查的，这里只照数据画，多一个少一个都不用改。
// 回放时 CPU / 内存 / 网络的大数字是播放头那一刻的，曲线上的竖线跟着播放头走；磁盘、负载、端口这些只有此刻的，标“此刻”。
// 放不下时左栏上下滚。
// 手机上它不常驻：点地球上的上海或状态层最底那行，从底下升起一张单子（和状态层、日历一样）。
// 隐私模式（pub）：IP 只留前两段；服务名换成“服务 A、服务 B”；端口整段不显示；自建服务、容器只给个数、不能点开；连接数、流量累计不显示。

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n0 = n => (n ?? 0).toLocaleString('en-US');
const pct = (a, b) => (b ? Math.round((100 * a) / b) : null);
const gb = b => (b / 1073741824).toFixed(1);
const mb = b => b >= 1073741824 ? `${gb(b)} GB` : `${Math.round(b / 1048576)} MB`;
const bytes = b => b >= 1099511627776 ? `${(b / 1099511627776).toFixed(1)} TB` : b >= 1073741824 ? `${gb(b)} GB` : `${(b / 1048576).toFixed(0)} MB`;
export function bps(v) {
  if (v == null) return '—';
  if (v >= 1048576) return `${(v / 1048576).toFixed(1)} MB/s`;
  if (v >= 1024) return `${(v / 1024).toFixed(1)} KB/s`;
  return `${Math.round(v)} B/s`;
}
const fmtHM = new Intl.DateTimeFormat('zh-CN', { timeZone: PLACE.tz, hour: '2-digit', minute: '2-digit', hour12: false });
const hhmm = t => fmtHM.format(new Date(t * 1000));
// 开机多久：不到两天按小时说，再久按天
export const upFor = sv => sv?.uptime_h != null && sv.uptime_h < 48 ? `已运行 ${sv.uptime_h} 小时` : sv?.uptime_days != null ? `已运行 ${sv.uptime_days} 天` : '';
export const maskIp = ip => ip ? ip.split('.').map((x, i) => i < 2 ? x : 'x').join('.') : '';

// 服务（systemd 单元名，没有单元的是进程名）说成人话：对照表由采集器随 state 下发（state.labels，见 collect.py 的 UNIT_LABELS），
// 不写在这里——面板的脚本不登录也能下载。没列的照原样
let UNIT = {};
// 隐私模式：服务名常常就是站名或产品名，换成“服务 A、服务 B……”（按这张表里的次序，Z 之后是 AA）
const letters = i => i < 0 ? '' : letters(Math.floor(i / 26) - 1) + String.fromCharCode(65 + i % 26);
const unitName = (name, list) => isPrivate() ? `服务 ${letters(list.findIndex(e => e.name === name))}`.trim() : UNIT[name] || name;
const svcName = e => e.svc === 'sshd' && e.x === 'local' ? 'SSH 反向隧道' : e.svc === 'nginx' && e.proto === 'udp' && e.p === 443 ? 'HTTP/3' : UNIT[e.svc] || e.svc || '—';

// 今天（或回放的那一天）CPU 的峰值和时刻、内存的平均
export function loadStats(m) {
  if (!m?.pts?.length) return null;
  const cpu = m.pts.filter(p => p[1] != null), mem = m.pts.filter(p => p[2] != null);
  const peak = cpu.reduce((a, p) => p[1] > a[1] ? p : a, cpu[0] || [0, null]);
  return { peak: peak[1], peakT: peak[0], memAvg: mem.length ? Math.round(mem.reduce((a, p) => a + p[2], 0) / mem.length) : null };
}
const at = (pts, t) => {                  // 离 t 最近的一点（隔得超过 2 分钟就算没有）
  if (!pts?.length) return null;
  let lo = 0, hi = pts.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (pts[m][0] < t) lo = m + 1; else hi = m; }
  const p = lo > 0 && Math.abs(pts[lo - 1][0] - t) < Math.abs(pts[lo][0] - t) ? pts[lo - 1] : pts[lo];
  return Math.abs(p[0] - t) <= 120 ? p : null;
};

// 小曲线：横轴从这一天第一个点（记录不是从 0 点开始时）到这一天结束（今天是到此刻），5 分钟一格（格里取最大，尖峰不会被抹平）；
// 两格之间断了就断开。max：纵轴满格的值。span(m) 给出横轴的起止，曲线和播放头竖线共用
const SW = 200, SH = 26, BIN = 300;
const span = m => { const a = Math.max(m.T0, Math.floor((m.pts[0]?.[0] ?? m.T0) / BIN) * BIN), b = Math.max(a + 3600, Math.min(m.T1, m.end ?? m.T1)); return [a, b]; };
function spark(m, k, max, cls) {
  if (!m?.pts?.length) return '';
  const [a, b] = span(m), n = Math.ceil((b - a) / BIN), v = new Array(n).fill(null);
  for (const p of m.pts) { const i = Math.floor((p[0] - a) / BIN); if (i >= 0 && i < n && p[k] != null) v[i] = Math.max(v[i] ?? -1, p[k]); }
  const x = i => (i * SW / n).toFixed(1), y = val => (SH - 1 - Math.min(1, val / max) * (SH - 3)).toFixed(1);
  let line = '', area = '', run = null;
  const close = (end) => { if (run != null) area += `L${x(end)} ${SH}L${x(run)} ${SH}Z`; run = null; };
  for (let i = 0; i < n; i++) {
    if (v[i] == null) { close(i); continue; }
    if (run == null) { run = i; line += `M${x(i)} ${y(v[i])}`; area += `M${x(i)} ${SH}L${x(i)} ${y(v[i])}`; }
    line += `L${x(i + 1)} ${y(v[i])}`; area += `L${x(i + 1)} ${y(v[i])}`;
  }
  close(n);
  return `<path class="a ${cls}" d="${area}"/><path class="l ${cls}" d="${line}"/>`;
}
// 曲线框：整点的竖格线（每 6 小时一道）、播放头竖线
function svg(inner, cursor, m) {
  if (!m?.pts?.length) return '';
  const [a, b] = span(m), x = t => ((t - a) / (b - a) * SW).toFixed(1);
  let grid = '';                                   // 6、12、18 点的竖格线（T0 是上海时间这一天的 0 点）
  for (let t = m.T0 + 21600; t < b; t += 21600) if (t > a) grid += `<line class="g" x1="${x(t)}" x2="${x(t)}" y1="0" y2="${SH}"/>`;
  const cur = cursor != null && cursor >= a && cursor <= b ? `<line class="cur" x1="${x(cursor)}" x2="${x(cursor)}" y1="0" y2="${SH}"/>` : '';
  const lastT = m.pts[m.pts.length - 1][0];        // 最后一个点到横轴尽头隔了一刻钟以上（采集停过）：底上一道虚线，不让它像是画到一半
  const gap = b - lastT > 900 ? `<line class="gap" x1="${x(Math.min(b, lastT + BIN))}" x2="${SW}" y1="${SH - 1}" y2="${SH - 1}"><title>${hhmm(lastT)} 之后无记录</title></line>` : '';
  return `<span class="spw"><svg class="sp" viewBox="0 0 ${SW} ${SH}" preserveAspectRatio="none" aria-hidden="true">${grid}${inner}${gap}${cur}</svg></span>`;
}

// 刊头标题下面那行：IP（隐私模式只留前两段）· 地域 · 开机多久
export function ipLine(state, pub) {
  const id = state?.host || {}, ip = id.ip ? (pub ? maskIp(id.ip) : id.ip) : null;
  const ipHtml = ip ? (pub ? ip.replace(/^(\d+\.\d+)(.*)$/, (_, a, b) => `${esc(a)}<span class="mx">${esc(b)}</span>`) : esc(ip)) : '';
  const rest = [id.region, upFor(state?.server)].filter(Boolean).map(esc).join(' · ');
  return ip ? `<b>${ipHtml}</b><span>${rest}</span>` : rest ? `<span>${rest}</span>` : '';
}

export function createRig(root, opts) {
  let data = null, last = '', show = new Set();     // show：展开了的端口组（fw / local）
  const isSheet = () => matchMedia('(max-width:760px)').matches;

  // 四项指标排成 2×2：每格是 名字 + 右上角一个小图（每核的占用、容量）、大数字、今天的曲线、两行细节。
  // 回放时大数字和曲线上的竖线是播放头那一刻的；每核、读写、构成这些只有此刻的，回放时不画
  function metrics(d) {
    const { state, live, simT, metrics: m } = d, sv = state?.server || {}, net = state?.net;
    const p = live ? null : at(m?.pts, simT);
    const memNow = sv.mem ? pct(sv.mem.used, sv.mem.total) : null;
    const cpu = live ? sv.cpu : p?.[1], mem = live ? memNow : p?.[2], rx = live ? net?.rx_bps : p?.[3], tx = live ? net?.tx_bps : p?.[4];
    const ld = live ? sv.load1 : p?.[5], ior = live ? sv.io?.r_bps : p?.[6], iow = live ? sv.io?.w_bps : p?.[7], sw = live ? sv.swap_pct : p?.[8];
    const st = loadStats(m), cur = live ? null : simT;
    const netPts = m?.pts?.filter(q => q[3] != null) || [], ioPts = m?.pts?.filter(q => q[6] != null) || [];
    const netMax = Math.max(4096, ...netPts.map(q => Math.max(q[3], q[4] ?? 0)));
    const ioMax = Math.max(65536, ...ioPts.map(q => Math.max(q[6], q[7] ?? 0)));
    const rxPeak = netPts.reduce((a, q) => q[3] > a[3] ? q : a, netPts[0] || null);
    const na = v => v == null ? '<b class="na">—</b>' : null;
    const cell = (cls, name, aux, big, chart, l1, l2) => `<div class="mt ${cls}"><h5><i>${name}</i>${aux || ''}</h5>${big}${chart}<p>${l1 || '&nbsp;'}</p><p>${l2 || '&nbsp;'}</p></div>`;
    // CPU：右上角一核一根小柱；第二行是这一轮的构成（用户态、内核态、等磁盘、被宿主机占走）
    const cores = live && sv.core_pct?.length ? `<span class="cores" title="各核占用：${sv.core_pct.map(v => v + '%').join('、')}">${sv.core_pct.map(v => `<s><u style="height:${Math.max(6, v)}%"></u></s>`).join('')}</span>` : sv.cores ? `<span class="aux">${sv.cores} 核</span>` : '';
    const cp = live ? sv.cpu_parts : null;
    const cbar = cp ? `<s class="comp" title="用户态 ${cp.user}% · 内核态 ${cp.sys}% · I/O 等待 ${cp.iowait}% · 宿主机占用 ${cp.steal}%"><u class="w" style="width:${cp.user}%"></u><u class="w2" style="width:${cp.sys}%"></u><u class="x" style="width:${(cp.iowait + cp.steal).toFixed(1)}%"></u></s>` : '<s class="comp nil"></s>';
    const parts = cp ? [`用户 ${cp.user}`, `系统 ${cp.sys}`, cp.iowait >= 0.1 ? `I/O ${cp.iowait}` : '', cp.steal >= 0.1 ? `宿主 ${cp.steal}` : ''].filter(Boolean).join(' · ') : '';
    // 内存：曲线下面一道构成条——进程占用、缓存（要用时能让出来）、空闲
    const mm = live ? sv.mem : null, hasParts = mm?.cache != null && mm.free != null && mm.total > 0;
    const comp = hasParts ? `<s class="comp" title="进程占用 ${gb(mm.used)} GB · 缓存 ${gb(Math.max(0, mm.total - mm.used - mm.free))} GB · 空闲 ${gb(mm.free)} GB"><u class="u" style="width:${(100 * mm.used / mm.total).toFixed(1)}%"></u><u class="c" style="width:${(100 * Math.max(0, mm.total - mm.used - mm.free) / mm.total).toFixed(1)}%"></u></s>` : '';
    const swap = sw != null ? `<span${sw >= 50 ? ' class="hotw"' : ''}>交换区 <em>${sw}%</em></span>${mm?.swap?.total ? ` ${gb(mm.swap.used)} / ${gb(mm.swap.total)} GB` : ''}` : '';
    const disk = sv.disk, dp = disk ? pct(disk.used, disk.total) : null;
    return `<div class="mg">
      ${cell(`cpu${cpu != null && cpu >= 85 ? ' hot' : ''}`, 'CPU', cores, na(cpu) || `<b>${cpu}<small>%</small></b>`, svg(spark(m, 1, 100, 'c'), cur, m) + cbar,
        st?.peak != null ? `最高 <em>${st.peak}%</em> ${hhmm(st.peakT)}${ld != null ? ` · 负载 <em>${ld}</em>` : ''}` : '暂无记录', parts)}
      ${cell(`mem${mem != null && mem >= 90 ? ' hot' : ''}`, '内存', sv.mem ? `<span class="aux">${gb(sv.mem.used)} / ${gb(sv.mem.total)} GB</span>` : '', na(mem) || `<b>${mem}<small>%</small></b>`, svg(spark(m, 2, 100, 'm'), cur, m) + (comp || '<s class="comp nil"></s>'),
        hasParts ? `缓存 ${mb(Math.max(0, mm.total - mm.used - mm.free))} · 空闲 ${mb(mm.free)}` : st?.memAvg != null ? `平均 <em>${st.memAvg}%</em>` : '', swap)}
      ${cell('net', '网络', !d.pub && live && net?.tcp != null ? `<span class="aux">TCP ${n0(net.tcp)}</span>` : '', rx == null ? '<b class="na">—</b>' : `<b class="bps">↓ ${bps(rx)}<small>↑ ${bps(tx)}</small></b>`,
        (netPts.length ? svg(spark(m, 3, netMax, 'r') + spark(m, 4, netMax, 't'), cur, m) : '<span class="spw none"></span>') + '<s class="comp nil"></s>',
        rxPeak ? `下行最高 <em>${bps(rxPeak[3])}</em> ${hhmm(rxPeak[0])}` : '', !d.pub && live && net?.rx_total != null ? `累计 ↓ ${bytes(net.rx_total)} ↑ ${bytes(net.tx_total)}` : '')}
      ${disk ? cell(`disk${dp >= 90 ? ' hot' : ''}`, '磁盘', `<span class="aux">${gb(disk.used)} / ${gb(disk.total)} GB</span>`, `<b>${dp}<small>%</small></b>`,
        (ioPts.length ? svg(spark(m, 7, ioMax, 'w') + spark(m, 6, ioMax, 't'), cur, m) : '<span class="spw none"></span>') + `<s class="comp"><u class="u" style="width:${dp}%"></u></s>`,
        `剩余 <em>${gb(disk.total - disk.used)} GB</em>${live && sv.inode_pct != null ? ` · inode ${sv.inode_pct}%` : ''}`, ior != null ? `读 ${bps(ior)} · 写 ${bps(iow)}` : '') : ''}
    </div>`;
  }

  // 端口：对外开放的一个一个列出来（亮）；被云防火墙挡住的、只听本机的给个数，点开再列。
  // 隐私模式下整段不显示
  function ports(list, pub) {
    if (!list || pub) return '';
    const g = x => list.filter(e => e.x === x), open = g('open'), fw = g('fw'), local = g('local');
    const grp = (k, word, arr) => !arr.length ? `<span class="pg">${word} <b>0</b></span>`
      : `<button type="button" class="pg" data-k="${k}" aria-expanded="${show.has(k)}">${word} <b>${arr.length}</b><i>${show.has(k) ? '−' : '+'}</i></button>`;
    const more = k => arr => show.has(k) ? `<p class="pl ${k}">${arr.map(e => `<span><b>${e.p}</b>${e.proto === 'udp' ? '<sup>UDP</sup>' : ''} ${esc(svcName(e))}</span>`).join('')}</p>` : '';
    return `<section class="rs ports" data-pri="3"><h4>端口<span>按监听地址和云防火墙规则</span></h4>
      <p class="po">${open.map(e => `<span title="${e.p}/${e.proto.toUpperCase()} 对外开放"><b>${e.p}</b>${esc(svcName(e))}</span>`).join('') || '<span class="none">没有对外开放的端口</span>'}</p>
      <p class="pgs">${grp('fw', '防火墙拦截', fw)}${grp('local', '仅限本机', local)}</p>${more('fw')(fw)}${more('local')(local)}</section>`;
  }

  // 内存占用：一条横条把整机内存按服务切开（从大到小，其余的合成一段），后面是缓存和空闲；下面一行一个服务：内存和它此刻的 CPU。
  // 采集器还没给这份（旧数据、演示）时退回“CPU 占用最高的服务”
  function where(state) {
    const list = state?.mem_top, mem = state?.server?.mem;
    if (!list?.length || !mem?.total) return busy(state?.top);
    const sum = list.reduce((a, e) => a + e.rss, 0), k = sum > mem.used ? mem.used / sum : 1;   // 共享的页各算了一遍：合计超过实际占用时按比例收
    const extra = (state.top || []).filter(e => (e.cpu ?? 0) >= 2 && !list.some(x => x.name === e.name));   // 内存不大但此刻在烧 CPU 的也列出来
    const named = [...list.filter(e => e.name != null), ...extra];
    const nm = e => e.name == null ? `其余 ${e.n} 个` : unitName(e.name, named);
    const seg = list.map((e, i) => `<u class="${e.name == null ? 'o' : 's' + (i % 2)}" style="width:${(100 * e.rss * k / mem.total).toFixed(2)}%" title="${esc(nm(e))} ${mb(e.rss)}"></u>`).join('');
    const cache = mem.cache != null && mem.free != null ? Math.max(0, mem.total - mem.used - mem.free) : 0;
    const max = Math.max(1, ...list.filter(e => e.name != null).map(e => e.rss));
    const row = e => `<li${e.name == null ? ' class="o"' : ''}><span class="n">${esc(nm(e))}</span><s><u style="width:${Math.min(100, 100 * e.rss / max).toFixed(0)}%"></u></s>
        <span class="r">${mb(e.rss)}</span><span class="c${(e.cpu ?? 0) >= 2 ? ' on' : ''}">${e.cpu == null ? '' : e.cpu + '%'}</span></li>`;
    return `<section class="rs busy where" data-pri="2"><h4>内存占用<span>内存 · CPU</span></h4>
      <s class="stack">${seg}${cache ? `<u class="k" style="width:${(100 * cache / mem.total).toFixed(2)}%" title="缓存 ${mb(cache)}（需要时可释放）"></u>` : ''}</s>
      <ol>${named.map(row).join('')}${list.filter(e => e.name == null).map(row).join('')}</ol></section>`;
  }
  function busy(top) {
    if (!top?.length) return '';
    const max = Math.max(1, ...top.map(e => e.cpu ?? 0));
    return `<section class="rs busy" data-pri="3"><h4>CPU 占用最高的服务<span>CPU · 内存</span></h4><ol>${top.map(e => `<li>
        <span class="n">${esc(unitName(e.name, top))}</span><s><u style="width:${(100 * (e.cpu ?? 0) / max).toFixed(0)}%"></u></s>
        <span class="c">${e.cpu == null ? '—' : e.cpu + '%'}</span><span class="r">${mb(e.rss)}</span></li>`).join('')}</ol></section>`;
  }

  // 自建服务、容器：平时只给个数（有没在跑的标出几个），点开一个个列出来；隐私模式不能点开
  const SVC_ST = { done: '一次性', off: '未运行', failed: '失败' };
  function groups(state, pub) {
    const svc = state?.services, ctr = state?.system?.containers;
    const grp = (k, word, arr, bad) => !arr ? '' : !arr.length || pub ? `<span class="pg">${word} <b>${arr.length}</b>${bad ? ` <em class="bad">${bad} 个未运行</em>` : ''}</span>`
      : `<button type="button" class="pg" data-k="${k}" aria-expanded="${show.has(k)}">${word} <b>${arr.length}</b>${bad ? ` <em class="bad">${bad} 个未运行</em>` : ''}<i>${show.has(k) ? '−' : '+'}</i></button>`;
    const list = (k, arr, one) => arr?.length && !pub && show.has(k) ? `<p class="pl ${k}">${arr.map(one).join('')}</p>` : '';
    const svcOne = e => `<span><b>${esc(e.name)}</b>${[e.site ? ` 站点 ${esc(e.site)}` : '', e.ports?.length ? ` ${e.ports.join('、')}` : ''].join('')}${SVC_ST[e.st] ? ` <em${e.st === 'done' ? '' : ' class="bad"'}>${SVC_ST[e.st]}</em>` : ''}</span>`;
    const ctrOne = c => `<span><b>${esc(c.name)}</b>${c.up ? '' : ' <em class="bad">未运行</em>'}</span>`;
    const html = grp('svc', '自建服务', svc, svc?.filter(e => e.st === 'off' || e.st === 'failed').length) + grp('ctr', '容器', ctr, ctr?.filter(c => !c.up).length);
    return html ? `<p class="pgs">${html}</p>${list('svc', svc, svcOne)}${list('ctr', ctr, ctrOne)}` : '';
  }

  function system(state, pub) {
    const s = state?.system, n = state?.net; if (!s && !n) return '';
    const bits = [s?.os, s?.kernel ? `内核 ${s.kernel.replace(/\.[^.]*x86_64$|\.x86_64$/, '')}` : null].filter(Boolean);
    const failed = s?.failed?.length ? `<p class="bad">${s.failed.length} 个服务启动失败${pub ? '' : '：' + s.failed.map(esc).join('、')}</p>`
      : s ? `<p class="more">没有启动失败的服务${s.failed_expected?.length ? `<span>（${s.failed_expected.map(esc).join('、')} 在云主机上启动失败，不影响运行）</span>` : ''}</p>` : '';
    return `<section class="rs sys" data-pri="4"><h4>系统</h4><p class="sum">${bits.map(esc).join(' · ')}</p>${groups(state, pub)}${failed}
</section>`;
  }

  function render() {
    if (!data) return;
    const { state, pub, live, simT } = data;
    const html = `
      <header class="rh"><h3>服务器<span>${live ? '此刻' : `${esc(data.dayLabel || '')} ${hhmm(simT)}`}</span></h3>
        <button type="button" class="pub" data-k="pub" aria-pressed="${pub}" title="隐私模式：IP 只显示前两段，隐藏服务名、端口、连接数和累计流量（按 P 切换）">隐私</button>
        <button type="button" class="rx" data-k="close" aria-label="收起">×</button></header>
      ${isSheet() ? `<p class="rip">${ipLine(state, pub)}</p>` : ''}
      <section class="rs mts" data-pri="1">${metrics(data)}</section>
      ${where(state)}${ports(state?.ports, pub)}${system(state, pub)}`;
    if (html === last) { fit(); return; }
    const focused = root.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    last = html; root.innerHTML = html;
    if (focused) root.querySelector(`[data-k="${focused}"]`)?.focus();
    fit();
  }
  // 桌面上放不下就让左栏上下滚，不收段落（下面的“CPU 占用最高的服务”、系统也要看得到）；手机单子本来就能滚。
  // 能往上滚、往下滚时分别给上下边缘加渐隐，不能滚的那头不淡，刊头下的「这台服务器」不会被淡掉
  function fit() {
    if (isSheet() || !root.clientHeight) return;
    root.classList.toggle('scroll', root.scrollHeight > root.clientHeight + 1);
    edges();
  }
  function edges() {
    const on = root.classList.contains('scroll');
    root.classList.toggle('up', on && root.scrollTop > 1);
    root.classList.toggle('dn', on && root.scrollTop + root.clientHeight < root.scrollHeight - 1);
  }
  root.addEventListener('scroll', edges, { passive: true });

  root.addEventListener('click', e => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    const k = b.dataset.k;
    if (k === 'close') opts.onClose?.();
    else if (k === 'pub') opts.onPub?.();
    else { show.has(k) ? show.delete(k) : show.add(k); last = ''; render(); }
  });
  return {
    update(d) { data = d; UNIT = { sshd: 'SSH', ...d.state?.labels }; render(); },
    fit,
    open() { root.classList.add('on'); last = ''; render(); },
    close() { root.classList.remove('on'); },
    get isOpen() { return root.classList.contains('on'); },
  };
}
