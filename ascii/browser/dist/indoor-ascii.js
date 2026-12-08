// Rasterize the indoor geometry into one printable, tinted glyph per cell.
// Cache the small colored stamps so a moving frame never typesets each cell.
export function asciiSurface(canvas){
  const sampler=document.createElement('canvas');
  const ink=sampler.getContext('2d',{willReadFrequently:true});
  const out=canvas.getContext('2d');
  const layer=document.createElement('canvas'), tiles=layer.getContext('2d');
  let previous=new Int32Array(0), layout='';
  const stamps=new Map();
  let font;
  const patterns=new Map();
  function matchShape(values,mean,spread){
    const normalized=values.map(v=>Math.round(3*(v-mean)/spread));
    const key=normalized.join(',');
    if(patterns.has(key))return patterns.get(key);
    let best='.',error=Infinity;
    for(const symbol of '|-/\\_+=:;!ilLTv^<>[]()ox#'){
      const quadrants=[0,0,0,0], counts=[0,0,0,0],offset=symbol.charCodeAt(0)*40;
      for(let y=0;y<8;y++)for(let x=0;x<5;x++){
        const quadrant=2*Number(y>=4)+Number(x>=2);
        quadrants[quadrant]+=font[offset+y*5+x];counts[quadrant]++;
      }
      const shape=quadrants.map((v,i)=>v/counts[i]),avg=shape.reduce((a,b)=>a+b)/4;
      const range=Math.max(...shape)-Math.min(...shape)||1;
      const score=shape.reduce((total,v,i)=>total+(3*(v-avg)/range-normalized[i])**2,0);
      if(score<error){error=score;best=symbol;}
    }
    patterns.set(key,best);return best;
  }
  fetch('data/font.bin').then(r=>r.ok?r.arrayBuffer():null).then(buffer=>{
    if(buffer?.byteLength===5120){font=new Uint8Array(buffer);stamps.clear();layout='';}
  }).catch(()=>{});
  // Bright regions use open glyphs so broad surfaces retain their color.
  const ramp='@%xo+=-:,. ';
  function stamp(r,g,b,ch){
    const key=[r,g,b,ch].join(',');
    if(stamps.has(key))return stamps.get(key);
    if(stamps.size>4096)stamps.clear();
    const tile=document.createElement('canvas');tile.width=5;tile.height=8;
    const pen=tile.getContext('2d');
    const base=Math.min(230,190+Math.floor((r+2*g+b)/32));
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
    const width=cols*2,height=rows*2;
    if(sampler.width!==width||sampler.height!==height){sampler.width=width;sampler.height=height;}
    // A small Gaussian prefilter suppresses subcell aliasing before sampling.
    // It operates on the image, then local contrast selects the actual glyph.
    ink.clearRect(0,0,width,height);
    ink.filter='blur(0.35px)';
    ink.drawImage(source,0,0,width,height);
    ink.filter='none';
    const data=ink.getImageData(0,0,width,height).data;
    const lum=i=>(data[i]*.27+data[i+1]*.58+data[i+2]*.15);
    out.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
    const size=[canvas.width,canvas.height,w,h,zoom].join(',');
    if(size!==layout){
      layout=size;layer.width=canvas.width;layer.height=canvas.height;
      tiles.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
      previous=new Int32Array(cols*rows).fill(-1);
    }
    for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
      const i=(y*2*width+x*2)*4,j=i+width*4;
      const q=[lum(i),lum(i+4),lum(j),lum(j+4)];
      const mean=(q[0]+q[1]+q[2]+q[3])/4, spread=Math.max(...q)-Math.min(...q);
      // Stable ordered variation breaks up flat bands without moving geometry.
      // High-contrast cells still use the matched edge shape.
      const hash=(Math.imul(x,73856093)^Math.imul(y,19349663))>>>0;
      const value=Math.max(0,Math.min(255,mean+((hash%7)-3)));
      const ch=font && spread>9?matchShape(q,mean,spread):ramp[Math.min(ramp.length-1,Math.floor(value/256*ramp.length))];
      const color=c=>((data[i+c]+data[i+4+c]+data[j+c]+data[j+4+c])/4)&248;
      const r=color(0),g=color(1),b=color(2);
      const signature=((r>>3)<<17)|((g>>3)<<12)|((b>>3)<<7)|ch.charCodeAt(0), index=y*cols+x;
      if(previous[index]===signature)continue;
      previous[index]=signature;
      tiles.drawImage(stamp(r,g,b,ch),Math.round(x*cw),Math.round(y*chh),Math.round((x+1)*cw)-Math.round(x*cw),Math.round((y+1)*chh)-Math.round(y*chh));
    }
    out.imageSmoothingEnabled=false;
    out.drawImage(layer,0,0,w,h);
  },out};
}
