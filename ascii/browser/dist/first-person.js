// Project the same floor polygons, doorway gaps and furniture used by the orbit camera.
const lerp=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);

export function drawFirstPerson(g,w,h,eye,yaw,look,floors,objects,route,grain){
  const c=Math.cos(yaw),s=Math.sin(yaw),lens=Math.min(w*.79,h*1.08), horizon=h*(.46+look);
  const near=.07;
  function camera([x,y,z=0]){
    x-=eye[0];y-=eye[1];
    return [x*c-y*s,z-eye[2],-x*s-y*c];
  }
  function screen([x,y,d]){return [w/2+lens*x/d,horizon-lens*y/d];}
  function polygon(vertices,color){
    let a=camera(vertices.at(-1)),count=0;
    g.beginPath();
    function vertex(v){const [x,y]=screen(v);if(count++)g.lineTo(x,y);else g.moveTo(x,y);}
    for(const world of vertices){
      const b=camera(world);
      if((a[2]>=near)!==(b[2]>=near)){
        const t=(near-a[2])/(b[2]-a[2]);
        vertex([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),near]);
      }
      if(b[2]>=near)vertex(b);
      a=b;
    }
    if(count>=3){g.closePath();g.fillStyle=color;g.fill();}
  }
  const ceiling=g.createLinearGradient(0,0,0,h);
  ceiling.addColorStop(0,'#b9b3a5');ceiling.addColorStop(.5,'#e6e2d6');ceiling.addColorStop(1,'#b9beb0');
  g.fillStyle=ceiling;g.fillRect(0,0,w,h);
  for(const {poly,number} of floors)polygon(poly,number?'#d2aa8e':'#91b4a5');
  // Lay a continuous ribbon on the floor before drawing anything that can occlude it.
  for(let i=1;i<route.length;i++){
    const a=route[i-1],b=route[i],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
    if(len<.001)continue;
    const x=-dy*.085/len,y=dx*.085/len;
    polygon([[a[0]+x,a[1]+y,.02],[b[0]+x,b[1]+y,.02],[b[0]-x,b[1]-y,.02],[a[0]-x,a[1]-y,.02]],'#ffdf80');
  }
  const visible=[];
  for(const o of objects){
    const [x,,d]=camera([o.x,o.y]);
    const margin=o.board?12:2;
    if(d< -margin||d>75||Math.abs(x)>Math.max(0,d)*w/(2*lens)+margin)continue;
    visible.push({o,d});
  }
  visible.sort((a,b)=>b.d-a.d);
  for(const {o,d} of visible){
    if(o.wall||o.board){
      const strip=(lo,hi,color)=>polygon([[...o.a,lo],[...o.b,lo],[...o.b,hi],[...o.a,hi]],color);
      if(o.board){
        const a=lerp(o.a,o.b,.025),b=lerp(o.a,o.b,.975);
        const frame=(lo,hi,color)=>polygon([[...a,lo],[...b,lo],[...b,hi],[...a,hi]],color);
        frame(.91,2.19,'#815b3b');frame(1.01,2.09,'#24483f');
        for(const [start,end,z] of [[.15,.39,1.75],[.16,.31,1.54],[.63,.84,1.54]]){
          const p=lerp(a,b,start),q=lerp(a,b,end);
          polygon([[...p,z],[...q,z],[...q,z+.025],[...p,z+.025]],'rgba(231,230,203,.72)');
        }
        continue;
      }
      const dx=o.b[0]-o.a[0],dy=o.b[1]-o.a[1];
      const light=Math.abs(dx*.87+dy*.5)/(Math.hypot(dx,dy)||1);
      const tone=Math.round(155+47*light+Math.min(8,d*.2));
      strip(0,o.height,'rgb('+[tone+7,tone+3,tone-9].join(',')+')');
      strip(0,.14,'#948c7e');strip(o.height-.09,o.height,'#eae4d4');
    }else if(o.faces){
      const [east,south,top]=o.faces;
      for(const [face,color] of [eye[0]<o.x?o.west:east,eye[1]<o.y?o.north:south,top])polygon(face,color);
    }else if(o.sign&&d>.35&&d<18){
      const [x,y]=screen(camera([o.x,o.y,2.04]));
      const size=Math.max(9,Math.min(23,lens*.2/d));g.font=size+'px monospace';g.textAlign='center';
      const width=g.measureText(o.sign).width+8;g.fillStyle='#30423a';g.fillRect(x-width/2,y-size,width,size+4);
      g.fillStyle='#fff2d8';g.fillText(o.sign,x,y);
    }
  }
  g.fillStyle=grain;g.fillRect(0,0,w,h);
}
