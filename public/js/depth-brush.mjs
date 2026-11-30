// Edits are relative to each stroke's starting map, so holding still does not
// repeatedly push a pixel toward an extreme. History is capped in memory.
export class DepthBrush {
  constructor(data,width,height){this.width=width;this.height=height;this.original=new Uint8Array(data);this.data=new Uint8Array(data);this.history=[];this.stroke=null;}
  begin(direction){this.finish();this.stroke={before:new Uint8Array(this.data),coverage:new Float32Array(this.data.length),direction,changed:false,last:null};}
  stamp(x,y,rx,ry){
    const s=this.stroke;if(!s)return false;let changed=false;
    for(let py=Math.max(0,Math.floor(y-ry));py<=Math.min(this.height-1,Math.ceil(y+ry));py++){
      for(let px=Math.max(0,Math.floor(x-rx));px<=Math.min(this.width-1,Math.ceil(x+rx));px++){
        const distance=Math.hypot((px-x)/rx,(py-y)/ry);if(distance>=1)continue;
        const weight=1-distance*distance*(3-2*distance),i=py*this.width+px;
        if(weight<=s.coverage[i])continue;s.coverage[i]=weight;
        const value=Math.max(0,Math.min(255,Math.round(s.before[i]+s.direction*32*weight)));
        if(value!==this.data[i]){this.data[i]=value;changed=true;s.changed=true;}
      }
    }return changed;
  }
  paint(x,y,rx,ry){
    if(!this.stroke)return false;const previous=this.stroke.last||[x,y];
    const steps=Math.max(1,Math.ceil(Math.hypot((x-previous[0])/rx,(y-previous[1])/ry)/.3));let changed=false;
    for(let i=1;i<=steps;i++)changed=this.stamp(previous[0]+(x-previous[0])*i/steps,previous[1]+(y-previous[1])*i/steps,rx,ry)||changed;
    this.stroke.last=[x,y];return changed;
  }
  finish(){if(this.stroke?.changed){this.history.push(this.stroke.before);if(this.history.length>20)this.history.shift();}this.stroke=null;}
  cancel(){if(this.stroke)this.data.set(this.stroke.before);this.stroke=null;}
  undo(){this.finish();const before=this.history.pop();if(before)this.data.set(before);}
  reset(){this.finish();if(this.data.some((v,i)=>v!==this.original[i])){this.history.push(new Uint8Array(this.data));if(this.history.length>20)this.history.shift();this.data.set(this.original);}}
  get changed(){return this.data.some((v,i)=>v!==this.original[i]);}
}
