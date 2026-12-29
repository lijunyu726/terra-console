// 首页共用的全天访问直方图。数据分桶、回放状态和切日仍归地球页管理。
import { clockAt, proximity } from './traffic-plot.js';

const DAY = 86400;
const number = value => value.toLocaleString('zh-CN');
const rgbaA = (rgb, alpha) => `rgba(${rgb.join(',')},${alpha})`;

// 当前未结束的区间只读到采集边界，历史日最右一格显示至 24:00。
export function intervalAt(seconds, available, count) {
  const edge = Math.max(0, Math.min(DAY, available));
  if (!Number.isFinite(seconds) || !Number.isFinite(edge) || seconds < 0 || seconds > edge) return null;
  const step = DAY/count;
  const index = Math.min(count-1, Math.floor(seconds/step));
  const start = index*step, end = Math.min(edge, start+step);
  return { index, start, end };
}

export function mountTimeline({canvas, tip, binH, binB, bin5, binNight, snapshot, metricAt, onScrub}) {
  const hc = canvas.getContext('2d'), NB = binH.length;
  const cursor = document.createElement('i');
  cursor.className = 'time-cursor';
  cursor.setAttribute('aria-hidden','true');
  canvas.after(cursor);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0, start = 0, lastX = -1;
  let pointer = null, target = null, focus = 0, strength = 0, dirty = false;
  let lastScrub = 0, lastText = '', tipWidth = 0;

  function moveCursor(t) {
    if (!width) return;
    const x = width * (pointer !== null && target !== null ? focus : Math.max(0, Math.min(1, (t-start)/DAY)));
    if (Math.abs(x-lastX) < .1) return;
    cursor.style.transform = `translateX(${x}px)`;
    lastX = x;
  }

  function readout(r, t, end) {
    const part = intervalAt(t-start, end-start, NB);
    if (!part) return;
    const i = part.index, p = metricAt(t);
    const a = clockAt(part.start), b = clockAt(part.end);
    const range = a === b ? a+' 起' : a+'–'+b;
    const total = binH[i]+binB[i];
    const metrics = p && Number.isFinite(p[1]) && Number.isFinite(p[2])
      ? `<small>${clockAt(t-start)}　CPU ${p[1]}% · 内存 ${p[2]}%</small>` : '';
    const text = `<span><b>${range}</b> · <strong>${number(total)} 次请求</strong></span>` +
      `<span>真人 ${number(binH[i])} · 机器 ${number(binB[i])}${bin5[i] ? ' · <em>5xx '+number(bin5[i])+'</em>' : ''}</span>${metrics}`;
    if (text !== lastText) {
      tip.innerHTML = text;
      lastText = text;
      tipWidth = tip.offsetWidth;
    }
    const left = Math.max(10-r.left, Math.min(innerWidth-r.left-tipWidth-10, width*focus-tipWidth/2));
    tip.style.left = Math.round(left)+'px';
    tip.classList.add('on');
    document.body.classList.add('tl-hover');
    const centered = Math.abs(r.left+left+tipWidth/2-innerWidth/2) < 212+tipWidth/2;
    document.body.classList.toggle('tl-reading-center',centered);
  }

  function clear(immediate=false) {
    target = null;
    dirty = true;
    if (immediate || motion.matches) strength = 0;
    tip.classList.remove('on');
    document.body.classList.remove('tl-hover','tl-reading-center');
    lastText = '';
  }
  function reset() {
    pointer = null;
    clear(true);
  }

  function aim(e) {
    const r = canvas.getBoundingClientRect();
    const {T0, edge} = snapshot();
    if (!r.width || !T0 || edge < T0) return;
    const pos = Math.max(0,Math.min(1,(e.clientX-r.left)/r.width));
    const limit = (edge-T0)/DAY;
    if (pos > limit && pointer === null) { if (target !== null) clear(); return; }
    const value = Math.min(pos,limit);
    if (target === null || motion.matches || Math.abs(focus-value)*NB>6) focus=value;
    target=value;
    dirty=true;
    return T0+DAY*value;
  }

  // 只在拖动时改变播放位置。昂贵的地球回放重算仍限频，松手时精确落点。
  canvas.addEventListener('pointerdown', e=>{
    if (!e.isPrimary || e.button!==0 || pointer!==null) return;
    pointer=e.pointerId;
    canvas.setPointerCapture(pointer);
    const time=aim(e);
    if (time!=null) { focus=target; lastScrub=performance.now(); onScrub(time); }
  });
  canvas.addEventListener('pointermove', e=>{
    if (pointer===null) { if (e.pointerType==='mouse') aim(e); return; }
    if (e.pointerId!==pointer) return;
    const time=aim(e), now=performance.now();
    if (time!=null && now-lastScrub>=70) { lastScrub=now; onScrub(time); }
  });
  canvas.addEventListener('pointerup', e=>{
    if (e.pointerId!==pointer) return;
    const time=aim(e);
    pointer=null;
    if (time!=null) { focus=target; onScrub(time); }
    const r=canvas.getBoundingClientRect();
    if (e.pointerType!=='mouse' || e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) clear();
    else aim(e);
  });
  canvas.addEventListener('pointerleave',()=>{ if (pointer===null) clear(); });
  for (const event of ['pointercancel','lostpointercapture']) {
    canvas.addEventListener(event,e=>{ if (pointer===e.pointerId) reset(); });
  }
  window.addEventListener('blur',reset);
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) reset(); });

  // 复用地球帧循环。静止时只更新播放针，鼠标离开后终止局部过渡。
  function tick(dt,t) {
    const goal = target===null ? 0 : 1;
    if (dirty || strength!==goal || (target!==null && focus!==target)) {
      const rate=motion.matches ? 1 : 1-Math.exp(-dt/(goal ? .035 : .055));
      strength+=(goal-strength)*rate;
      if (Math.abs(goal-strength)<.01) strength=goal;
      if (target!==null) {
        focus+=(target-focus)*rate;
        if (Math.abs(focus-target)*width<.25) focus=target;
      }
      draw();
    }
    moveCursor(t);
  }

  function draw() {
    const r = canvas.getBoundingClientRect();
    const {T0, T1, edge, simT, live, binMax, downBars, dpr, style:S} = snapshot();
    dirty=false;
    if (!r.width || !T0) return;
    width=r.width; start=T0;
    const w=width, h=r.height, P=S.hist, pa=P.pastA || [.95,.42], fa=P.futA || [.25,.13];
    if (canvas.width!==Math.round(w*dpr) || canvas.height!==Math.round(h*dpr)) {
      canvas.width=Math.round(w*dpr); canvas.height=Math.round(h*dpr);
    }
    cursor.style.color=P.cursor;
    moveCursor(simT);
    if (target!==null) readout(r,Math.min(T0+focus*DAY,edge),edge);
    hc.setTransform(dpr, 0, 0, dpr, 0, 0); hc.clearRect(0, 0, w, h);
    const base = h - 19, top = 4, bw = w / NB, X = t => (t - T0) / 86400 * w, xNow = pointer===null ? X(simT) : focus*w;
    const xEdge = X(edge), bad = S.hud.st.down;
    for (let i = 0; i < NB; i++) {                       // 上海的夜：底下压一层更深的条
      const n = 1 - Math.min(1, Math.max(0, (binNight[i] + 0.1) / 0.2));
      if (n > 0) { hc.fillStyle = rgbaA(P.night, (P.nightA || 0.05) * n * (i * bw > xEdge ? 0.5 : 1)); hc.fillRect(i * bw, top, bw + .5, base - top); }
    }
    for (let i = 0; i < NB; i++) {
      const past = (i + 1) * bw <= xNow + 0.5, total = binH[i] + binB[i]; if (!total) continue;
      const ht = Math.sqrt(total / binMax) * (base - top - 2), hh = binH[i] ? Math.min(ht, Math.max(1.5, ht * binH[i] / total)) : 0;
      hc.fillStyle = rgbaA(P.bot, past ? pa[1] : fa[1]); hc.fillRect(i * bw + .5, base - ht, Math.max(1, bw - 1), ht - hh);
      if (hh) { hc.fillStyle = rgbaA(P.human, past ? pa[0] : fa[0]); hc.fillRect(i * bw + .5, base - hh, Math.max(1, bw - 1), hh); }
      if (strength && Math.abs(i+.5-focus*NB)<4.5) {
        // 亮度从指向列向两侧衰减，保持柱高和下方停站带不变；5xx 仍在最上层。
        hc.globalAlpha=strength*proximity(i+.5-focus*NB)*.34;
        hc.fillStyle=P.cursor;
        hc.fillRect(i*bw+.5,base-ht,Math.max(1,bw-1),ht);
        hc.globalAlpha=1;
      }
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
    if (edge < T1 && !live && xEdge - xNow > 24) {       // 回放今天时，标出“现在”在哪
      hc.fillStyle = P.label; hc.fillRect(Math.round(xEdge) - .5, top + 2, 1, base - top - 2);
    }
    if (strength && pointer===null) {
      hc.globalAlpha=strength*.75;
      hc.fillStyle=P.cursor;
      for (let y=top-3;y<base+3;y+=4) hc.fillRect(Math.round(focus*w)-.5,y,1,2);
      hc.globalAlpha=1;
    }
  }

  return { draw, tick, reset, get dragging() { return pointer!==null; } };
}
