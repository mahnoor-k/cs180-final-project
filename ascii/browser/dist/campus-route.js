const fields=new Map();
const directions=[[0,1],[1,0],[0,-1],[-1,0]];
export function campusField(world,clear,goal,site){
 if(!fields.has(site)){
  const field={};
  fields.set(site,field);
  fetch('data/'+site+'-walk.gz').then(async response=>{
   if(!response.ok)throw Error('Missing walking field');
   const stream=response.body.pipeThrough(new DecompressionStream('gzip'));
   field.cells=new Uint8Array(await new Response(stream).arrayBuffer());
  }).catch(()=>{field.failed=true;fields.delete(site);});
 }
 const field=fields.get(site),{west,south,w}=world;
 const index=(x,y)=>(y-south)*w+x-west;
 function from(x,y){
  if(!field.cells)return field.failed?null:undefined;
  // A rounded cell can land behind a wall. Start from the nearest visible
  // walkable neighbour, checking the short join against the collision mask.
  const near=[];
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
   const a=Math.round(x)+dx,b=Math.round(y)+dy;
   if(field.cells[index(a,b)])near.push([a,b]);
  }
  near.sort((a,b)=>Math.hypot(a[0]-x,a[1]-y)-Math.hypot(b[0]-x,b[1]-y));
  const start=near.find(([a,b])=>{
   for(let i=1;i<=10;i++)if(!clear(x+(a-x)*i/10,y+(b-y)*i/10))return false;
   return true;
  });
  if(!start)return null;
  const points=[];let [a,b]=start;
  while(points.length<180){
   points.push([a,b]);const direction=field.cells[index(a,b)];
   if(direction===5)break;
   const [dx,dy]=directions[direction-1];a+=dx;b+=dy;
  }
  return points;
 }
 return {goal,from};
}
