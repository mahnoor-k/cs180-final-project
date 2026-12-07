const trail=[];
export function windReset(){trail.length=0}
export function windStep(u,v,time){
 const last=trail.at(-1);
 if(!last||Math.hypot(u-last.u,v-last.v)>7){trail.push({u,v,time});if(trail.length>22)trail.shift()}
 while(trail.length&&time-trail[0].time>1.7)trail.shift();
}
// wind: {speed (km/h), su, sv (screen direction it blows toward)}; grass leans downwind and gusts travel with it.
export function breeze(g,t,tx,ty,left,top,scale,time,hidden,bare,u,v,rx,nx,wind={speed:12,su:1,sv:0}){
 const strength=Math.min(1.6,wind.speed/22),rate=1.2+strength*2.4,lean=Math.max(-1,Math.min(1,wind.su))*Math.min(1,wind.speed/28);
 const c=t.cells;
 const stride=scale<.35?13:scale<.5?8:5;
 if(!t.tufts||stride!==t.windStride){
  t.windStride=stride;
  t.tufts=[];
  for(let j=1;j<111;j+=stride)for(let i=1;i<159;i+=stride){
   const gx=tx*160+i,gy=ty*112+j,hash=((gx*73856093)^(gy*19349663))>>>0;
   const col=i+hash%3,row=j+(hash>>8&3),p=(row*160+col)*16,id=c[p+8]|c[p+9]<<8;
   if(c[p+15]||id)t.tufts.push([col,row,p,id]);
  }
 }
 const tick=Math.floor(time*15);
 if(t.windTick!==tick||t.windSig!==t.sig||t.windKey!==wind.speed+','+wind.su){
  const layer=t.wind??=document.createElement('canvas');
  if(layer.width!==t.image.width||layer.height!==t.image.height){layer.width=t.image.width;layer.height=t.image.height}
  const ink=layer.getContext('2d');ink.clearRect(0,0,layer.width,layer.height);
  ink.font='bold '+Math.max(3,8*scale)+'px monospace';
  for(const [i,j,p,id] of t.tufts){
   const gx=tx*160+i,gy=ty*112+j,wx=gx*5,wy=gy*8;
   const wave=Math.sin(time*rate+gx*.042+gy*.053)*(.45+.55*strength)+lean*.8,gust=.5+.5*Math.sin(time*rate*.5-(gx*wind.su+gy*wind.sv*1.6)*.025);
   const col=i*5*scale,row=j*8*scale,material=c[p+15],surface=material&7;
   if(id&&!bare&&!hidden.has(id)){
    const sway=wave*(1+3*gust*strength)*scale;
    ink.drawImage(t.image,col,row,5*scale,8*scale,col+sway,row+wave*scale,5*scale,8*scale);
    continue;
   }
   if(material&8){
    const sun=time*1.45;
    const crest=Math.sin(sun-gx*.057-gy*.082+1.5*Math.sin(gy*.029+sun*.41));
    const light=crest*Math.sin(.105*gx-.065*gy+sun*.62);
    ink.fillStyle=light<0?'rgba(38,64,74,'+(-light*.22)+')':'rgba(237,231,172,'+(light*.31)+')';
    for(let tip=0;tip<3&&i+tip<160;tip++){
     const cell=p+tip*16;
     if(!(c[cell+15]&8)||c[cell+8]!==c[p+8]||c[cell+9]!==c[p+9])break;
     ink.fillText(String.fromCharCode(c[cell+(id?7:2)]),col+tip*5*scale,row+7*scale);
    }
   }
   if(surface===1||surface===3){
    const front=Math.max(0,Math.sin(gx*.026+gy*.044-time*1.55+.78*Math.sin(gy*.038+time*.26)));
    ink.fillStyle='rgba(215,220,155,'+(.14+gust*.17+.35*front**4)+')';
    ink.fillText(wave>.15?'//':wave<-.15?'\\\\':"''",col+wave*scale,row);
   }else if(surface===2){
    const crest=Math.sin((-gx*rx-gy*nx)*.18-time*2.5+.9*Math.sin(gy*.10+gx*.035-time*.55));
    if(crest<=.12)continue;
    ink.fillStyle='rgba(188,226,214,'+(.48*crest)+')';ink.fillText('~-',col,row);
   }
  }
  // Local full-density layer follows the feet, leaving bent blades along the last few steps.
  const ci=Math.floor(u/5)-tx*160,cj=Math.floor(v/8)-ty*112;
  for(let j=Math.max(0,cj-14);j<Math.min(112,cj+15);j++)for(let i=Math.max(0,ci-30);i<Math.min(160,ci+31);i++){
   const p=(j*160+i)*16,id=c[p+8]|c[p+9]<<8;
   if((i+j)%2||(c[p+15]&7)!==1||(id&&!bare&&!hidden.has(id)))continue;
   const wx=(tx*160+i)*5,wy=(ty*112+j)*8;
   let bend=0,side=1;
   for(const f of trail){
    const dx=wx-f.u,dy=(wy-f.v)*1.7,a=(1-(time-f.time)/1.7)*(1-(dx*dx+dy*dy)/1500);
    if(a>bend){bend=a;side=dx<0?-1:1}
   }
   if(bend<.08)continue;
   ink.fillStyle='rgba(44,58,32,'+(.7*bend)+')';ink.fillText('m',i*5*scale,j*8*scale);
   ink.fillStyle='rgba(210,223,150,'+(.82*Math.sqrt(bend))+')';ink.fillText(bend>.65?'_':side<0?'\\':'/',(i*5+3*side*bend)*scale,j*8*scale);
  }
  t.windTick=tick;t.windSig=t.sig;t.windKey=wind.speed+','+wind.su;
 }
 g.drawImage(t.wind,left,top);
}
