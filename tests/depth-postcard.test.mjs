import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fitSize,motionAt,normalizeDepth} from '../public/js/depth-utils.mjs';
test('large DSLR photos downsample to bounded dimensions without changing aspect ratio',()=>{assert.deepEqual(fitSize(6000,4000),{width:1600,height:1067});assert.deepEqual(fitSize(4000,6000),{width:1067,height:1600});assert.deepEqual(fitSize(300,200),{width:300,height:200});assert.throws(()=>fitSize(0,200));});
test('every motion path meets at the loop boundary',()=>{for(const mode of ['drift','orbit','push']){const a=motionAt(0,mode),b=motionAt(1,mode);a.forEach((n,i)=>assert.ok(Math.abs(n-b[i])<1e-10));}});
test('flat depth remains neutral rather than causing divide-by-zero artifacts',()=>{const r=normalizeDepth(new Uint8Array(100).fill(90));assert.equal(r.flat,true);assert.ok(r.data.every(n=>n===128));});
test('RGB depth data is treated as one depth per pixel',()=>{const r=normalizeDepth(new Uint8Array([0,0,0,50,50,50,100,100,100,255,255,255]),3);assert.equal(r.data.length,4);assert.equal(r.data[0],0);assert.equal(r.data[3],255);assert.equal(r.flat,false);});
