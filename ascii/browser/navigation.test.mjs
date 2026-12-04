import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {test} from 'node:test';
import {contains,classroomPath} from './dist/classroom-path.js';

const data=new URL('./dist/data/',import.meta.url);
const native=new URL('../out/data/',import.meta.url);
const read=(root,name)=>fs.readFileSync(new URL(name,root));
const json=(root,name)=>JSON.parse(read(root,name));
const sites=json(data,'entry-sites.json'),world=json(native,'world.json');
const collision=read(native,'collision.bin');
const index=(x,y)=>(y-world.south)*world.w+x-world.west;
function clear(x,y){
 for(const [dx,dy] of [[.22,0],[-.22,0],[0,.22],[0,-.22]]){
  const i=Math.floor(2*(y+dy-world.south))*world.w*2+Math.floor(2*(x+dx-world.west));
  if(collision[i>>3] & (1<<(i&7)))return false;
 }
 return true;
}
for(const [id,site] of Object.entries(sites)){
 test(site.name+' walking routes from Sproul and every other entrance',()=>{
  const field=gunzipSync(read(data,id+'-walk.gz'));
  for(const origin of [[59,-277],...Object.values(sites).map(s=>s.goal)]){
   let [x,y]=origin;const seen=new Set();
   while(field[index(x,y)]!==5){
    const i=index(x,y);assert.ok(!seen.has(i));seen.add(i);
    const delta=[[0,1],[1,0],[0,-1],[-1,0]][field[i]-1];
    assert.ok(delta,'reachable cell');
    for(let n=0;n<=8;n++)assert.ok(clear(x+n*delta[0]/8,y+n*delta[1]/8));
    x+=delta[0];y+=delta[1];
   }
   assert.deepEqual([x,y],site.goal);
  }
 });
 test(site.name+' CAD thresholds and entrance spawn',()=>{
  const plans=json(data,id+'-plans.json');
  const entry=plans[site.level].entrances[site.door];
  assert.ok(contains(plans[site.level].halls[entry.hall],entry.p));
  for(const plan of Object.values(plans)){
   for(const door of plan.doors){
    assert.ok(contains(plan.rooms[door.room].outline,door.roomPoint));
    assert.ok(contains(plan.halls[door.hall],door.hallPoint));
   }
   for(const edge of plan.passages){
    assert.ok(contains(plan.halls[edge.from],edge.a));
    assert.ok(contains(plan.halls[edge.to],edge.b));
   }
  }
 });
}
test('Wheeler room-to-room and unmapped door',()=>{
 const plan=json(data,'wheelerhall-plans.json').F01;
 const origin=plan.doors.find(d=>d.room==='130');
 const doors=plan.doors.filter(d=>d.room==='127');
 const path=classroomPath(plan,origin.hall,origin.hallPoint,doors);
 assert.ok(doors.some(d=>d.roomPoint===path.at(-1)));
 assert.equal(classroomPath(plan,origin.hall,origin.hallPoint,[]),null);
});

test('a trip can change from elevator to stairs on an intermediate floor',async()=>{
 const {floorNetwork}=await import('./dist/floor-network.js');
 const stop={hall:0,p:[1,1],inside:[1,2]};
 const floor=(liftDoors,stairDoors)=>({halls:[[]],passages:[],liftDoors,stairDoors});
 const graph=floorNetwork({F01:floor({A:[stop]},{}),F02:floor({A:[stop]},{B:[stop]}),F03:floor({},{B:[stop]})});
 const doors=[{hall:0,hallPoint:[0,0],roomPoint:[0,1]}];
 const next=level=>graph(level,0,'F03','305',doors,'auto');
 assert.equal(next('F01').trips,2);
 assert.equal(next('F01').choices[0].arrival.level,'F02');
 assert.equal(next('F02').choices[0].origin.kind,'stairs');
 assert.equal(next('F03').trips,0);
 assert.deepEqual(graph('F01',0,'F03','305',doors,'stairs').choices,[]);
});
