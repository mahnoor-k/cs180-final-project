export function silhouetteAtlas(atlas){
  const sheet=document.createElement('canvas');sheet.width=atlas.width;sheet.height=atlas.height;
  const ink=sheet.getContext('2d');ink.drawImage(atlas,0,0);
  ink.globalCompositeOperation='source-in';ink.fillStyle='rgba(17,26,33,.43)';
  ink.fillRect(0,0,sheet.width,sheet.height);
  return sheet;
}

export function castWalkingShadow(g,atlas,src,x,y,w,h,base,r,s){
  g.save();g.translate(x,y);
  g.transform(.55*r-.83*s,(.55*s+.83*r)*.49,-(.83*r+.55*s)*.72,-(.83*s-.55*r)*.72*.49,0,0);
  g.drawImage(atlas,...src,-w/2,-base,w,h);
  g.restore();
}

﻿export async function loadCampusLife(){
  const [data,sprites,atlas]=await Promise.all([
    fetch('data/life.json').then(r=>r.json()), fetch('data/actors.json').then(r=>r.json()),
    fetch('data/actors.png').then(r=>r.blob()).then(createImageBitmap)
  ]);
  for (const route of data.routes) {
    if (route.Kind === 0) route.CrowdRank = crowdRank(route);
  }
  const ripples=[];
  for(const path of data.creeks)for(let i=1;i<path.length;i++){
    const a=path[i-1],b=path[i],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
    for(let t=0;t<len;t+=2.8)ripples.push([a[0]+dx*t/len,a[1]+dy*t/len,dx/len,dy/len]);
  }
  return {...data,atlas,shadows:silhouetteAtlas(atlas),sprites,ripples};
}

function crowdRank(route) {
  let hash = 2166136261;
  const point = route.Path[0];
  for (const value of [point[0], point[1], route.Phase, route.Length]) {
    hash = Math.imul(hash ^ Math.round(value * 100), 16777619);
  }
  return (hash >>> 0) / 4294967296;
}

// Campus lamp post, pixel art: 9 x 40 cells of 3 px, baseline at the bottom row.
const LAMP_ROWS=['....o....','...ooo...','..ommmo..','.ommmmmo.','..ogGgo..','..oGWGo..','..oGWGo..','..ogGgo..','...omo...',
 ...Array(28).fill('....mh...'),'...mmmh..','..ommmmo.','.ooooooo.'];
export const LAMP_HEAD=101; // px above the base at zoom 1, centre of the lantern
const lampSprites={};
function lampSprite(lit){
  const key=lit?1:0;if(lampSprites[key])return lampSprites[key];
  const c=document.createElement('canvas');c.width=27;c.height=LAMP_ROWS.length*3;const g=c.getContext('2d');
  const colors={o:'#1b2420',m:'#2e3b35',h:'#5b6b62',g:lit?'#ffd98a':'#b9b49e',G:lit?'#ffeab8':'#cfcab4',W:lit?'#fffdf0':'#e2ddc8'};
  LAMP_ROWS.forEach((row,j)=>[...row].forEach((ch,i)=>{if(colors[ch]){g.fillStyle=colors[ch];g.fillRect(i*3,j*3,3,3)}}));
  return lampSprites[key]=c;
}
function drawBadge(g,x,y,zoom,label){
  const radius=Math.max(5,8*zoom);
  g.fillStyle='#f4d17f';g.strokeStyle='#332a1e';g.lineWidth=Math.max(1,zoom*1.5);
  g.beginPath();g.arc(x,y,radius,0,Math.PI*2);g.fill();g.stroke();
  g.fillStyle='#332a1e';g.font=`bold ${Math.max(8,10*zoom)}px monospace`;g.textAlign='center';g.textBaseline='middle';g.fillText(String(label),x,y);
  g.textAlign='start';g.textBaseline='alphabetic';
}
export function drawLife(life,g,{x,y,time,zoom,r,s,project,floor,elevation,visible,trees,clear,peopleFraction=1,walkers=[],faculty=[],facultySprites=null,lamps=[],lit=0,wind={speed:0,dir:270}}){
  const figures=[];
  function figure(key,wx,wy,z,width,height,baseline){
    const p=project(wx,wy,z);
    if(!visible(p,1.4))return;
    figures.push([p,life.sprites[key],width,height,baseline,key.startsWith('p/')]);
  }
  for(const route of life.routes){
    if(route.Kind===0&&route.CrowdRank>=peopleFraction)continue;
    if(x<route.MinX-145||x>route.MaxX+145||y<route.MinY-145||y>route.MaxY+145)continue;
    const {Length:L,Kind:k,Color:color}=route;
    let phase=(time*route.Speed+route.Phase)%(2*L+(k===3?10:0));
    if(k===3)phase=Math.min(L,phase)+Math.max(0,Math.min(L,phase-L-5));
    const sign=phase>L?-1:1;let d=sign<0?2*L-phase:phase;
    if(k===0){const end=Math.min(d,L-d);if(end<1.2){const f=end/1.2,eased=end*f*(2-f);d=d<L/2?eased:L-eased}}
    let lo=1,hi=route.Distance.length-1;
    while(lo<hi){const m=(lo+hi)>>1;if(route.Distance[m]<d)lo=m+1;else hi=m}
    const a=route.Path[lo-1],b=route.Path[lo],len=route.Distance[lo]-route.Distance[lo-1]||1;
    const dx=(b[0]-a[0])/len,dy=(b[1]-a[1])/len;
    const lane=k===1?1.7:k===2?.85:0;
    const wx=a[0]+dx*(d-route.Distance[lo-1])+lane*dy*sign;
    const wy=a[1]+dy*(d-route.Distance[lo-1])-lane*dx*sign;
    if(Math.abs(wx-x)+Math.abs(wy-y)>190)continue;
    const z=floor(wx,wy),vx=(dx*r+dy*s)*sign,vy=(dx*s-dy*r)*sign;
    if(k===0){
      const face=Math.abs(vx)>.72?(vx<0?2:3):(vy>0?1:0);
      figure('p/'+color+'/'+face+'/'+Math.round(Math.sin(d*3.8+color)*2),wx,wy,z,42,71,63);
    }else if(k===3)figure('q/'+Number(vx<0)+'/'+Number(Math.sin(d*8)>0),wx,wy,z,36,22,18);
    else figure('v/'+k+'/'+(Math.round(Math.atan2(vy,vx)*8/Math.PI+16)%16)+'/'+color,wx,wy,z,136,112,69);
  }
  // Directional trips from the crowd model: [x, y, dirX, dirY, color, distance].
  for(const [wx,wy,dx,dy,color,d] of walkers){
    const vx=dx*r+dy*s,vy=dx*s-dy*r,face=Math.abs(vx)>.72?(vx<0?2:3):(vy>0?1:0);
    figure('p/'+color+'/'+face+'/'+Math.round(Math.sin(d*3.8+color)*2),wx,wy,floor(wx,wy),42,71,63);
  }
  // Faculty avatars use the crowd's sprite size so they share one scale; the badge marks them.
  for(const [wx,wy,dx,dy,d,badge,standing] of faculty){
    const vx=dx*r+dy*s,vy=dx*s-dy*r,face=Math.abs(vx)>.72?(vx<0?2:3):(vy>0?1:0),count=figures.length,step=standing?0:Math.round(Math.sin(d*3.8+7)*2);
    if(facultySprites){
      const p=project(wx,wy,floor(wx,wy));
      if(visible(p,1.4))figures.push([p,facultySprites.frame(badge-1,face,step),42,71,63,true,null,badge,facultySprites]);
      continue;
    }
    figure('p/7/'+face+'/'+step,wx,wy,floor(wx,wy),42,71,63);
    if(figures.length>count)figures[count][7]=badge;
  }
  const lampImage=lampSprite(lit>.3);
  for(const [wx,wy] of lamps){
    if(Math.abs(wx-x)+Math.abs(wy-y)>150)continue;
    const p=project(wx,wy,floor(wx,wy));
    if(visible(p,1.4))figures.push([p,null,27,120,119,false,lampImage]);
  }
  life.seats.forEach(([wx,wy],i)=>{
    if(Math.hypot(wx-x,wy-y)>145)return;
    const gesture=(time+i*2.73)%(6.5+i%4),pose=gesture<1.1?2:gesture<1.5||gesture>6.2+i%4?1:0;
    figure('s/'+(1+i%7)+'/'+i%3+'/'+pose,wx,wy,elevation(wx,wy),36,36,32);
  });
  figures.sort((a,b)=>a[0].depth-b[0].depth);
  for(const [p,src,w,h,base,walking,image,badge,own] of figures){
    if(image){g.fillStyle='#26332d70';g.fillRect(p.x-6*zoom,p.y,13*zoom,2*zoom);g.drawImage(image,p.x-13.5*zoom,p.y-base*zoom,w*zoom,h*zoom);continue}
    if(!src)continue;
    if(walking)castWalkingShadow(g,own?.shadows??life.shadows,src,p.x,p.y,w*zoom,h*zoom,base*zoom,r,s);
    else {g.fillStyle='#26332d70';g.fillRect(p.x-w*zoom*.17,p.y,w*zoom*.4,2*zoom)}
    g.drawImage(own?.atlas??life.atlas,...src,p.x-w*zoom/2,p.y-base*zoom,w*zoom,h*zoom);
    if(badge)drawBadge(g,p.x,p.y-(base+10)*zoom,zoom,badge);
  }
  function mark(wx,wy,z,ch,color,size){
    const p=project(wx,wy,z);if(!visible(p,0))return;
    g.fillStyle=color;g.font='bold '+Math.max(3,size*zoom)+'px monospace';g.fillText(ch,p.x,p.y);
  }
  // Each flock feeds near one clearing. An approaching walker flushes it toward clear ground.
  for(const [site,ax,ay] of [[0,55,-274],[1,32,115],[2,47,-211]]){
    if(Math.hypot(x-ax,y-ay)>85)continue;
    const flock=life.flocks??=new Map();
    for(let i=0;i<5;i++){
      const key=site*5+i,angle=i*2.4,homeX=ax+Math.cos(angle)*3,homeY=ay+Math.sin(angle)*2.6;
      if(!flock.has(key))flock.set(key,{x:homeX,y:homeY,start:-100,land:-100});
      const b=flock.get(key);let age=time-b.start;
      if(age>1.8 && time-b.land>1.2 && Math.hypot(x-b.x,y-b.y)<4.5-i*.21){
        const flee=Math.atan2(b.y-y,b.x-x)+Math.sin(i)*.35;
        for(const turn of [0,.7,-.7,1.4,-1.4,3.14]){
          const tx=b.x+Math.cos(flee+turn)*(5+i*.45),ty=b.y+Math.sin(flee+turn)*(5+i*.45);
          if(Math.hypot(tx-ax,ty-ay)>14||!clear(tx,ty))continue;
          b.fromX=b.x;b.fromY=b.y;b.x=tx;b.y=ty;b.start=time;b.land=time+1.8;age=0;break;
        }
      }
      const flying=age<1.8,t=Math.min(1,age/1.8),ease=t*t*(3-2*t);
      const wx=flying?b.fromX+(b.x-b.fromX)*ease:b.x,wy=flying?b.fromY+(b.y-b.fromY)*ease:b.y;
      const beat=(time*.62+i*.37)%1;
      const lift=flying?Math.sin(t*Math.PI)*(1.4+i*.14):beat<.18?.18*Math.sin(beat/.18*Math.PI):0;
      const z=floor(wx,wy)+.09;
      mark(wx,wy,z,'.','#43453a99',9);
      const peck=Math.sin(time*2.3+i*3.7)>.72;
      mark(wx,wy,z+lift+.16,'o','#d2c8ac',14);
      mark(wx,wy,z+lift+.1,flying?(Math.sin(age*18+i)>0?'\\v/':'/v\\'):(peck?'o,':"o'"),'#384245',14);
    }
  }
  for(let i=0;i<life.ripples.length;i++){
    const [wx,wy,dx,dy]=life.ripples[i];if(Math.abs(wx-x)+Math.abs(wy-y)>105)continue;
    const t=(time*.48+i*.618)%1;if(t>.08&&t<.94)mark(wx+dx*t*2.8,wy+dy*t*2.8,elevation(wx,wy)+.09,'~-','#a7d2ceaa',10);
  }
  if(Math.hypot(x-45.185,y+269.994)<135)for(let jet=0;jet<3;jet++)for(let k=0;k<7;k++){
    const wx=45.185+Math.cos(jet*2.094)*1.25,wy=-269.994+Math.sin(jet*2.094)*1.25,t=(time*1.15+k/7+jet*.28)%1;
    mark(wx+.28*t,wy,elevation(wx,wy)+.35+7.2*t*(1-t),t<.55?'|':"'",'#c1e3df',8);
  }
  // Rings expand across the water where each arc lands, then disappear before the rim.
  if(Math.hypot(x-45.185,y+269.994)<85)for(let jet=0;jet<3;jet++){
    const cx=45.465+Math.cos(jet*2.094)*1.25,cy=-269.994+Math.sin(jet*2.094)*1.25;
    const phase=(time*.8+jet*.37)%1,radius=.13+.98*phase,z=elevation(cx,cy)+.39;
    for(let j=0;j<12;j++){
      const angle=j*Math.PI/6;
      mark(cx+radius*Math.cos(angle),cy+radius*Math.sin(angle),z,j%3?'~':'.',
           'rgba(198,228,217,'+(.78*(1-phase))+')',8);
    }
  }
  for(const [id,tree] of (trees||[]).entries()){
    if(Math.abs(tree[0]-x)+Math.abs(tree[1]-y)>100)continue;
    const period=7+id%5,fall=3.5+(id%4)*.3;
    const direction=wind.dir*Math.PI/180,drift=wind.speed/24;
    const windX=-Math.sin(direction),windY=-Math.cos(direction);
    for(let leaf=0;leaf<3;leaf++){
      const age=(time+id*2.39+leaf*.46)%period;
      if(age>fall+1.2)continue;
      const t=Math.min(1,age/fall),angle=id+leaf*2.1+age*2.65,turn=Math.sin(angle);
      const wx=tree[0]+2*Math.cos(id)+1.45*age+.67*turn+windX*drift*age;
      const wy=tree[1]+2*Math.sin(id)+.58*age+.48*Math.cos(angle)+windY*drift*age;
      const wz=elevation(wx,wy)+.12+Math.min(9,tree[2]*.62)*(1-t*t);
      const alpha=.785*Math.min(1,age*4)*Math.min(1,(fall+1.2-age)*2);
      const color=turn>.1?'228,203,130':'132,123,65';
      mark(wx,wy,wz,age>fall?'-':turn>.38?'/':turn<-.38?'\\':"'","rgba("+color+","+alpha+")",11);
    }
  }
  for(let j=Math.floor(y/42)-3;j<=Math.floor(y/42)+3;j++)for(let i=Math.floor(x/42)-3;i<=Math.floor(x/42)+3;i++){
    const seed=(i*65719^j*93199)&65535,bird=seed%8===0,t=time*(bird?.19:.43)+seed;
    const wx=i*42+21+Math.sin(t)*(bird?24:8),wy=j*42+19+Math.cos(t*.83)*(bird?18:3);
    const glyph=bird?(Math.sin(t*2.8)>.18?'-v-':Math.sin(time*8+seed)>.32?'\\v/':'/v\\'):(seed%3===0?"'":'/');
    mark(wx,wy,elevation(wx,wy)+(bird?14+Math.sin(t*.55)*4:3.2+Math.sin(t)*1.6),glyph,bird?'#404c50':seed%3===0?'ivory':'#a98844',bird?12:7);
  }
  return figures.length;
}
