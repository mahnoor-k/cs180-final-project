import {DepthBrush} from './depth-brush.mjs';
import {fitSize,motionAt,normalizeDepth} from './depth-utils.mjs';
const $=id=>document.getElementById(id),canvas=$('scene');
const gl=canvas.getContext('webgl2',{alpha:false,preserveDrawingBuffer:true,antialias:false});
let worker=null,run=0,timer=null,ready=false,busy=false,recording=false,source=null,sourceBlob=null,filename='',depthMap=null;
let program,imageTexture,depthTexture,uniforms,frameId;
let phase=0,lastTime=0,playing=false,view='motion',inverted=false,pointer=[0,0],focus=.5;
let cameraStream=null;
let depthBrush=null,brushDirection=1,paintingPointer=null,compareDepth=false;

const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
function status(text,error=false){$('status').textContent=text;$('status').classList.toggle('error',error);}
function controls(){
  for(const id of ['play','timeline','strength','motion','duration','invert-depth','reset-view','depth-download','download','export-loop','view-motion','view-depth','view-original'])$(id).disabled=!ready||recording;
  $('create').hidden=!source||ready||busy;$('create').disabled=busy||!gl;
  $('photo-input').disabled=recording;$('empty-file').disabled=recording;$('open-camera').disabled=recording;
  $('export-loop').disabled=!ready||recording||!window.MediaRecorder||!canvas.captureStream;
  editControls();
}
function compile(type,text){const s=gl.createShader(type);gl.shaderSource(s,text);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s;}
function setupGL(){
  if(!gl)throw new Error('WebGL2 is unavailable. Enable hardware acceleration in Chrome or Edge and reload.');
  const vertex=compile(gl.VERTEX_SHADER,`#version 300 es
    in vec2 position;out vec2 uv;void main(){uv=position*.5+.5;gl_Position=vec4(position,0.,1.);}`);
  const fragment=compile(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;in vec2 uv;out vec4 color;uniform sampler2D photo;uniform sampler2D depth;
    uniform vec3 camera;uniform float amount;uniform float focus;uniform int mode;uniform bool inverted;
    float sampleDepth(vec2 p){float d=texture(depth,p).r;return inverted?1.-d:d;}
    void main(){
      if(mode==1){color=vec4(vec3(sampleDepth(uv)),1.);return;}
      if(mode==2){color=texture(photo,uv);return;}
      float crop=1.+amount*1.3;
      vec2 base=(uv-.5)/crop+.5;
      vec2 p=base;
      // Bounded inverse reprojection. Background is not synthesized.
      for(int i=0;i<5;i++){
        float d=sampleDepth(p)-focus;
        p=base+camera.xy*d*amount-(base-.5)*camera.z*(d+.65)*amount;
      }
      color=texture(photo,clamp(p,vec2(.001),vec2(.999)));
    }`);
  program=gl.createProgram();gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));
  gl.deleteShader(vertex);gl.deleteShader(fragment);gl.useProgram(program);
  const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
  const a=gl.getAttribLocation(program,'position');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
  uniforms=Object.fromEntries(['photo','depth','camera','amount','focus','mode','inverted'].map(k=>[k,gl.getUniformLocation(program,k)]));
}
function texture(unit,image){
  const t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,t);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
  for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.LINEAR);
  for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);return t;
}
function render(at=phase){
  if(!ready||!gl)return;
  gl.useProgram(program);gl.viewport(0,0,canvas.width,canvas.height);
  gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,imageTexture);gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,depthTexture);
  const motion=motionAt(at,$('motion').value);
  gl.uniform1i(uniforms.photo,0);gl.uniform1i(uniforms.depth,1);gl.uniform3f(uniforms.camera,motion[0]+pointer[0]*.45,motion[1]+pointer[1]*.3,motion[2]);
  gl.uniform1f(uniforms.amount,Number($('strength').value)/100);gl.uniform1f(uniforms.focus,inverted?1-focus:focus);gl.uniform1i(uniforms.mode,view==='depth'?1:view==='original'?2:0);gl.uniform1i(uniforms.inverted,inverted?1:0);
  gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
}
function animate(now){
  if(playing&&ready&&!recording&&document.visibilityState==='visible')phase=(phase+Math.min((now-lastTime)/1000,.1)/Number($('duration').value))%1;
  lastTime=now;if(!recording){render();$('timeline').value=Math.round(phase*1000);}
  frameId=requestAnimationFrame(animate);
}
function setView(next){finishDepthStroke();view=next;editControls();for(const v of ['motion','depth','original'])$('view-'+v).setAttribute('aria-pressed',String(v===view));render();}
function setPlaying(next){playing=next;$('play').textContent=next?'Ⅱ':'▶';$('play').setAttribute('aria-label',next?'Pause motion':'Play motion');}
function endProcessing(){clearTimeout(timer);busy=false;$('processing').hidden=true;controls();}
function resetWorker(){worker?.terminate();worker=null;}
function cancel(){run++;resetWorker();endProcessing();status('Processing stopped. Your photo is still here.');}
function progress(label,percent=null,detail='The first run downloads the model. Your photo stays on this device.'){
  $('progress-label').textContent=label;$('progress-detail').textContent=detail;
  if(percent===null)$('progress').removeAttribute('value');else $('progress').value=percent;
}
function workerForRun(){
  if(worker)return worker;
  worker=new Worker(new URL('./depth-worker.mjs',import.meta.url),{type:'module'});
  worker.onmessage=({data:m})=>{
    if(m.id!==run)return;
    if(m.type==='progress'){
      const amount=m.total?`${(m.loaded/1048576).toFixed(1)} of ${(m.total/1048576).toFixed(1)} MB. `:'';
      progress(m.label,m.progress??null,amount+'Your photo stays on this device.');status(m.label+'.');
    }else if(m.type==='error')fail(m.message);
    else if(m.type==='result'){
      try{
        const normalized=normalizeDepth(m.data,m.channels||1);depthBrush=new DepthBrush(normalized.data,m.width,m.height);compareDepth=false;depthMap={...normalized,width:m.width,height:m.height};
        const dc=document.createElement('canvas');dc.width=m.width;dc.height=m.height;
        const pixels=new ImageData(m.width,m.height);
        for(let i=0;i<normalized.data.length;i++){pixels.data[i*4]=pixels.data[i*4+1]=pixels.data[i*4+2]=normalized.data[i];pixels.data[i*4+3]=255;}
        dc.getContext('2d').putImageData(pixels,0,0);depthMap.canvas=dc;
        if(!program)setupGL();
        if(imageTexture)gl.deleteTexture(imageTexture);if(depthTexture)gl.deleteTexture(depthTexture);
        canvas.width=source.width;canvas.height=source.height;imageTexture=texture(0,source);depthTexture=texture(1,dc);
        ready=true;phase=0;focus=.5;pointer=[0,0];setView('motion');setPlaying(!reduced);endProcessing();
        $('photo-preview').hidden=true;canvas.hidden=false;$('stage-state').textContent='Motion ready';
        status(normalized.flat?'This photo has shallow estimated depth. Try a subtle motion setting.':'Motion is playing. Move over the photo, or click a point to keep it steady.');
      }catch(error){fail(error.message);}
    }
  };
  worker.onerror=event=>{event.preventDefault();fail(event.message||'The depth worker could not start. Check your connection and retry.');};
  return worker;
}
function fail(message){resetWorker();endProcessing();$('photo-preview').hidden=false;canvas.hidden=true;$('stage-state').textContent='Photo ready';status('Could not create motion. '+message+' Use Retry to try again.',true);}
function processPhoto(){
  if(!sourceBlob||busy||recording)return;
  if(!gl){status('WebGL2 is unavailable. Try Chrome or Edge with hardware acceleration enabled.',true);return;}
  finishDepthStroke();ready=false;depthBrush=null;compareDepth=false;busy=true;const id=++run;setPlaying(false);controls();$('processing').hidden=false;$('stage-state').textContent='Preparing motion';progress('Preparing your photo');
  timer=setTimeout(()=>{if(id===run){resetWorker();endProcessing();status('Processing took too long. Check your connection and retry.',true);}},180000);
  try{workerForRun().postMessage({id,blob:sourceBlob});}catch(error){fail(error.message);}
}
async function selectPhoto(file){
  if(!file||recording)return;
  if(file.size>35*1024*1024){status('Choose an image under 35 MB.',true);return;}
  finishDepthStroke();cancel();const id=++run;ready=false;depthBrush=null;compareDepth=false;setPlaying(false);controls();status('Opening photo…');
  try{
    const bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});
    if(id!==run){bitmap.close();return;}
    const size=fitSize(bitmap.width,bitmap.height);const scaled=document.createElement('canvas');Object.assign(scaled,size);scaled.getContext('2d').drawImage(bitmap,0,0,size.width,size.height);bitmap.close();
    const blob=await new Promise(resolve=>scaled.toBlob(resolve,'image/jpeg',.94));
    if(id!==run)return;if(!blob)throw new Error('Could not decode this image.');
    source=scaled;sourceBlob=blob;filename=file.name;
    $('stage').style.setProperty('--photo-ratio',`${size.width} / ${size.height}`);
    const preview=$('photo-preview');if(preview.dataset.url)URL.revokeObjectURL(preview.dataset.url);preview.src=preview.dataset.url=URL.createObjectURL(blob);preview.hidden=false;canvas.hidden=true;
    $('empty').hidden=true;$('filename').textContent=filename;$('dimensions').textContent=`${size.width} × ${size.height}`;
    $('stage-state').textContent='Photo loaded';processPhoto();
  }catch(error){if(id===run)status('Could not open this photo. Choose a JPG, PNG, or WebP. '+error.message,true);}
}
for(const id of ['photo-input','empty-file'])$(id).addEventListener('change',e=>{selectPhoto(e.target.files?.[0]);e.target.value='';});
for(const type of ['dragenter','dragover'])$('stage').addEventListener(type,e=>{e.preventDefault();$('stage').classList.add('dragging');});
$('stage').addEventListener('dragleave',()=>$('stage').classList.remove('dragging'));
$('stage').addEventListener('drop',e=>{e.preventDefault();$('stage').classList.remove('dragging');selectPhoto(e.dataTransfer.files?.[0]);});
$('create').onclick=processPhoto;$('cancel').onclick=cancel;
for(const v of ['motion','depth','original'])$('view-'+v).onclick=()=>setView(v);
$('play').onclick=()=>setPlaying(!playing);
$('timeline').oninput=()=>{setPlaying(false);phase=Number($('timeline').value)/1000;render();};
$('strength').oninput=()=>{$('strength-value').value=Number($('strength').value).toFixed(1)+'%';render();};
$('duration').oninput=()=>{$('duration-value').value=$('duration').value+' s';};
$('motion').onchange=()=>{phase=0;render();};
$('invert-depth').onclick=()=>{inverted=!inverted;$('invert-depth').textContent=inverted?'Restore depth':'Reverse depth';render();};
$('reset-view').onclick=()=>{phase=0;pointer=[0,0];focus=.5;inverted=false;$('invert-depth').textContent='Reverse depth';$('strength').value='1.8';$('strength-value').value='1.8%';setView('motion');render();};
$('depth-download').onclick=()=>depthMap?.canvas.toBlob(blob=>save(blob,'-depth.png'),'image/png');
function photoPoint(e){const r=canvas.getBoundingClientRect(),scale=Math.min(r.width/canvas.width,r.height/canvas.height),w=canvas.width*scale,h=canvas.height*scale;const x=(e.clientX-r.left-(r.width-w)/2)/w,y=(e.clientY-r.top-(r.height-h)/2)/h;return x>=0&&x<=1&&y>=0&&y<=1?[x,y]:null;}
canvas.onpointermove=e=>{if(!recording&&view==='motion'){const p=photoPoint(e);if(p)pointer=[(p[0]-.5)*2,-(p[1]-.5)*2];}};
canvas.onpointerleave=()=>{pointer=[0,0];};
canvas.onclick=e=>{if(!ready||recording||view==='depth')return;const p=photoPoint(e);if(p){const x=Math.min(depthMap.width-1,Math.floor(p[0]*depthMap.width)),y=Math.min(depthMap.height-1,Math.floor(p[1]*depthMap.height));focus=depthMap.data[y*depthMap.width+x]/255;status('Focus point set. That depth stays steadier as the camera moves.');render();}};
function editControls(){
  const visible=ready&&view==='depth';$('depth-edit-tools').hidden=!visible;
  $('stage').classList.toggle('editing-depth',visible&&!compareDepth&&!recording);
  $('brush-cursor').hidden=true;
  for(const id of ['brush-closer','brush-farther','brush-size'])$(id).disabled=!visible||recording||compareDepth;
  $('depth-undo').disabled=!ready||recording||!depthBrush?.history.length;
  $('depth-reset').disabled=!ready||recording||!depthBrush?.changed;
  $('depth-compare').disabled=!ready||recording||!depthBrush?.changed;
  $('depth-compare').setAttribute('aria-pressed',String(compareDepth));
  $('depth-compare').textContent=compareDepth?'Return to corrected depth':'Show automatic depth';
}
function refreshEditedDepth(){
  if(!depthBrush||!depthMap?.canvas)return;
  const data=compareDepth?depthBrush.original:depthBrush.data;
  depthMap.data=data;
  const pixels=new ImageData(depthMap.width,depthMap.height);
  for(let i=0;i<data.length;i++){pixels.data[i*4]=pixels.data[i*4+1]=pixels.data[i*4+2]=data[i];pixels.data[i*4+3]=255;}
  depthMap.canvas.getContext('2d').putImageData(pixels,0,0);
  if(depthTexture){gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,depthTexture);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,depthMap.canvas);}
  render();
}
function finishDepthStroke(cancelled=false){
  if(paintingPointer===null)return;
  const id=paintingPointer;paintingPointer=null;
  if(cancelled)depthBrush?.cancel();else depthBrush?.finish();
  if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
  refreshEditedDepth();editControls();
}
function brushAt(event){
  const p=photoPoint(event);if(!p)return;
  const r=canvas.getBoundingClientRect(),scale=Math.min(r.width/canvas.width,r.height/canvas.height),size=Number($('brush-size').value);
  const rx=size/2/(canvas.width*scale)*depthMap.width,ry=size/2/(canvas.height*scale)*depthMap.height;
  if(depthBrush.paint(p[0]*(depthMap.width-1),p[1]*(depthMap.height-1),rx,ry))refreshEditedDepth();
}
function cursorAt(event){
  const p=photoPoint(event),cursor=$('brush-cursor');
  if(!p||!ready||view!=='depth'||recording||compareDepth){cursor.hidden=true;return;}
  const r=$('stage').getBoundingClientRect(),size=Number($('brush-size').value);cursor.style.left=(event.clientX-r.left)+'px';cursor.style.top=(event.clientY-r.top)+'px';cursor.style.width=cursor.style.height=size+'px';cursor.hidden=false;
}
canvas.addEventListener('pointerdown',e=>{
  if(!ready||recording||view!=='depth'||compareDepth||e.button!==0||paintingPointer!==null||!photoPoint(e))return;
  e.preventDefault();setPlaying(false);pointer=[0,0];paintingPointer=e.pointerId;canvas.setPointerCapture(e.pointerId);
  depthBrush.begin(brushDirection*(inverted?-1:1));brushAt(e);cursorAt(e);
});
canvas.addEventListener('pointermove',e=>{cursorAt(e);if(e.pointerId===paintingPointer)brushAt(e);});
canvas.addEventListener('pointerup',e=>{if(e.pointerId===paintingPointer)finishDepthStroke();});
canvas.addEventListener('pointercancel',e=>{if(e.pointerId===paintingPointer)finishDepthStroke(true);});
canvas.addEventListener('lostpointercapture',e=>{if(e.pointerId===paintingPointer)finishDepthStroke();});
canvas.addEventListener('pointerleave',()=>{$('brush-cursor').hidden=true;});
for(const [id,direction] of [['brush-closer',1],['brush-farther',-1]])$(id).onclick=()=>{
  finishDepthStroke();brushDirection=direction;$('brush-closer').setAttribute('aria-pressed',String(direction===1));$('brush-farther').setAttribute('aria-pressed',String(direction===-1));
};
$('brush-size').oninput=()=>{$('brush-size-value').value=$('brush-size').value+' px';};
$('depth-undo').onclick=()=>{finishDepthStroke();depthBrush.undo();compareDepth=false;refreshEditedDepth();editControls();};
$('depth-reset').onclick=()=>{finishDepthStroke();depthBrush.reset();compareDepth=false;refreshEditedDepth();editControls();};
$('depth-compare').onclick=()=>{finishDepthStroke();compareDepth=!compareDepth;refreshEditedDepth();editControls();};
document.addEventListener('keydown',e=>{if(ready&&view==='depth'&&!recording&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'&&!['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)){e.preventDefault();$('depth-undo').click();}});
function save(blob,suffix){if(!blob)return;const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=filename.replace(/\.[^.]+$/,'')+suffix;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
$('download').onclick=()=>{render();canvas.toBlob(blob=>save(blob,'-postcard.png'),'image/png');};
$('export-loop').onclick=()=>{
  if(!ready||recording)return;
  const mime=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));
  if(!mime){status('Video export is unavailable in this browser. Save a frame instead.',true);return;}
  finishDepthStroke();const previous={phase,view,pointer:[...pointer],playing,compareDepth};compareDepth=false;refreshEditedDepth();recording=true;setPlaying(false);pointer=[0,0];view='motion';controls();render(0);
  const stream=canvas.captureStream(30),chunks=[];let recorder;
  const restore=()=>{recording=false;compareDepth=previous.compareDepth;refreshEditedDepth();phase=previous.phase;view=previous.view;pointer=previous.pointer;setPlaying(previous.playing);controls();setView(view);stream.getTracks().forEach(t=>t.stop());};
  try{recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:8_000_000});}catch(error){restore();status('Export could not start: '+error.message,true);return;}
  recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
  let failed=false;recorder.onerror=()=>{failed=true;restore();status('Video export failed. Save a frame or try again.',true);};
  recorder.onstop=()=>{restore();if(!failed){save(new Blob(chunks,{type:mime}),'-motion.webm');status('Motion loop exported.');}};
  recorder.start();const duration=Number($('duration').value)*1000,started=performance.now();
  const capture=now=>{if(!recording)return;const p=Math.min(1,(now-started)/duration);render(p);status(`Exporting motion ${Math.round(p*100)}%. Keep this tab visible.`);if(p<1)requestAnimationFrame(capture);else recorder.stop();};requestAnimationFrame(capture);
};
$('open-camera').onclick=async()=>{try{cameraStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'},audio:false});$('camera-preview').srcObject=cameraStream;$('camera-dialog').showModal();await $('camera-preview').play();}catch(error){cameraStream?.getTracks().forEach(t=>t.stop());status('Camera unavailable. Choose a photo instead.',true);}};
function closeCamera(){cameraStream?.getTracks().forEach(t=>t.stop());cameraStream=null;$('camera-dialog').close();}
$('close-camera').onclick=closeCamera;$('camera-dialog').addEventListener('cancel',closeCamera);
$('capture').onclick=async()=>{const v=$('camera-preview');if(!v.videoWidth)return;const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;c.getContext('2d').drawImage(v,0,0);const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.94));closeCamera();if(blob)selectPhoto(new File([blob],'camera-photo.jpg',{type:'image/jpeg'}));};
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();ready=false;setPlaying(false);controls();status('The graphics context was lost. Reload and open your photo again.',true);});
window.addEventListener('pagehide',()=>{resetWorker();clearTimeout(timer);cancelAnimationFrame(frameId);cameraStream?.getTracks().forEach(t=>t.stop());});
controls();requestAnimationFrame(animate);if(!gl)status('WebGL2 is unavailable. Enable hardware acceleration and reload.',true);
