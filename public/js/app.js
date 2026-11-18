import {setupGeneration} from './generation.js';
import {pinchRatio, pinchState, FingerTracker} from './gestures.mjs';
import {generate3dMeshFromRgba, buildGlb} from './transform3d.mjs';
import {beautifyStroke, beautifyAllStrokes} from './beautifier.mjs';
import {PuppetStage} from './puppetStage.mjs';
const $ = id => document.getElementById(id);
const paint=$('paint'), ctx=paint.getContext('2d'), overlay=$('overlay'), hud=overlay.getContext('2d');
const video=$('video');
const tracker=new FingerTracker();
let model=null, stream=null, running=false, frame=0, lastTime=-1;
let pinching=false, point=null, active=null, strokes=[], pointerId=null;
const palette=['#6c4cff','#ff5678','#ffb62e','#21b892','#309bff','#252538'];
for(const color of palette){const b=document.createElement('button');b.className='swatch';b.style.background=color;b.title=color;b.setAttribute('aria-label',`Use ${color}`);b.onclick=()=>{$('color').value=color;};$('palette').append(b);}
function status(text){$('status').textContent=text;}
function finish(){
  if(active && active.points.length >= 3 && $('autoClean')?.checked && active.brush !== 'eraser'){
    const prior = strokes.filter(s => s !== active);
    const cleaned = beautifyStroke(active, prior);
    active.points = cleaned.points;
    redraw();
    if(cleaned.regularizedType === 'line'){
      status('Cleaned up line & snapped corners.');
    } else if(cleaned.regularizedType === 'circle'){
      status('Cleaned loop into smooth circle.');
    }
  }
  active=null;
  pinching=false;
}
function resetTracking(){finish();point=null;tracker.reset();hud.clearRect(0,0,1280,720);}
function mark(p,previous,s){
  ctx.save();ctx.globalCompositeOperation=s.brush==='eraser'?'destination-out':'source-over';
  ctx.strokeStyle=s.color;ctx.fillStyle=s.color;ctx.lineWidth=s.size;ctx.lineCap='round';ctx.lineJoin='round';
  if(s.brush==='glow'){ctx.shadowColor=s.color;ctx.shadowBlur=s.size*1.8;}
  ctx.beginPath();if(previous){ctx.moveTo(previous.x,previous.y);ctx.lineTo(p.x,p.y);ctx.stroke();}else{ctx.arc(p.x,p.y,s.size/2,0,Math.PI*2);ctx.fill();}ctx.restore();
}
function draw(p){
  if(active && active.points.at(-1)?.x===p.x && active.points.at(-1)?.y===p.y)return;
  if(!active){active={color:$('color').value,size:Number($('size').value),brush:$('brush').value,points:[]};strokes.push(active);}
  mark(p,active.points.at(-1),active);active.points.push({...p});$('hint').hidden=true;
}
function redraw(){ctx.clearRect(0,0,1280,720);for(const s of strokes)s.points.forEach((p,i)=>mark(p,s.points[i-1],s));}
function undo(){finish();strokes.pop();redraw();}
function stop(){running=false;cancelAnimationFrame(frame);stream?.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;resetTracking();$('camera').textContent='Start camera';$('timing').textContent='';status('Camera stopped.');}
async function loadModel(){
  if(model)return;
  status('Loading hand tracker…');
  const {FilesetResolver,HandLandmarker}=await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs');
  const vision=await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm');
  const options={baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'},runningMode:'VIDEO',numHands:1,minHandDetectionConfidence:.6,minHandPresenceConfidence:.6,minTrackingConfidence:.6};
  try{model=await HandLandmarker.createFromOptions(vision,{...options,baseOptions:{...options.baseOptions,delegate:'GPU'}});}catch{model=await HandLandmarker.createFromOptions(vision,options);}
}
async function populateCameras() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoDevices = devices.filter(d => d.kind === 'videoinput');
    const select = $('cameraSelect');
    if (!select) return;
    const currentVal = select.value;
    select.innerHTML = '';

    if (videoDevices.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Default Camera';
      select.appendChild(opt);
      return;
    }

    videoDevices.forEach((device, index) => {
      const opt = document.createElement('option');
      opt.value = device.deviceId;
      let label = device.label || `Camera ${index + 1}`;
      if (label.toLowerCase().includes('iphone')) label = `📱 ${label}`;
      if (label.toLowerCase().includes('desk')) label = `📐 ${label}`;
      opt.textContent = label;
      select.appendChild(opt);
    });

    if (currentVal && Array.from(select.options).some(o => o.value === currentVal)) {
      select.value = currentVal;
    }
  } catch (err) {
    console.warn('Could not enumerate cameras:', err);
  }
}

async function start(targetDeviceId = null){
  $('camera').disabled=true;
  try{
    if(!navigator.mediaDevices?.getUserMedia)throw new Error('Camera access needs localhost or HTTPS. Run npm run dev and open localhost:8002.');
    await loadModel();
    const deviceId = targetDeviceId || $('cameraSelect')?.value;
    const videoConstraints = {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' })
    };
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
    }
    stream=await navigator.mediaDevices.getUserMedia({audio:false,video:videoConstraints});
    video.srcObject=stream;await video.play();
    $('mouse').checked=false;pointerId=null;resetTracking();running=true;lastTime=-1;$('hint').hidden=true;$('camera').textContent='Stop camera';
    stream.getVideoTracks()[0].addEventListener('ended',()=>{if(running)stop();});
    await populateCameras();
    loop();
  }catch(error){stop();status(`Could not start: ${error.message}. Check camera permissions and internet, then retry.`);}
  finally{$('camera').disabled=false;}
}
function loop(){
  if(!running)return;
  try{
    if(video.readyState>=2 && video.currentTime!==lastTime){
      lastTime=video.currentTime;const t=performance.now();const result=model.detectForVideo(video,t);
      $('timing').textContent=`Tracking ${Math.round(performance.now()-t)} ms`;
      if(!$('mouse').checked){
        hud.clearRect(0,0,1280,720);const hand=result.landmarks?.[0];
        if(!hand){
          resetTracking();
          status('No hand visible. hold one hand in front of the camera.');
          if(puppetMode) $('puppetStatus').textContent = 'Hold your hand in camera view to puppet.';
        }else{
          if(puppetMode && puppetStage){
            puppetStage.updateHandPose(hand);
            $('puppetStatus').textContent = 'Puppeteering 3D character in real time (60 FPS)!';
            // Render hand guide on overlay
            for(const pt of hand){hud.fillStyle='#00ffcc';hud.beginPath();hud.arc((1-pt.x)*1280,pt.y*720,3,0,Math.PI*2);hud.fill();}
          }else{
            const next={x:(1-hand[8].x)*1280,y:hand[8].y*720};
            const tracked=tracker.update(next,t,{smoothing:Number($('smoothing').value),deadZone:Number($('deadZone').value),jumpDistance:Number($('jumpDistance').value)});
            point=tracked.point;
            if(!point){resetTracking();frame=requestAnimationFrame(loop);return;}
            if(tracked.breakStroke)finish();
            const pressed=pinchState(pinchRatio(hand,video.videoWidth,video.videoHeight),pinching,Number($('threshold').value));
            if(tracked.breakStroke){status('Tracking jump detected. Hold your hand steady.');}
            else if(pressed){pinching=true;draw(point);status('Pinching. drawing');}else{finish();status('Hand tracked. pinch thumb + index to paint');}
            hud.strokeStyle=pressed?'#21b892':'#6c4cff';hud.lineWidth=3;hud.beginPath();hud.arc(point.x,point.y,Math.max(9,Number($('size').value)/2),0,Math.PI*2);hud.stroke();
            for(const i of [4,8]){hud.fillStyle='#6c4cff';hud.beginPath();hud.arc((1-hand[i].x)*1280,hand[i].y*720,4,0,Math.PI*2);hud.fill();}
          }
        }
      }
    }
  }catch(error){stop();status(`Tracking stopped: ${error.message}. Try restarting the camera.`);return;}
  frame=requestAnimationFrame(loop);
}
$('deadZone').oninput=()=>{$('deadZoneValue').textContent=`${$('deadZone').value} px`;};
$('jumpDistance').oninput=()=>{$('jumpValue').textContent=`${$('jumpDistance').value} px`;};
$('camera').onclick=()=>running?stop():start();
$('size').oninput=()=>{$('sizeValue').textContent=`${$('size').value} px`;};
$('showCamera').onchange=()=>{video.style.visibility=$('showCamera').checked?'visible':'hidden';};
$('mouse').onchange=()=>{pointerId=null;resetTracking();status($('mouse').checked?'Mouse mode. drag on the canvas to paint.':'Pinch thumb + index to paint.');};
$('undo').onclick=undo;
$('cleanDrawing').onclick=()=>{
  if(!strokes.length)return;
  strokes = beautifyAllStrokes(strokes);
  redraw();
  status('Entire drawing regularized: lines straightened and corners snapped.');
};
$('clear').onclick=()=>{if(strokes.length && confirm('Clear the entire painting?')){finish();strokes=[];redraw();}};
$('save').onclick=()=>{const out=document.createElement('canvas');out.width=1280;out.height=720;const c=out.getContext('2d');c.fillStyle='#ffffff';c.fillRect(0,0,1280,720);c.drawImage(paint,0,0);const a=document.createElement('a');a.download=`airpen-${Date.now()}.png`;a.href=out.toDataURL('image/png');a.click();};
const stage=$('stage');
function pointerPoint(e){const r=stage.getBoundingClientRect();return{x:(e.clientX-r.left)/r.width*1280,y:(e.clientY-r.top)/r.height*720};}
stage.addEventListener('pointerdown',e=>{if(!$('mouse').checked||e.button!==0)return;e.preventDefault();stage.setPointerCapture(e.pointerId);pointerId=e.pointerId;finish();draw(pointerPoint(e));});
stage.addEventListener('pointermove',e=>{if($('mouse').checked&&pointerId===e.pointerId)draw(pointerPoint(e));});
for(const name of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(name,e=>{if(pointerId===e.pointerId){pointerId=null;finish();}});
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();undo();}});
window.addEventListener('pagehide',stop);

// Clean neutral sketch replay excludes webcam, glow, and tracking overlays.
// Erasers are replayed onto transparency before compositing onto white.
setupGeneration(()=>{
  finish();
  const mask=document.createElement('canvas');mask.width=1280;mask.height=720;
  const m=mask.getContext('2d');
  for(const stroke of strokes){
    m.globalCompositeOperation=stroke.brush==='eraser'?'destination-out':'source-over';
    m.strokeStyle='#000000';m.fillStyle='#000000';m.lineWidth=stroke.size;m.lineCap='round';m.lineJoin='round';
    stroke.points.forEach((p,i)=>{m.beginPath();if(i){m.moveTo(stroke.points[i-1].x,stroke.points[i-1].y);m.lineTo(p.x,p.y);m.stroke();}else{m.arc(p.x,p.y,stroke.size/2,0,Math.PI*2);m.fill();}});
  }
  const pixels=m.getImageData(0,0,1280,720).data;
  let hasInk=false;for(let i=3;i<pixels.length;i+=4)if(pixels[i]>0){hasInk=true;break;}
  if(!hasInk)return null;
  m.globalCompositeOperation='destination-over';m.fillStyle='#ffffff';m.fillRect(0,0,1280,720);
  return mask.toDataURL('image/png');
});

// On-Device 3D Mesh Synthesis Engine
let currentGlbUrl = null;
let currentMeshData = null;
let currentTextureBlobUrl = null;
let puppetStage = null;
let puppetMode = false;

async function transformCanvasTo3d() {
  finish();
  const imgData = ctx.getImageData(0, 0, 1280, 720);
  let hasContent = false;
  for (let i = 3; i < imgData.data.length; i += 4) {
    if (imgData.data[i] > 20) { hasContent = true; break; }
  }
  if (!hasContent) {
    status('Draw something on the canvas first, or select a preset / upload an image!');
    return;
  }

  status('Synthesizing 3D mesh on-device…');
  $('transformBtn').disabled = true;

  try {
    const t0 = performance.now();
    const blob = await new Promise(res => paint.toBlob(res, 'image/png'));
    const imageBytes = new Uint8Array(await blob.arrayBuffer());

    const depth = Number($('transformDepth').value);
    const detailBoost = Number($('transformDetail').value);
    const mode = $('transformMode').value;

    const mesh = generate3dMeshFromRgba(imgData.data, 1280, 720, {
      depth,
      mode,
      detailBoost,
      targetRes: 140
    });
    currentMeshData = mesh;

    if (currentTextureBlobUrl) URL.revokeObjectURL(currentTextureBlobUrl);
    currentTextureBlobUrl = URL.createObjectURL(blob);

    const glb = buildGlb({
      positions: mesh.positions,
      normals: mesh.normals,
      uvs: mesh.uvs,
      indices: mesh.indices,
      imageBytes
    });

    const elapsed = Math.round(performance.now() - t0);
    const vertCount = mesh.positions.length / 3;
    const triCount = mesh.indices.length / 3;

    if (currentGlbUrl) URL.revokeObjectURL(currentGlbUrl);
    const glbBlob = new Blob([glb], { type: 'model/gltf-binary' });
    currentGlbUrl = URL.createObjectURL(glbBlob);

    $('transformViewer').src = currentGlbUrl;
    $('transformDownload').href = currentGlbUrl;
    $('transformTiming').textContent = `Generated in ${elapsed} ms (${vertCount.toLocaleString()} verts, ${triCount.toLocaleString()} tris)`;
    $('transformResult').hidden = false;
    status('3D object transformed! Click Puppet to bring it to life.');
  } catch (err) {
    status(`3D transform failed: ${err.message}`);
  } finally {
    $('transformBtn').disabled = false;
  }
}

function loadImageOntoCanvas(src) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    finish();
    strokes = [];
    ctx.clearRect(0, 0, 1280, 720);
    $('hint').hidden = true;

    const scale = Math.min(1000 / img.width, 620 / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    const dx = (1280 - dw) / 2;
    const dy = (720 - dh) / 2;
    ctx.drawImage(img, dx, dy, dw, dh);

    strokes.push({ brush: 'ink', color: '#000000', size: 1, points: [{ x: dx, y: dy }, { x: dx + dw, y: dy + dh }] });
    status('Image loaded. Generating 3D transformation…');
    transformCanvasTo3d();
  };
  img.src = src;
}

$('transformBtn').onclick = transformCanvasTo3d;
$('transformDepth').onchange = () => { if (!$('transformResult').hidden) transformCanvasTo3d(); };
$('transformDetail').onchange = () => { if (!$('transformResult').hidden) transformCanvasTo3d(); };
$('transformMode').onchange = () => { if (!$('transformResult').hidden) transformCanvasTo3d(); };

$('puppetBtn').onclick = async () => {
  if (!currentMeshData) {
    await transformCanvasTo3d();
  }
  if (!currentMeshData) return;

  if (!puppetStage) {
    puppetStage = new PuppetStage($('threeCanvas'), video);
  }
  puppetStage.loadCharacter(currentMeshData, currentTextureBlobUrl);
  puppetStage.setBonesVisible($('showSkeleton').checked);
  puppetStage.setArMode($('arMode').checked);

  $('puppetContainer').hidden = false;
  puppetMode = true;

  if (!running) {
    status('Auto-starting camera for 3D puppet control…');
    start();
  } else {
    status('Puppet mode active! Move your hand in front of camera to animate 3D character.');
  }
  $('puppetStatus').textContent = 'Puppet active! Wave hand in camera view.';
  $('puppetContainer').scrollIntoView({ behavior: 'smooth' });
};

$('exitPuppetBtn').onclick = () => {
  puppetMode = false;
  $('puppetContainer').hidden = true;
  status('Exited puppet mode. Back to drawing studio.');
};

$('resetPoseBtn').onclick = () => {
  puppetStage?.resetPose();
  status('3D Puppet pose reset to rest position.');
};

$('showSkeleton').onchange = () => {
  puppetStage?.setBonesVisible($('showSkeleton').checked);
};

$('arMode').onchange = () => {
  puppetStage?.setArMode($('arMode').checked);
};

if ($('cameraSelect')) {
  $('cameraSelect').onchange = () => {
    if (running) start($('cameraSelect').value);
  };
}

if (navigator.mediaDevices?.enumerateDevices) {
  populateCameras();
  navigator.mediaDevices.addEventListener('devicechange', populateCameras);
}

$('imageUpload').onchange = (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => loadImageOntoCanvas(ev.target.result);
  reader.readAsDataURL(file);
};

document.querySelectorAll('.sample-btn').forEach(btn => {
  btn.onclick = () => loadImageOntoCanvas(btn.dataset.src);
});
