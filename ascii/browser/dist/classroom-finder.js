import {interiorColors as colors} from './interior-colors.js';
import {floorNetwork} from './floor-network.js';
import {sites,directory,floorName,syncSearch,entryRooms} from './campus-sites.js';
import {interiorScene} from './interior-scene.js?v=walk3';
import {contains,corridorPath,classroomPath} from './classroom-path.js';
const $=id=>document.getElementById(id);
const map=document.querySelector('svg'), room=$('room'), floor=$('floor'), ride=$('ride');
const scene=interiorScene($('scene')), transport=$('transport');
const stage=document.querySelector('.stage');
let inTransit=false,following=false,physicalFloor='F01';
const follow=$('follow');
$('expand').onclick=()=>{
  const expanded=map.parentNode.classList.toggle('expanded');
  $('expand').setAttribute('aria-expanded',String(expanded));
  $('expand').textContent=expanded?'Shrink floor map':'Expand floor map';
};
const params=new URLSearchParams(location.search);
const building=Object.hasOwn(sites,params.get('building'))?params.get('building'):'wheelerhall';
const site=sites[building], names={};
document.querySelector('h1').textContent=site.name;
stage.dataset.building=site.name.toUpperCase()+' / INDOOR WALK';
document.querySelector('.seal').textContent=site.name[0];
for(const item of document.querySelectorAll('[data-wheeler]'))item.hidden=building!=='wheelerhall';
let activeKind, plans, state=null, selectedLift=null, route=[], text='';
function trip(){
 const [id,level,number]=room.value.split('/');
 if(!room.value)return {};
 if(id!==building)return {level:site.level,number:'@exit'};
 return {level,number};
}
function targetDoors(plan,number){
 if(number==='@exit'){
  const door=plan.entrances[site.door];return [{hall:door.hall,hallPoint:door.p,roomPoint:door.p}];
 }
 return plan.doors.filter(d=>d.room===number);
}
function atExit(){
 const door=plans[site.level].entrances[site.door];
 return physicalFloor===site.level && state?.hall===door.hall && Math.hypot(state.p[0]-door.p[0],state.p[1]-door.p[1])<1.3;
}
const flat=(points)=>points.map(p=>p.join(',')).join(' ');
function el(tag,attrs,label){
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);
  if(label!==undefined)node.textContent=label;
  map.append(node);return node;
}
function polygon(p,fill,stroke){return el('polygon',{points:flat(p),fill,stroke,'stroke-width':.14});}
function label(p,s){return el('text',{x:p[0],y:p[1]+.3},s);}
function marker(p,color,r){return el('circle',{cx:p[0],cy:p[1],r,fill:color});}
let nextSteps,transfer;
function navigate(){
  const level=floor.value, plan=plans[level],target=trip();
  route=[];transfer=null;selectedLift=null;ride.disabled=true;
  ride.textContent='Change floor / E';
  if(level!==physicalFloor){text='Previewing '+names[level]+'. Your walker is on '+names[physicalFloor]+'.';return;}
  if(!target.level){text='Choose a destination room. Walk with WASD or the arrow keys.';return;}
  if(target.number==='@exit' && room.value!=='@outside' && !entryRooms.has(room.value)){
    text='Room indexed. Its doorway has no mapped connection to the destination building entrance.';return;
  }
  const doors=targetDoors(plans[target.level],target.number);
  if(!doors.length){text=site.name+' '+target.number+' / '+names[target.level]+'. The room outline is mapped. Its doorway is unverified.';return;}
  if(state.room===target.number && level===target.level){text=site.name+' '+target.number+' / '+names[level]+'. Arrived at the room.';return;}
  const options=hall=>nextSteps(level,hall,target.level,target.number,doors,transport.value);
  if(state.room){
    const exits=plan.doors.filter(d=>d.room===state.room).map(d=>({d,trips:options(d.hall).trips})).filter(e=>Number.isFinite(e.trips));
    const costs=[...new Set(exits.map(e=>e.trips))].sort((a,b)=>a-b);
    for(const cost of costs){
      const candidates=exits.filter(e=>e.trips===cost).map(e=>e.d);
      const path=corridorPath(plan.rooms[state.room].outline,state.p,candidates.map(d=>d.roomPoint),scene.blocked);
      if(!path)continue;
      const door=candidates.find(d=>d.roomPoint===path.at(-1));
      route=[...path,door.hallPoint];break;
    }
    text=route.length?'Leave room '+state.room+' through the marked door.':'No mapped route from this room to the destination.';
    return;
  }
  const {trips,choices}=options(state.hall);
  route=classroomPath(plan,state.hall,state.p,choices)||[];
  if(!route.length){text='No continuous mapped route from here to '+(target.number==='@exit'?site.entry:site.name+' '+target.number)+' with this floor-change option.';return;}
  if(!trips){
    text=target.number==='@exit'?(atExit()?'At the '+site.entry+'. Press E to exit.':'Follow the corridor to the '+site.entry+'.'):
      site.name+' '+target.number+' / '+names[level]+'. Follow the line to the numbered room door.';
    return;
  }
  transfer=choices.find(c=>c.roomPoint===route.at(-1));
  const {origin,arrival}=transfer;
  selectedLift=origin.id;activeKind=origin.kind;
  const word=activeKind==='stairs'?'Stairs':'Elevator';
  const xs=plan.outline.map(p=>p[0]),ys=plan.outline.map(p=>p[1]);
  const side=origin.p[0]<(Math.min(...xs)+Math.max(...xs))/2?'left':'right';
  const end=origin.p[1]<(Math.min(...ys)+Math.max(...ys))/2?'upper':'lower';
  ride.disabled=inTransit||state.hall!==origin.hall||Math.hypot(state.p[0]-origin.p[0],state.p[1]-origin.p[1])>=1.2;
  ride.textContent='Use '+word.toLowerCase()+' / E';
  text=word+' '+selectedLift+' / '+end+' '+side+' of floor map / '+names[arrival.level]+'. '+(ride.disabled?'Follow the marked path.':'Press E to travel.');
}
let playerMarker;
function draw(){
  const p=plans[floor.value],xs=p.outline.map(a=>a[0]),ys=p.outline.map(a=>a[1]);
  map.setAttribute('viewBox',[Math.min(...xs)-3,Math.min(...ys)-3,Math.max(...xs)-Math.min(...xs)+6,Math.max(...ys)-Math.min(...ys)+6].join(' '));
  map.replaceChildren();polygon(p.outline,'#f7f3e7','#6384a0');
  for(const h of p.halls)polygon(h,colors.corridor,'#467597');
  for(const [n,r] of Object.entries(p.rooms)){
    const selected=n===trip().number;
    polygon(r.outline,selected?colors.route:colors.room,selected?'#78490a':'#ac8a44');
    if(selected)label(r.point,n);
  }
  if(route.length>1)el('polyline',{points:flat(route),fill:'none',stroke:'#173e5c','stroke-width':3.5,'vector-effect':'non-scaling-stroke'});
  if(route.length>1)el('polyline',{points:flat(route),fill:'none',stroke:'#ffc83d','stroke-width':2,'vector-effect':'non-scaling-stroke','stroke-dasharray':'5 2'});
  for(const d of p.doors)marker(d.hallPoint,d.room===trip().number?'#714508':'#416482',d.room===trip().number?.32:.14);
  for(const [id,pt] of Object.entries(p.lifts)){
    el('rect',{x:pt[0]-.95,y:pt[1]-.7,width:1.9,height:1.4,rx:.2,fill:'#175581',stroke:activeKind==='lifts'&&id===selectedLift?colors.route:'#e2f3ff','stroke-width':.15});
    label(pt,'E'+id);
  }
  for(const [id,pt] of Object.entries(p.stairs||{})){marker(pt,'#b77a1c',.63);label(pt,'S'+id);}
  const walker=floor.value===physicalFloor?state:null;
  if(floor.value===site.level){const entry=p.entrances[site.door];marker(entry.p,'#103c61',.55);label(entry.p,'Exit');}
  scene.draw(p,walker,route);
  playerMarker=walker && marker(walker.p,'#003262',.5);
  if(playerMarker){playerMarker.setAttribute('stroke','#fff');playerMarker.setAttribute('stroke-width','.18');}
  follow.disabled=(!route.length&&ride.disabled)||inTransit;
  follow.textContent=following?'Stop walking':'Follow route';
  $('cancel').hidden=!room.value;
  $('message').textContent=text;
  $('sheet').textContent=p.source+' · '+Object.keys(p.rooms).length+' mapped rooms';
}
function refresh(){syncSearch(room);document.querySelector('h1').textContent=site.name+' / '+names[physicalFloor];navigate();draw();$('exit').textContent=atExit()?'Exit to campus':'Route to exit';}
function place(p){
  const plan=plans[floor.value];
  const hall=plan.halls.findIndex(h=>contains(h,p));
  if(hall>=0)return {p,hall};
  const entry=Object.entries(plan.rooms).find(([,r])=>contains(r.outline,p));
  return entry?{p,room:entry[0]}:null;
}
let lastRouteCheck=0;
const keys=new Set();
const directions={w:[0,-1],a:[-1,0],s:[0,1],d:[1,0],arrowup:[0,-1],arrowleft:[-1,0],arrowdown:[0,1],arrowright:[1,0]};
let motionFrame=0, previousTime=0, vx=0, vy=0;
function stopMotion(){
  if(motionFrame)cancelAnimationFrame(motionFrame);
  keys.clear();motionFrame=previousTime=vx=vy=0;
}
function step(direction,distance,slide=true){
  const p=state.p.map((v,i)=>v+direction[i]*distance), next=place(p);
  if((state.room||next?.room)&&scene.blocked(p))return;
  if(next&&next.hall===state.hall&&next.room===state.room){state=next;return;}
  const plan=plans[floor.value];
  for(const edge of plan.passages){
    const forward=state.hall===edge.from,back=state.hall===edge.to;
    if(!forward&&!back)continue;
    const a=forward?edge.a:edge.b,b=forward?edge.b:edge.a;
    if(Math.hypot(state.p[0]-a[0],state.p[1]-a[1])<1 &&
       direction[0]*(b[0]-a[0])+direction[1]*(b[1]-a[1])>.05){
      state={p:b,hall:forward?edge.to:edge.from};return;
    }
  }
  for(const door of plan.doors){
    const inward=state.hall===door.hall, outward=state.room===door.room;
    if(!inward&&!outward)continue;
    const [a,b]=inward?[door.hallPoint,door.roomPoint]:[door.roomPoint,door.hallPoint];
    if(Math.hypot(state.p[0]-a[0],state.p[1]-a[1])<1 &&
       direction[0]*(b[0]-a[0])+direction[1]*(b[1]-a[1])>.05){
      state=inward?{room:door.room,p:b}:{hall:door.hall,p:b};return;
    }
  }
  if(slide && direction[0] && direction[1]){
    step([direction[0],0],distance,false);step([0,direction[1]],distance,false);
  }
};
function animateWalk(now){
  motionFrame=0;
  const dt=Math.min(.05,Math.max(0,(now-previousTime)/1000));
  previousTime=now;
  let x=0,y=0;
  for(const key of keys){x+=directions[key][0];y+=directions[key][1];}
  const magnitude=Math.hypot(x,y);
  const [dx,dy]=scene.direction(x/(magnitude||1),y/(magnitude||1));
  const blend=1-Math.exp(-dt*(magnitude?8.7:13));
  vx+=(dx*4.9-vx)*blend;vy+=(dy*4.9-vy)*blend;
  const speed=Math.hypot(vx,vy);
  if(!magnitude&&speed<.08){vx=vy=0;refresh();if(!keys.size)return;}
  if(speed>.001){
    const distance=speed*dt,count=Math.max(1,Math.ceil(distance/.16));
    for(let i=0;i<count;i++)step([vx/speed,vy/speed],distance/count);
    playerMarker?.setAttribute('cx',state.p[0]);playerMarker?.setAttribute('cy',state.p[1]);
    if(room.value && now-lastRouteCheck>650){lastRouteCheck=now;refresh();}
    else scene.draw(plans[floor.value],state,route);
  }
  motionFrame=requestAnimationFrame(animateWalk);
}
function walk(e){
  if(inTransit||!state||physicalFloor!==floor.value)return;
  const key=e.key.toLowerCase();
  if(key==='q'||key==='r'){e.preventDefault();scene.turn(key==='q'?.12:-.12);return;}
  if(key==='e'&&!e.repeat){if(atExit() && (!room.value||trip().number==='@exit')){$('exit').click();return;}stopMotion();following=false;refresh();if(!ride.disabled)ride.click();return;}
  if(!Object.hasOwn(directions,key))return;
  e.preventDefault();following=false;keys.add(key);
  if(!motionFrame){previousTime=performance.now();motionFrame=requestAnimationFrame(animateWalk);}
}
window.addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));
function endManualWalk(){if(motionFrame){stopMotion();refresh();}}
window.addEventListener('blur',endManualWalk);
map.onblur=$('scene').onblur=endManualWalk;
function followRoute(){
  endManualWalk();
  if(following){following=false;refresh();return;}
  if(!route.length && ride.disabled)return;
  following=true;
  const steps=route.slice();let t0=0;
  function frame(now){
    if(!following||inTransit)return;
    const dt=Math.min(.09,(now-(t0||now))/1000);t0=now;
    scene.faceRoute(state.p,steps,dt);let distance=dt*3.4;
    while(steps.length && distance>0){
      const q=steps[0],len=Math.hypot(q[0]-state.p[0],q[1]-state.p[1]);
      const t=len<.0001?1:Math.min(1,distance/len);
      const p=state.p.map((v,i)=>v+t*(q[i]-v));
      state=place(p)||{...state,p};distance-=len*t;
      if(t===1)steps.shift();else break;
    }
    if(steps.length){route=[state.p,...steps];draw();requestAnimationFrame(frame);return;}
    following=false;refresh();
    if(trip().number==='@exit'&&atExit()){$('exit').click();return;}
    if(!ride.disabled){travel(true);return;}
    if(route.length>1 && Math.hypot(route.at(-1)[0]-state.p[0],route.at(-1)[1]-state.p[1])>.5)followRoute();
  }
  requestAnimationFrame(frame);
}
follow.onclick=followRoute;
map.onkeydown=walk;
$('scene').onkeydown=walk;
const canvas=$('scene');
$('camera').onchange=()=>{
  const orbit=$('camera').value==='orbit';
  scene.setOverview(orbit);$('zoomin').disabled=$('zoomout').disabled=!orbit;canvas.focus();
};
$('zoomin').onclick=()=>{scene.zoomBy(1.25);canvas.focus();};
$('zoomout').onclick=()=>{scene.zoomBy(.8);canvas.focus();};
$('resetview').onclick=()=>{scene.reset();canvas.focus();};
ride.onclick=()=>travel(false);
function travel(continueWalking){
  endManualWalk();
  following=false;
  if(ride.disabled||inTransit)return;
  const {origin:threshold,arrival}=transfer;
  const target=arrival.level,kind=threshold.kind;
  inTransit=true;ride.disabled=true;floor.disabled=room.disabled=room.roomInput.disabled=transport.disabled=follow.disabled=true;
  const departure=plans[floor.value],start=performance.now();
  const sign=Object.keys(names).indexOf(target)>Object.keys(names).indexOf(floor.value)?1:-1;
  const origin=state.p,end=threshold.inside;
  stage.dataset.transfer=(kind==='stairs'?'Taking stairs':'Riding elevator')+' · '+names[target];
  function frame(now){
    const t=Math.min(1,(now-start)/850);
    const pos=origin.map((v,i)=>v+(end[i]-v)*t);
    scene.draw(departure,{...state,p:pos},route,sign*(kind==='stairs'?Math.floor(t*8)*.13:t*1.2));
    if(t<1){requestAnimationFrame(frame);return;}
    floor.disabled=room.disabled=room.roomInput.disabled=transport.disabled=false;physicalFloor=floor.value=target;state=arrival;inTransit=false;delete stage.dataset.transfer;
    refresh();$('scene').focus({preventScroll:true});
    if(continueWalking && route.length)followRoute();
  }
  requestAnimationFrame(frame);
};
$('exit').onclick=()=>{
 if(inTransit||!plans)return;
 if(!atExit()){
  floor.value=physicalFloor;$('return-floor').hidden=true;
  if(trip().number!=='@exit')room.value='@outside';
  room.onchange();return;
 }
 if(window.parent===window)location.assign('./');
 else parent.postMessage('close-classrooms',location.origin);
};
window.addEventListener('keydown',e=>{if(e.key==='Escape')$('exit').click();});
try{
 const res=await fetch('data/'+building+'-plans.json');if(!res.ok)throw Error();
 plans=await res.json();plans[site.level].campusEntry=plans[site.level].entrances[site.door];nextSteps=floorNetwork(plans);
 for(const f of Object.keys(plans)){names[f]=floorName(f);floor.add(new Option(names[f],f));}
 await directory(room);
 room.add(new Option('Exit to campus','@outside'));
 room.value=params.get('destination')||'';
 physicalFloor=floor.value=site.level;
 state=plans[physicalFloor].entrances[site.door];
 const visit=params.get('visit');
 if(visit && building==='wheelerhall'){
  for(const [f,plan] of Object.entries(plans)){
   const door=plan.doors.find(d=>d.room===visit);
   if(door){physicalFloor=floor.value=f;state={room:visit,p:door.roomPoint};room.value=[building,f,visit].join('/');break;}
  }
 }
  floor.onchange=()=>{stopMotion();following=false;$('return-floor').hidden=floor.value===physicalFloor;refresh();};
  $('return-floor').onclick=()=>{floor.value=physicalFloor;floor.onchange();};
  $('cancel').onclick=()=>{if(inTransit)return;room.value='';room.onchange();};
  room.onchange=transport.onchange=()=>{stopMotion();following=false;if(parent!==window)parent.postMessage({destination:room.value==='@outside'?'':room.value},location.origin);refresh();$('scene').focus({preventScroll:true});};
  navigate();
  const entry=plans[site.level].campusEntry;
  const inward=entry.p.map((v,i)=>v+v-entry.outside[i]);
  scene.faceRoute(state.p,route.length?route:[inward],10);
  refresh();$('scene').focus({preventScroll:true});
  if(new URLSearchParams(location.search).get('view')==='orbit'){
    $('camera').value='orbit';$('zoomin').disabled=$('zoomout').disabled=false;scene.setOverview(true);
  }

}catch{$('message').textContent='Could not load the building drawings. Reload to try again.';}
