import {asciiSurface} from './indoor-ascii.js';
import {contains} from './classroom-path.js';

const yaw=.28, c=Math.cos(yaw), s=Math.sin(yaw);
const timber=['#bc936e','#886348','#d2b491'], steel=['#73817d','#556461','#b8c1b9'];
const depth=(x,y)=>s*x+c*y;
const lerp=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);

export function interiorScene(canvas){
  const raster=document.createElement('canvas'), g=raster.getContext('2d'), ascii=asciiSurface(canvas), walker=new Image();walker.src='data/walker.png';
  let model, floorPieces, objects, seats, last, clock=0, lastPoint, facing=1;
  function build(plan){
    floorPieces=[];objects=[];seats=[];
    function box(x,y,z,w,d,h,colors){
      const a=[x-w/2,y-d/2,z], b=[x+w/2,y-d/2,z], e=[x+w/2,y+d/2,z], f=[x-w/2,y+d/2,z];
      const top=p=>[p[0],p[1],z+h], paint=[
        [[top(a),top(b),top(e),top(f)],colors[2]],
        [[b,e,top(e),top(b)],colors[1]],[[e,f,top(f),top(e)],colors[0]]
      ];
      objects.push({x,y,faces:[paint[1],paint[2],paint[0]]});
    }
    function wall(a,b,height,room){
      const x=(a[0]+b[0])/2,y=(a[1]+b[1])/2;
      objects.push({x,y,wall:true,height,a,b,room});
    }
    const openings=[...plan.doors.map(d=>lerp(d.hallPoint,d.roomPoint,.5)),...plan.passages.map(d=>lerp(d.a,d.b,.5))];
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
      if(!number)return;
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
        const cy=y+(lecture?0:.76), chair=number==='300'?['#526d83','#384e60','#70889b']:['#746653','#53483d','#a99475'];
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
  function draw(plan,state,route,progress=0,hint=false){
    if(model!==plan){model=plan;build(plan);lastPoint=null;}
    last=[plan,state,route,progress,hint]; const focus=state?.p || plan.outline[0];
    if(lastPoint){const dx=focus[0]-lastPoint[0],dy=focus[1]-lastPoint[1];
      clock+=Math.min(.6,Math.hypot(dx,dy));
      if(Math.hypot(dx,dy)>.001){const sx=c*dx-s*dy,sy=depth(dx,dy);facing=Math.abs(sx)>Math.abs(sy)?(sx<0?2:3):(sy<0?0:1);}
    } lastPoint=focus;
    const w=canvas.clientWidth,h=canvas.clientHeight,ratio=Math.min(2,devicePixelRatio||1);
    if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);raster.width=canvas.width;raster.height=canvas.height;}
    g.setTransform(ratio,0,0,ratio,0,0);
    const scale=Math.max(18,Math.min(w/19,h/12,60)), yCam=depth(...focus);
    const project=([x,y,z=0])=>[w*.48+((x-focus[0])*c-(y-focus[1])*s)*scale,
      h*.57+(depth(x,y)-yCam)*scale*.65-z*scale*.76];
    function path(points){g.beginPath();points.forEach((p,i)=>i?g.lineTo(...project(p)):g.moveTo(...project(p)));g.closePath();}
    function face(points,color){path(points);g.fillStyle=color;g.fill();}
    const sky=g.createLinearGradient(0,0,0,h);sky.addColorStop(0,'#81988c');sky.addColorStop(1,'#c9c6ad');g.fillStyle=sky;g.fillRect(0,0,w,h);
    face(plan.outline,'#a7a998');
    for(const {poly,number} of floorPieces){
      face(poly,number?'#c6b89d':'#d1c9b7');g.save();g.clip();
      g.strokeStyle=number?'#ad9f89':'#b1aa9c';g.lineWidth=.65;g.beginPath();
      for(let i=-24;i<25;i++){const x=Math.floor(focus[0])+i,y=Math.floor(focus[1])+i;
        g.moveTo(...project([x,focus[1]-30]));g.lineTo(...project([x,focus[1]+30]));
        g.moveTo(...project([focus[0]-30,y]));g.lineTo(...project([focus[0]+30,y]));}
      g.stroke();g.restore();
    }
    const labels=[];
    const items=objects.filter(o=>{const [x,y]=project([o.x,o.y]);return x>-110&&x<w+110&&y>-25&&y<h+160;});
    if(!state){g.fillStyle='#253d33';g.font='16px system-ui';g.textAlign='center';g.fillText('Floor overview',w*.5,h*.45);}
    if(state)items.push({x:focus[0],y:focus[1],player:true});
    items.sort((a,b)=>depth(a.x,a.y)-depth(b.x,b.y)||Number(!!a.board)-Number(!!b.board));
    for(const o of items){
      const {x,y}=o;
      if(o.wall){
        const height=depth(x,y)>yCam+.1?.27:o.height;
        const strip=(lo,hi,col)=>face([[...o.a,lo],[...o.b,lo],[...o.b,hi],[...o.a,hi]],col);
        strip(0,height,height<1?'#8c8575':o.room?'#e2d7bb':'#e8e0cc');
        strip(0,Math.min(height,.19),'#82745c');
        if(height>1){strip(.84,.92,'#ad9473');strip(height-.09,height,'#c1b699');}
      }else if(o.board&&depth(x,y)<yCam){face([[...o.a,.95],[...o.b,.95],[...o.b,2.15],[...o.a,2.15]],'#42554a');}
      else if(o.faces){for(const [vertices,color] of o.faces)face(vertices,color);}
      else if(o.player){const [px,py]=project([x,y,progress]);g.fillStyle='#504b3966';g.beginPath();g.ellipse(px,py,.36*scale,.16*scale,0,0,7);g.fill();
        if(walker.complete&&walker.naturalWidth)g.drawImage(walker,(2+Math.round(Math.sin(clock*5)*2))*58,facing*116,58,116,px-.52*scale,py-1.74*scale,1.04*scale,1.88*scale);
        else{g.fillStyle='#f3b951';g.fillRect(px-5,py-20,10,20);}
      }else if(o.sign){labels.push([o.sign,...project([x,y,1.9])]);}
    }
    ascii.paint(raster,w,h);
    const ink=ascii.out;
    if(route.length>1){
      ink.beginPath();
      route.forEach((p,i)=>i?ink.lineTo(...project(p)):ink.moveTo(...project(p)));
      ink.lineWidth=3;ink.strokeStyle=hint?'#bce5f3':'#ffe29a';
      ink.setLineDash(hint?[2,6]:[8,4]);ink.stroke();ink.setLineDash([]);
    }
    for(const [sign,px,py] of labels){
      ink.font='bold 12px monospace';const width=ink.measureText(sign).width+10;
      ink.fillStyle='#192c26';ink.fillRect(px-width/2,py-13,width,18);
      ink.fillStyle='#ffedc3';ink.textAlign='center';ink.fillText(sign,px,py);
    }
    if(state){
      const [px,py]=project([...focus,progress]);
      ink.font='bold 15px monospace';ink.textAlign='center';ink.fillStyle='#ffe2a1';ink.fillText('@',px,py-2);
    }
  }
  new ResizeObserver(()=>{if(last)draw(...last);}).observe(canvas);
  walker.onload=()=>{if(last)draw(...last);};
  return {draw,blocked:p=>seats?.some(([x,y,w,h])=>Math.abs(x-p[0])<w&&Math.abs(y-p[1])<h),
    direction:(dx,dy)=>[dx*c+dy*s,-dx*s+dy*c]};
}
