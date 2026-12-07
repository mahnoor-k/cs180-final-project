// Search backwards from the destination door. Connected circulation polygons
// share one component. Crossing a matched vertical connector costs one trip.
export function floorNetwork(plans){
 const components={}, byConnector=new Map(), outgoing=new Map();
 for(const [level,plan] of Object.entries(plans)){
  const groups=components[level]=[],adj=plan.halls.map(()=>[]);
  for(const edge of plan.passages){adj[edge.from].push(edge.to);adj[edge.to].push(edge.from);}
  for(let hall=0;hall<adj.length;hall++){
   if(groups[hall])continue;
   const group=level+'/'+hall, queue=[hall];groups[hall]=group;
   for(const h of queue)for(const next of adj[h])if(!groups[next]){groups[next]=group;queue.push(next);}
  }
  for(const [kind,thresholds] of [['lifts',plan.liftDoors],['stairs',plan.stairDoors]]){
   for(const [id,doors] of Object.entries(thresholds||{})){
    const key=kind+'/'+id;
    if(!byConnector.has(key))byConnector.set(key,[]);
    for(const door of doors){
     const stops=byConnector.get(key);
     if(stops.some(s=>s.level===level&&s.hall===door.hall&&Math.hypot(s.p[0]-door.p[0],s.p[1]-door.p[1])<.4))continue;
     stops.push({...door,group:groups[door.hall],level,kind,id});
    }
   }
  }
 }
 for(const stops of byConnector.values())for(const origin of stops){
  if(!outgoing.has(origin.group))outgoing.set(origin.group,[]);
  for(const arrival of stops)if(arrival.level!==origin.level)outgoing.get(origin.group).push({origin,arrival});
 }
 const cache=new Map();
 return function nextSteps(level,hall,target,number,doors,preference){
  const key=[target,number,preference].join('/');
  if(!cache.has(key)){
   const distance=new Map(),queue=[];
   for(const door of doors){
    const group=components[target][door.hall];
    if(!distance.has(group)){distance.set(group,0);queue.push(group);}
   }
   for(const group of queue)for(const {origin,arrival} of outgoing.get(group)||[]){
    if(preference!=='auto'&&origin.kind!==preference)continue;
    if(distance.has(arrival.group))continue;
    distance.set(arrival.group,distance.get(group)+1);queue.push(arrival.group);
   }
   cache.set(key,distance);
  }
  const group=components[level][hall],distance=cache.get(key),trips=distance.get(group);
  if(trips===0)return {trips,choices:doors};
  const choices=(outgoing.get(group)||[]).filter(({origin,arrival})=>
   (preference==='auto'||origin.kind===preference)&&distance.get(arrival.group)===trips-1
  ).map(edge=>({...edge,hall:edge.origin.hall,hallPoint:edge.origin.p,roomPoint:edge.origin.p}));
  return {trips,choices};
 };
}
