// node tests/terra-alias.mjs：站点隐私代称的契约，不联网、不读真实数据。
import assert from 'node:assert/strict';
import { BARE, aliasAt, privateSite, seeSites, setPrivacy, setSites, siteIndex, siteName, sitesVer } from '../web/sites.js';

let ran = 0;
const test = (name, fn) => { fn(); ran++; console.log('ok', name); };

test('代称：从 0 起按字母编号，Z 之后是 AA', () => {
  assert.deepEqual([0, 1, 25, 26, 27, 51, 52, 701, 702].map(aliasAt),
    ['Site A', 'Site B', 'Site Z', 'Site AA', 'Site AB', 'Site AZ', 'Site BA', 'Site ZZ', 'Site AAA']);
});
test('代称：前 1000 个格式一致且不重复', () => {
  const many = Array.from({ length: 1000 }, (_, i) => aliasAt(i));
  assert.equal(new Set(many).size, 1000);
  for (const x of many) assert.match(x, /^Site [A-Z]+$/);
});
test('没有可用的次序时显示“未命名站点”', () => {
  for (const bad of [-1, 1.5, NaN, Infinity, null, undefined, '0']) assert.equal(aliasAt(bad), '未命名站点');
  assert.equal(privateSite('secret-unknown'), '未命名站点');
  assert.equal(privateSite(undefined), '未命名站点');
});
test('优先按名册取，名册里没有才用调用方给的次序；直连 IP 不用代称', () => {
  setSites([{ name: 'secret-a', label: '机密甲' }, { name: 'secret-b' }]); seeSites(['secret-old', BARE]);
  assert.equal(privateSite('secret-b'), 'Site B');
  assert.equal(privateSite('secret-b', 9), 'Site B');
  assert.equal(privateSite('secret-old'), 'Site C');
  assert.equal(privateSite('secret-unknown', 3), aliasAt(3));
  for (const i of [undefined, 0, 5]) assert.equal(privateSite(BARE, i), '直连 IP');
  assert.equal(siteIndex(BARE), 3);
});
test('siteName：正常模式用真实名称，隐私模式和 privateSite 一致且不露原名', () => {
  setPrivacy(false);
  assert.deepEqual(['secret-a', 'secret-b', 'secret-unknown', BARE].map(siteName), ['机密甲', 'secret-b', 'secret-unknown', '直连 IP']);
  const v = sitesVer(); setPrivacy(true); assert.ok(sitesVer() > v);
  for (const id of ['secret-a', 'secret-b', 'secret-old', 'secret-unknown', BARE]) {
    assert.equal(siteName(id), privateSite(id));
    assert.doesNotMatch(siteName(id), /secret|机密/);
  }
  assert.equal(['secret-a', 'secret-b'].map(siteName).join('、'), 'Site A、Site B');   // map 会多传次序，不能被当成 fallbackIndex
  setPrivacy(false); assert.equal(siteName('secret-a'), '机密甲');
});
console.log(`全部通过：${ran} 项`);

// 实时状态只统计当前名册内的站点，缺测不算正常。
{
  globalThis.location = { hostname: 'localhost', search: '', href: 'http://localhost/' };
  const {siteStatus,liveRows} = await import('../web/board.js');
  const sites = Array.from({length:16},(_,i)=>({name:'s'+i,state:'ok'}));
  const registry = await import('../web/sites.js');
  registry.setSites(sites);
  registry.seeSites(['bare','old']);
  const label = () => siteStatus(liveRows({sites},{sites:{old:1}},0));
  assert.equal(label(),'正常站点 16/16');
  sites[1].state='slow';
  sites[3].state=null;
  assert.equal(label(),'正常站点 14/16');
  assert.equal(siteStatus([]),'暂无站点数据');
}

// 停机原因：采集器的短语改写成完整说明，隐私模式不出服务名。
{
  const { whyDown } = await import('../web/board.js');
  const s = { err: '停了：secret-unit', code: 200, deps: [{ name: 'secret-unit', kind: 'container', ok: false }] };
  assert.equal(whyDown(s, true), '依赖的容器 secret-unit 未运行，站点按停机处理');
  setPrivacy(true); assert.doesNotMatch(whyDown(s), /secret/); setPrivacy(false);
  assert.equal(whyDown({}), '探测无响应');
}
