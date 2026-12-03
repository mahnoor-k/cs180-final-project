export function contains(poly,[x,y]){
  let inside=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const [a,b]=poly[i],[c,d]=poly[j];
    if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a) inside=!inside;
  }
  return inside;
}

// Search only within one CAD circulation polygon. Cross into a classroom
// only at a door swing matched to that room and that circulation space.
export function corridorPath(poly,start,ends,blocked=()=>false){
  if(!ends.length)return null;
  const step=.4, cell=p=>p.map(n=>Math.round(n/step)), key=p=>p.join(',');
  const coords=p=>p.map(n=>n*step);
  const within=(p,q)=>[.25,.5,.75,1].every(t=>{const point=p.map((v,i)=>v+(q[i]-v)*t);return contains(poly,point)&&!blocked(point);});
  const origin=cell(start), queue=[], parent=new Map();
  // A landing can sit near a wall. Seed the search from every visible nearby
  // grid point, including when rounding the landing puts it outside the hall.
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
    const n=[origin[0]+dx,origin[1]+dy];
    if(within(start,coords(n))){queue.push(n);parent.set(key(n),null);}
  }
  for(let i=0;i<queue.length;i++){
    const p=queue[i], a=coords(p);
    const end=ends.find(e=>Math.hypot(a[0]-e[0],a[1]-e[1])<=.65&&within(a,e));
    if(end){
      const path=[end];let cur=p;
      while(cur){path.push(coords(cur));cur=parent.get(key(cur));}
      return [start,...path.reverse()];
    }
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const n=[p[0]+dx,p[1]+dy], k=key(n);
      if(!parent.has(k)&&within(a,coords(n))){parent.set(k,p);queue.push(n);}
    }
  }
  return null;
}

// Follow a chain of circulation polygons only at door swings present in the drawing.
export function classroomPath(plan,hall,start,doors){
  const queue=[{hall,start,path:[],visited:[hall]}];
  const entrances=new Set();
  for(let i=0;i<queue.length;i++){
    const current=queue[i], poly=plan.halls[current.hall];
    const options=doors.filter(d=>d.hall===current.hall);
    const last=corridorPath(poly,current.start,options.map(d=>d.hallPoint));
    if(last){
      const door=options.find(d=>d.hallPoint===last.at(-1));
      return [...current.path,...last,door.roomPoint];
    }
    for(const edge of plan.passages){
      const forward=edge.from===current.hall, back=edge.to===current.hall;
      if(!forward&&!back)continue;
      const other=forward?edge.to:edge.from;
      if(current.visited.includes(other))continue;
      const a=forward?edge.a:edge.b,b=forward?edge.b:edge.a;
      const entry=other+":"+b.join(",");
      if(entrances.has(entry))continue;
      const part=corridorPath(poly,current.start,[a]);
      if(part)entrances.add(entry);
      if(part)queue.push({hall:other,start:b,path:[...current.path,...part,b],visited:[...current.visited,other]});
    }
  }
  return null;
}
