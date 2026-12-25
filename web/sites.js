// 站点名册：面板上有哪些站不写在代码里。
//   · 现在机器上的站：/api/state 的 sites（采集器按 nginx 配置发现的，顺序和展示名也由它给）；
//   · 以前有过的站：历史汇总、访问事件里出现过的站名（回放和日历要用）。
// 排法：现在的站按采集器给的顺序在前，只在历史里有的按名字排在后面，直连 IP（bare）永远最后。
// 站名一律用子域名原文，不译成中文（直连 IP 没有子域名，写「直连 IP」）；采集器给了展示名就用展示名。
export const BARE = 'bare';
// 这台服务器在哪：换一台机器只改这一处。city 是地球上的标签、水墨那方印和“距 X 多少公里”里的名字；
// tz / tzOff 是面板按哪个时区分“一天”（IANA 名和它相对 UTC 的秒数，要一致；服务端按同一个时区切日子）
export const PLACE = { city: '上海', lat: 31.23, lon: 121.47, tz: 'Asia/Shanghai', tzOff: 8 * 3600 };
let now = [], past = new Set(), labels = {}, bare = false, order = [], ver = 0;

function rebuild() {
  const next = [...now, ...[...past].filter(id => !now.includes(id)).sort(), ...(bare ? [BARE] : [])];
  if (next.join('\n') === order.join('\n')) return;
  order = next; ver++;
}
// /api/state 来了一份：现在的站（null = 这一轮没采到，名册不动）
export function setSites(list) {
  if (!Array.isArray(list)) return;
  const ids = list.map(s => s?.name).filter(id => typeof id === 'string' && id && id !== BARE);
  const lb = Object.fromEntries(list.filter(s => s?.label).map(s => [s.name, String(s.label)]));
  if (JSON.stringify(lb) !== JSON.stringify(labels)) { labels = lb; ver++; }
  now = [...new Set(ids)];
  rebuild();
}
// 历史汇总或事件里见到的站名
export function seeSites(ids) {
  let hit = false;
  for (const id of ids) {
    if (typeof id !== 'string' || !id) continue;
    if (id === BARE) { if (!bare) { bare = hit = true; } }
    else if (!past.has(id)) { past.add(id); hit = true; }
  }
  if (hit) rebuild();
}
export const siteIds = () => order;                       // 全部（含只在历史里有的、直连 IP）
export const liveIds = () => order.filter(id => id === BARE || now.includes(id));   // 现在机器上的站 + 直连 IP
export const isLive = id => now.includes(id);
// 隐私模式用的代称：按名册次序编号，Site A、Site B……Site Z、Site AA。index 从 0 起
const letters = i => i < 0 ? '' : letters(Math.floor(i / 26) - 1) + String.fromCharCode(65 + i % 26);
export const aliasAt = index => Number.isSafeInteger(index) && index >= 0 ? `Site ${letters(index)}` : '未命名站点';
// 站点的隐私代称：名册里有就按名册次序；没有时用调用方给的次序（从 0 起）
export function privateSite(id, fallbackIndex = -1) {
  if (id === BARE) return '直连 IP';
  const i = siteIndex(id);
  return aliasAt(i >= 0 ? i : fallbackIndex);
}
// 隐私模式：站名（就是子域名）换成代称；服务名常常就是站名或产品名，一并不显示（isPrivate 给两栏用）
let hide = false;
export function setPrivacy(v) { if (!!v !== hide) { hide = !!v; ver++; } }
export const isPrivate = () => hide;
export const siteName = id => id === BARE ? '直连 IP' : hide ? privateSite(id) : labels[id] || id;
export const siteIndex = id => order.indexOf(id);         // 配色按这个次序取
export const sitesVer = () => ver;                        // 名册变一次加一：缓存了站点色的地方据此作废
