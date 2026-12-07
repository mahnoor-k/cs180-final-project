export const sites=await fetch('data/entry-sites.json').then(r=>r.json());
export const entryRooms=new Set(await fetch('data/entry-rooms.json').then(r=>r.json()));
export function floorName(code){
 if(/^F0[A-Z]$/.test(code))return 'Level '+code.slice(-1);
 if(/^F\d+$/.test(code))return 'Floor '+Number(code.slice(1));
 if(/^B\d+$/.test(code))return 'Basement '+Number(code.slice(1));
 if(/^M\d+$/.test(code))return 'Mezzanine '+Number(code.slice(1));
 return 'Level '+code;
}
export function syncSearch(select){
 if(select.roomInput)select.roomInput.value=select.selectedOptions[0]?.value ? select.selectedOptions[0].textContent : '';
}
export async function directory(select){
 const response=await fetch('data/room-directory.json');
 if(!response.ok)throw Error('Room directory unavailable');
 const catalog=await response.json();
 for(const [id,levels] of Object.entries(catalog)){
  const group=document.createElement('optgroup');group.label=sites[id].name;
  for(const [level,numbers] of Object.entries(levels))for(const number of numbers)
   group.append(new Option(sites[id].name+' '+number+' / '+floorName(level),[id,level,number].join('/')));
  select.append(group);
 }
 const input=document.createElement('input'),list=document.createElement('datalist');
 input.type='search';input.placeholder='Building or room number';input.setAttribute('aria-label','Search for a room');
 list.id=select.id+'-matches';input.setAttribute('list',list.id);
 select.hidden=true;select.after(input,list);select.roomInput=input;
 const options=Array.from(select.options).filter(o=>o.value.includes('/')).sort((a,b)=>Number(entryRooms.has(b.value))-Number(entryRooms.has(a.value)));
 function matches(){
  const words=input.value.toLowerCase().trim().split(/\s+/);
  const found=options.filter(o=>words.every(word=>o.textContent.toLowerCase().includes(word)));
  list.replaceChildren(...found.slice(0,35).map(o=>new Option(o.textContent)));
  return found;
 }
 function choose(o){select.value=o.value;select.dispatchEvent(new Event('change'));syncSearch(select);input.blur();}
 input.addEventListener('focus',()=>{input.select();matches();});
 input.addEventListener('input',()=>{
  const found=matches();
  const match=found.find(o=>o.textContent===input.value);
  if(match)choose(match);
 });
 input.addEventListener('keydown',e=>{
  e.stopPropagation();
  if(e.key==='Escape'){syncSearch(select);input.blur();}
  if(e.key==='Enter'){
   const found=matches();
   if(found.length===1){e.preventDefault();choose(found[0]);}
   else if(!found.length){input.setCustomValidity('No mapped room matches this search.');input.reportValidity();}
  }
 });
 input.addEventListener('input',()=>input.setCustomValidity(''));
 input.addEventListener('blur',()=>syncSearch(select));
}
