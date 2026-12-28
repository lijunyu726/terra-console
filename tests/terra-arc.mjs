import assert from 'node:assert/strict';
import { hitArc } from '../web/arc-hit.js';

const flight = { drawn: .5, fade: .9, sample: {}, y: 50 };
const near = { ...flight, y: 54 };
const project = (a, t) => [t*100,a.y];
const pick = (x, y, f = project) => hitArc([flight,near], x,y,6,f);
assert.equal(pick(20,51),flight);
assert.equal(pick(20,54),near);
assert.equal(pick(80,50),null);
assert.equal(pick(25,50,(a,t) => t>.12 && t<.4 ? null : project(a,t)),null);
assert.equal(pick(10,90),null);
assert.equal(hitArc([{...flight,fade:.1}], 20,50,5,project),null);
assert.equal(hitArc([],20,50,5,project),null);
console.log('弧线点击：最近点、遮挡、未绘制段、淡出和空场景通过');
