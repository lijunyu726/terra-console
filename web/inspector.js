// 单一原生对话框，按需加载。访问分析以打开时的播放头为界，主机使用独立快照。
import { dayStart, dayKey, addDays } from './feed.js';
import { PLACE } from './sites.js';
import { fitHourNumbers } from './traffic-plot.js';
import { activityAt, dailyRows, dailyCsv, recentIncidents } from './activity.js';
import { healthSummary, serviceGraph, diskOutlook } from './host-model.js';
import { esc, moment, healthView, graphHeader, graphView, diskView, flowView, reportView, incidentsView } from './inspector-views.js';

const menu = [
  ['flow','访问','流量分布','请求 小时 来源 网站 高峰 访客 4xx 5xx 轨迹'],
  ['period','访问','周期报告','周报 月报 7 天 30 天 历史 趋势 导出 CSV'],
  ['incidents','访问','故障回看','停机 事件 恢复 历史 回放'],
  ['health','主机','健康总览','评分 异常 CPU 内存 资源 证书'],
  ['graph','主机','网站拓扑','网站 依赖 关联 服务 容器 nginx'],
  ['capacity','主机','磁盘预测','空间 预警 存储 增长 趋势'],
  ['settings','画面','控制中心','设置 隐私 画质 水墨 深空 沉浸'],
];
const find = text => menu.filter(entry=>entry.join(' ').toLowerCase().includes(text.toLowerCase().trim()));
const pages = Object.fromEntries(menu.map(([k,group,label])=>[k,{group,label}]));

export function createInspector(ctx, hooks) {
  const root = document.documentElement;
  const modal = document.createElement('dialog');
  modal.id = 'inspector';
  modal.setAttribute('aria-label','监控分析');
  const entry = document.getElementById('inspect-launch');
  const nav = entry.cloneNode(true);
  nav.removeAttribute('id'); nav.className = 'ix-nav';
  for (const b of nav.querySelectorAll('button')) b.removeAttribute('aria-haspopup');
  modal.innerHTML = `<div class="ix-shell">
    <header class="ix-head">
      <button type="button" data-action="settings" aria-label="控制中心" class="ix-brand">Terra</button>
      <div class="ix-actions"><button data-action="privacy" aria-label="隐私模式">隐私</button>
        <button data-action="close" aria-label="关闭分析" title="关闭 (Esc)">×</button></div>
    </header>
    <section class="ix-shelf"><div class="ix-tabs" role="group" aria-label="分析内容"></div>
      <div class="ix-stamp"></div></section>
    <div class="ix-scroll" tabindex="-1"><div class="ix-body"></div></div>
    <p class="ix-note" role="status"></p></div>`;
  modal.querySelector('.ix-actions').before(nav);
  document.body.append(modal);
  const get = selector=>modal.querySelector(selector);
  const body = get('.ix-body'), tabs = get('.ix-tabs'), stamp = get('.ix-stamp');
  const scroll = get('.ix-scroll'), note = get('.ix-note');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  // 逆序收起文字 120ms，随后暗幕淡出 135ms。与 inspector-motion.css 同步。
  const exitMs = 255;
  let exitTimer, returnTimer, tabFade;
  const privacy = get('[data-action="privacy"]');
  let mode, active, generation=0, lastFocus, resume;
  let summary, daily, faults, days, span, source, graph, sample, selected, filter, query, forecast, loading, health;
  const closestFault = () => recentIncidents(ctx.days,dayKey(ctx.now),ctx.now)[0];
  function current() { return sample || source; }
  function asOf() { return sample?.now ?? ctx.now; }
  function resetGraph() { query=''; selected=null; filter='all'; }
  function cancelRead() { loading?.abort(); loading=null; generation++; }

  function close(then) {
    if (!modal.open || !active) return;
    active = false; cancelRead();
    modal.classList.add('leaving');
    const finish = () => {
      if (!then && !motion.matches) {
        root.classList.add('ix-return');
        returnTimer=setTimeout(()=>root.classList.remove('ix-return'),160);
      }
      modal.close();
      root.classList.remove('inspecting');
      modal.classList.remove('leaving','ix-switched');
      fitHourNumbers(null);
      body.replaceChildren(); tabs.replaceChildren(); stamp.textContent='';
      mode=null;
      source=sample=summary=daily=faults=days=graph=forecast=health=null;
      resume?.(); resume=null;
      lastFocus?.focus({preventScroll:true});
      if (then) then();
    };
    if (motion.matches) finish(); else exitTimer=setTimeout(finish,exitMs);
  }
  function open(key) {
    if (ctx.locked) return;
    if (modal.open) {
      // 退出途中用快捷键重开，沿用原焦点和回放暂停状态，作废上次关闭回调。
      if (active) return;
      clearTimeout(exitTimer);
      modal.classList.remove('leaving');
      active=true;
      show(key);
      return;
    }
    clearTimeout(returnTimer);
    root.classList.remove('ix-return');
    active=true;
    lastFocus = document.activeElement;
    resume = hooks.pauseReplay();
    span=7; resetGraph();
    root.classList.add('inspecting');
    modal.showModal();
    show(key);
  }
  function updateStamp() {
    if (mode==='find') { stamp.textContent=''; return; }
    const host = pages[mode].group==='主机';
    const time = mode==='capacity' ? '近七天 · '+dayKey(ctx.now) :
      host ? (sample?'故障样本 · '+moment(sample.now):'采集快照 · '+moment(source?.ts)) :
      '截至 '+(summary.at>=dayStart(summary.day)+86400 ? summary.day.slice(5).replace('-','/')+' 24:00' : moment(summary.at));
    const action = sample ? '返回最新采样' : host ? '重新读取' : '更新';
    stamp.innerHTML = `<span>${ctx.feed.mode==='demo' ? '演示数据 · ' : ''}${esc(time)}</span>
      <button type="button" data-action="refresh" aria-label="${action}" title="${action}">↻ ${action}</button>`;
  }
  function paintGraph() {
    const map = get('.ix-map');
    if (map) map.innerHTML=graphView(graph,filter,query,selected);
  }
  function showResults(text) {
    const choices=find(text);
    get('.ix-results').innerHTML = choices.map(([key,group,label])=>`<button type="button" data-view="${key}">
      <span>${label}</span><small>${group} ↗</small></button>`).join('') || '<p class="ix-empty">没有匹配的功能</p>';
  }
  function search() {
    body.innerHTML='<label class="ix-query"><span>搜索功能</span><input type="search" autocomplete="off" spellcheck="false" placeholder="输入功能名，例如「拓扑」" aria-label="搜索功能"></label><div class="ix-results"></div>';
    showResults(''); get('input').focus({preventScroll:true});
  }
  function switchGroup(key) {
    if (!pages[key]) return;
    if (pages[key].group==='访问' && !summary) {
      summary=activityAt(ctx.events, ctx.day, ctx.playhead);
      days=ctx.days;
      faults=recentIncidents(days,summary.day,summary.at);
    }
    if (key!=='graph' && key!=='health') sample=null;
    if (key==='health' || key==='graph') source ||= ctx.state;
  }
  function show(key, focus=true) {
    if (!active) return;
    if (key==='settings') return close(hooks.settings);
    if (key!=='find' && !pages[key]) return;
    cancelRead(); note.textContent='';
    tabFade?.cancel();
    if (mode && mode!==key && !motion.matches) {
      modal.classList.add('ix-switched');
      tabFade=body.animate([{opacity:0},{opacity:1}],{duration:140,easing:'ease-out'});
    }
    if (mode==='flow') fitHourNumbers(null);
    switchGroup(key); mode=key; modal.dataset.page=key;
    const group=pages[key]?.group;
    for (const b of nav.querySelectorAll('button')) {
      b.setAttribute('aria-pressed',String(group ? pages[b.dataset.view]?.group===group : b.dataset.view==='find'));
    }
    privacy.setAttribute('aria-pressed',String(ctx.privacy));
    tabs.innerHTML=menu.filter(([,g])=>g===group).map(([k,,label])=>
      `<button data-view="${k}" aria-pressed="${k===key}">${label}</button>`).join('');
    updateStamp();
    scroll.scrollTop=0;
    if (key==='find') return search();
    if (key==='health') {
      health=healthSummary(current(),asOf());
      body.innerHTML=healthView(health,sample,!!ctx.feed.exampleAt && !!closestFault());
    } else if (key==='graph') {
      graph=serviceGraph(current());
      body.innerHTML=graphHeader(graph,filter,query); paintGraph();
      if (healthSummary(current(),asOf()).stale) note.textContent='采样时间异常，关系图仅供参考';
    } else if (key==='capacity') {
      drawForecast();
    } else if (key==='flow') {
      body.innerHTML=flowView(summary);
      fitHourNumbers(body);
      const bars=get('.ix-bars'), info=get('.ix-hour-info');
      const update=btn=>{
        info.firstElementChild.hidden=!!btn;
        info.lastElementChild.hidden=!btn;
        info.lastElementChild.textContent=btn?.getAttribute('aria-label') || '';
      };
      const detail=e=>update(e.target.closest('button:not(.future)'));
      bars.addEventListener('focusin',detail);
      bars.addEventListener('focusout',()=>update(null));
      bars.addEventListener('pointerover',detail);
      bars.addEventListener('pointerleave',()=>update(bars.querySelector(':focus-visible')));
    } else if (key==='period') {
      daily=dailyRows(days,summary,span);
      body.innerHTML=reportView(daily);
    } else {
      body.innerHTML=incidentsView(faults);
    }
    if (focus) tabs.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
  }

  // 每批最多同时读取两天。离开容量页取消余下请求和迟到的响应，原始样本只在计算时存在。
  async function drawForecast() {
    const day=dayKey(ctx.now), now=ctx.now, token=generation;
    if (!forecast || forecast.day!==day) {
      body.innerHTML='<p class="ix-empty" role="status">正在读取近七天的磁盘采样…</p>';
      loading = new AbortController();
      const {signal}=loading;
      const samples=[];
      let failed=0;
      async function read(index) {
        const key=addDays(day,-index);
        try {
          const r=await ctx.feed.metrics(key,{signal});
          if (r?.day!==key || !Array.isArray(r?.points)) throw new Error();
          const start=dayStart(key);
          for (const p of r.points) if (Array.isArray(p) && p[0]>=start && p[0]<start+86400) samples.push(p);
        } catch { failed++; }
      }
      for (let i=0;i<7;i+=2) {
        await Promise.all(i===6 ? [read(i)] : [read(i),read(i+1)]);
        if (token!==generation || signal.aborted) return;
      }
      loading=null;
      forecast={d:diskOutlook(samples,now,PLACE.tzOff),day,failed};
    }
    body.innerHTML=diskView(forecast.d,day,forecast.failed);
  }
  async function refresh(example=false) {
    if (mode==='capacity') { forecast=null; show(mode); return; }
    if (pages[mode]?.group==='访问') {
      const token=++generation;
      note.textContent='正在读取访问记录…';
      try {
        const result=await ctx.feed.days();
        if (token!==generation || !active) return;
        if (!result?.days || typeof result.days!=='object' || Array.isArray(result.days)) throw new Error();
        hooks.updateDays(result.days);
        summary=null; show(mode);
      } catch {
        if (token===generation) note.textContent='读取失败，保留上一次记录';
      }
      return;
    }
    if (sample) { sample=null; source=ctx.state; resetGraph(); show(mode); return; }
    const token=++generation;
    note.textContent='正在读取快照…';
    try {
      const row=example ? await ctx.feed.exampleAt(closestFault().from) : await ctx.feed.state();
      if (token!==generation || !active) return;
      if (example) sample=row; else source=row;
      resetGraph(); show(mode);
    } catch {
      if (token===generation) note.textContent='快照读取失败，保留上一次结果';
    }
  }
  function download() {
    const url=URL.createObjectURL(new Blob([dailyCsv(daily)],{type:'text/csv;charset=utf-8'}));
    const link=document.createElement('a');
    link.href=url; link.download=`Terra-${summary.day}-${span}d.csv`;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  modal.addEventListener('input',e=>{
    if (!active) return;
    if (mode==='find') showResults(e.target.value);
    if (mode==='graph') { query=e.target.value; selected=null; paintGraph(); }
  });
  modal.addEventListener('click',e=>{
    const btn=e.target.closest('button');
    if (!active || !btn) return;
    const {action,view,value,node}=btn.dataset, i=Number(btn.dataset.i);
    if (view) {
      if (view==='graph') resetGraph();
      show(view); return;
    }
    switch (action) {
      case 'close': close(); break;
      case 'settings': close(hooks.settings); break;
      case 'refresh': refresh(); break;
      case 'example': refresh(true); break;
      case 'privacy': hooks.privacy(); resetGraph(); show(mode); privacy.focus(); break;
      case 'capacity': case 'retry': forecast=null; show('capacity'); break;
      case 'filter':
        filter=value; selected=null;
        modal.querySelectorAll('[data-action="filter"]').forEach(b=>b.setAttribute('aria-pressed',String(b===btn)));
        paintGraph(); break;
      case 'node':
        selected=selected===node ? null : node;
        paintGraph();
        get(`[data-node="${node}"]`)?.focus({preventScroll:true});
        break;
      case 'inspect-site': {
        const id=health.issues[i]?.site;
        const index=serviceGraph(current()).sites.findIndex(s=>s.id===id);
        if (index<0) return;
        resetGraph(); selected='s'+index;
        show('graph'); get('.ix-node[aria-pressed=true]')?.scrollIntoView({block:'nearest'}); break;
      }
      case 'site-lines': {
        const id=graph.sites[i].id;
        if (sample) {
          const day=dayKey(sample.now), offset=sample.now-dayStart(day);
          close(()=>hooks.replay(day,offset,id));
        } else close(()=>hooks.routes(id));
        break;
      }
      case 'flow-site': {
        const id=summary.sites[i].id; close(()=>hooks.routes(id)); break;
      }
      case 'range': span=i; show('period',false); get('.ix-switch [aria-pressed=true]')?.focus(); break;
      case 'csv': download(); break;
      case 'hour': {
        const day=summary.day; close(()=>hooks.replay(day,i*3600)); break;
      }
      case 'day': {
        const day=daily[i].day; close(()=>hooks.replay(day,0)); break;
      }
      case 'incident': {
        const f=faults[i]; close(()=>hooks.replay(f.day,f.from-dayStart(f.day),f.site)); break;
      }
    }
  });
  modal.addEventListener('cancel',e=>{ e.preventDefault(); close(); });
  modal.addEventListener('keydown',e=>{
    if (e.isComposing) return;
    if ((e.metaKey||e.ctrlKey) && e.key.toLowerCase()==='k') {
      e.preventDefault();
      if (active) show('find'); else open('find');
      return;
    }
    if (!active) return;
    if (mode==='find') {
      const options=[get('input'),...modal.querySelectorAll('.ix-results button')];
      const i=options.indexOf(e.target);
      if (i>=0 && ['ArrowDown','ArrowUp'].includes(e.key)) {
        e.preventDefault(); options[(i+(e.key==='ArrowUp'?-1:1)+options.length)%options.length].focus(); return;
      }
      if (i===0 && e.key==='Enter') { e.preventDefault(); options[1]?.click(); }
    }
    if (e.repeat || e.target.matches('input,textarea,select') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key.toLowerCase()==='p') { e.preventDefault(); privacy.click(); }
    if (e.key==='.') { e.preventDefault(); close(hooks.settings); }
  });
  return {open};
}
