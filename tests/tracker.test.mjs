import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FingerTracker} from '../public/js/gestures.mjs';
test('stationary jitter is suppressed',()=>{const f=new FingerTracker();f.update({x:100,y:100},0);for(let i=1;i<100;i++)assert.deepEqual(f.update({x:100+(i%2?1:-1),y:100},i*16).point,{x:100,y:100});});
test('slow motion accumulates through dead zone',()=>{const f=new FingerTracker();f.update({x:0,y:0},0);let r;for(let i=1;i<=100;i++)r=f.update({x:i*.2,y:0},i*16);assert.ok(r.point.x>15);assert.equal(r.breakStroke,false);});
test('jump breaks stroke and next stable frame resumes',()=>{const f=new FingerTracker();f.update({x:10,y:10},0);assert.equal(f.update({x:500,y:500},16).breakStroke,true);assert.deepEqual(f.update({x:500,y:500},32),{point:{x:500,y:500},breakStroke:false});});
test('long gap breaks stroke; reset forgets old coordinates',()=>{const f=new FingerTracker();f.update({x:10,y:10},0);assert.equal(f.update({x:20,y:20},500).breakStroke,true);f.reset();assert.deepEqual(f.update({x:900,y:600},600),{point:{x:900,y:600},breakStroke:false});});
test('fast motion gets a more responsive cutoff',()=>{const run=step=>{const f=new FingerTracker();f.update({x:0,y:0},0);let p;for(let i=1;i<=30;i++)p=f.update({x:i*step,y:0},i*16,{deadZone:0,jumpDistance:300}).point;return (30*step-p.x)/step;};assert.ok(run(10)<run(1));});
test('bad coordinates clear filter safely',()=>{const f=new FingerTracker();assert.deepEqual(f.update({x:NaN,y:0},0),{point:null,breakStroke:true});});
