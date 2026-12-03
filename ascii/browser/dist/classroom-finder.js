import {contains,corridorPath,classroomPath} from './classroom-path.js';
const $=id=>document.getElementById(id);
const map=document.querySelector('svg'), room=$('room'), floor=$('floor'), ride=$('ride');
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
function landing(poly,p){
  // This is a nearby corridor waypoint. Shaft labels do not identify which
  // face opens, or establish current service or step-free conditions.
  let best=null, dist=3.5;
  for(let dx=-3.5;dx<=3.5;dx+=.5)for(let dy=-3.5;dy<=3.5;dy+=.5){
    const q=[p[0]+dx,p[1]+dy],d=Math.hypot(dx,dy);
    if(d<dist&&contains(poly,q)){best=q;dist=d;}
  }
  return best;
}
function navigate(){
  const plan=plans[floor.value], target=destinations[room.value];
  route=[];approach=null;selectedLift=null;ride.disabled=true;
  if(!target){text='Select a numbered classroom or explore a floor.';return;}
  const other=target!==floor.value, hall=state?.hall;
  if(other){
    const common=Object.keys(plan.lifts).filter(id=>plans[target].lifts[id]);
    if(!common.length){text='No matching elevator label on these two sheets. View '+names[target]+' to locate room '+room.value+'.';return;}
    selectedLift=common[0];
    if(hall!==undefined){
      const choices=common.map(id=>({id,p:landing(plan.halls[hall],plan.lifts[id])})).filter(v=>v.p);
      for(const {id,p} of choices){
        const path=corridorPath(plan.halls[hall],state.p,[p]);
        if(path){selectedLift=id;approach=p;route=path;break;}
      }
    }
    ride.disabled=false;
    text='Room '+room.value+' · '+names[target]+'. Elevator '+selectedLift+' is labeled on both floors. '+(route.length?'Follow the line to the corridor beside the elevator. ':'Locate the blue elevator marker. ')+'Confirm the stop on the cab panel.';
    return;
  }
  const doors=plan.doors.filter(d=>d.room===room.value);
  if(hall!==undefined){
    route=classroomPath(plan,hall,state.p,doors)||[];

  }
  text='Wheeler '+room.value+' · '+names[target]+'. '+(state?.room===room.value?'You reached your classroom.':route.length?'Follow the line to the numbered classroom door.':!doors.length?'Room outline confirmed. The doorway is unverified.':state?'A continuous path from this position has not been verified. Marked openings lead into this classroom.':'Click your position in a green corridor. Gold dots mark matched classroom doors.');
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
  if(route.length)el('polyline',{points:flat(route),fill:'none',stroke:'#fff1a4','stroke-width':.28,'stroke-dasharray':'.6 .24'});
  for(const d of p.doors.filter(d=>d.room===room.value))marker(d.hallPoint,'#ffe3a1',.26);
  for(const [id,pt] of Object.entries(p.lifts)){
    el('rect',{x:pt[0]-.95,y:pt[1]-.7,width:1.9,height:1.4,rx:.2,fill:'#437d9b',stroke:id===selectedLift?'#ffdfa1':'#bfeaff','stroke-width':.15});
    label(pt,'E'+id);
  }
  if(state)marker(state.p,'#fff',.35);
  $('message').textContent=text;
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
  const pt=new DOMPoint(e.clientX,e.clientY).matrixTransform(map.getScreenCTM().inverse());
  const next=place([pt.x,pt.y]);if(next){state=next;map.focus();refresh();}
};
map.onkeydown=e=>{
  const delta=({w:[0,-1],a:[-1,0],s:[0,1],d:[1,0],ArrowUp:[0,-1],ArrowLeft:[-1,0],ArrowDown:[0,1],ArrowRight:[1,0]})[e.key];
  if(!delta||!state)return;e.preventDefault();
  const p=state.p.map((v,i)=>v+delta[i]*.32), next=place(p);
  if(next&&next.hall===state.hall&&next.room===state.room){state=next;refresh();return;}
  const plan=plans[floor.value];
  for(const edge of plan.passages){
    const forward=state.hall===edge.from,back=state.hall===edge.to;
    if(!forward&&!back)continue;
    const a=forward?edge.a:edge.b,b=forward?edge.b:edge.a;
    if(Math.hypot(state.p[0]-a[0],state.p[1]-a[1])<1 &&
       delta[0]*(b[0]-a[0])+delta[1]*(b[1]-a[1])>.05){
      state={p:b,hall:forward?edge.to:edge.from};refresh();return;
    }
  }
  for(const door of plan.doors){
    const inward=state.hall===door.hall, outward=state.room===door.room;
    if(!inward&&!outward)continue;
    const [a,b]=inward?[door.hallPoint,door.roomPoint]:[door.roomPoint,door.hallPoint];
    if(Math.hypot(state.p[0]-a[0],state.p[1]-a[1])<1 &&
       delta[0]*(b[0]-a[0])+delta[1]*(b[1]-a[1])>.05){
      state=inward?{room:door.room,p:b}:{hall:door.hall,p:b};refresh();return;
    }
  }
};
ride.onclick=()=>{
  const id=selectedLift;floor.value=destinations[room.value];state=null;
  const plan=plans[floor.value],destDoors=plan.doors.filter(d=>d.room===room.value);
  // Start a suggested final segment only in the same circulation polygon as a
  // matched classroom door and immediately beside the labeled elevator.
  const nearby=plan.halls.map((poly,hall)=>({hall,p:landing(poly,plan.lifts[id])})).filter(v=>v.p);
  state=nearby.find(v=>classroomPath(plan,v.hall,v.p,destDoors)) || nearby[0] || null;
  refresh();
  if(state)$('message').textContent+=' Suggested start beside E'+id+'. Click your actual location to adjust.';
};
$('exit').onclick=()=>window.parent===window?location.assign('./'):parent.postMessage('close-classrooms',location.origin);
window.addEventListener('keydown',e=>{if(e.key==='Escape')$('exit').click();});
try{
  const res=await fetch('data/wheeler-teaching.json');if(!res.ok)throw Error();plans=await res.json();
  destinations=Object.fromEntries(Object.entries(plans).flatMap(([f,p])=>Object.keys(p.rooms).map(n=>[n,f])));
  for(const [f,title] of Object.entries(names))floor.add(new Option(title,f));
  for(const [n,f] of Object.entries(destinations))room.add(new Option('Wheeler '+n+' · '+names[f],n));
  floor.value=new URLSearchParams(location.search).get('floor')==='M01'?'M01':'F01';floor.onchange=()=>{state=null;refresh();};room.onchange=refresh;refresh();
}catch{$('message').textContent='Could not load the Wheeler drawings. Reload to try again.';}
