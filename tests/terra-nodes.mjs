import assert from 'node:assert/strict';
import { createNodes } from '../web/nodes.js';

const a = { id: 'a', city: '甲', lat: 0, lon: -180 };
const b = { id: 'b', city: '乙', lat: 90, lon: 180 };
const packet = (nodeId, sampledAt, value) => ({ nodeId, sampledAt, sites: [{ name: 'www', data: { value } }] });

assert.throws(() => createNodes([a, a], 100));
for (const invalid of [{ id: '' }, { lat: NaN }, { lon: 181 }, { city: ' ' }])
  assert.throws(() => createNodes([{ ...a, ...invalid }], 100));
assert.throws(() => createNodes([b], 0));

const nodes = createNodes([a, b], 100);
assert.throws(() => nodes.select('c'));
assert.deepEqual(nodes.read('a', 0), { node: a, status: 'unknown', sites: new Map() });
const first = nodes.select('a');
const input = packet('a', 10, 1);
assert.ok(nodes.accept(first, input));
input.sites[0].data.value = 9;
assert.equal(nodes.read('a', 9).status, 'unknown');
assert.equal(nodes.read('a', 109).status, 'online');
assert.equal(nodes.read('a', 110).status, 'stale');

const second = nodes.select('b');
assert.equal(nodes.accept(first, packet('a', 40, 4)), false);
assert.equal(nodes.accept(second, packet('a', 40, 4)), false);
assert.ok(nodes.accept(second, packet('b', 30, 2)));
const third = nodes.select('a');
assert.equal(nodes.accept(first, packet('a', 50, 5)), false);
assert.equal(nodes.accept(third, packet('a', 9, 3)), false);
assert.equal(nodes.accept(third, { ...input, sampledAt: 20, sites: [...input.sites, ...input.sites] }), false);
nodes.read('a', 60).sites.get('www').data.value = 10;
assert.equal(nodes.read('a', 60).sites.get('www').data.value, 1);
assert.equal(nodes.read('b', 60).sites.get('www').data.value, 2);
assert.ok(nodes.accept(third, { nodeId: 'a', sampledAt: 70, sites: [] }));
assert.equal(nodes.read('a', 70).sites.size, 0);
console.log('多服务器节点位置、数据隔离、时效和切换测试通过');
