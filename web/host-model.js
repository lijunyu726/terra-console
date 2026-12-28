// 只读取当前快照和已有指标。名称仅作为关联键，展示时由调用方统一脱敏。
const array = a => Array.isArray(a) ? a : [];
const named = x => typeof x === 'string' && x.trim().length > 0;
const known = s => ['ok', 'slow', 'down'].includes(s) ? s : 'unknown';
const number = Number.isFinite;
const percent = n => number(n) && n >= 0 && n <= 100 ? n : null;
const ratio = x => number(x?.total) && x.total > 0 && number(x.used) ? percent(100 * (x.used / x.total)) : null;
const validTs = t => number(t) && t > 0 && t < 4102444800;
const DAY = 86400;

export function healthSummary(state, nowSeconds = state?.now) {
  const ts = validTs(state?.ts) ? state.ts : null;
  const age = ts !== null && validTs(nowSeconds) ? nowSeconds - ts : null;
  const stale = age === null || age > 120 || age < -60;
  const sv = state?.server;
  const stats = [
    { id:'cpu', name:'CPU', value:percent(sv?.cpu), max:90 },
    { id:'mem', name:'内存', value:ratio(sv?.mem), max:90 },
    { id:'disk', name:'磁盘', value:ratio(sv?.disk), max:85 },
  ];
  const counts = { total:0, ok:0, slow:0, down:0, unknown:0 };
  const issues = [];
  const issue = (level, kind, title, detail, action, site = null) =>
    issues.push({ level, kind, title, detail, action, site });
  let reason = '';
  if (stale) {
    reason = age === null ? '缺少有效采集时间' : age < 0 ? '采集时间超前' : '采集已超过 2 分钟';
    issue('P0', 'stale', reason, '暂停实时评分', '检查采集定时器与主机时钟');
  }
  const seen = new Set();
  for (const site of array(state?.sites)) {
    if (site?.name === 'bare') continue;
    const id = named(site?.name) ? site.name : null;
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    const st = id ? known(site.state) : 'unknown';
    counts.total++;
    counts[st]++;
    if (stale) continue;
    if (st === 'down') {
      const bad = array(site.deps).filter(d => d?.ok === false).length;
      issue('P0', 'down', '站点停机', bad ? bad + ' 个依赖未通过检查' : '本机探测未通过', '核对上游服务和最近部署', id);
    } else if (st === 'slow') {
      const ms = number(site.ms) && site.ms > 0 ? '响应 ' + Math.round(site.ms) + ' ms' : '未取得有效响应耗时';
      issue('P1', 'slow', '站点响应异常', ms, '检查响应时间与近期错误记录', id);
    } else if (st === 'unknown') {
      issue('P1', 'unknown', '站点状态未知', '本轮采集没有有效的站点状态', '检查站点配置与探测日志', id);
    }
    const cert = site?.cert_days;
    // 采集器向下取整，0 可能还有数小时才到期。
    if (number(cert) && cert < 15) {
      const detail = cert < 0 ? '有效期已过' : cert === 0 ? '剩余不足 1 天' : '剩余 ' + cert + ' 天';
      issue(cert < 0 ? 'P0' : cert <= 3 ? 'P1' : 'P2', 'certificate', '证书有效期', detail, '检查续期任务与实际签发结果', id);
    }
  }
  const missing = stats.filter(s => s.value === null).map(s => s.name);
  if (!counts.total) missing.push('站点状态');
  if (missing.length && !stale) {
    reason = '缺少' + missing.join('、') + '数据';
    issue('P1', 'missing', reason, '暂停实时评分', '检查采集器权限与数据来源');
  }
  if (!reason && counts.unknown) reason = counts.unknown + ' 个站点状态未知';
  const sitePenalty = Math.min(70, counts.down * 35 + counts.slow * 5);
  for (const s of stats) {
    s.penalty = s.value === null ? null : s.value >= s.max ? 10 : 0;
    if (s.penalty && !stale) {
      issue('P1', s.id, s.name + ' 使用率偏高', s.value.toFixed(1) + '%，阈值 ' + s.max + '%',
        s.id === 'disk' ? '查看磁盘增长趋势与可用空间' : '对照进程占用和近期负载');
    }
  }
  const score = reason ? null : 100 - sitePenalty - stats.reduce((sum, s) => sum + s.penalty, 0);
  issues.sort((a,b) => a.level.localeCompare(b.level));
  return { score, reason, ts, age, stale, counts, stats, sitePenalty, issues };
}

export function serviceGraph(state) {
  const sites = new Map(), services = new Map(), flags = new Map();
  const units = new Map(array(state?.services).filter(x => named(x?.name)).map(x => [x.name, x]));
  const containers = new Map(array(state?.system?.containers).filter(x => named(x?.name)).map(x => [x.name,x.up]));
  const failed = new Set(array(state?.system?.failed));
  function link(site, name, kind, ok) {
    const id = kind + ':' + name;
    if (!services.has(id)) {
      services.set(id, { id, name, kind, sites:[], state:'unknown' });
      flags.set(id, new Set());
    }
    if (!site.deps.includes(id)) {
      site.deps.push(id);
      services.get(id).sites.push(site.id);
    }
    if (typeof ok === 'boolean') flags.get(id).add(ok);
  }
  for (const s of array(state?.sites)) {
    if (!named(s?.name) || s.name === 'bare' || sites.has(s.name)) continue;
    const site = { id:s.name, state:known(s.state), deps:[], dependency:'none', affected:false };
    sites.set(site.id, site);
    if (!Array.isArray(s.deps)) site.dependency = 'unknown';
    for (const d of array(s.deps)) {
      if (!named(d?.name) || (d.kind != null && !['unit','container'].includes(d.kind))) {
        site.dependency = 'unknown';
        continue;
      }
      link(site, d.name, d.kind || 'unit', d.ok);
    }
    for (const u of array(s.up)) {
      if (!named(u?.svc)) { site.dependency = 'unknown'; continue; }
      // 同站同名的显式依赖优先，避免把一个容器再画成一个服务。
      const match = site.deps.map(k => services.get(k)).find(d => d.name === u.svc);
      const kind = match?.kind ?? (containers.has(u.svc) && !units.has(u.svc) ? 'container' : 'unit');
      link(site, u.svc, kind, u.on);
    }
  }
  for (const u of units.values()) {
    const site = sites.get(u.site);
    if (site) link(site, u.name, 'unit');
  }
  for (const svc of services.values()) {
    const evidence = flags.get(svc.id);
    if (svc.kind === 'container') {
      const up = containers.get(svc.name);
      if (typeof up === 'boolean') evidence.add(up);
    } else {
      const st = units.get(svc.name)?.st;
      if (st === 'run') evidence.add(true);
      if (st === 'failed' || st === 'off' || failed.has(svc.name)) evidence.add(false);
    }
    // 同一快照中证据冲突时保留未知，避免把部分端口不可达误报为整个服务停机。
    if (evidence.size === 1) svc.state = evidence.has(true) ? 'up' : 'down';
  }
  const affected = [], unknown = [];
  for (const site of sites.values()) {
    const deps = site.deps.map(id => services.get(id));
    if (deps.some(d => d.state === 'unknown')) site.dependency = 'unknown';
    else if (deps.length && site.dependency !== 'unknown') site.dependency = 'known';
    site.affected = deps.some(d => d.state === 'down');
    if (site.affected) affected.push(site.id);
    if (site.dependency === 'unknown') unknown.push(site.id);
  }
  return {sites:[...sites.values()], services:[...services.values()], affected, unknown};
}

// 每天只保留当日最后一次有效采样。按真实间隔取两两斜率中位数，密集采样日仅占一个名额。
export function diskOutlook(samples, nowSeconds, tzOffsetSeconds = 28800) {
  const series = [], threshold = 90;
  let latest = null, rate = null, days = null, eta = null;
  const result = (status, reason) => ({status, reason, latest, rate, days, eta, series, threshold});
  if (!validTs(nowSeconds) || !number(tzOffsetSeconds) || Math.abs(tzOffsetSeconds) > 50400) {
    return result('insufficient', '缺少有效的时间或时区');
  }
  const dayOf = t => Math.floor((t + tzOffsetSeconds) / DAY);
  const firstDay = dayOf(nowSeconds) - 6;
  const dedup = new Map();
  for (const row of array(samples)) {
    if (!Array.isArray(row) || !validTs(row[0]) || row[0] > nowSeconds || dayOf(row[0]) < firstDay || percent(row[9]) === null) continue;
    dedup.set(row[0], row[9]);
  }
  let base = 0, previous = null;
  for (const [ts,value] of [...dedup].sort((a,b) => a[0] - b[0])) {
    const day = new Date(dayOf(ts) * DAY * 1000).toISOString().slice(0,10);
    if (series.at(-1)?.day === day) series.pop();
    if (previous !== null && previous - value >= 5) base = series.length;
    series.push({day,ts,value});
    latest = previous = value;
  }
  if (!series.length) return result('insufficient', '近七天没有磁盘采样');
  if (nowSeconds - series.at(-1).ts > 3600) return result('stale', '近一小时缺少磁盘采样');
  if (latest >= threshold) {
    days = 0; eta = series.at(-1).ts;
    return result('threshold', '最近一次采样已达到 90% 预警线');
  }
  const recent = series.slice(base);
  if (base && recent.length < 4) return result('cleanup', '使用率突降至少 5 个百分点，可能清理或扩容，等待新的增长基线');
  if (recent.length < 4) return result('insufficient', '至少需要四个自然日的有效采样');
  const slopes = [];
  for (const [i,a] of recent.entries()) for (const b of recent.slice(i+1)) {
    if (b.ts - a.ts >= DAY / 2) slopes.push((b.value - a.value) * DAY / (b.ts - a.ts));
  }
  slopes.sort((a,b) => a - b);
  const mid = Math.floor(slopes.length / 2);
  rate = (slopes[mid] + slopes[slopes.length - 1 - mid]) / 2;
  if (rate <= 0) return result('stable', '近期未见持续增长');
  // 先四舍五入到秒，再对天数向上取整，避免浮点误差把整 80 天算成 81 天。
  const seconds = Math.max(1, Math.round((threshold - latest) * DAY / rate));
  if (!Number.isSafeInteger(seconds) || seconds > 90 * DAY) {
    return result('growing', '按近七天趋势，预计 90 天内不会达到预警线');
  }
  days = Math.ceil(seconds / DAY);
  eta = series.at(-1).ts + seconds;
  return result('growing', '按近期趋势，预计约 ' + days + ' 天达到 90%');
}
