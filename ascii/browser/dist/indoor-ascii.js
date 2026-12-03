// Rasterize the indoor geometry into one printable, tinted glyph per cell.
// Cache the small colored stamps so a moving frame never typesets each cell.
export function asciiSurface(canvas){
  const sampler=document.createElement('canvas');
  const ink=sampler.getContext('2d',{willReadFrequently:true});
  const out=canvas.getContext('2d');
  const stamps=new Map();
  const ramp='.,:-=+*ox%#@';
  function stamp(r,g,b,ch){
    const key=[r,g,b,ch].join(',');
    if(stamps.has(key))return stamps.get(key);
    const tile=document.createElement('canvas');tile.width=7;tile.height=10;
    const pen=tile.getContext('2d');
    const tint=(v,m,base)=>Math.min(255,Math.round(v*m+base));
    pen.fillStyle='rgb('+[r,g,b].map(v=>tint(v,.40,4)).join(',')+')';
    pen.fillRect(0,0,7,10);pen.font='bold 10px monospace';pen.textBaseline='top';
    pen.fillStyle='rgb('+[r,g,b].map(v=>tint(v,1.22,8)).join(',')+')';pen.fillText(ch,.45,-.5);
    stamps.set(key,tile);return tile;
  }
  return {paint(source,w,h){
    const cols=Math.ceil(w/6),rows=Math.ceil(h/9);
    if(!cols||!rows)return;
    if(sampler.width!==cols||sampler.height!==rows){sampler.width=cols;sampler.height=rows;}
    ink.drawImage(source,0,0,cols,rows);
    const data=ink.getImageData(0,0,cols,rows).data;
    const luminance=i=>(data[i]*.27+data[i+1]*.58+data[i+2]*.15);
    out.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
    for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
      const i=4*(y*cols+x),l=luminance(i);
      const dx=x?l-luminance(i-4):0,dy=y?l-luminance(i-4*cols):0;
      let ch=ramp[Math.min(ramp.length-1,Math.floor(l/256*ramp.length))];
      if(Math.abs(dx)+Math.abs(dy)>23)ch=Math.abs(dx)>Math.abs(dy)*1.6?'|':Math.abs(dy)>Math.abs(dx)*1.6?'-':dx*dy>0?'/':'\\';
      out.drawImage(stamp(data[i]&248,data[i+1]&248,data[i+2]&248,ch),x*6,y*9,6,9);
    }
  },out};
}
