// Rasterize the indoor geometry into one printable, tinted glyph per cell.
// Cache the small colored stamps so a moving frame never typesets each cell.
export function asciiSurface(canvas){
  const sampler=document.createElement('canvas');
  const ink=sampler.getContext('2d',{willReadFrequently:true});
  const out=canvas.getContext('2d');
  const stamps=new Map();
  let font;
  fetch('data/font.bin').then(r=>r.ok?r.arrayBuffer():null).then(buffer=>{
    if(buffer?.byteLength===5120){font=new Uint8Array(buffer);stamps.clear();}
  }).catch(()=>{});
  const ramp='.,:-=+*ox%#@';
  function stamp(r,g,b,ch){
    const key=[r,g,b,ch].join(',');
    if(stamps.has(key))return stamps.get(key);
    const tile=document.createElement('canvas');tile.width=7;tile.height=10;
    tile.width=5;tile.height=8;
    const pen=tile.getContext('2d');
    const base=Math.min(235,105+Math.floor((r+2*g+b)/23));
    const shade=(value,bg,alpha)=>Math.round(bg+(value-bg)*alpha/255);
    if(font){
      const pixels=pen.createImageData(5,8), offset=ch.charCodeAt(0)*40;
      for(let i=0;i<40;i++){
        const alpha=base+(255-base)*font[offset+i]/255;
        pixels.data.set([shade(r,16,alpha),shade(g,25,alpha),shade(b,32,alpha),255],i*4);
      }
      pen.putImageData(pixels,0,0);
    }else{
      pen.fillStyle='rgb('+[shade(r,16,base),shade(g,25,base),shade(b,32,base)].join(',')+')';
      pen.fillRect(0,0,5,8);pen.font='8px monospace';pen.fillStyle='rgb('+[r,g,b].join(',')+')';pen.fillText(ch,0,7);
    }
    stamps.set(key,tile);return tile;
  }
  return {paint(source,w,h,zoom){
    const cw=5*zoom,chh=8*zoom;
    const cols=Math.ceil(w/cw),rows=Math.ceil(h/chh);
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
      out.drawImage(stamp(data[i]&248,data[i+1]&248,data[i+2]&248,ch),Math.round(x*cw),Math.round(y*chh),Math.round((x+1)*cw)-Math.round(x*cw),Math.round((y+1)*chh)-Math.round(y*chh));
    }
  },out};
}
