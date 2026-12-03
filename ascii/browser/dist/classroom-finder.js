import {interiorScene} from './interior-scene.js';
import {contains,corridorPath,classroomPath} from './classroom-path.js';
const $=id=>document.getElementById(id);
const map=document.querySelector('svg'), room=$('room'), floor=$('floor'), ride=$('ride');
const scene=interiorScene($('scene')), transport=$('transport');
const stage=document.querySelector('.stage');
let inTransit=false,following=false;
const follow=$('follow');
$('expand').onclick=()=>{
  const expanded=map.parentNode.classList.toggle('expanded');
  $('expand').setAttribute('aria-expanded',String(expanded));
  $('expand').textContent=expanded?'Shrink floor map':'Expand floor map';
};
const names={B02:'Basement 2',B01:'Basement 1',M01:'Mezzanine',F01:'Floor 1',F02:'Floor 2',F03:'Floor 3',F04:'Floor 4'};
let plans, destinations, state=null, selectedLift=null, approach=null, route=[], text='';
const flat=(points)=>points.map(p=>p.join(',')).join(' ');
function el(tag,attrs,label){
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);
  if(label!==undefined)node.textContent=label;
  map.append(node);return node;
}
function polygon(p,fill,stroke){return el('polygon',{points:flat(p),fill,stroke,'stroke-width':.14});}
function label(p,s){return el('text',{x:p[0],y:p[1]+.3},s);}
function marker(p,color,r){el('circle',{cx:p[0],cy:p[1],r,fill:color});}
const landingCache=new WeakMap();
function landing(poly,p){
  let cache=landingCache.get(poly);if(!cache){cache=new Map();landingCache.set(poly,cache);}
  if(cache.has(p))return cache.get(p);
  // This is a nearby corridor waypoint. Shaft labels do not identify which
  // face opens, or establish current service or step-free conditions.
  let best=null, dist=3.5;
  for(let dx=-3.5;dx<=3.5;dx+=.5)for(let dy=-3.5;dy<=3.5;dy+=.5){
    const q=[p[0]+dx,p[1]+dy],d=Math.hypot(dx,dy);
    if(d<dist&&contains(poly,q)){best=q;dist=d;}
  }
  cache.set(p,best);return best;
}
function landings(plan,kind,id){
  const doors=kind==='stairs' && plan.stairDoors?.[id];
  if(doors?.length)return doors;
  return plan.halls.map((poly,hall)=>({hall,p:landing(poly,plan[kind][id])})).filter(v=>v.p);
}
function navigate(){
  const plan=plans[floor.value], target=destinations[room.value];
  route=[];approach=null;selectedLift=null;ride.disabled=true;
  const kind=transport.value, word=kind==='stairs'?'Stairs':'Elevator';
  ride.textContent='Use '+word.toLowerCase()+' · E';
  if(!plan.halls.length&&!Object.keys(plan.rooms).length){text='Drawing overview only. No mapped teaching corridor on this level.';return;}
  if(!target){text='Choose a classroom or a floor destination. Walk with WASD or the arrow keys.';return;}
  const other=target!==floor.value, hall=state?.hall;
  if(state?.room && (other || state.room!==room.value)){
    const exits=plan.doors.filter(d=>d.room===state.room);
    const path=corridorPath(plan.rooms[state.room].outline,state.p,exits.map(d=>d.roomPoint),scene.blocked);
    if(path){const door=exits.find(d=>d.roomPoint===path.at(-1));route=[...path,door.hallPoint];}
    text=path?'Follow the route out of Wheeler '+state.room+'.':'Move toward a marked classroom doorway.';
    return;
  }
  if(other){
    const devices=plan[kind], arrivals=plans[target][kind];
    const common=Object.keys(devices).filter(id=>arrivals[id]);
    if(!common.length){text='No matching '+word.toLowerCase()+' label on both drawings. Try the other floor-change option.';return;}
    selectedLift=common[0];
    if(hall!==undefined){
      const choices=[];
      for(const id of common){
        if(!landings(plans[target],kind,id).length)continue;
        for(const {p,hall} of landings(plan,kind,id))choices.push({id,hall,hallPoint:p,roomPoint:p});
      }
      const path=classroomPath(plan,hall,state.p,choices);
      if(path){const choice=choices.find(v=>v.roomPoint===path.at(-1));selectedLift=choice.id;approach=choice.hallPoint;route=path;}
    }
    const near=approach&&Math.hypot(state.p[0]-approach[0],state.p[1]-approach[1])<1.2;
    ride.disabled=!near||inTransit;
    text=names[target]+' · '+word+' '+selectedLift+'. '+(near?'Press E to travel.':approach?'Follow the path to the landing.':'No continuous approach confirmed from here. Choose a mapped corridor.');
    return;
  }
  if(room.value.startsWith('@')){text='Arrived · '+names[target];return;}
  const doors=plan.doors.filter(d=>d.room===room.value);
  if(hall!==undefined){
    route=classroomPath(plan,hall,state.p,doors)||[];

  }
  text='Wheeler '+room.value+' · '+names[target]+'. '+(state?.room===room.value?'You reached your classroom.':route.length?'Follow the line to the numbered classroom door.':!doors.length?'Room outline confirmed. The doorway is unverified.':state?'A continuous path from this position has not been verified. Marked openings lead into this classroom.':'Click your position in a green corridor. Gold dots mark matched classroom doors.');
}
// A direction-only guide stays visible where a walkable leg cannot be established.
function visibleRoute(plan){
  const dest=destinations[room.value];
  if(!dest||!state)return {points:route,hint:false};
  const connector=dest!==floor.value && plan[transport.value]?.[selectedLift];
  if(route.length){
    const points=connector && approach ? [...route,connector] : route;
    return {points,hint:false};
  }
  const end=connector || (dest===floor.value && state.room!==room.value && plan.rooms[room.value]?.point);
  return end?{points:[state.p,end],hint:true}:{points:[],hint:false};
}
function draw(){
  const p=plans[floor.value],xs=p.outline.map(a=>a[0]),ys=p.outline.map(a=>a[1]);
  map.setAttribute('viewBox',[Math.min(...xs)-3,Math.min(...ys)-3,Math.max(...xs)-Math.min(...xs)+6,Math.max(...ys)-Math.min(...ys)+6].join(' '));
  map.replaceChildren();polygon(p.outline,'#293a32','#adad8d');
  for(const h of p.halls)polygon(h,'#547460','#91a792');
  for(const [n,r] of Object.entries(p.rooms)){
    const selected=n===room.value;
    polygon(r.outline,selected?'#917641':'#47564d',selected?'#ffe0a1':'#bac4ac');
    label(r.point,n);
  }
  const guide=visibleRoute(p);
  if(guide.points.length)el('polyline',{points:flat(guide.points),fill:'none',stroke:guide.hint?'#bce5f3':'#ffe29a','stroke-width':2,'vector-effect':'non-scaling-stroke','stroke-dasharray':guide.hint?'2 4':'5 2'});
  for(const d of p.doors.filter(d=>d.room===room.value))marker(d.hallPoint,'#ffe3a1',.26);
  for(const [id,pt] of Object.entries(p.lifts)){
    el('rect',{x:pt[0]-.95,y:pt[1]-.7,width:1.9,height:1.4,rx:.2,fill:'#437d9b',stroke:id===selectedLift?'#ffdfa1':'#bfeaff','stroke-width':.15});
    label(pt,'E'+id);
  }
  for(const [id,pt] of Object.entries(p.stairs||{})){marker(pt,'#be9a6c',.63);label(pt,'S'+id);}
  scene.draw(p,state,guide.points,0,guide.hint);
  if(state)marker(state.p,'#fff',.35);
  follow.disabled=(!route.length&&ride.disabled)||inTransit;
  follow.textContent=following?'Stop walking':'Follow route';
  $('message').textContent=text+(guide.hint?' Blue dots point toward the target only.':'');
  $('sheet').textContent=p.source+' · '+Object.keys(p.rooms).length+' directory classrooms';
}
function refresh(){navigate();draw();}
function place(p){
  const plan=plans[floor.value];
  const hall=plan.halls.findIndex(h=>contains(h,p));
  if(hall>=0)return {p,hall};
  const entry=Object.entries(plan.rooms).find(([,r])=>contains(r.outline,p));
  return entry?{p,room:entry[0]}:null;
}
map.onclick=e=>{
  if(inTransit)return;
  following=false;
  const pt=new DOMPoint(e.clientX,e.clientY).matrixTransform(map.getScreenCTM().inverse());
  const next=place([pt.x,pt.y]);if(next){state=next;$('scene').focus({preventScroll:true});refresh();}
};
function walk(e){
  if(inTransit)return;
  following=false;
  if(e.key.toLowerCase()==='e'&&!e.repeat){if(!ride.disabled)ride.click();return;}
  const delta=({w:[0,-1],a:[-1,0],s:[0,1],d:[1,0],ArrowUp:[0,-1],ArrowLeft:[-1,0],ArrowDown:[0,1],ArrowRight:[1,0]})[e.key];
  if(!delta||!state)return;e.preventDefault();
  const direction=scene.direction(...delta);
  const p=state.p.map((v,i)=>v+direction[i]*.32), next=place(p);
  if(state.room&&scene.blocked(p))return;
  if(next&&next.hall===state.hall&&next.room===state.room){state=next;refresh();return;}
  const plan=plans[floor.value];
  for(const edge of plan.passages){
    const forward=state.hall===edge.from,back=state.hall===edge.to;
    if(!forward&&!back)continue;
    const a=forward?edge.a:edge.b,b=forward?edge.b:edge.a;
    if(Math.hypot(state.p[0]-a[0],state.p[1]-a[1])<1 &&
       direction[0]*(b[0]-a[0])+direction[1]*(b[1]-a[1])>.05){
      state={p:b,hall:forward?edge.to:edge.from};refresh();return;
    }
  }
  for(const door of plan.doors){
    const inward=state.hall===door.hall, outward=state.room===door.room;
    if(!inward&&!outward)continue;
    const [a,b]=inward?[door.hallPoint,door.roomPoint]:[door.roomPoint,door.hallPoint];
    if(Math.hypot(state.p[0]-a[0],state.p[1]-a[1])<1 &&
       direction[0]*(b[0]-a[0])+direction[1]*(b[1]-a[1])>.05){
      state=inward?{room:door.room,p:b}:{hall:door.hall,p:b};refresh();return;
    }
  }
};
function followRoute(){
  if(following){following=false;refresh();return;}
  if(!route.length && ride.disabled)return;
  following=true;
  const steps=route.slice();let t0=0;
  function frame(now){
    if(!following||inTransit)return;
    let distance=Math.min(.09,(now-(t0||now))/1000)*3.4;t0=now;
    while(steps.length && distance>0){
      const q=steps[0],len=Math.hypot(q[0]-state.p[0],q[1]-state.p[1]);
      const t=len<.0001?1:Math.min(1,distance/len);
      const p=state.p.map((v,i)=>v+t*(q[i]-v));
      state=place(p)||{...state,p};distance-=len*t;
      if(t===1)steps.shift();else break;
    }
    if(steps.length){route=[state.p,...steps];draw();requestAnimationFrame(frame);return;}
    following=false;refresh();
    if(!ride.disabled){travel(true);return;}
    if(route.length>1 && Math.hypot(route.at(-1)[0]-state.p[0],route.at(-1)[1]-state.p[1])>.5)followRoute();
  }
  requestAnimationFrame(frame);
}
follow.onclick=followRoute;
map.onkeydown=walk;
$('scene').onkeydown=walk;
function spawn(){
  const plan=plans[floor.value];
  for(const p of Object.values(plan.lifts))for(const [hall,poly] of plan.halls.entries()){
    const q=landing(poly,p);if(q)return {p:q,hall};
  }
  const door=plan.doors[0];if(door)return {p:door.hallPoint,hall:door.hall};
  for(const [hall,poly] of plan.halls.entries())for(const p of poly){
    const q=landing(poly,p);if(q)return {p:q,hall};
  }
  return null;
}
ride.onclick=()=>travel(false);
function travel(continueWalking){
  following=false;
  if(ride.disabled||inTransit)return;
  const id=selectedLift,target=destinations[room.value],kind=transport.value;
  const plan=plans[target];
  const doors=plan.doors.filter(d=>d.room===room.value);
  const nearby=landings(plan,kind,id);
  const arrival=nearby.find(v=>classroomPath(plan,v.hall,v.p,doors))||nearby[0];
  if(!arrival)return;
  inTransit=true;ride.disabled=true;floor.disabled=room.disabled=transport.disabled=follow.disabled=true;
  const departure=plans[floor.value],start=performance.now();
  const sign=Object.keys(names).indexOf(target)>Object.keys(names).indexOf(floor.value)?1:-1;
  const entry=landings(departure,kind,id).find(v=>v.hall===state.hall && v.inside);
  const origin=state.p, end=entry?.inside||departure[kind][id];
  stage.dataset.transfer=(kind==='stairs'?'Taking stairs':'Riding elevator')+' · '+names[target];
  function frame(now){
    const t=Math.min(1,(now-start)/850);
    const pos=origin.map((v,i)=>v+(end[i]-v)*t);
    scene.draw(departure,{...state,p:pos},[...route,origin,end],sign*(kind==='stairs'?Math.floor(t*8)*.13:t*1.2));
    if(t<1){requestAnimationFrame(frame);return;}
    floor.disabled=room.disabled=transport.disabled=false;floor.value=target;state=arrival;inTransit=false;delete stage.dataset.transfer;
    refresh();$('scene').focus({preventScroll:true});
    if(continueWalking && route.length)followRoute();
  }
  requestAnimationFrame(frame);
};
$('exit').onclick=()=>window.parent===window?location.assign('./'):parent.postMessage('close-classrooms',location.origin);
window.addEventListener('keydown',e=>{if(e.key==='Escape')$('exit').click();});
try{
  const res=await fetch('data/wheeler-teaching.json');if(!res.ok)throw Error();plans=await res.json();
  destinations=Object.fromEntries(Object.entries(plans).flatMap(([f,p])=>Object.keys(p.rooms).map(n=>[n,f])));
  for(const [f,title] of Object.entries(names))floor.add(new Option(title,f));
  for(const [n,f] of Object.entries(destinations))room.add(new Option('Wheeler '+n+' · '+names[f],n));
  for(const [f,name] of Object.entries(names)){
    if(!plans[f].halls.length)continue;
    destinations['@'+f]=f;room.add(new Option(name+' landing','@'+f));
  }
  floor.value=new URLSearchParams(location.search).get('floor')==='M01'?'M01':'F01';
  state=spawn();
  const visit=new URLSearchParams(location.search).get('visit');
  if(visit && !visit.startsWith('@') && Object.hasOwn(destinations,visit)){
    floor.value=destinations[visit];
    const plan=plans[floor.value], center=plan.rooms[visit].point;
    room.value=visit;
    // Start just inside a supported door, clear of illustrative furnishings.
    state={room:visit,p:plan.doors.find(d=>d.room===visit)?.roomPoint||center};
  }
  floor.onchange=()=>{following=false;state=spawn();refresh();$('scene').focus({preventScroll:true});};
  room.onchange=transport.onchange=()=>{following=false;refresh();$('scene').focus({preventScroll:true});};
  refresh();$('scene').focus({preventScroll:true});

}catch{$('message').textContent='Could not load the Wheeler drawings. Reload to try again.';}
