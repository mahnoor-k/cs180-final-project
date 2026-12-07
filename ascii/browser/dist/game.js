import {sites,directory,syncSearch,entryRooms} from './campus-sites.js';
import {loadCampusLife,drawLife,silhouetteAtlas,castWalkingShadow} from './life.js';
import {campusField} from './campus-route.js';
import {makeGuide} from './guide.js';
import {breeze,windStep,windReset} from './weather.js';
import {createConditions} from './conditions.js';
import {createCrowd,loadClassFlows} from './crowd.js';
import {drawSky,lampPosts,loadStreetLamps,gatePoints} from './sky.js';
import {applyShirtTexture,setupAvatar} from './avatar.js';
import {FACULTY_PROFILES,createFacultyWalkers} from './faculty.js';
import {buildFacultySprites} from './faculty-sprites.js';
const classrooms = document.querySelector('#classroom-view');
const classroomFrame = classrooms.querySelector('iframe');
window.addEventListener('message',event=>{
 if(event.source===classroomFrame.contentWindow && event.origin===location.origin && event.data==='close-classrooms') classrooms.close();
});
classrooms.addEventListener('cancel',event=>event.preventDefault());
classrooms.onclose=()=>{keys.clear(); enterButton.focus();};
const enterButton = document.querySelector('#enter-wheeler');
let roomRoute;
function nearbySite(){
 return Object.keys(sites).find(id=>Math.hypot(x-sites[id].goal[0],y-sites[id].goal[1])<2.5);
}
const roomMenu=document.querySelector('#campus-room');
const routeHint=document.querySelector('#route-hint');
const cancelRoom=document.querySelector('#cancel-room');
function selectRoom(number){
 roomMenu.value=number;syncSearch(roomMenu);
 const site=sites[number.split('/')[0]];roomRoute=site&&entryRooms.has(number)?campusField(world,clear,site.goal,number.split('/')[0]):null;
 cancelRoom.hidden=routeHint.hidden=!number;
 routeHint.textContent=number?'Finding a campus route...':'';
}
roomMenu.onchange=()=>{selectRoom(roomMenu.value);roomMenu.blur();};
cancelRoom.onclick=()=>selectRoom('');
window.addEventListener('message',event=>{
 if(event.source===classroomFrame.contentWindow && event.origin===location.origin &&
    typeof event.data?.destination==='string') selectRoom(event.data.destination);
});
function atWheeler() {
 return !guide?.mode && nearbySite();
}
function enterWheeler() {
 if (!atWheeler() || classrooms.open) return;
 keys.clear();
 vx = vy = 0;
 const source='classrooms.html?building='+nearbySite()+'&scale='+scales[level]+'&destination='+encodeURIComponent(roomMenu.value);
 classroomFrame.src=source;
 classrooms.showModal(); classroomFrame.focus();
}
let life, guide, understory=false, muted=false, pin=-1, visits=0, lastSave=0, noticeEnd=0, lastBell=-10;
let crowd=null, lamps=[], facultyWalkers=[], facultySprites=null, unlockedFaculty=new Set(), facultyMet={}, talk=null;
const conditions=createConditions(()=>keys.clear());
const bells=new Audio('data/carillon.wav'), saveKey='berkeley-campus-walk-v1';
function updateTraffic(){
 conditions.show(crowd?.stats);
 document.querySelector('#traffic-estimate').textContent=conditions.summary(crowd?.stats);
}
function save(){try{const old=JSON.parse(localStorage.getItem(saveKey));if(old)visits|=old.visits&((1<<life.places.length)-1);localStorage.setItem(saveKey,JSON.stringify({x,y,level,heading,pin,visits,muted,understory,faculty:[...unlockedFaculty],facultyMet}))}catch{}}
function restore(){
 try{
  const q=JSON.parse(localStorage.getItem(saveKey));if(!q)return;
  if(Array.isArray(q.faculty))unlockedFaculty=new Set(q.faculty.filter(id=>FACULTY_PROFILES.some(profile=>profile.id===id)));
  if(q.facultyMet&&typeof q.facultyMet==='object')for(const [id,at] of Object.entries(q.facultyMet))if(FACULTY_PROFILES.some(p=>p.id===id)&&Array.isArray(at)&&at.every(Number.isFinite))facultyMet[id]=at.slice(0,2);
  if(!Number.isFinite(q.x)||!Number.isFinite(q.y)||!clear(q.x,q.y))return;
  x=q.x;y=q.y;level=clamp(q.level|0,0,5);heading=clamp(q.heading|0,0,2);pin=clamp(q.pin|0,-1,life.places.length-1);
  visits=q.visits&((1<<life.places.length)-1);muted=!!q.muted;understory=!!q.understory;z=floor();[cx,cy]=project();
 }catch{}
}
function notify(text){document.querySelector('#discover').textContent=text;noticeEnd=performance.now()+3500}
// Card portrait: the faculty member's own sprite, or a dark silhouette until the card is unlocked.
function facultyPortrait(index,unlocked){
 const c=document.createElement('canvas');c.width=42;c.height=71;c.className='faculty-portrait';
 facultySprites?.portrait(index,c,{locked:!unlocked});
 return c;
}
function showFacultyCollection(focusId=''){
 const dialog=document.querySelector('#faculty-pokedex'),grid=dialog.querySelector('[data-faculty-cards]');
 grid.replaceChildren();
 dialog.querySelector('[data-faculty-progress]').textContent=`${unlockedFaculty.size} / ${FACULTY_PROFILES.length} unlocked`;
 for(const [index,profile] of FACULTY_PROFILES.entries()){
  const unlocked=unlockedFaculty.has(profile.id),card=document.createElement('article');
  card.className=`faculty-card ${unlocked?'unlocked':'locked'} ${profile.id===focusId?'focus':''}`;card.dataset.facultyId=profile.id;
  const top=document.createElement('div');top.className='faculty-card-top';
  const number=document.createElement('span');number.className='faculty-number';number.textContent='#'+String(index+1).padStart(3,'0');
  const heading=document.createElement('h3');heading.textContent=unlocked?profile.name:'???';
  const named=document.createElement('div');named.append(number,heading);top.append(facultyPortrait(index,unlocked),named);
  card.append(top);
  if(unlocked){
   const title=document.createElement('p');title.className='faculty-title';title.textContent=`${profile.title} · ${profile.department}`;card.append(title);
   const research=document.createElement('p');research.textContent=profile.research;card.append(research);
   const said=document.createElement('ul');said.className='faculty-lines';
   for(const line of profile.lines){
    const li=document.createElement('li'),cite=document.createElement('a');
    cite.href=line.source;cite.target='_blank';cite.rel='noopener noreferrer';cite.textContent='source';cite.className='faculty-cite';
    li.append('“'+line.text+'” ',cite);said.append(li);
   }
   card.append(said);
   const source=document.createElement('a');source.href=profile.source;source.target='_blank';source.rel='noopener noreferrer';source.textContent='Official Berkeley profile ↗';card.append(source);
  }else{const hint=document.createElement('p');hint.textContent='Find this faculty avatar on campus and press E to talk.';card.append(hint)}
  grid.append(card);
 }
 dialog.showModal();dialog.scrollTop=0;
 requestAnimationFrame(()=>{
  const focus=focusId&&[...grid.children].find(card=>card.dataset.facultyId===focusId);
  if(focus)focus.scrollIntoView({block:'nearest'});else dialog.scrollTop=0;
 });
}
function unlockFaculty(profile){
 if(unlockedFaculty.has(profile.id))return;
 unlockedFaculty.add(profile.id);save();notify(`${profile.name} card unlocked · see Professor Pokédex`);
}
// Talking pauses the avatar and turns it toward the player. E finishes the typed line, then advances.
let typing=0;
function showTalk(){
 const box=document.querySelector('#faculty-talk'),{walker,line}=talk,lines=walker.profile.lines,text=lines[line].text,out=box.querySelector('[data-talk-line]');
 box.querySelector('[data-talk-badge]').textContent=walker.badge;
 facultySprites?.portrait(walker.badge-1,box.querySelector('[data-talk-portrait]'),{bust:true});
 box.querySelector('[data-talk-name]').textContent='PROF. '+walker.profile.name.toUpperCase();
 box.querySelector('[data-talk-step]').textContent=`${line+1}/${lines.length}`;
 box.querySelector('[data-talk-source]').href=lines[line].source;
 clearInterval(typing);out.textContent='';box.classList.add('typing');box.hidden=false;
 let shown=0;typing=setInterval(()=>{out.textContent=text.slice(0,++shown);if(shown>=text.length)finishTyping()},24);
 talk.finish=()=>{out.textContent=text;finishTyping()};
}
function finishTyping(){clearInterval(typing);typing=0;document.querySelector('#faculty-talk').classList.remove('typing')}
function talkTo(walker){
 if(talk?.walker===walker){if(typing){talk.finish();return}if(++talk.line>=walker.profile.lines.length){endTalk();return}showTalk();return}
 endTalk();walker.hold(performance.now()/1000);talk={walker,line:0};facultyMet[walker.profile.id]=[Math.round(x*10)/10,Math.round(y*10)/10];unlockFaculty(walker.profile);save();showTalk();
}
function endTalk(){
 if(!talk)return;
 finishTyping();talk.walker.release(performance.now()/1000);talk=null;document.querySelector('#faculty-talk').hidden=true;
}
function nearestFaculty(x,y,time,limit=Infinity){
 let nearest=null,distance=limit;
 for(const walker of facultyWalkers){const d=walker.distanceTo(x,y,time);if(d<distance){nearest=walker;distance=d}}
 return nearest?{walker:nearest,distance}:null;
}
function listen(){
 if(muted||Math.hypot(x-190.53,y-6.67)>=85){notify(muted?'Bells muted':'Listen near Campanile');return}
 if(performance.now()/1000-lastBell<4)return;lastBell=performance.now()/1000;
 bells.currentTime=0;bells.play().catch(()=>notify('Audio unavailable'));
}
function panel(mode){keys.clear();vx=vy=0;guide.open(mode);enterButton.hidden=!atWheeler()}
const canvas=document.querySelector("canvas"), ctx=canvas.getContext("2d",{alpha:false});
const status=document.querySelector("#status"), menu=document.querySelector("#places");
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const scales=[.25,.4375,.625,.875,1.25,1.75], headings=["north","east","campus"];
const rights=[[Math.sqrt(1-.045**2),.045],[-.15,Math.sqrt(1-.15**2)],[-.72,-Math.sqrt(1-.72**2)]];
const S=.49,C=Math.sqrt(1-S*S), cache=new Map(), held=new Map(), keys=new Set();
let world,font,dem,block,atlas,walker,walkerShadow,archives,segments,heading=0,level=2,x=59,y=-277,z=0,vx=0,vy=0;
let cx,cy,travel=0,facing=0,last=0,sceneTime=0,frame=0,inFlight=0,failed=false;
const colors=new Uint32Array(65536*32);
for(let c=0;c<65536;c++){
 const rgb=[c>>11,(c>>5)&63,c&31].map((v,i)=>Math.round(255*(Math.floor(v*255/(i===1?63:31))/255)**.88));
 const value=Math.floor((rgb[0]+2*rgb[1]+rgb[2])/4), sun=Math.max(0,value-94), shade=Math.max(0,112-value);
 const tint=[Math.floor(sun/9)-Math.floor(shade/16),Math.floor(sun/17),Math.floor(shade/17)-Math.floor(sun/22)];
 for(let i=0;i<3;i++)rgb[i]=Math.max(0,Math.min(255,rgb[i]+Math.trunc((rgb[i]-value)/9)+tint[i]));
 const base=84+Math.floor((rgb[0]+2*rgb[1]+rgb[2])/11);
 for(let k=0;k<32;k++){
  const a=base+Math.floor(k*(255-base)/31);
  const [r,g,b]=rgb.map((v,i)=>[16,25,32][i]+(((v-[16,25,32][i])*a)>>8));
  colors[c*32+k]=c?(0xff000000|(b<<16)|(g<<8)|r):0xff19130d;
 }
}
async function read(path,gz=false){
 const res=await fetch("data/"+path); if(!res.ok)throw Error(path+" "+res.status);
 return gz?new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer():res.arrayBuffer();
}
function project(){
 const [r,s]=rights[heading];return [(x*r+y*s)*25,((x*s-y*r)*S-z*C)*25];
}
function elevation(x,y){
 const u=clamp(x-world.west,0,world.w-1.001),v=clamp(y-world.south,0,world.h-1.001);
 const i=Math.floor(u)+Math.floor(v)*world.w,a=u%1,b=v%1;
 return (dem[i]*(1-a)+dem[i+1]*a)*(1-b)+(dem[i+world.w]*(1-a)+dem[i+world.w+1]*a)*b;
}
function floor(wx=x,wy=y,previous=-Infinity){
 const x=wx,y=wy;
 let h=elevation(x,y);
 const u=(x+.07)*.959+(y-49.12)*.282,n=-(x+.07)*.282+(y-49.12)*.959;
 if(u>=-.5&&u<69.6&&n>=-.2&&n<=1.69)h=Math.max(h,elevation(44.17,21.08)+.44);
 if(u>22.09&&u<47.10&&n>1.58&&n<5.29)h=Math.max(h,elevation(44.17,21.08)+.064*(8-Math.floor((n-1.58)/.46)));
 for(const e of segments){
  if(x<e.left-1e-8||x>e.right+1e-8||y<e.low-1e-8||y>e.high+1e-8)continue;
  if(e.face){
   const px=x-e.a[0],py=y-e.a[1],u=(px*e.cy-py*e.cx)/e.det,v=(e.bx*py-e.by*px)/e.det;
   if(u< -1e-8||v< -1e-8||u+v>1+1e-8)continue;
   const top=e.a[2]+u*e.bz+v*e.cz;
   if(!e.raised||top<=Math.max(previous,h)+.68)h=Math.max(h,top);
   continue;
  }
  const t=((x-e.a[0])*e.dx+(y-e.a[1])*e.dy)/e.len;
  if(t< -1e-8||t>1+1e-8||Math.abs((x-e.a[0])*e.dy-(y-e.a[1])*e.dx)>e.limit+1e-8)continue;
  const f=e.count?Math.min(e.count-1,Math.floor(Math.max(0,t)*e.count+1e-9))/e.count:t;
  const top=e.a[2]+f*(e.b[2]-e.a[2])+(e.count?.08:0);
  if(!e.raised||top<=Math.max(previous,h)+.68)h=Math.max(h,top);
 }return h;
}
function clear(x,y){
 for(const [dx,dy] of [[.22,0],[-.22,0],[0,.22],[0,-.22]]){
  const a=Math.floor((x+dx-world.west)*2),b=Math.floor((y+dy-world.south)*2);
  if(a<26||b<26||a>=world.w*2-26||b>=world.h*2-26)return false;
  const p=b*world.w*2+a;if(block[p>>3]&(1<<(p&7)))return false;
 }return true;
}
const gatewaySouth=[-338,188];
function siteDistance(p){
 const d=Math.hypot(x-p.X,y-p.Y);
 return p===life.places[7]?Math.min(d,Math.hypot(x-gatewaySouth[0],y-gatewaySouth[1])):d;
}
function jump(n){
 heading=n===3?1:[4,5,6,7,8].includes(n)?0:2;
 level=[1,1,0,2,2,3,1,2,2][n]??2;
 ({X:x,Y:y}=life.places[n]);
 if(n===7)[x,y]=gatewaySouth;
 const ax=x,ay=y;
 for(let radius=1;!clear(x,y)&&radius<20;radius++)
  for(let i=0;i<16;i++){x=ax+radius*Math.cos(i*Math.PI/8);y=ay+radius*Math.sin(i*Math.PI/8);if(clear(x,y))break}
 z=-2048;z=floor();vx=vy=0;held.clear();windReset();[cx,cy]=project();menu.value=n;
}
function move(dt){
 let sx=+keys.has("right")-keys.has("left"),sy=+keys.has("down")-keys.has("up");
 const mag=Math.hypot(sx,sy);if(mag){sx/=mag;sy/=mag;facing=Math.abs(sx)>Math.abs(sy)?(sx<0?2:3):(sy>0?1:0);}
 const [r,s]=rights[heading],wind=conditions.sky,angle=(wind.windDir??270)*Math.PI/180;
 const wx=sx*r+sy*s,wy=sx*s-sy*r,windX=-Math.sin(angle),windY=-Math.cos(angle);
 const alignment=mag?(wx*windX+wy*windY)/(Math.hypot(wx,wy)||1):0;
 const windFactor=clamp(1+clamp((wind.wind||0)/32,0,1)*.22*alignment,.78,1.22);
 const speed=(keys.has("shift")?10.5:4.9)*windFactor,k=1-Math.exp(-dt*(mag?8.7:13));
 vx+=((sx*r+sy*s)*speed-vx)*k;vy+=((sx*s-sy*r)*speed-vy)*k;
 const steps=Math.max(1,Math.ceil(Math.hypot(vx,vy)*dt/.16)),ox=x,oy=y;
 for(let n=0;n<steps;n++){if(clear(x+vx*dt/steps,y))x+=vx*dt/steps;if(clear(x,y+vy*dt/steps))y+=vy*dt/steps;}
 travel+=Math.hypot(x-ox,y-oy);z+=(floor(x,y,z)-z)*(1-Math.exp(-19*dt));
 const [u,v]=project(),follow=1-Math.exp(-9*dt);cx+=(u+(vx*r+vy*s)*2.4-cx)*follow;cy+=(v+(vx*s-vy*r)*2.4-cy)*follow;
}
function key(tx,ty){return headings[heading]+"/"+tx+"_"+ty}
function request(tx,ty){
 const name=key(tx,ty);if(!archives.has(name))return;
 let t=cache.get(name);if(t&&(!t.retry||performance.now()<t.retry)){t.used=frame;return t}
 if(inFlight>=6)return;
 t={used:frame};cache.set(name,t);inFlight++;
 read(name+".gz",true).then(buf=>{
  if(buf.byteLength!==160*112*16)throw Error("Incomplete tile");
  t.cells=new Uint8Array(buf);t.ids=new Set();
  for(let i=0;i<t.cells.length;i+=16){const id=t.cells[i+8]|t.cells[i+9]<<8;if(id)t.ids.add(id);}
 }).catch(()=>{t.retry=performance.now()+2500;failed=true}).finally(()=>inFlight--);
 return t;
}
// Area-filter the original 5x8 font once per rounded glyph size, as on Windows.
const masks=new Map();
function scaledFont(w,h){
 const id=w+','+h;if(masks.has(id))return masks.get(id);
 const mask=new Uint8Array(128*w*h);
 for(let c=0;c<128;c++)for(let j=0;j<h;j++)for(let i=0;i<w;i++){
  const x0=i*5/w,x1=(i+1)*5/w,y0=j*8/h,y1=(j+1)*8/h;let sum=0;
  for(let y=Math.floor(y0);y<Math.ceil(y1);y++)for(let x=Math.floor(x0);x<Math.ceil(x1);x++)
   sum+=font[c*40+y*5+x]*(Math.min(x1,x+1)-Math.max(x0,x))*(Math.min(y1,y+1)-Math.max(y0,y));
  mask[(c*h+j)*w+i]=Math.round(sum/((x1-x0)*(y1-y0)))>>3;
 }masks.set(id,mask);return mask;
}
function paint(t,hidden,scale){
 const sig=scale+':'+understory+':'+[...t.ids].filter(id=>hidden.has(id)).join(',');
 if(t.image&&sig===t.sig)return;t.sig=sig;
 const image=t.image??=document.createElement('canvas');
 image.width=Math.round(800*scale);image.height=Math.round(896*scale);
 const g=image.getContext('2d'),buf=g.createImageData(image.width,image.height),dst=new Uint32Array(buf.data.buffer),cells=t.cells;
 for(let j=0;j<112;j++)for(let i=0;i<160;i++){
  let p=(j*160+i)*16;if((understory&&(cells[p+8]||cells[p+9]))||hidden.has(cells[p+8]|cells[p+9]<<8))p+=5;
  const left=Math.round(i*5*scale),top=Math.round(j*8*scale);
  const w=Math.round((i+1)*5*scale)-left,h=Math.round((j+1)*8*scale)-top;
  const ink=(cells[p]|cells[p+1]<<8)*32,mask=scaledFont(w,h);let m=cells[p+2]*w*h;
  for(let y=0;y<h;y++){let off=(top+y)*image.width+left;for(let x=0;x<w;x++)dst[off+x]=colors[ink+mask[m++]];}
 }g.putImageData(buf,0,0);
}
function sample(u,v){
 const gx=Math.floor(u/5),gy=Math.floor(v/8),tx=Math.floor(gx/160),ty=Math.floor(gy/112);
 const c=cache.get(key(tx,ty))?.cells;
 return c?[c,((gy-ty*112)*160+gx-tx*160)*16]:null;
}
const opening=document.createElement("canvas");opening.width=195;opening.height=200;
const openingCtx=opening.getContext("2d"),openingBuf=openingCtx.createImageData(195,200);
function revealGround(u,v,px,py,scale,depth){
 const inFront=(y)=>{const cell=sample(u,y);if(!cell)return false;
  const [c,p]=cell,off=(understory&&(c[p+8]||c[p+9]))||held.has(c[p+8]|c[p+9]<<8)?10:3;
  return ((c[p+off]|c[p+off+1]<<8)<<16>>16)/16>depth+2;};
 if(!inFront(v-15)&&!inFront(v-32))return;
 const dst=new Uint32Array(openingBuf.data.buffer);dst.fill(0);
 const left=(Math.floor(u/5)-19)*5,top=(Math.floor(v/8)-14)*8;
 for(let j=0;j<25;j++)for(let i=0;i<39;i++){
  const fade=Math.max(0,1-((i-19)/19.4)**2-((j-12)/12.4)**2);
  const alpha=Math.floor(249*fade*fade*(3-2*fade));
  if(!alpha)continue;const cell=sample(left+5*i,top+8*j);if(!cell)continue;
  const [c,p]=cell;if(((c[p+3]|c[p+4]<<8)<<16>>16)/16<depth+2)continue;
  const ink=(c[p+12]|c[p+13]<<8)*32,mask=c[p+14]*40;
  for(let a=0;a<8;a++)for(let b=0;b<5;b++)
   dst[(j*8+a)*195+i*5+b]=(colors[ink+(font[mask+a*5+b]>>3)]&0xffffff)|(alpha<<24);
 }
 openingCtx.putImageData(openingBuf,0,0);
 ctx.drawImage(opening,px+(left-u)*scale,py+(top-v)*scale,195*scale,200*scale);
}
function render(now){
 frame++;const dt=Math.min(.045,(now-last)/1000);last=now;
 if(classrooms.open){requestAnimationFrame(render);return}
 if(guide.mode){requestAnimationFrame(render);return}sceneTime+=dt;move(dt);
 enterButton.hidden=!atWheeler();
 if(!enterButton.hidden)enterButton.textContent="Enter "+sites[nearbySite()].name+" / E";
 const w=canvas.clientWidth,h=canvas.clientHeight;if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
 const scale=level===0&&h<695?(h<510?.15625:h<600?.1875:.21875):scales[level],lift=level===0?clamp((85-Math.hypot(x-190.53,y-6.67))/48,0,1)*h*.205:level===1&&[0,1,6].some(i=>Math.hypot(x-life.places[i].X,y-life.places[i].Y)<life.places[i].Range)?h*.075:level===2&&Math.hypot(x-life.places[3].X,y-life.places[3].Y)<life.places[3].Range?-h*.10:0,ox=w*.5-cx*scale,oy=h*.65-cy*scale+lift,[u,v]=project(),[r,s]=rights[heading];
 windStep(u,v,sceneTime);
 const cond=conditions.frame(r,s);
 if(crowd)crowd.update(cond.features,cond.ms/1000,cond.settings);
 const visible=[];for(let j=Math.floor(-oy/(896*scale));j<=Math.floor((h-oy)/(896*scale));j++)
 for(let i=Math.floor(-ox/(800*scale));i<=Math.floor((w-ox)/(800*scale));i++)visible.push([i,j]);
 visible.sort((a,b)=>Math.hypot(a[0]+.5-u/800,a[1]+.5-v/896)-Math.hypot(b[0]+.5-u/800,b[1]+.5-v/896));
 const depth=(x*s-y*r)*C+z*S;
 const observe=(u,v,depth,radius)=>{
  for(let j=-3;j<=2;j++)for(let i=-4;i<=4;i++){
   const cell=sample(u+i*radius,v+j*radius);if(!cell)continue;
   const [c,p]=cell,id=c[p+8]|c[p+9]<<8,d=(c[p+3]|c[p+4]<<8)<<16>>16;
   if(id&&d/16>depth-3)held.set(id,sceneTime+1.3);
  }
 };
 observe(u,v-15,depth-5,40);observe(u,v-15,depth-2,8);
 if(Math.abs(x-43)+Math.abs(y+195)<65){
  const fx=43.15,fy=-195.31,fz=elevation(fx,fy)+3;
  observe((fx*r+fy*s)*25,((fx*s-fy*r)*S-fz*C)*25,(fx*s-fy*r)*C+fz*S-12,86);
 }
 // Reveal the foreground canopy along the nearest wall of the building being visited.
 const landmark=life.places.find(p=>siteDistance(p)<p.Range);
 const focusName=landmark?.Name||locationInfo.cached?.[0];
 let focus;
 if(focusName==='Strawberry Creek')focus=[-155,-188,1.2];
 else{
  const building=life.buildings.find(b=>b.name===focusName||(focusName==='Memorial Glade'&&b.style==='doe')||(focusName==='Campanile'&&b.style==='tower'));
  if(building&&Math.hypot(building.center[0]-x,building.center[1]-y)<85){
   focus=[...building.center,building.style==='tower'?16:8];
   if(focusName===building.name&&building.style!=='tower'&&building.style!=='doe'){
    let closest=Infinity;
    for(const ring of building.rings)for(let j=1;j<ring.length;j++){
     const a=ring[j-1],dx=ring[j][0]-a[0],dy=ring[j][1]-a[1];
     const t=clamp(((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1),0,1);
     const fx=a[0]+dx*t,fy=a[1]+dy*t,d=Math.hypot(fx-x,fy-y);
     if(d<closest){closest=d;focus=[fx,fy,4.3]}
    }
   }
  }
 }
 if(focus){const [fx,fy,h]=focus,fz=floor(fx,fy)+h;
  observe((fx*r+fy*s)*25,((fx*s-fy*r)*S-fz*C)*25,(fx*s-fy*r)*C+fz*S-12,86);
 }
 for(const [id,end] of held)if(end<sceneTime)held.delete(id);
 ctx.fillStyle="#0d1319";ctx.fillRect(0,0,w,h);let waiting=false;
 for(const [i,j] of visible){if(!archives.has(key(i,j)))continue;const t=request(i,j);
  if(!t?.cells){waiting=true;continue;}paint(t,held,scale);
  const l=Math.round(ox+i*800*scale),top=Math.round(oy+j*896*scale);
  ctx.drawImage(t.image,l,top,Math.round(ox+(i+1)*800*scale)-l,Math.round(oy+(j+1)*896*scale)-top);
  breeze(ctx,t,i,j,l,top,scale,sceneTime,held,understory,u,v,r,s,cond.wind);
 }
 for(const [name,t] of cache)if(cache.size>48&&frame-t.used>60)cache.delete(name);
 const px=ox+u*scale,py=oy+v*scale,step=Math.hypot(vx,vy)>.22?Math.sin(travel*4.3):0;
 const scenePoint=(wx,wy,wz)=>{
  const u=(wx*r+wy*s)*25,v=((wx*s-wy*r)*S-wz*C)*25;
  return {x:ox+u*scale,y:oy+v*scale,u,v,depth:(wx*s-wy*r)*C+wz*S};
 };
 const visiblePoint=(p,height)=>{
  if(p.x < -100||p.y < -25||p.x>w+100||p.y>h+100)return false;
  const cell=sample(p.u,p.v-height*16);if(!cell)return false;
  const [c,n]=cell,id=c[n+8]|c[n+9]<<8,off=id&&(understory||held.has(id))?10:3;
  return ((c[n+off]|c[n+off+1]<<8)<<16>>16)/16<=p.depth+height*S+1.2;
 };
 if(roomMenu.value && !roomRoute)routeHint.textContent="Room indexed. No continuous mapped route from the campus entrance.";
 if(roomMenu.value && roomRoute){
  const path=roomRoute.from(x,y);
  const [id,,number]=roomMenu.value.split('/'),site=sites[id];
  routeHint.textContent=site.name+' '+number+' / '+(nearbySite()===id?'Enter through the '+site.entry+' / E':path===undefined?'Finding a walk...':path?'Follow dots to the '+site.entry:'No mapped walk from here');
  if(path){ctx.fillStyle='#ffe197';for(const [wx,wy] of path){const p=scenePoint(wx,wy,elevation(wx,wy)+.18);ctx.fillRect(p.x-2,p.y-2,4,4);}}
 }
 drawBeds(life.beds,scenePoint,visiblePoint,scale);
 canvas.dataset.figures=drawLife(life,ctx,{x,y,time:sceneTime,faculty:facultyWalkers.map(f=>f.figure(now/1000,x,y)).filter(Boolean),facultySprites,trees:world.leafTrees,clear,zoom:scale,r,s,project:scenePoint,floor,elevation,visible:visiblePoint,peopleFraction:conditions.traffic.peopleFraction*(crowd?.45:1),walkers:crowd?crowd.visible(x,y):[],lamps,lit:1-cond.light,wind:{speed:cond.sky.wind,dir:cond.sky.windDir}});
 revealGround(u,v,px,py,scale,depth);
 const pose=[(2+Math.round(step*2))*58,facing*116,58,116];
 // Draw the player at crowd height (71 px) so everyone shares one scale.
 const ps=scale*71/83;
 castWalkingShadow(ctx,walkerShadow,pose,px,py,48*ps,83*ps,75.53*ps,r,s);
 ctx.drawImage(walker,...pose,px-24*ps,py-(75.53+Math.abs(step)*1.35)*ps,48*ps,83*ps);
 drawSky(ctx,cond.sky,{w,h,time:now/1000,scale,ox,oy,r,s,x,y,lamps,light:cond.light,project:scenePoint,visible:visiblePoint,elevation,floor});
 locationInfo(now,r,s,waiting);
 if(now-lastSave>1250){save();lastSave=now}
 canvas.dataset.position=x.toFixed(2)+","+y.toFixed(2);canvas.dataset.ready=String(!waiting);
 requestAnimationFrame(render);
}
const controls={w:"up",a:"left",s:"down",d:"right",arrowup:"up",arrowleft:"left",arrowdown:"down",arrowright:"right",shift:"shift"};
function zoom(d){level=clamp(level+d,0,scales.length-1)}
async function start(){
 const results=await Promise.all([fetch("data/world.json").then(r=>r.json()),read("font.bin"),read("terrain.bin.gz",true),read("collision.bin.gz",true),fetch("data/walker.png").then(r=>r.blob()).then(createImageBitmap)]);
 world=results[0];font=new Uint8Array(results[1]);dem=new Float32Array(results[2]);block=new Uint8Array(results[3]);atlas=results[4];walker=atlas;walkerShadow=silhouetteAtlas(atlas);
 setupAvatar(texture=>{walker=texture?applyShirtTexture(atlas,texture):atlas;});
 archives=new Set(Object.entries(world.tiles).flatMap(([h,list])=>list.map(n=>h+"/"+n)));
 segments=[];for(const e of [...world.decks,...world.stairs]){
  if(e.faces){
   for(const [a,b,c] of e.faces){
    const bx=b[0]-a[0],by=b[1]-a[1],cx=c[0]-a[0],cy=c[1]-a[1];
    segments.push({face:true,a,bx,by,cx,cy,bz:b[2]-a[2],cz:c[2]-a[2],det:bx*cy-by*cx,raised:e.raised,
     left:Math.min(a[0],b[0],c[0])-1e-8,right:Math.max(a[0],b[0],c[0])+1e-8,
     low:Math.min(a[1],b[1],c[1])-1e-8,high:Math.max(a[1],b[1],c[1])+1e-8});
   }continue;
  }
  for(let i=1;i<e.path.length;i++){
  const a=e.path[i-1],b=e.path[i],dx=b[0]-a[0],dy=b[1]-a[1],len=dx*dx+dy*dy,half=e.width/2;
  if(len)segments.push({a,b,dx,dy,len,limit:half*Math.sqrt(len),count:world.stairs.includes(e)?e.count:0,raised:e.raised,left:Math.min(a[0],b[0])-half,right:Math.max(a[0],b[0])+half,low:Math.min(a[1],b[1])-half,high:Math.max(a[1],b[1])+half});
 }
 }
 const flows=loadClassFlows(),streetLamps=loadStreetLamps();
 life=await loadCampusLife();
 directory(roomMenu).catch(()=>{roomMenu.options[0].textContent='Room directory unavailable';});
 facultyWalkers=createFacultyWalkers(life);facultySprites=buildFacultySprites(FACULTY_PROFILES);facultySprites.shadows=silhouetteAtlas(facultySprites.atlas);
 const facultyPrompt=document.createElement('small');facultyPrompt.id='faculty-prompt';document.querySelector('aside').append(facultyPrompt);
 lamps=lampPosts(life,{mapped:await streetLamps,world,block,avoid:gatePoints(life)});
 crowd=createCrowd({world,block,life,flows:await flows});
 conditions.bind();
 updateTraffic();
 conditions.refresh().then(updateTraffic);
 conditions.refreshSatellite();
 setInterval(updateTraffic,1000);
 setInterval(()=>conditions.refresh(),30*60_000);
 setInterval(()=>conditions.refreshSatellite(),60_000);
 enterButton.onclick=enterWheeler;
 life.places.forEach((place,i)=>menu.add(new Option(place.Name,i)));jump(8);restore();
 guide=makeGuide(world,life.places,life.buildings,jump,i=>{pin=pin===i?-1:i;save()},()=>({position:[x,y],visits,pin,faculty:FACULTY_PROFILES.flatMap((p,i)=>facultyMet[p.id]?[{badge:i+1,name:p.name,at:facultyMet[p.id]}]:[])}));
 document.querySelectorAll('[data-panel]').forEach(b=>b.onclick=()=>panel(b.dataset.panel));
 document.querySelector('#faculty-pokedex-open').onclick=()=>showFacultyCollection();
 const facultyDialog=document.querySelector('#faculty-pokedex');
 facultyDialog.querySelector('[data-faculty-close]').onclick=()=>facultyDialog.close();
 facultyDialog.onclose=()=>keys.clear();
 document.querySelector('[data-talk-card]').onclick=e=>{e.currentTarget.blur();if(talk)showFacultyCollection(talk.walker.profile.id)};
 window.addEventListener('pagehide',save);canvas.onwheel=e=>{e.preventDefault();zoom(-Math.sign(e.deltaY))};
 menu.onchange=()=>{jump(+menu.value);menu.blur()};
 document.querySelector("#plus").onclick=()=>zoom(1);document.querySelector("#minus").onclick=()=>zoom(-1);
 onkeydown=e=>{if(e.target===menu||e.target===roomMenu||e.target.closest?.('#conditions')||e.ctrlKey||e.metaKey)return;const k=e.key.toLowerCase();
 if(classrooms.open){if(k==='escape')classroomFrame.contentWindow.focus();return}
 if(document.querySelector('#avatar-dialog').open||document.querySelector('#faculty-pokedex').open)return;
 if(k==='escape'&&talk){e.preventDefault();endTalk();return}
 if(k==='e'){
  e.preventDefault();
  if(!e.repeat){const nearby=nearestFaculty(x,y,performance.now()/1000,14);if(talk&&talk.walker.distanceTo(x,y,performance.now()/1000)<18)talkTo(talk.walker);else if(nearby)talkTo(nearby.walker);else if(atWheeler())enterWheeler()}
  return;
 }
 if(k==='f11'){e.preventDefault();if(document.fullscreenElement)document.exitFullscreen();else document.documentElement.requestFullscreen().catch(()=>{});return}
 if(['m','j','?','f1'].includes(k)){e.preventDefault();if(!e.repeat)panel(({m:'map',j:'journal'})[k]||'help');return}
 if(guide.mode){e.preventDefault();guide.key(k);return}
 if(!e.repeat){
  if(k==='c')listen();if(k==='v'){muted=!muted;if(muted)bells.pause();notify(muted?'Sound muted':'Sound on');save()}
  if(k==='t'){understory=!understory;held.clear();notify(understory?'Understory view':'Canopy view')}
  if(k==='h')document.body.classList.toggle('bare');
 }
 if(controls[k]){e.preventDefault();keys.add(controls[k]);}
 else if(!e.repeat){if(k==="+"||k==="=")zoom(1);if(k==="-")zoom(-1);if(k==="r"){heading=(heading+1)%3;held.clear();windReset();[cx,cy]=project();}}};
 onkeyup=e=>keys.delete(controls[e.key.toLowerCase()]);onblur=()=>keys.clear();requestAnimationFrame(render);
}
start().catch(e=>{status.textContent="Could not load campus. Reload to retry.";console.error(e)});
function drawBeds(beds,project,visible,scale){
 if(Math.abs(x+18)+Math.abs(y+150)>120)return;
 for(const [wx,wy] of beds)for(let side=0;side<4;side++){
  const ux=side%2?-.284:.959,uy=side%2?.959:.284,sign=side<2?1:-1;
  const nx=-uy*sign,ny=ux*sign,base=side%2?1.78:1.36,half=side%2?1.225:2;
  for(let slat=0;slat<4;slat++){
   const off=base+(slat<2?-.22:(slat-2.5)*.3),a=wx+nx*off,b=wy+ny*off;
   const z=elevation(wx,wy)+(slat===0?1.13:slat===1?.87:.64);
   if(!visible(project(a,b,z),0))continue;
   const p=project(a-ux*half,b-uy*half,z),q=project(a+ux*half,b+uy*half,z);
   ctx.strokeStyle=slat===1?'#4e5046':'#afac96';ctx.lineWidth=Math.max(1,(slat===1?1.3:2.5)*scale);
   ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);ctx.stroke();
  }
 }
}
function locationInfo(now,r,s,waiting){
 let best=Infinity,name='Campus Park',district=x< -170?'West campus':y>180?'North campus':'Central campus';
 for(const [i,p] of life.places.entries()){
  const d=siteDistance(p);
  if(d>=p.Range)continue;
  if(!(visits&(1<<i))){visits|=1<<i;notify('Field note discovered')}
  if(pin===i)pin=-1;
  if(d<best){best=d;name=p.Name;district=p.Kind}
 }
 if(best===Infinity && (frame%8===0||!locationInfo.cached)){
  let nearest=29;
  for(const b of life.buildings){
   if(!b.name||Math.hypot(x-b.center[0],y-b.center[1])>130)continue;
   for(const ring of b.rings)for(let j=1;j<ring.length;j++){
    const a=ring[j-1],dx=ring[j][0]-a[0],dy=ring[j][1]-a[1];
    const t=clamp(((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1),0,1);
    const d=Math.hypot(a[0]+dx*t-x,a[1]+dy*t-y);
    if(d<nearest){nearest=d;name=b.style==='tower'?'Campanile':b.name;district='Nearby building'}
   }
  }
  locationInfo.cached=[name,district];
 }else if(best===Infinity)[name,district]=locationInfo.cached;
 document.querySelector('#locationName').textContent=name;
 if(talk&&talk.walker.distanceTo(x,y,now/1000)>18)endTalk();
 const facultyNear=talk?null:nearestFaculty(x,y,now/1000,24);
 document.querySelector('#faculty-prompt').textContent=facultyNear?`${facultyNear.walker.profile.name} nearby · ${facultyNear.distance<14?'press E to talk':'walk closer to talk'}`:'';
 const listenButton=document.querySelector('#listen');listenButton.hidden=Math.hypot(x-190.53,y-6.67)>=85;listenButton.onclick=listen;
 status.textContent=waiting?(failed?'Retrying scenery…':'Streaming scenery…'):district.toUpperCase();
 if(now>noticeEnd)document.querySelector('#discover').textContent=visits===((1<<life.places.length)-1)?'Field journal complete':life.places.filter((_,i)=>visits&(1<<i)).length+' / '+life.places.length+' landmarks visited';
 const north=['↑','↗','→','↘','↓','↙','←','↖'];
 const arrow=(dx,dy)=>north[(Math.round(Math.atan2(dx*r+dy*s,-dx*s+dy*r)*4/Math.PI)+8)%8];
 const target=life.places[pin];
 document.querySelector('.compass').textContent=target?arrow(target.X-x,target.Y-y)+' '+target.Name+' · '+Math.round(Math.hypot(x-target.X,y-target.Y))+' m':arrow(0,1)+' N';
}
