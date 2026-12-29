// 时间以当日零点为起点。精确到分钟，日末保留 24:00，避免误读成次日零点。
export function clockAt(seconds) {
  const m = Math.floor(Math.max(0, Math.min(86400, seconds)) / 60);
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}

export function hourRange(hour, elapsed) {
  const start = hour * 3600;
  if (!Number.isFinite(elapsed) || start > elapsed) return '';
  if (elapsed-start < 60) return clockAt(start)+' 起';
  return clockAt(start) + '–' + clockAt(Math.min(start + 3600, elapsed));
}

// 只接收请求总数。5xx 已包含在请求中，不能再次累加。缺少明细时不上数。
export function hourNumbers(counts, elapsed, scale) {
  if (!counts || !(scale > 0) || !Number.isFinite(elapsed)) return '';
  const values = counts.map((v, h) =>
    h * 3600 <= elapsed && Number.isSafeInteger(v) && v >= 0 ? v : null);
  const peak = values.indexOf(Math.max(...values));
  const labels = values.map((v,h) => {
    if (v === null) return '';
    const partial = (h + 1) * 3600 > elapsed;
    const kind = h === peak && v ? ' high' : !v ? ' zero' : '';
    return `<span class="hour-value${kind}${partial ? ' partial' : ''}" data-hour="${h}" style="left:${(h+.5)*100/24}%;bottom:${100*v/scale}%">${v}</span>`;
  });
  return `<div class="hour-numbers" aria-hidden="true">${labels.join('')}</div>`;
}

// 只在图表装入或宽度变化时排版。优先保留峰值、未结束的时段和整点刻度。
export function placeNumbers(width, labels) {
  const placed = [], positions = new Map();
  const order = [...labels].sort((a,b) => b.rank - a.rank || a.hour - b.hour);
  for (const {hour, size} of order) {
    if (size > width) continue;
    const cx = Math.max(size/2, Math.min(width-size/2, (hour+.5)*width/24));
    if (placed.some(p=>Math.abs(p.cx-cx) < (size+p.size)/2 + 3)) continue;
    placed.push({cx,size});
    positions.set(hour,cx);
  }
  return positions;
}

let observer;
export function fitHourNumbers(root) {
  observer?.disconnect();
  observer = null;
  const layer = root?.querySelector('.hour-numbers');
  if (!layer) return;
  observer = new ResizeObserver(([entry], current) => {
    if (!layer.isConnected) { current.disconnect(); if (observer === current) observer = null; return; }
    const width = entry.contentRect.width;
    if (!width) return;
    const labels = [...layer.children].map(el=>{
      const hour = Number(el.dataset.hour);
      const rank = el.classList.contains('high') ? 4 : el.classList.contains('partial') ? 3 :
        el.classList.contains('zero') ? 0 : hour % 2 === 0 ? 2 : 1;
      return {el,hour,rank,size:el.offsetWidth};
    });
    const positions = placeNumbers(width,labels);
    for (const {el,hour} of labels) {
      el.style.visibility = positions.has(hour) ? 'visible' : 'hidden';
      if (positions.has(hour)) el.style.left = positions.get(hour) + 'px';
    }
  });
  observer.observe(layer);
}

// 针对 10 分钟一格的时间轴。只改变亮度，柱高和错误占比始终取原始数据。
export function proximity(distance) {
  const t = Math.max(0, 1 - Math.abs(distance) / 4.5);
  return t * t * (3 - 2 * t);
}
