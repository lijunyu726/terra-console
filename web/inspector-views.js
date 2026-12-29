// 全屏视图只生成标记。动态名称统一转义，按钮绑定名册下标，避免在属性里暴露原名。
import { PLACE, siteName, aliasAt, isPrivate } from './sites.js';
import { addDays, dayStart } from './feed.js';
import { hourNumbers, hourRange } from './traffic-plot.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]);
const n = value => Number.isFinite(value) ? value.toLocaleString('zh-CN', {maximumFractionDigits:2}) : '—';
const pct = v => Number.isFinite(v) ? n(v) + '%' : '—';
const md = day => day.slice(5).replace('-', '/');
const two = i => String(i).padStart(2, '0');
const fmt = new Intl.DateTimeFormat('zh-CN', {timeZone:PLACE.tz,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export const moment = t => Number.isFinite(t) ? fmt.format(new Date(t * 1000)) : '时间未知';
const arrow = '<span class="ix-arrow" aria-hidden="true">↗</span>';
const empty = text => `<p class="ix-empty">${text}</p>`;
const site = id => esc(siteName(id));
const point = (label,val,small='') => `<div class="ix-value"><span>${label}</span><b>${val}</b>${small ? `<small>${small}</small>` : ''}</div>`;
const degrees = x => x * Math.PI / 180;
function gauge(score) {
  const marks = [];
  for (let i = 0; i <= 100; i++) {
    const a = degrees(-220 + 2.6 * i), length = i % 10 === 0 ? 12 : (i % 5 === 0 ? 8 : 5);
    const xy = r => `${(114 + r * Math.cos(a)).toFixed(2)} ${(114 + r * Math.sin(a)).toFixed(2)}`;
    marks.push(`<path d="M${xy(105 - length)} L${xy(105)}" opacity="${score !== null && score > 0 && i <= score ? '1' : '.24'}"/>`);
  }
  const color = score === null ? 'unknown' : score < 70 ? 'down' : score < 100 ? 'slow' : 'ok';
  return `<div class="ix-gauge ix-${color}">
    <svg viewBox="0 0 228 195" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6">${marks.join('')}</svg>
    <div><span>健康评分</span><strong>${n(score)}</strong><span>满分 100</span></div></div>`;
}
export function healthView(m, example, hasExample) {
  const c = m.counts;
  const lines = m.issues.map((issue,i) => {
    const label = `${issue.site ? site(issue.site)+' · ' : ''}${esc(issue.title)}`;
    const target = issue.site && issue.kind!=='certificate' ? 'inspect-site' : issue.kind === 'disk' ? 'capacity' : '';
    const tag = target ? 'button' : 'div';
    return `<${tag} class="ix-issue" ${target ? `type="button" data-action="${target}" data-i="${i}"` : ''}>
      <span class="ix-priority ix-${issue.level}">${issue.level}</span>
      <span><b>${label}</b><small>${esc(issue.detail)} · ${esc(issue.action)}</small></span>${target ? arrow : ''}
    </${tag}>`;
  }).join('');
  const summary = m.reason ? esc(m.reason) : [c.ok+' 个正常',c.down && c.down+' 个停机',c.slow && c.slow+' 个响应慢'].filter(Boolean).join(' · ');
  return `<div class="ix-health">
    <div class="ix-health-score">${gauge(m.score)}
      <p>${summary}</p>
      ${hasExample ? `<button class="ix-link" data-action="example" aria-pressed="${!!example}">${example ? '返回最新采样' : '查看故障样本'} ${arrow}</button>` : ''}
    </div>
    <div class="ix-health-body">
      <h3>${m.stale ? '采集状态' : '待关注'}<small>${m.issues.length} 项</small></h3>
      ${lines || empty('本次采样未发现异常')}
      <h3>资源使用率<small>当前值 ／ 评分阈值</small></h3>
      <div class="ix-stats">${m.stats.map(s => `<div class="ix-stat ${s.penalty ? 'ix-slow' : ''}">
        <b>${s.name}</b><div class="ix-meter"><i style="width:${s.value ?? 0}%"></i><em style="left:${s.max}%"></em></div>
        <span>${pct(s.value)} <small>／ ${s.max}%</small></span></div>`).join('')}</div>
      <details class="ix-details"><summary>评分依据</summary>
        <p>每个停机站点扣 35 分，每个响应慢的站点扣 5 分，站点合计最多扣 70 分。CPU、内存、磁盘达到各自阈值，每项扣 10 分。证书到期提醒单独列出。</p>
        <p>${m.score == null ? '本轮暂停评分。' : `站点扣 ${m.sitePenalty} 分，资源扣 ${100 - m.score - m.sitePenalty} 分。`}</p>
      </details>
    </div></div>`;
}
const stateName = {ok:'正常', up:'运行中', down:'停机', slow:'响应慢', unknown:'未知'};
export const serviceName = (svc, i) => isPrivate() ? aliasAt(i).replace('Site','服务') : svc.name;

// 只有当前视图中可见的依赖才参与排版。共享服务保留一份，每条连接严格对应一个已登记关系。
export function graphView(graph, filter, query, selected) {
  const text = query.trim().toLowerCase();
  const renderedName = (s,i) => serviceName(s,i);
  const serviceIdx = new Map(graph.services.map((s,i) => [s.id,i]));
  const matches = s => String(s).toLowerCase().includes(text);
  const active = s => s.state !== 'ok' || s.affected;
  const sites = graph.sites.map((s,i)=>({...s,i})).filter(s =>
    (!text || matches(siteName(s.id)) || s.deps.some(k=>{
      const i=serviceIdx.get(k); return matches(renderedName(graph.services[i],i));
    })) && (filter === 'all' || (filter === 'issues' && active(s)) ||
      (filter === 'unclear' && s.dependency !== 'known') || (filter === 'shared' &&
      s.deps.some(k=>graph.services[serviceIdx.get(k)].sites.length > 1))));
  const linked = new Set(sites.flatMap(s=>s.deps));
  const svcs = graph.services.map((s,i)=>({...s,i})).filter(s=>linked.has(s.id));
  const count = Math.max(sites.length,svcs.length);
  const position = (i,total) => i + .5 + (count-total)/2;
  const indexes = new Map(svcs.map((d,i)=>[d.id,i]));
  const chosen = sites.find(s => selected === 's'+s.i);
  const backend = svcs.find(d => selected === 'b'+d.i);
  const wires = [];
  for (const [i,s] of sites.entries()) for (const id of s.deps) {
    const j = indexes.get(id), svc = svcs[j];
    const y1 = position(i,sites.length)*60, y2 = position(j,svcs.length)*60;
    const hot = chosen?.id === s.id || backend?.id === id;
    wires.push(`<path class="ix-${svc.state} ${hot ? 'hot' : ''}" d="M0 ${y1} C48 ${y1},52 ${y2},100 ${y2}" vector-effect="non-scaling-stroke"/>`);
  }
  const node = (x,label,desc,key,on,dim) => `<button type="button" class="ix-node ix-${x.state}${dim?' muted':''}" data-action="node" data-node="${key}" aria-pressed="${on}">
    <span><b>${esc(label)}</b><small>${esc(desc)}</small></span><i></i></button>`;
  let detail = '选择网站或服务，查看关联范围';
  if (chosen) detail = `${site(chosen.id)} · ${chosen.deps.length} 个关联服务 <button data-action="site-lines" data-i="${chosen.i}" class="ix-link">查看访问轨迹 ${arrow}</button>`;
  if (backend) detail = `${esc(renderedName(backend,backend.i))} · ${backend.sites.length} 个关联站点 · ${backend.sites.map(site).join('、')}`;
  const left = sites.map(s => node(s,siteName(s.id),stateName[s.state] +
    (s.dependency==='unknown' ? ' · 依赖未知' : s.dependency==='none' ? ' · 未登记依赖' : s.affected ? ' · 依赖异常' : ''),'s'+s.i,
    chosen===s, chosen ? s!==chosen : backend && !s.deps.includes(backend.id))).join('');
  const right = svcs.map(d => node(d,renderedName(d,d.i),
    (d.kind==='container' ? '容器' : '服务') + ' · ' + (d.state==='down'?'未运行':stateName[d.state]) +
    (d.sites.length>1 ? ` · ${d.sites.length} 站共用` : ''),'b'+d.i,
    backend===d,backend ? d!==backend : chosen && !chosen.deps.includes(d.id))).join('');
  return `<div class="ix-relation" aria-live="polite">${detail}</div>
    ${!count ? empty('没有符合条件的网站') : `<div class="ix-topology-labels"><span>网站</span><span>后端服务</span></div>
      <div class="ix-graph ${chosen||backend?'selected':''}">
      <div class="ix-nodes">${left}</div>
      <svg aria-hidden="true" viewBox="0 0 100 ${count*60}" preserveAspectRatio="none">${wires.join('')}</svg>
      <div class="ix-nodes">${right||empty('未登记服务')}</div>
    </div>`}`;
}
export function graphHeader(graph, filter, query) {
  const stopped = graph.services.filter(x=>x.state==='down').length;
  const status = stopped ? `${stopped} 个依赖未运行，关联 ${graph.affected.length} 个网站` :
    `${graph.sites.length} 个网站 · ${graph.services.length} 个关联服务`;
  return `<h3>${status}<small>${graph.unknown.length ? graph.unknown.length+' 个网站依赖不明' : ''}</small></h3>
    <div class="ix-tools"><input type="search" aria-label="查找网站或服务" autocomplete="off" spellcheck="false" placeholder="查找网站或服务" value="${esc(query)}">
    <div class="ix-switch">${[['all','全部'],['issues','异常'],['shared','共享依赖'],['unclear','待核对']].map(([v,t])=>
      `<button data-action="filter" data-value="${v}" aria-pressed="${filter===v}">${t}</button>`).join('')}</div></div><div class="ix-map"></div>`;
}

export function diskView(d, today, failed) {
  const days = Array.from({length:7}, (_,i)=>addDays(today,i-6));
  const slots = days.map(day=>d.series.find(s=>s.day===day)?.value);
  const low = Math.max(0, Math.floor(Math.min(...d.series.map(s=>s.value), 89))-1);
  const high = Math.min(100, Math.ceil(Math.max(...d.series.map(s=>s.value), low+1))+1);
  const x = i => 10 + 80*i, y = v => 8 + (high-v)*114/(high-low);
  const plot = slots.map((v,i)=>{
    if (v == null) return '';
    const connected = Number.isFinite(slots[i-1]);
    return (connected ? `<path d="M${x(i-1)} ${y(slots[i-1])} L${x(i)} ${y(v)}" vector-effect="non-scaling-stroke"/>` : '')+
      `<circle cx="${x(i)}" cy="${y(v)}" r="3.1" fill="currentColor"><title>${days[i]} · ${pct(v)}</title></circle>`;
  }).join('');
  const projected = d.days === 0 ? '已达到' : d.days ? d.days+' 天' :
    d.status==='growing' ? '超过 90 天' : d.status==='stable' ? '未增长' : '待采样';
  return `<div class="ix-figures">
    ${point('最近使用率',pct(d.latest),d.series.length+' 天有记录')}
    ${point('日均变化',d.rate===null ? '—' : (d.rate>0?'+':'')+n(d.rate),'百分点 / 天')}
    ${point('到 90% 预警线',projected, d.eta && d.days>0 ? '预计 '+moment(d.eta).slice(0,5) : '按近七天估算')}
    </div><h3>磁盘使用趋势<small>每日最后一条有效采样</small></h3>
    ${d.series.length ? `<div class="ix-chart">
      <svg viewBox="0 0 500 130" preserveAspectRatio="none" fill="none" stroke="currentColor" stroke-width="1.5" aria-label="七天磁盘使用率折线，缺少采样时断开" role="img">
        ${[0,1,2,3].map(i=>`<path d="M0 ${8+i*38}H500" stroke-width="0.7" opacity=".24" vector-effect="non-scaling-stroke"/>`).join('')}
        ${high>=90 && low<=90 ? `<path d="M0 ${y(90)}H500" stroke="var(--slow)" stroke-dasharray="4 4"/>` : ''}
        ${plot}
      </svg>
      <div>${days.map((day,i)=>`<span>${md(day)}<b>${pct(slots[i])}</b></span>`).join('')}</div>
    </div>` : ''}
    <p class="ix-explain">${esc(d.reason)}。${failed ? `${failed} 天未能读取。<button class="ix-link" data-action="retry">重试</button>` : ''}</p>
    <details class="ix-details"><summary>如何估算</summary><p>取近七天各日最后一次使用率，按采样间隔计算变化速度，再取中位数。至少需要四天有效记录，最近一小时必须有采样。单次下降达到 5 个百分点后重新积累样本。预估仅供容量规划。</p></details>`;
}

const hour = i => two(i)+':00';
const percentOf = (a,b) => b ? pct(100*a/b) : '—';
export function flowView(s) {
  const max = s.bins[s.peak]?.req || 1, elapsed = s.at - dayStart(s.day);
  const numbers = hourNumbers(s.bins.map(b=>b.req),elapsed,max);
  const bars = s.bins.map((b,i)=>{
    const range = hourRange(i,elapsed), partial = range && elapsed < (i+1)*3600;
    const label = range ? `${range} · ${n(b.req)} 次请求 · 真人 ${n(b.human)} · 机器 ${n(b.req-b.human)} · 5xx ${n(b.s5)}` : hour(i)+' 尚未播放';
    const classes = [!range && 'future', i===s.peak && 'peak', partial && 'partial'].filter(Boolean).join(' ');
    return `<button data-action="hour" data-i="${i}" ${!range || !b.req ? 'disabled' : ''} aria-label="${label}"
      class="${classes}"><i style="height:${100*b.req/max}%"><em style="height:${100*b.s5/(b.req||1)}%"></em></i></button>`;
  }).join('');
  const last = Math.floor(elapsed/3600);
  const latest = s.bins[last] ? `${hourRange(last,elapsed)} · ${n(s.bins[last].req)} 次（未满一小时）` : '';
  const rows = s.sites.map((r,i)=>`<button class="ix-row" data-action="flow-site" data-i="${i}">
    <b>${site(r.id)}</b><span>${n(r.req)}</span><span>${n(r.s4)}</span><span class="${r.s5?'ix-down':''}">${n(r.s5)}</span>${arrow}</button>`).join('');
  return `<div class="ix-figures">
      ${point('请求',n(s.req),'其中真人请求 '+n(s.human))}
      ${point('估算访客',n(s.people),'当日去重')}
      ${point('5xx 占比',percentOf(s.s5,s.req),'4xx '+n(s.s4)+' · 5xx '+n(s.s5))}
    </div>
    <div class="ix-flow"><section><h3>每小时请求量<small>${s.peak<0 ? '暂无访问' : `高峰 ${hour(s.peak)} · ${n(max)} 次`}</small></h3>
    <div class="ix-bars" aria-label="点柱形回到该时段">${bars}${numbers}</div>
    <div class="ix-axis">${[0,6,12,18,24].map(i=>`<span>${hour(i)}</span>`).join('')}</div>
    <p class="ix-key ix-hour-info"><span>${latest || '选择时段开始回放'} · 红色为 5xx</span><span hidden></span></p></section>
    <section><h3>按网站查看轨迹</h3>
    ${rows ? `<div class="ix-row ix-columns"><span>网站</span><span>请求</span><span>4xx</span><span>5xx</span></div>${rows}` : empty('播放头之前没有请求记录')}</section></div>`;
}
export function reportView(rows) {
  const max = Math.max(1,...rows.map(r=>r.req??0));
  const valid = rows.filter(r => r.req !== null);
  const total = valid.reduce((a,x)=>a+x.req,0);
  return `<div class="ix-tools"><div class="ix-switch">${[7,30].map(k=>`<button data-action="range" aria-pressed="${rows.length===k}" data-i="${k}">近 ${k} 天</button>`).join('')}</div>
      <button class="ix-link" data-action="csv">导出 CSV ↓</button></div>
    <h3>${n(total)} 次请求<small>${valid.length} 天有记录 · 选择日期回放</small></h3>
    <div class="ix-row ix-period ix-columns"><span>日期</span><span>请求</span><span>访客</span><span>4xx</span><span>5xx</span></div>
    ${rows.map((r,i)=>`<button data-action="day" class="ix-row ix-period" data-i="${i}" ${!r.req?'disabled':''}>
      <b>${esc(md(r.day))}${r.partial?' *':''}</b><span><i style="width:${(r.req || 0)*100/max}%"></i>${n(r.req)}</span>
      <span>${n(r.people)}</span><span>${n(r.s4)}</span><span class="${r.s5?'ix-down':''}">${n(r.s5)}</span></button>`).join('')}
    <p class="ix-key">* 截至所选时刻 · — 缺测 · 访客按日去重</p>`;
}
export function incidentsView(rows) {
  return `<h3>近 30 天停机记录<small>${rows.length} 次 · 选择记录定位时间轴</small></h3>
    ${rows.map((r,i)=>{
      const mins = r.to ? (r.to-r.from)/60 : null;
      const span = mins===null ? '未见恢复记录' : mins<1 ? '不到 1 分钟' : n(Math.round(mins))+' 分钟';
      return `<button class="ix-incident" data-action="incident" data-i="${i}">
        <span><b>${site(r.site)}</b><small>${moment(r.from)}${r.to?' — '+moment(r.to):''}</small></span>
        <span>${span} ${arrow}</span></button>`;
    }).join('') || empty('所选时刻之前未找到停机记录')}
    <p class="ix-key">记录来自站点探测。缺少恢复记录时，请在主机页核对最新状态。</p>`;
}
