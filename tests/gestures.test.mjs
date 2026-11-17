import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pinchRatio,pinchState,smoothPoint} from '../public/js/gestures.mjs';
test('pinch threshold has release hysteresis',()=>{assert.equal(pinchState(.30,false,.32),true);assert.equal(pinchState(.36,true,.32),true);assert.equal(pinchState(.36,false,.32),false);assert.equal(pinchState(.45,true,.32),false);});
test('pinch ratio remains stable when hand scale changes',()=>{const hand=Array.from({length:21},()=>({x:0,y:0}));hand[5]={x:.2,y:.3};hand[17]={x:.4,y:.3};hand[4]={x:.25,y:.2};hand[8]={x:.28,y:.2};const ratio=pinchRatio(hand,1280,720);assert.ok(Math.abs(ratio-.15)<1e-10);assert.ok(Math.abs(pinchRatio(hand.map(p=>({x:p.x*2,y:p.y*2})),1280,720)-ratio)<1e-10);});
test('smoothing initializes without a jump from origin',()=>{assert.deepEqual(smoothPoint(null,{x:100,y:200},.5),{x:100,y:200});assert.deepEqual(smoothPoint({x:0,y:0},{x:100,y:200},.5),{x:50,y:100});});
