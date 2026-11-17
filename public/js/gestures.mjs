// Distances use image pixels: normalized webcam coordinates alone distort angles
// when the camera is not square. Palm normalization makes depth less sensitive.
export function pinchRatio(points, width, height) {
  const distance = (a,b) => Math.hypot((a.x-b.x)*width,(a.y-b.y)*height);
  return distance(points[4],points[8]) / Math.max(distance(points[5],points[17]),1);
}
export function pinchState(ratio, wasPinching, threshold) {
  return ratio < threshold + (wasPinching ? 0.10 : 0);
}
export function smoothPoint(previous, next, smoothing) {
  if (!previous) return {...next};
  return {x: previous.x*smoothing + next.x*(1-smoothing), y: previous.y*smoothing + next.y*(1-smoothing)};
}

// Adaptive One Euro filter. Position: canvas pixels; time: milliseconds.
export class FingerTracker {
  constructor(){this.reset();}
  reset(){this.raw=null;this.filtered=null;this.output=null;this.time=null;this.velocity={x:0,y:0};}
  update(next,time,{smoothing=.65,deadZone=2.5,jumpDistance=140}={}){
    if(![next.x,next.y,time].every(Number.isFinite)){this.reset();return {point:null,breakStroke:true};}
    const dt=this.time===null?0:(time-this.time)/1000;
    const jump=this.raw && (dt<=0 || dt>.2 || Math.hypot(next.x-this.raw.x,next.y-this.raw.y)>jumpDistance);
    if(!this.raw || jump){
      this.raw={...next};this.filtered={...next};this.output={...next};this.time=time;this.velocity={x:0,y:0};
      return {point:{...next},breakStroke:Boolean(jump)};
    }
    const alpha=cutoff=>1/(1+1/(2*Math.PI*cutoff*dt));
    const da=alpha(1);
    for(const axis of ['x','y'])this.velocity[axis]+=da*((next[axis]-this.raw[axis])/dt-this.velocity[axis]);
    const strength=Math.max(0,Math.min(1,smoothing));
    const cutoff=(3-2.4*strength)+(.014-.01*strength)*Math.hypot(this.velocity.x,this.velocity.y);
    const a=alpha(cutoff);
    for(const axis of ['x','y'])this.filtered[axis]+=a*(next[axis]-this.filtered[axis]);
    // Anchor to last emitted point so slow intentional movement can accumulate.
    if(Math.hypot(this.filtered.x-this.output.x,this.filtered.y-this.output.y)>=deadZone)this.output={...this.filtered};
    this.raw={...next};this.time=time;
    return {point:{...this.output},breakStroke:false};
  }
}
