import { FilesetResolver, ImageSegmenter } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs';

const $ = (id) => document.getElementById(id);
const input = $('photo-input');
const camera = $('camera-preview');
const canvas = $('poster');
const ctx = canvas.getContext('2d');
let sourceFiles = [];
let cutouts = [];
let cameraStream = null;
let pointer = { x: 0, y: 0 };
let animationFrame = 0;
let visionFileset = null;
let personSegmenter = null;
const themes = {
  sunset: { top: '#161c2c', mid: '#49352f', bottom: '#aa5638', glow: '#f8cc91', title: '#fff9ed', accent: '#f6d8a5' },
  noir: { top: '#07121d', mid: '#202b34', bottom: '#36505c', glow: '#a4d6dc', title: '#f2f6f7', accent: '#b6e3e5' },
  electric: { top: '#17102b', mid: '#482b62', bottom: '#a82e7a', glow: '#ff94c8', title: '#fff5fc', accent: '#ffc2e1' },
};

function status(message, error = false) {
  $('status').textContent = message;
  $('status').style.color = error ? '#ff978b' : '';
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = url;
  });
}

function inferenceImage(image, maxSize = 768) {
  const scale = Math.min(1, maxSize / Math.max(image.naturalWidth, image.naturalHeight));
  const inference = document.createElement('canvas');
  inference.width = Math.max(1, Math.round(image.naturalWidth * scale));
  inference.height = Math.max(1, Math.round(image.naturalHeight * scale));
  inference.getContext('2d').drawImage(image, 0, 0, inference.width, inference.height);
  return inference;
}

function maskCanvasFromComponent(width, height, component, confidence) {
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const outCtx = out.getContext('2d');
  const pixels = new ImageData(width, height);
  for (const i of component) {
    const offset = i * 4;
    pixels.data[offset] = pixels.data[offset + 1] = pixels.data[offset + 2] = 255;
    pixels.data[offset + 3] = confidence ? Math.round(confidence[i] * 255) : 255;
  }
  outCtx.putImageData(pixels, 0, 0);
  return out;
}

function makeCutout(image, maskCanvas, label, index) {
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  const layer = document.createElement('canvas');
  layer.width = w;
  layer.height = h;
  const layerCtx = layer.getContext('2d');
  layerCtx.drawImage(image, 0, 0, w, h);
  layerCtx.globalCompositeOperation = 'destination-in';
  layerCtx.drawImage(maskCanvas, 0, 0, w, h);
  layerCtx.globalCompositeOperation = 'source-over';
  return trimTransparentCanvas(layer, label, index);
}

function trimTransparentCanvas(layer, label, index) {
  const w = layer.width, h = layer.height;
  const layerCtx = layer.getContext('2d');
  const pixels = layerCtx.getImageData(0, 0, w, h);
  let minX = w, minY = h, maxX = 0, maxY = 0;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      if (pixels.data[(y * w + x) * 4 + 3] > 20) {
        minX = Math.min(minX, x); minY = Math.min(minY, y);
        maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      }
    }
  }
  if (maxX <= minX || maxY <= minY) return null;
  const pad = Math.round(Math.max(maxX - minX, maxY - minY) * 0.035);
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(w, maxX + pad); maxY = Math.min(h, maxY + pad);
  const crop = document.createElement('canvas');
  crop.width = maxX - minX; crop.height = maxY - minY;
  crop.getContext('2d').drawImage(layer, minX, minY, crop.width, crop.height, 0, 0, crop.width, crop.height);
  return { canvas: crop, label: label || `Cast member ${index + 1}`, depth: 0.5 + index * 0.12, scale: 1 };
}

function splitPersonMask(mask, confidence) {
  const width = mask.width, height = mask.height, total = width * height;
  const labels = mask.getAsUint8Array();
  const foreground = new Uint8Array(total);
  for (let i = 0; i < total; i++) foreground[i] = labels[i] === 0 ? 1 : 0;
  const visited = new Uint8Array(total);
  const queue = new Uint32Array(total);
  const minimumArea = Math.max(40, Math.floor(total * .0015));
  const components = [];
  for (let start = 0; start < total; start++) {
    if (!foreground[start] || visited[start]) continue;
    let head = 0, tail = 0;
    queue[tail++] = start; visited[start] = 1;
    while (head < tail) {
      const current = queue[head++], x = current % width, y = Math.floor(current / width);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const next = ny * width + nx;
        if (foreground[next] && !visited[next]) { visited[next] = 1; queue[tail++] = next; }
      }
    }
    if (tail >= minimumArea) components.push(queue.slice(0, tail));
  }
  components.sort((a, b) => b.length - a.length);
  const largest = components[0]?.length || 0;
  return components.filter((component) => component.length >= largest * .12).slice(0, 4).map((indices) => ({
    canvas: maskCanvasFromComponent(width, height, indices, confidence),
    area: indices.length,
  }));
}

async function inferCutouts(files) {
  status('Loading lightweight person segmentation…');
  if (!personSegmenter) {
    visionFileset = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm');
    personSegmenter = await ImageSegmenter.createFromOptions(visionFileset, {
      baseOptions: { modelAssetPath: 'https://huggingface.co/litert-community/MediaPipe-ImageSegmenter-Selfie-Square/resolve/main/selfie_segmenter.tflite' },
      runningMode: 'IMAGE', outputCategoryMask: true, outputConfidenceMasks: true,
    });
  }
  const results = [];
  for (let fi = 0; fi < files.length; fi++) {
    status(`Finding people in photo ${fi + 1} of ${files.length}…`);
    const dataUrl = await readFile(files[fi]);
    const image = await loadImage(dataUrl);
    const modelInput = inferenceImage(image);
    const segmentation = await new Promise((resolve, reject) => {
      try { personSegmenter.segment(modelInput, resolve); } catch (error) { reject(error); }
    });
    if (!segmentation.categoryMask) throw new Error('The segmenter did not return a person mask. Try another photo.');
    const confidence = segmentation.confidenceMasks?.[0]?.getAsFloat32Array();
    const persons = splitPersonMask(segmentation.categoryMask, confidence);
    for (const person of persons) {
      const cutout = makeCutout(image, person.canvas, `Cast member ${results.length + 1}`, results.length);
      if (cutout) { cutout.depth = Math.min(.82, .34 + results.length * .11); cutout.position = (results.length + 1) / 5; results.push(cutout); }
      if (results.length >= 4) break;
    }
    segmentation.close?.();
    if (results.length >= 4) break;
  }
  return results.slice(0, 4);
}

function buildControls() {
  const box = $('crew-controls');
  box.replaceChildren();
  cutouts.forEach((person, i) => {
    const row = document.createElement('div'); row.className = 'crew-control';
    const title = document.createElement('label'); title.innerHTML = `<span>${person.label}</span><span>layer controls</span>`;
    const controls = [
      ['Depth', 'depth', person.depth],
      ['Position', 'position', person.position],
      ['Scale', 'scale', person.scale],
    ];
    row.append(title);
    for (const [name, key, value] of controls) {
      const label = document.createElement('label'); label.innerHTML = `<span>${name}</span><span>${Math.round(value * 100)}%</span>`;
      const range = document.createElement('input'); range.type = 'range'; range.min = key === 'scale' ? '50' : '0'; range.max = key === 'scale' ? '150' : '100'; range.value = String(Math.round(value * 100));
      range.setAttribute('aria-label', `${person.label} ${name.toLowerCase()}`);
      range.addEventListener('input', () => { person[key] = Number(range.value) / 100; label.lastElementChild.textContent = `${range.value}%`; });
      row.append(label, range);
    }
    box.append(row);
  });
}

function drawBackground(time) {
  const theme = themes[$('theme-input').value] || themes.sunset;
  const g = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  g.addColorStop(0, theme.top); g.addColorStop(.48, theme.mid); g.addColorStop(1, theme.bottom);
  ctx.fillStyle = g; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const glow = ctx.createRadialGradient(canvas.width * .5, canvas.height * .52, 60, canvas.width * .5, canvas.height * .52, 650);
  glow.addColorStop(0, `${theme.glow}60`); glow.addColorStop(1, `${theme.glow}00`); ctx.fillStyle = glow; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const sweepX = ((time / 8500) % 1.5 - .25) * canvas.width;
  const sweep = ctx.createLinearGradient(sweepX - 200, 0, sweepX + 200, canvas.height);
  sweep.addColorStop(0, '#fff0d000'); sweep.addColorStop(.5, '#fff0d018'); sweep.addColorStop(1, '#fff0d000');
  ctx.fillStyle = sweep; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0a0b10aa'; ctx.fillRect(0, canvas.height * .75, canvas.width, canvas.height * .25);
}

function render(time = 0) {
  if (animationFrame) { cancelAnimationFrame(animationFrame); animationFrame = 0; }
  const theme = themes[$('theme-input').value] || themes.sunset;
  ctx.clearRect(0, 0, canvas.width, canvas.height); drawBackground(time);
  const sorted = [...cutouts].sort((a, b) => b.depth - a.depth);
  sorted.forEach((person, i) => {
    const maxH = canvas.height * (.82 - person.depth * .42) * person.scale;
    const scale = Math.min(maxH / person.canvas.height, canvas.width * .46 / person.canvas.width);
    const w = person.canvas.width * scale, h = person.canvas.height * scale;
    const baseX = canvas.width * (person.position ?? (i + 1) / (sorted.length + 1));
    const parallax = pointer.x * (person.depth - .5) * 48;
    const x = baseX - w / 2 + parallax;
    const y = canvas.height * .77 - h + pointer.y * (person.depth - .5) * 22;
    ctx.save(); ctx.shadowColor = `${theme.glow}aa`; ctx.shadowBlur = 18 + person.depth * 18;
    ctx.drawImage(person.canvas, x, y, w, h); ctx.restore();
  });
  ctx.textAlign = 'center'; ctx.fillStyle = theme.accent; ctx.font = '500 22px monospace';
  ctx.fillText(($('genre-input').value || 'A CINEMATIC EVENT').toUpperCase(), canvas.width / 2, canvas.height * .10);
  ctx.fillStyle = theme.title; ctx.font = '700 68px Georgia';
  const title = $('title-input').value.trim().toUpperCase() || 'THE PEOPLE IN THIS ROOM';
  const words = title.split(' '); let line = '', lines = [];
  for (const word of words) { const next = line ? `${line} ${word}` : word; if (ctx.measureText(next).width > canvas.width * .82 && line) { lines.push(line); line = word; } else line = next; }
  if (line) lines.push(line);
  lines.slice(0, 2).forEach((text, i) => ctx.fillText(text, canvas.width / 2, canvas.height * (.17 + i * .068)));
  ctx.fillStyle = theme.title; ctx.font = '500 16px monospace';
  ctx.fillText('A FILM BY THE PEOPLE WHO WERE THERE', canvas.width / 2, canvas.height * .94);
  if (cutouts.length) animationFrame = requestAnimationFrame(render);
}

function setFiles(files) {
  sourceFiles = [...files].filter((file) => file.type.startsWith('image/')).slice(0, 4);
  cutouts = [];
  $('empty-state').hidden = false; $('download').hidden = true; $('crew-controls').replaceChildren(); $('poster-state').textContent = 'AWAITING YOUR CAST';
  $('make-poster').disabled = sourceFiles.length === 0;
  status(sourceFiles.length ? `${sourceFiles.length} photo${sourceFiles.length === 1 ? '' : 's'} ready. Cut out the cast.` : 'Choose a photo to begin.');
}

input.addEventListener('change', () => setFiles(input.files));
$('dropzone').addEventListener('dragover', (event) => { event.preventDefault(); $('dropzone').classList.add('dragging'); });
$('dropzone').addEventListener('dragleave', () => $('dropzone').classList.remove('dragging'));
$('dropzone').addEventListener('drop', (event) => { event.preventDefault(); $('dropzone').classList.remove('dragging'); setFiles(event.dataTransfer.files); });
$('open-camera').addEventListener('click', async () => {
  try {
    cameraStream?.getTracks().forEach((track) => track.stop());
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
    camera.srcObject = cameraStream; camera.hidden = false; await camera.play();
    if (camera.readyState < 2) await new Promise((resolve) => camera.addEventListener('loadeddata', resolve, { once: true }));
    $('capture').disabled = false;
    status('Camera ready. Gather your cast and capture a frame.');
  } catch { status('Camera unavailable. Use the photo upload instead.', true); }
});
$('capture').addEventListener('click', async () => {
  const frame = document.createElement('canvas'); frame.width = camera.videoWidth; frame.height = camera.videoHeight;
  frame.getContext('2d').drawImage(camera, 0, 0);
  const blob = await new Promise((resolve) => frame.toBlob(resolve, 'image/jpeg', .92));
  if (!blob) { status('Could not capture this camera frame. Try the upload instead.', true); return; }
  setFiles([new File([blob], `framebreak-${Date.now()}.jpg`, { type: 'image/jpeg' })]);
  cameraStream?.getTracks().forEach((track) => track.stop()); camera.hidden = true; $('capture').disabled = true;
});
$('title-input').addEventListener('input', () => cutouts.length && render(performance.now()));
$('genre-input').addEventListener('change', () => cutouts.length && render(performance.now()));
$('theme-input').addEventListener('change', () => cutouts.length && render(performance.now()));
canvas.addEventListener('pointermove', (event) => {
  const rect = canvas.getBoundingClientRect(); pointer.x = ((event.clientX - rect.left) / rect.width - .5) * 2; pointer.y = ((event.clientY - rect.top) / rect.height - .5) * 2;
});
canvas.addEventListener('pointerleave', () => { pointer = { x: 0, y: 0 }; });
$('make-poster').addEventListener('click', async () => {
  $('make-poster').disabled = true; $('poster-state').textContent = 'CUTTING OUT YOUR CAST';
  try {
    cutouts = await inferCutouts(sourceFiles);
    if (!cutouts.length) throw new Error('No person cutouts came back. Try a photo with people clearly visible.');
    buildControls(); $('empty-state').hidden = true; $('download').hidden = false;
    $('poster-state').textContent = `${cutouts.length} PERSON${cutouts.length === 1 ? '' : 'S'} ON THE POSTER`;
    status('The poster is ready. Adjust depth, move the cursor, then save it.');
    if (animationFrame) cancelAnimationFrame(animationFrame);
    animationFrame = requestAnimationFrame(render);
  } catch (error) {
    console.error('Framebreak cutout failed', error);
    status(`Could not make the poster. ${error?.message || String(error) || 'Try another photo.'}`, true);
    $('poster-state').textContent = 'READY WHEN YOU ARE';
  }
  finally { $('make-poster').disabled = sourceFiles.length === 0; }
});
$('download').addEventListener('click', () => {
  canvas.toBlob((blob) => {
    if (!blob) return;
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
    link.download = `${($('title-input').value || 'framebreak-poster').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
    link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }, 'image/png');
});
