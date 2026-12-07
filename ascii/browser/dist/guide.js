export function makeGuide(world,places,buildings,visit,pin,progress){
 const pane=document.querySelector('#guide'),list=pane.querySelector('ol'),map=pane.querySelector('.viewport');
 const sheet=map.firstElementChild,notes=pane.querySelector('article'),title=pane.querySelector('h2');
 let mode='',selected=8,panX=0,panY=0,drag=null,scale=1,wide=false;
 const anchors=places.map((p,i)=>{
  if(i===5)return [43.146,-195.31];
  const b=[0,2,3,6,7].includes(i)&&buildings.find(b=>b.name===p.Name||(i===2&&b.style==='tower'));
  return b?b.center:[p.X,p.Y];
 });
 const point=([x,y])=>[(x-world.west)*scale,(world.south+world.h-y)*scale];
 const buttons=[],markers=[];
 function locate(){
  scale=wide?Math.min(map.clientWidth/world.w,map.clientHeight/world.h):Math.max(map.clientWidth/world.w,map.clientHeight/world.h)*1.55;
  pane.querySelector('.extent').textContent=wide?'Central campus':'Whole campus';
  pane.querySelector('.ruler').style.width=(50*scale)+'px';
  const w=world.w*scale,h=world.h*scale;
  sheet.style.width=w+'px';sheet.style.height=h+'px';
  panX=Math.min(0,Math.max(map.clientWidth-w,panX));panY=Math.min(0,Math.max(map.clientHeight-h,panY));
  if(wide){panX=(map.clientWidth-w)/2;panY=(map.clientHeight-h)/2}
  sheet.style.transform='translate('+panX+'px,'+panY+'px)';
  function position(el,xy){const [x,y]=point(xy);el.style.left=x+'px';el.style.top=y+'px'}
  markers.forEach((el,i)=>position(el,anchors[i]));position(sheet.querySelector('b'),progress().position);
 // Gold badges mark where each professor was last met.
 sheet.querySelectorAll('.prof-mark').forEach(el=>el.remove());
 for(const f of progress().faculty||[]){
  const el=document.createElement('i');el.className='prof-mark';el.textContent=f.badge;el.title='Met '+f.name+' here';
  sheet.append(el);position(el,f.at);
 }
 }
 function choose(i){
  selected=i;buttons.forEach((b,j)=>b.ariaPressed=String(j===i));markers.forEach((b,j)=>b.ariaPressed=String(j===i));
  notes.replaceChildren();const heading=document.createElement('h3');heading.textContent=places[i].Name;
  const p=document.createElement('p');const seen=(progress().visits&(1<<i))!==0;
  const distance=Math.round(Math.hypot(places[i].X-progress().position[0],places[i].Y-progress().position[1]));
  p.textContent=mode==='journal'?(seen?places[i].Note:'Walk to this landmark to add its entry to your field notes.'):places[i].Kind+' · '+distance+' m from your position';
  buttons.forEach((button,j)=>button.dataset.seen=String(!!(progress().visits&(1<<j))));notes.append(heading,p);
  pane.querySelector('.count').textContent=places.filter((p,i)=>progress().visits&(1<<i)).length+' / '+places.length+' discovered';
  pane.querySelector('.pin').textContent=progress().pin===i?'Remove pin':'Pin to compass';
 }
 function close(){mode='';pane.hidden=true}
 function open(next){
  if(mode===next){close();return}mode=next;pane.hidden=false;
  title.textContent=({map:'Campus map',journal:'Field notes',help:'Walking controls'})[mode];
  pane.dataset.mode=mode;choose(selected);
  if(mode==='map'){locate();const [a,b]=point(progress().position);panX=map.clientWidth/2-a;panY=map.clientHeight/2-b;locate()}
 }
 for(const [i,p] of places.entries()){
  const b=document.createElement('button');b.textContent=(i+1)+'  '+p.Name;b.onclick=()=>choose(i);
  const li=document.createElement('li');li.append(b);list.append(li);buttons.push(b);
  const marker=document.createElement('button');marker.textContent=i+1;marker.title=p.Name;marker.onclick=()=>choose(i);
  sheet.append(marker);markers.push(marker);
 }
 map.onpointerdown=e=>{if(e.target.closest('button'))return;drag=[e.clientX-panX,e.clientY-panY];map.setPointerCapture(e.pointerId)};
 map.onpointermove=e=>{if(drag){panX=e.clientX-drag[0];panY=e.clientY-drag[1];locate()}};
 map.onpointerup=map.onpointercancel=()=>drag=null;
 pane.querySelector('.extent').onclick=()=>{wide=!wide;locate()};
 pane.querySelector('.close').onclick=close;
 pane.querySelector('.visit').onclick=()=>{visit(selected);close()};
 pane.querySelector('.pin').onclick=()=>{pin(selected);close()};
 new ResizeObserver(()=>{if(mode==='map')locate()}).observe(map);
 return {open,close,get mode(){return mode},key(k){
  if(k==='escape'){close();return}
  if(mode==='help')return;
  if(/^[1-9]$/.test(k))choose(+k-1);
  if(['arrowup','w'].includes(k))choose((selected+places.length-1)%places.length);
  if(['arrowdown','s'].includes(k))choose((selected+1)%places.length);
  if(k==='enter')pane.querySelector('.visit').click();
  if(k==='p')pane.querySelector('.pin').click();
 }};
}
