import { pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';

const $ = (id) => document.getElementById(id);
const input = $('photo-input');
const camera = $('camera-preview');
const canvas = $('poster');
const ctx = canvas.getContext('2d');
let sourceFiles = [];
let cutouts = [];
let cameraStream = null;
let pointer = { x: 0, y: 0 };
let lightingFrame = 0;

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

function rawMaskCanvas(mask) {
  const out = document.createElement('canvas');
  out.width = mask.width;
  out.height = mask.height;
  const outCtx = out.getContext('2d');
  const pixels = new ImageData(mask.width, mask.height);
  const channels = mask.channels || Math.max(1, Math.floor(mask.data.length / (mask.width * mask.height)));
  for (let i = 0; i < mask.width * mask.height; i++) {
    const value = mask.data[i * channels];
    const offset = i * 4;
    pixels.data[offset] = pixels.data[offset + 1] = pixels.data[offset + 2] = 255;
    pixels.data[offset + 3] = value;
  }
  outCtx.putImageData(pixels, 0, 0);
  return out;
}

function makeCutout(image, mask, label, index) {
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  const maskCanvas = rawMaskCanvas(mask);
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

function rawImageCanvas(raw) {
  const c = document.createElement('canvas');
  c.width = raw.width; c.height = raw.height;
  const cctx = c.getContext('2d');
  const imageData = new ImageData(raw.width, raw.height);
  const channels = raw.channels || Math.max(1, Math.floor(raw.data.length / (raw.width * raw.height)));
  for (let i = 0; i < raw.width * raw.height; i++) {
    const inputOffset = i * channels, outputOffset = i * 4;
    imageData.data[outputOffset] = raw.data[inputOffset];
    imageData.data[outputOffset + 1] = raw.data[inputOffset + Math.min(1, channels - 1)];
    imageData.data[outputOffset + 2] = raw.data[inputOffset + Math.min(2, channels - 1)];
    imageData.data[outputOffset + 3] = channels >= 4 ? raw.data[inputOffset + 3] : 255;
  }
  cctx.putImageData(imageData, 0, 0);
  return c;
}

async function inferCutouts(files) {
  status('Loading person segmentation. First load can take a minute…');
  let segmenter = null;
  try { segmenter = await pipeline('image-segmentation', 'Xenova/detr-resnet-50-panoptic'); } catch { /* Try the matting pipeline below. */ }
  let remover = null;
  const results = [];
  for (let fi = 0; fi < files.length; fi++) {
    status(`Finding people in photo ${fi + 1} of ${files.length}…`);
    const dataUrl = await readFile(files[fi]);
    const image = await loadImage(dataUrl);
    let persons = [];
    if (segmenter) {
      try {
        const segments = await segmenter(dataUrl);
        persons = segments.filter((segment) => (segment.label || '').toLowerCase() === 'person' && segment.mask);
      } catch { persons = []; }
    }
    for (const segment of persons) {
      const cutout = makeCutout(image, segment.mask, `Cast member ${results.length + 1}`, results.length);
      if (cutout) results.push(cutout);
      if (results.length >= 4) break;
    }
    if (persons.length === 0) {
      status('Refining the group cutout…');
      if (!remover) remover = await pipeline('background-removal', 'Xenova/modnet');
      const removed = await remover(dataUrl);
      const cutoutImage = Array.isArray(removed) ? removed[0] : removed;
      const cutout = trimTransparentCanvas(rawImageCanvas(cutoutImage), `Group cutout ${results.length + 1}`, results.length);
      if (cutout) results.push(cutout);
    }
    if (results.length >= 4) break;
  }
  return results.slice(0, 4);
}

function buildControls() {
  const box = $('crew-controls');
  box.replaceChildren();
  cutouts.forEach((person, i) => {
    const row = document.createElement('div'); row.className = 'crew-control';
    const label = document.createElement('label');
    label.innerHTML = `<span>${person.label}</span><span>depth</span>`;
    const range = document.createElement('input'); range.type = 'range'; range.min = '0'; range.max = '100'; range.value = String(Math.round(person.depth * 100));
    range.setAttribute('aria-label', `${person.label} depth`);
    range.addEventListener('input', () => { person.depth = Number(range.value) / 100; });
    row.append(label, range); box.append(row);
  });
}

function drawBackground(time) {
  const g = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  g.addColorStop(0, '#161c2c'); g.addColorStop(.48, '#41332f'); g.addColorStop(1, '#a55334');
  ctx.fillStyle = g; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const glow = ctx.createRadialGradient(canvas.width * .5, canvas.height * .52, 60, canvas.width * .5, canvas.height * .52, 650);
  glow.addColorStop(0, '#f8cc9160'); glow.addColorStop(1, '#f8cc9100'); ctx.fillStyle = glow; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const sweepX = ((time / 8500) % 1.5 - .25) * canvas.width;
  const sweep = ctx.createLinearGradient(sweepX - 200, 0, sweepX + 200, canvas.height);
  sweep.addColorStop(0, '#fff0d000'); sweep.addColorStop(.5, '#fff0d018'); sweep.addColorStop(1, '#fff0d000');
  ctx.fillStyle = sweep; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0a0b10aa'; ctx.fillRect(0, canvas.height * .75, canvas.width, canvas.height * .25);
}

function render(time = 0) {
  ctx.clearRect(0, 0, canvas.width, canvas.height); drawBackground(time);
  const sorted = [...cutouts].sort((a, b) => a.depth - b.depth);
  sorted.forEach((person, i) => {
    const maxH = canvas.height * (.40 + person.depth * .24) * person.scale;
    const scale = Math.min(maxH / person.canvas.height, canvas.width * .46 / person.canvas.width);
    const w = person.canvas.width * scale, h = person.canvas.height * scale;
    const baseX = canvas.width * ((i + 1) / (sorted.length + 1));
    const parallax = pointer.x * (person.depth - .5) * 48;
    const x = baseX - w / 2 + parallax;
    const y = canvas.height * .77 - h + pointer.y * (person.depth - .5) * 22;
    ctx.save(); ctx.shadowColor = '#ffb978aa'; ctx.shadowBlur = 18 + person.depth * 18;
    ctx.drawImage(person.canvas, x, y, w, h); ctx.restore();
  });
  ctx.textAlign = 'center'; ctx.fillStyle = '#f6d8a5'; ctx.font = '500 22px monospace';
  ctx.fillText(($('genre-input').value || 'A CINEMATIC EVENT').toUpperCase(), canvas.width / 2, canvas.height * .10);
  ctx.fillStyle = '#fff9ed'; ctx.font = '700 68px Georgia';
  const title = $('title-input').value.trim().toUpperCase() || 'THE PEOPLE IN THIS ROOM';
  const words = title.split(' '); let line = '', lines = [];
  for (const word of words) { const next = line ? `${line} ${word}` : word; if (ctx.measureText(next).width > canvas.width * .82 && line) { lines.push(line); line = word; } else line = next; }
  if (line) lines.push(line);
  lines.slice(0, 2).forEach((text, i) => ctx.fillText(text, canvas.width / 2, canvas.height * (.17 + i * .068)));
  ctx.fillStyle = '#f6ead1'; ctx.font = '500 16px monospace';
  ctx.fillText('A FILM BY THE PEOPLE WHO WERE THERE', canvas.width / 2, canvas.height * .94);
  if (cutouts.length) requestAnimationFrame(render);
}

function setFiles(files) {
  sourceFiles = [...files].slice(0, 4);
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
  setFiles([new File([blob], `framebreak-${Date.now()}.jpg`, { type: 'image/jpeg' })]);
  cameraStream?.getTracks().forEach((track) => track.stop()); camera.hidden = true; $('capture').disabled = true;
});
$('title-input').addEventListener('input', () => cutouts.length && render(performance.now()));
$('genre-input').addEventListener('change', () => cutouts.length && render(performance.now()));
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
    lightingFrame = requestAnimationFrame(render);
  } catch (error) { status(error.message || 'Could not make the poster. Try another photo.', true); $('poster-state').textContent = 'READY WHEN YOU ARE'; }
  finally { $('make-poster').disabled = sourceFiles.length === 0; }
});
$('download').addEventListener('click', () => {
  canvas.toBlob((blob) => {
    if (!blob) return;
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
    link.download = `${($('title-input').value || 'framebreak-poster').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
    link.click(); URL.revokeObjectURL(link.href);
  }, 'image/png');
});

void lightingFrame;
