import { pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

const $ = (id) => document.getElementById(id);
const canvas = $('scene');
const gl = canvas.getContext('webgl2', { alpha: false, preserveDrawingBuffer: true, antialias: true });
let estimator = null;
let imageTexture = null;
let depthTexture = null;
let pointer = [0, 0];
let strength = 0.06;
let showDepth = false;
let invertDepth = false;
let imageReady = false;
let cameraStream = null;
let program = null;
let uniforms = {};
let file = null;
let previewUrl = null;

function status(text, error = false) { $('status').textContent = text; $('status').style.color = error ? '#ff9e93' : ''; }

function shader(type, source) {
  const item = gl.createShader(type); gl.shaderSource(item, source); gl.compileShader(item);
  if (!gl.getShaderParameter(item, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(item));
  return item;
}

function setupGL() {
  if (!gl) throw new Error('This browser does not support WebGL2. Try a current version of Chrome, Edge, or Safari.');
  const vertex = shader(gl.VERTEX_SHADER, `#version 300 es
    in vec2 a_position; out vec2 v_uv;
    void main(){ v_uv=a_position*.5+.5; gl_Position=vec4(a_position,0.,1.); }`);
  const fragment = shader(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float; in vec2 v_uv; out vec4 outColor;
    uniform sampler2D u_image; uniform sampler2D u_depth; uniform vec2 u_pointer;
    uniform float u_strength; uniform bool u_showDepth; uniform bool u_invertDepth;
    void main(){
      float d0=texture(u_depth,v_uv).r; float d=u_invertDepth?1.-d0:d0;
      if(u_showDepth){ outColor=vec4(vec3(d),1.); return; }
      vec2 offset=(d-.5)*u_pointer*u_strength;
      vec2 uv=clamp(v_uv+offset,vec2(.002),vec2(.998));
      vec4 color=texture(u_image,uv);
      float vignette=1.-smoothstep(.2,.85,dot((v_uv-.5)*vec2(.78,1.),(v_uv-.5)*vec2(.78,1.)));
      outColor=vec4(color.rgb*vignette,color.a);
    }`);
  program = gl.createProgram(); gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,1,1]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'a_position'); gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  uniforms = { image: gl.getUniformLocation(program, 'u_image'), depth: gl.getUniformLocation(program, 'u_depth'), pointer: gl.getUniformLocation(program, 'u_pointer'), strength: gl.getUniformLocation(program, 'u_strength'), showDepth: gl.getUniformLocation(program, 'u_showDepth'), invertDepth: gl.getUniformLocation(program, 'u_invertDepth') };
}

function uploadImage(img) {
  if (!program) setupGL();
  const maxSize = 1400; const scale = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight));
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  gl.viewport(0, 0, canvas.width, canvas.height);
  imageTexture = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, imageTexture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  gl.uniform1i(uniforms.image, 0);
}

function uploadDepth(depth) {
  depthTexture = gl.createTexture(); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, depthTexture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const depthCanvas = document.createElement('canvas'); depthCanvas.width = depth.width; depthCanvas.height = depth.height;
  const depthCtx = depthCanvas.getContext('2d'); const pixels = new ImageData(depth.width, depth.height);
  for (let i = 0; i < depth.width * depth.height; i++) {
    const offset = i * 4; const value = depth.data[i];
    pixels.data[offset] = pixels.data[offset + 1] = pixels.data[offset + 2] = value; pixels.data[offset + 3] = 255;
  }
  depthCtx.putImageData(pixels, 0, 0);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, depthCanvas);
  gl.uniform1i(uniforms.depth, 1); render();
}

function render() {
  if (!imageReady || !gl) return;
  gl.useProgram(program); gl.viewport(0, 0, canvas.width, canvas.height);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, imageTexture);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, depthTexture);
  gl.uniform2f(uniforms.pointer, pointer[0], pointer[1]); gl.uniform1f(uniforms.strength, strength);
  gl.uniform1i(uniforms.showDepth, showDepth ? 1 : 0); gl.uniform1i(uniforms.invertDepth, invertDepth ? 1 : 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

async function readImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = url; await image.decode(); return image;
  } finally { URL.revokeObjectURL(url); }
}

async function makePostcard() {
  if (!file) return;
  $('create').disabled = true; $('loading').hidden = false; $('empty').hidden = true; $('stage-state').textContent = 'ESTIMATING DEPTH';
  $('photo-preview').hidden = true;
  try {
    if (!estimator) {
      status('Loading Depth Anything V2. First model download can take a minute…');
      estimator = await pipeline('depth-estimation', 'onnx-community/depth-anything-v2-small');
    }
    status('Estimating near and far regions on this device…');
    const url = URL.createObjectURL(file);
    let result;
    try { result = await estimator(url); } finally { URL.revokeObjectURL(url); }
    const image = await readImage(file); uploadImage(image); uploadDepth(result.depth);
    imageReady = true; render(); $('tools').hidden = false; $('loading').hidden = true; $('photo-preview').hidden = true;
    $('stage-state').textContent = 'DEPTH MAP READY'; status('Move over the image to drift through the scene.');
  } catch (error) {
    $('loading').hidden = true; $('empty').hidden = false; $('photo-preview').hidden = !previewUrl; $('stage-state').textContent = 'COULD NOT ESTIMATE DEPTH';
    status(error.message || 'Depth estimation failed. Refresh and try another image.', true);
  } finally { $('create').disabled = !file; }
}

$('photo-input').addEventListener('change', () => {
  file = $('photo-input').files?.[0] || null; $('create').disabled = !file || !gl; imageReady = false;
  $('tools').hidden = true;
  if (file) {
    $('empty').hidden = false; $('empty').classList.add('has-preview'); $('empty').querySelector('strong').textContent = file.name;
    if (previewUrl) URL.revokeObjectURL(previewUrl); previewUrl = URL.createObjectURL(file); $('photo-preview').src = previewUrl; $('photo-preview').hidden = false;
    status('Ready to build your depth postcard.');
  }
});
$('create').addEventListener('click', makePostcard);
$('open-camera').addEventListener('click', async () => {
  try {
    cameraStream?.getTracks().forEach((track) => track.stop());
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    const preview = $('camera-preview'); preview.srcObject = cameraStream; preview.hidden = false; await preview.play();
    if (preview.readyState < 2) await new Promise((resolve) => preview.addEventListener('loadeddata', resolve, { once: true }));
    $('capture').disabled = false; status('Camera ready. Frame a foreground and background, then capture.');
  } catch { status('Camera is unavailable. Choose an image file instead.', true); }
});
$('capture').addEventListener('click', async () => {
  const video = $('camera-preview'); const frame = document.createElement('canvas'); frame.width = video.videoWidth; frame.height = video.videoHeight;
  frame.getContext('2d').drawImage(video, 0, 0); const blob = await new Promise((resolve) => frame.toBlob(resolve, 'image/jpeg', .93));
  file = new File([blob], `depth-postcard-${Date.now()}.jpg`, { type: 'image/jpeg' }); $('create').disabled = !gl; imageReady = false; $('tools').hidden = true;
  if (previewUrl) URL.revokeObjectURL(previewUrl); previewUrl = URL.createObjectURL(file); $('photo-preview').src = previewUrl; $('photo-preview').hidden = false;
  $('empty').hidden = false; $('empty').classList.add('has-preview'); $('empty').querySelector('strong').textContent = 'Captured frame';
  video.hidden = true; $('capture').disabled = true; cameraStream?.getTracks().forEach((track) => track.stop()); status('Frame captured. Estimate its depth to continue.');
});
canvas.addEventListener('pointermove', (event) => {
  const rect = canvas.getBoundingClientRect(); pointer = [((event.clientX - rect.left) / rect.width - .5) * 2, -((event.clientY - rect.top) / rect.height - .5) * 2]; render();
});
canvas.addEventListener('pointerleave', () => { pointer = [0, 0]; render(); });
$('strength').addEventListener('input', () => { strength = Number($('strength').value) / 100; $('strength-value').value = `${$('strength').value}%`; render(); });
$('toggle-depth').addEventListener('click', () => { showDepth = !showDepth; $('toggle-depth').textContent = showDepth ? 'Return to parallax' : 'Inspect depth map'; render(); });
$('invert-depth').addEventListener('click', () => { invertDepth = !invertDepth; $('invert-depth').textContent = invertDepth ? 'Restore depth direction' : 'Flip near / far'; render(); });
$('reset-view').addEventListener('click', () => { pointer = [0, 0]; strength = 0.06; $('strength').value = '6'; $('strength-value').value = '6%'; render(); });
$('download').addEventListener('click', () => canvas.toBlob((blob) => {
  if (!blob) return; const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'depth-postcard.png'; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}, 'image/png'));

$('export-loop').disabled = !('MediaRecorder' in window) || !canvas.captureStream;
$('export-loop').addEventListener('click', () => {
  if (!imageReady || !canvas.captureStream || !('MediaRecorder' in window)) return;
  const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) { status('This browser cannot export WebM video. Save the PNG postcard instead.', true); return; }
  const oldPointer = [...pointer]; const oldShowDepth = showDepth; showDepth = false; render();
  const stream = canvas.captureStream(30); const chunks = []; const recorder = new MediaRecorder(stream, { mimeType });
  const duration = 4200; const started = performance.now(); $('export-loop').disabled = true; status('Recording a 4-second camera drift…');
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  recorder.onerror = () => { stream.getTracks().forEach((track) => track.stop()); $('export-loop').disabled = false; status('Video export failed. You can still save the PNG.', true); };
  recorder.onstop = () => {
    stream.getTracks().forEach((track) => track.stop()); pointer = oldPointer; showDepth = oldShowDepth; render(); $('export-loop').disabled = false;
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob(chunks, { type: mimeType })); link.download = 'depth-postcard-loop.webm'; link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1500); status('Motion loop saved as a WebM video.');
  };
  recorder.start();
  const animate = (now) => {
    const progress = Math.min(1, (now - started) / duration); const angle = progress * Math.PI * 2;
    pointer = [Math.sin(angle) * .9, Math.sin(angle * 2) * .22]; render();
    if (progress < 1) requestAnimationFrame(animate); else recorder.stop();
  };
  requestAnimationFrame(animate);
});

if (!gl) status('This browser does not support WebGL2. Try a recent desktop browser.', true);
