import {asciiSurface} from './indoor-ascii.js';
import {drawFirstPerson} from './first-person.js';
import {contains} from './classroom-path.js';

const requestedScale=Number(new URLSearchParams(location.search).get('scale'));
const zoom=[.25,.4375,.625,.875,1.25,1.75].includes(requestedScale)?requestedScale:.4375;

const timber=['#d6ab75','#6f5037','#f3d9a0'], steel=['#73817d','#556461','#b8c1b9'];

const lerp=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);

export function interiorScene(canvas){
  const raster=document.createElement('canvas'), g=raster.getContext('2d'), ascii=asciiSurface(canvas), walker=new Image();walker.src='data/walker.png';
  let model, floorPieces, objects, seats, last, clock=0, lastPoint, facing=1;
  let overview=false,look=0,yaw=0,tilt=.59,magnification=1,pan=[0,0],unproject;
  let c=Math.cos(yaw),s=Math.sin(yaw);
  const depth=(x,y)=>s*x+c*y;
  // A repeating fine-grain screen keeps the campus print texture stable between frames.
  const grain=document.createElement('canvas');grain.width=64;grain.height=64;
  const dots=grain.getContext('2d');
  let seed=7;
  for(let y=0;y<64;y++){
    if(y%4===3){dots.fillStyle='rgba(42,49,40,.085)';dots.fillRect(0,y,64,1);}
    for(let x=0;x<64;x+=2){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      dots.fillStyle=seed%2?'rgba(255,248,222,.09)':'rgba(34,44,36,.055)';
      dots.fillRect(x+(seed>>>30)%2,y,1,1);
    }
  }
  const paper=g.createPattern(grain,'repeat');
  // Subpixel-sized glyphs retain the orbit palette beneath a fine ASCII weave.
  const fontTile=document.createElement('canvas');fontTile.width=32;fontTile.height=24;
  const glyphs=fontTile.getContext('2d');glyphs.font='4px monospace';
  glyphs.fillStyle='rgba(46,53,42,.18)';
  for(let y=0;y<24;y+=4)for(let x=0;x<32;x+=2)glyphs.fillText('.,:-~'[(x*3+y)%5],x,y+3);
  const weave=g.createPattern(fontTile,'repeat');
  let cachedOverview='';
  function build(plan){
    floorPieces=[];objects=[];seats=[];
    function box(x,y,z,w,d,h,colors){
      const a=[x-w/2,y-d/2,z], b=[x+w/2,y-d/2,z], e=[x+w/2,y+d/2,z], f=[x-w/2,y+d/2,z];
      const top=p=>[p[0],p[1],z+h], paint=[
        [[top(a),top(b),top(e),top(f)],colors[2]],
        [[b,e,top(e),top(b)],colors[1]],[[e,f,top(f),top(e)],colors[0]]
      ];
      objects.push({x,y,faces:[paint[1],paint[2],paint[0]],west:[[a,f,top(f),top(a)],colors[1]],north:[[a,b,top(b),top(a)],colors[0]]});
    }
    function wall(a,b,height,room){
      const x=(a[0]+b[0])/2,y=(a[1]+b[1])/2;
      objects.push({x,y,wall:true,height,a,b,room});
    }
    const openings=[...plan.doors.map(d=>lerp(d.hallPoint,d.roomPoint,.5)),...plan.passages.map(d=>lerp(d.a,d.b,.5))];
    for(const edges of [plan.liftDoors,plan.stairDoors]){
      for(const doors of Object.values(edges||{}))for(const door of doors)openings.push(lerp(door.p,door.inside,.5));
    }
    for(const door of plan.entrances||[])openings.push(lerp(door.p,door.outside,.5));
    if(plan.campusEntry){
      const [x,y]=plan.campusEntry.p;
      objects.push({x,y,sign:'Campus exit'});
    }
    function space(poly,number){
      floorPieces.push({poly,number});
      for(let i=0;i<poly.length;i++){
        const a=poly[i], b=poly[(i+1)%poly.length], length=Math.hypot(a[0]-b[0],a[1]-b[1]);
        const count=Math.ceil(length/.65);
        for(let j=0;j<count;j++){
          const mid=lerp(a,b,(j+.5)/count);
          if(openings.some(p=>Math.hypot(mid[0]-p[0],mid[1]-p[1])<.87))continue;
          wall(lerp(a,b,j/count),lerp(a,b,(j+1)/count),number?2.95:2.7,number);
        }
      }
      if(!number||!plan.source.startsWith('Wheeler')||!['20','106','150','212','300'].includes(number))return;
      const xs=poly.map(p=>p[0]),ys=poly.map(p=>p[1]);
      const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
      const seminar=number==='106', clusters=number==='212', lecture=number==='150'||number==='20'||number==='300';
      const pitch=lecture?1.15:clusters?3.4:2.4;
      for(let y=y0+2;y<y1-1;y+=lecture?1.45:2.9)for(let x=x0+1.6;x<x1-1;x+=pitch){
        if(Math.abs(x-(x0+x1)/2)<1 || (seminar&&x>x0+3&&x<x1-3&&y>y0+5))continue;
        if(![[x-1,y-1],[x+1,y-1],[x+1,y+1],[x-1,y+1]].every(p=>contains(poly,p)))continue;
        if(plan.doors.some(d=>d.room===number&&Math.hypot(x-d.roomPoint[0],y-d.roomPoint[1])<2))continue;
        if(!lecture){
          box(x,y,.02,.25,.45,.7,steel);box(x,y,.72,clusters?1.75:1.35,.82,.09,timber);
          seats.push([x,y,clusters?.92:.72,.46]);
        }
        const cy=y+(lecture?0:.76), chair=number==='300'?['#526d83','#384e60','#70889b']:['#455774','#29354b','#7a96a6'];
        box(x,cy,.05,.36,.35,.38,steel);box(x,cy,.43,.5,.48,.09,chair);box(x,cy+.21,.52,.5,.08,.39,chair);
        if(clusters)box(x,y-.7,.05,.5,.5,.5,chair);
        seats.push([x,cy,.28,.28]);
      }
      // Choose a rear wall for the teaching board, preserving the CAD wall direction.
      const edges=poly.map((a,i)=>[a,poly[(i+1)%poly.length]]).filter(([a,b])=>Math.hypot(a[0]-b[0],a[1]-b[1])>3);
      edges.sort(([a,b],[e,f])=>depth(...lerp(a,b,.5))-depth(...lerp(e,f,.5)));
      if(edges.length){const [a,b]=edges[0],m=lerp(a,b,.5);objects.push({x:m[0],y:m[1],board:true,a:lerp(a,b,.16),b:lerp(a,b,.84)});}
    }
    plan.halls.forEach(poly=>space(poly,null));
    for(const [n,r] of Object.entries(plan.rooms))space(r.outline,n);
    for(const [id,[x,y]] of Object.entries(plan.stairs||{})){
      for(let i=0;i<8;i++)box(x,y+i*.23-.8,0,1.45,.24,(8-i)*.16,['#9e9581','#817c6f','#d4ccb7']);
      objects.push({x,y,sign:'Stairs '+id});
    }
    for(const [id,[x,y]] of Object.entries(plan.lifts)){
      box(x,y,0,1.75,.33,2.35,steel);box(x,y+.19,.05,.045,.06,2.22,steel);
      objects.push({x,y,sign:'Elevator '+id});
    }
    const plaques=[];
    for(const d of plan.doors){const [x,y]=d.hallPoint;if(plaques.some(v=>v.sign===d.room && Math.hypot(v.x-x,v.y-y)<3))continue;const plaque={x,y,sign:d.room};plaques.push(plaque);objects.push(plaque);}
  }
  function draw(plan,state,route,progress=0){
    if(!canvas.clientWidth || !canvas.clientHeight)return;
    if(model!==plan){model=plan;cachedOverview='';build(plan);lastPoint=null;pan=[0,0];}
    last=[plan,state,route,progress]; const focus=state?.p || plan.outline[0];
    if(lastPoint){const dx=focus[0]-lastPoint[0],dy=focus[1]-lastPoint[1];
      clock+=Math.min(.6,Math.hypot(dx,dy));
      if(Math.hypot(dx,dy)>.001){const sx=c*dx-s*dy,sy=depth(dx,dy);facing=Math.abs(sx)>Math.abs(sy)?(sx<0?2:3):(sy<0?0:1);}
    } lastPoint=focus;
    const w=canvas.clientWidth,h=canvas.clientHeight,ratio=Math.min(2,devicePixelRatio||1);
    if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);raster.width=canvas.width;raster.height=canvas.height;}
    g.setTransform(ratio,0,0,ratio,0,0);
    if(!overview&&state){
      drawFirstPerson(g,w,h,[...focus,1.6+progress*.18],yaw,look,floorPieces,objects,route,weave);
      ascii.paint(raster,w,h,Math.max(1,zoom));
      cachedOverview='';return;
    }
    let center=focus, scale=25*zoom;
    const pitch=overview?tilt:.49;
    if(overview){
      const horizontal=plan.outline.map(([x,y])=>c*x-s*y),vertical=plan.outline.map(([x,y])=>depth(x,y));
      const left=Math.min(...horizontal),right=Math.max(...horizontal),near=Math.min(...vertical),far=Math.max(...vertical);
      const u=(left+right)/2,v=(near+far)/2;
      center=[u*c+v*s,u*-s+v*c];
      scale=Math.min(w*.85/(right-left||1),h*.8/((far-near)*pitch+3))*magnification;
    }
    const yCam=depth(...center);
    const ox=w*(overview?.5:.48)+(overview?pan[0]:0),oy=h*(overview?.52:.57)+(overview?pan[1]:0);
    unproject=(px,py)=>{
      const u=(px-ox)/scale,v=(py-oy)/(scale*pitch);
      return [center[0]+c*u+s*v,center[1]-s*u+c*v];
    };
    const project=([x,y,z=0])=>[ox+((x-center[0])*c-(y-center[1])*s)*scale,
      oy+(depth(x,y)-yCam)*scale*pitch-z*scale*Math.sqrt(1-pitch**2)];
    function path(points){g.beginPath();points.forEach((p,i)=>i?g.lineTo(...project(p)):g.moveTo(...project(p)));g.closePath();}
    function face(points,color){path(points);g.fillStyle=color;g.fill();}
    const labels=[];
    const viewKey=overview?[w,h,ratio,yaw,tilt,magnification,...pan].join(','):'';
    if(!overview||cachedOverview!==viewKey){
      const sky=g.createLinearGradient(0,0,0,h);sky.addColorStop(0,overview?'#bfc9af':'#101927');sky.addColorStop(1,overview?'#95a588':'#1d3040');g.fillStyle=sky;g.fillRect(0,0,w,h);
      if(overview){
        g.save();g.shadowColor='#71816b77';g.shadowBlur=12;g.shadowOffsetY=6;
        face(plan.outline,'#c3c5bc');g.restore();
      }else face(plan.outline,'#34414d');
      for(const {poly,number} of floorPieces){
        face(poly,overview?(number?'#d2aa8e':'#91b4a5'):(number?'#bf795a':'#54bdad'));if(overview)continue;g.save();g.clip();
        g.strokeStyle=number?'#88543f':'#337f7c';g.lineWidth=.65;g.beginPath();
        for(let i=-24;i<25;i++){const x=Math.floor(focus[0])+i,y=Math.floor(focus[1])+i;
          if(!number||x%5===0){g.moveTo(...project([x,focus[1]-30]));g.lineTo(...project([x,focus[1]+30]));}
          g.moveTo(...project([focus[0]-30,y]));g.lineTo(...project([focus[0]+30,y]));}
        g.stroke();g.restore();
      }
      if(overview){
        // Cast short shadows from actual wall runs onto the floor before drawing the walls.
        g.beginPath();
        for(const wall of objects){
          if(!wall.wall)continue;
          const {a,b,height}=wall,dx=height*.36,dy=height*.22;
          const shadow=[a,b,[b[0]+dx,b[1]+dy],[a[0]+dx,a[1]+dy]];
          shadow.forEach((v,i)=>i?g.lineTo(...project(v)):g.moveTo(...project(v)));g.closePath();
        }
        g.fillStyle='rgba(61,59,45,.17)';g.fill();
      }
      const items=objects.filter(o=>{const [x,y]=project([o.x,o.y]);return x>-110&&x<w+110&&y>-25&&y<h+160;});
      if(!state){g.fillStyle='#253d33';g.font='16px system-ui';g.textAlign='center';g.fillText('Floor overview',w*.5,h*.45);}
      if(state&&!overview)items.push({x:focus[0],y:focus[1],player:true});
      items.sort((a,b)=>depth(a.x,a.y)-depth(b.x,b.y)||Number(!!a.board)-Number(!!b.board));
      for(const o of items){
        const {x,y}=o;
        if(o.wall){
          const height=overview?o.height:depth(x,y)>yCam+.1?.27:o.height;
          const strip=(lo,hi,col)=>face([[...o.a,lo],[...o.b,lo],[...o.b,hi],[...o.a,hi]],col);
          if(overview){
            const dx=o.b[0]-o.a[0],dy=o.b[1]-o.a[1];
            const light=Math.abs(dx*.87+dy*.5)/(Math.hypot(dx,dy)||1);
            const tone=Math.round(155+47*light);
            strip(0,height,'rgb('+[tone+7,tone+3,tone-9].join(',')+')');
            strip(0,.22,'#928978');strip(height-.13,height,'#eee6d0');continue;
          }
          strip(0,height,height<1?'#536174':o.room?'#ffdbab':'#b5e4da');
          strip(0,Math.min(height,.19),'#32454d');
          if(height>1){strip(.84,.92,'#756456');strip(height-.09,height,'#eee4c7');}
        }else if(o.board&&depth(x,y)<yCam){
          const a=lerp(o.a,o.b,.025),b=lerp(o.a,o.b,.975);
          face([[...a,.91],[...b,.91],[...b,2.19],[...a,2.19]],'#815b3b');
          const insetA=lerp(a,b,.025),insetB=lerp(a,b,.975);
          face([[...insetA,1.01],[...insetB,1.01],[...insetB,2.09],[...insetA,2.09]],'#24483f');
          for(const [start,end,z] of [[.15,.39,1.75],[.16,.31,1.54],[.63,.84,1.54]]){
            const p=lerp(insetA,insetB,start),q=lerp(insetA,insetB,end);
            face([[...p,z],[...q,z],[...q,z+.025],[...p,z+.025]],'#d9ddc6');
          }
        }
        else if(o.faces){const [east,south,top]=o.faces;for(const [vertices,color] of [s<0?o.west:east,c<0?o.north:south,top])face(vertices,color);}
        else if(o.player){const [px,py]=project([x,y,progress]);g.fillStyle='#504b3966';g.beginPath();g.ellipse(px,py,.36*scale,.16*scale,0,0,7);g.fill();
        }else if(!overview&&o.sign&&Math.hypot(x-focus[0],y-focus[1])<8){labels.push([o.sign,...project([x,y,1.9])]);}
      }
      if(overview){g.fillStyle=paper;g.fillRect(0,0,w,h);}
      cachedOverview=viewKey;
    }
    const ink=ascii.out;
    if(overview){
      ink.setTransform(ratio,0,0,ratio,0,0);ink.drawImage(raster,0,0,w,h);
      for(const [number,room] of Object.entries(plan.rooms))labels.push([number,...project(room.point)]);
    }else ascii.paint(raster,w,h,zoom);
    if(route.length>1){
      ink.beginPath();
      route.forEach((p,i)=>i?ink.lineTo(...project(p)):ink.moveTo(...project(p)));
      ink.lineJoin='round';ink.lineWidth=4;ink.strokeStyle='#172831';ink.stroke();
      ink.lineWidth=2;ink.strokeStyle='#ffe29a';
      ink.setLineDash([6,3]);ink.stroke();ink.setLineDash([]);
    }
    for(const [sign,px,py] of labels){
      ink.font='11px monospace';const width=ink.measureText(sign).width+10;
      ink.fillStyle='#192c26';ink.fillRect(px-width/2,py-13,width,18);
      ink.fillStyle='#ffedc3';ink.textAlign='center';ink.fillText(sign,px,py);
    }
    if(state){
      const [px,py]=project([...focus,progress]);
      const spriteScale=overview?Math.max(.14,scale/32):zoom;
      if(overview){ink.beginPath();ink.arc(px,py,Math.max(4,scale*.48),0,Math.PI*2);ink.fillStyle="#ffda71";ink.fill();ink.strokeStyle="#343b34";ink.lineWidth=1;ink.stroke();}
      if(walker.complete&&walker.naturalWidth)ink.drawImage(walker,(2+Math.round(Math.sin(clock*5)*2))*58,facing*116,58,116,px-24*spriteScale,py-75.53*spriteScale,48*spriteScale,83*spriteScale);
    }
  }
  new ResizeObserver(()=>{if(last)draw(...last);}).observe(canvas);
  walker.onload=()=>{if(last)draw(...last);};
  const repaint=()=>{if(last)draw(...last);};
  let cameraFrame=0,targetZoom=1;
  function animateCamera(){
    cameraFrame=0;
    magnification+=(targetZoom-magnification)*.32;
    if(Math.abs(targetZoom-magnification)<.003)magnification=targetZoom;
    repaint();
    if(magnification!==targetZoom)scheduleCamera();
  }
  function scheduleCamera(){if(!cameraFrame)cameraFrame=requestAnimationFrame(animateCamera);}
  function rotate(angle){yaw=angle;c=Math.cos(yaw);s=Math.sin(yaw);}
  function reset(){rotate(overview?.62:0);look=0;tilt=.59;targetZoom=magnification=1;pan=[0,0];repaint();}
  function zoomBy(factor){targetZoom=Math.max(.5,Math.min(5,targetZoom*factor));scheduleCamera();}
  let drag=null;
  canvas.onpointerdown=e=>{
    if(drag)return;
    canvas.focus();canvas.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,pan:e.shiftKey||e.button===2,moved:false};
  };
  canvas.oncontextmenu=e=>{if(overview)e.preventDefault();};
  canvas.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!drag.moved&&Math.hypot(dx,dy)<4)return;
    drag.moved=true;drag.x=e.clientX;drag.y=e.clientY;
    if(!overview){rotate(yaw-dx*.005);look=Math.max(-.45,Math.min(.45,look+dy*.003));}
    else if(drag.pan){pan[0]+=dx;pan[1]+=dy;}
    else{rotate(yaw+dx*.009);tilt=Math.min(.94,Math.max(.24,tilt+dy*.004));}
    scheduleCamera();
  };
  canvas.onpointerup=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(overview&&!drag.moved&&!drag.pan&&e.button===0&&unproject){
      const rect=canvas.getBoundingClientRect();
      canvas.dispatchEvent(new CustomEvent('placewalker',{detail:unproject(e.clientX-rect.left,e.clientY-rect.top)}));
    }
    drag=null;
  };
  canvas.onlostpointercapture=()=>{drag=null;};
  canvas.onwheel=e=>{if(overview){e.preventDefault();zoomBy(Math.exp(-Math.sign(e.deltaY)*.13));}};
  return {draw,reset,zoomBy,turn(angle){if(!overview){rotate(yaw+angle);repaint();}},
    faceRoute(p,steps,dt){
      if(overview)return;
      const q=steps.find(q=>Math.hypot(q[0]-p[0],q[1]-p[1])>.85)||steps.at(-1);
      if(!q||Math.hypot(q[0]-p[0],q[1]-p[1])<.05)return;
      const angle=Math.atan2(p[0]-q[0],p[1]-q[1])-yaw;
      rotate(yaw+Math.atan2(Math.sin(angle),Math.cos(angle))*(1-Math.exp(-9*dt)));
    },setOverview(value){overview=value;reset();},blocked:p=>seats?.some(([x,y,w,h])=>Math.abs(x-p[0])<w&&Math.abs(y-p[1])<h),
    direction:(dx,dy)=>[dx*c+dy*s,-dx*s+dy*c]};
}
