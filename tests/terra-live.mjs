import assert from 'node:assert/strict';
import { countEvent, emptyDay, siteChanges } from '../web/live-summary.js';

const last = new Set(['a','b']);
assert.deepEqual(siteChanges(last,null),{down:last,restored:[]});
assert.deepEqual(siteChanges(last,[]),{down:new Set(),restored:[]});
for (const state of ['unknown', null, undefined, 'missing']) {
  const rows = [{name:'a',state},{name:'b',state:'ok'},{name:'c',state:'down'}];
  assert.deepEqual(siteChanges(last,rows),{down:new Set(['a','c']),restored:['b']});
}
assert.deepEqual(siteChanges(last,[{name:'a',state:'slow'}]),{down:new Set(),restored:['a']});
const day = emptyDay(), visitors = new Set();
for (let i=0;i<1000;i++) {
  const e={st:i,t:86400 + 16*3600 + i,site:i%2 ? 'app' : '__proto__',v:i%6};
  countEvent(day,visitors,e,i%2===0,8*3600);
}
assert.deepEqual([day.req,day.people,day.s4,day.s5,day.h5[0]],[1000,3,100,500,500]);
assert.equal(day.sites.__proto__,500);
assert.equal(day.sites.app,500);
console.log('实时汇总通过，缺测、撤站、恢复、4xx 和 5xx 按当地日界分别计数');
