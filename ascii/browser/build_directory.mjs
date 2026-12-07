import fs from 'node:fs';
import {floorNetwork} from './dist/floor-network.js';

const dir=new URL('./dist/data/',import.meta.url);
const load=name=>JSON.parse(fs.readFileSync(new URL(name,dir)));
const catalog={},reachable=[];
for(const [id,site] of Object.entries(load('entry-sites.json'))){
 const plans=load(id+'-plans.json'),nextSteps=floorNetwork(plans);
 const entry=plans[site.level].entrances[site.door];
 catalog[id]={};
 for(const [level,plan] of Object.entries(plans)){
  const numbers=Object.keys(plan.rooms).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
  if(!numbers.length)continue;
  catalog[id][level]=numbers;
  for(const number of numbers){
   const doors=plan.doors.filter(door=>door.room===number);
   const leg=nextSteps(site.level,entry.hall,level,number,doors,'auto');
   if(Number.isFinite(leg.trips))reachable.push([id,level,number].join('/'));
  }
 }
}
fs.writeFileSync(new URL('room-directory.json',dir),JSON.stringify(catalog));
fs.writeFileSync(new URL('entry-rooms.json',dir),JSON.stringify(reachable));
console.log(reachable.length+' room doors connected to campus entries');
