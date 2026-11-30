export function fitSize(width,height,max=1600){
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1)throw new Error('The image has invalid dimensions.');
  const scale=Math.min(1,max/Math.max(width,height));return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
}
export function motionAt(phase,mode='drift'){
  const a=phase*Math.PI*2;
  if(mode==='orbit')return [Math.sin(a)*.8,Math.cos(a)*.4,(1-Math.cos(a))*.25];
  if(mode==='push')return [0,0,(1-Math.cos(a))*.5];
  return [Math.sin(a),Math.sin(a*2)*.12,0];
}
export function normalizeDepth(data,channels=1){
  const count=Math.floor(data.length/channels),hist=new Uint32Array(256);
  for(let i=0;i<count;i++)hist[Math.max(0,Math.min(255,Math.round(data[i*channels]))) ]++;
  let low=0,high=255,sum=0;
  for(let i=0;i<256;i++){sum+=hist[i];if(sum>=count*.02){low=i;break;}}
  sum=0;for(let i=255;i>=0;i--){sum+=hist[i];if(sum>=count*.02){high=i;break;}}
  const range=high-low;const out=new Uint8Array(count);
  for(let i=0;i<count;i++)out[i]=range>1?Math.round(Math.max(0,Math.min(1,(data[i*channels]-low)/range))*255):128;
  return {data:out,flat:range<12};
}
