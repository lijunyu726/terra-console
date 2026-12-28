// 实时与回放共用的日汇总。跨午夜时将这份数据并入历史日。
export function emptyDay() {
  return { req:0, people:0, s4:0, s5:0, h5:Array(24).fill(0), sites:Object.create(null) };
}

export function countEvent(day, visitors, e, bot, offset) {
  day.req++;
  day.sites[e.site] = (day.sites[e.site] || 0) + 1;
  if (e.st >= 500) {
    day.s5++;
    day.h5[Math.floor(((e.t + offset) % 86400) / 3600)]++;
  } else if (e.st >= 400) day.s4++;
  if (!bot) { visitors.add(e.v); day.people=visitors.size; }
}

// 缺测不推断恢复。名册移除的站点停止展示，只有明确通过探测时才给恢复提示。
export function siteChanges(previous, sites) {
  const down = new Set(), restored = [];
  if (!Array.isArray(sites)) return {down:new Set(previous),restored};
  const passed = new Set();
  for (const site of sites) {
    if (typeof site?.name !== 'string' || !site.name) continue;
    if (site.state==='ok' || site.state==='slow') passed.add(site.name);
    else if (site.state==='down' || previous.has(site.name)) down.add(site.name);
  }
  for (const name of previous) if (passed.has(name) && !down.has(name)) restored.push(name);
  return {down,restored};
}
