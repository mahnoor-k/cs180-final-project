import { publishCrowdEstimate } from './crowd-vision.js';

const MP_BUNDLE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/vision_bundle.mjs';
const MP_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm';
const PERSON_MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';

export function setupCrowdCamera() {
  const video = document.querySelector('#crowd-camera-video');
  const view = document.querySelector('#crowd-camera-view');
  const overlay = document.querySelector('#crowd-camera-overlay');
  const zone = document.querySelector('#crowd-camera-zone');
  const area = document.querySelector('#crowd-camera-area');
  const startButton = document.querySelector('#crowd-camera-start');
  const stopButton = document.querySelector('#crowd-camera-stop');
  const reading = document.querySelector('#crowd-camera-reading');
  const ctx = overlay.getContext('2d');
  let stream = null, detector = null, frame = 0, lastInference = 0, lastPublish = 0, runId = 0;
  let counts = [], loading = false;

  function stop() {
    runId++;
    loading = false;
    cancelAnimationFrame(frame);
    frame = 0;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    video.srcObject = null;
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    startButton.hidden = false;
    startButton.disabled = false;
    stopButton.hidden = true;
    if (detector) { detector.close(); detector = null; }
    counts = [];
    reading.textContent = 'Camera count stopped. Schedule-based crowds are active.';
    publishCrowdEstimate(null);
  }

  async function loadDetector() {
    if (detector) return detector;
    const { FilesetResolver, ObjectDetector } = await import(MP_BUNDLE);
    const files = await FilesetResolver.forVisionTasks(MP_WASM);
    detector = await ObjectDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: PERSON_MODEL, delegate: 'CPU' },
      runningMode: 'VIDEO', scoreThreshold: 0.4, maxResults: 100, categoryAllowlist: ['person']
    });
    return detector;
  }

  function draw(detections) {
    const width = video.videoWidth, height = video.videoHeight;
    if (!width || !height) return;
    view.style.aspectRatio = `${width} / ${height}`;
    if (overlay.width !== width || overlay.height !== height) { overlay.width = width; overlay.height = height; }
    ctx.clearRect(0, 0, width, height);
    ctx.lineWidth = Math.max(2, width / 320);
    ctx.font = `${Math.max(14, width / 35)}px monospace`;
    ctx.strokeStyle = '#8ee39b'; ctx.fillStyle = '#8ee39b';
    for (const detection of detections) {
      const box = detection.boundingBox;
      ctx.strokeRect(box.originX, box.originY, box.width, box.height);
      ctx.fillText(`${Math.round(detection.categories[0].score * 100)}%`, box.originX + 3, Math.max(16, box.originY - 4));
    }
  }

  function tick(now) {
    if (!stream || !detector) return;
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && now - lastInference >= 350 && video.currentTime !== lastInferenceTime) {
      lastInference = now;
      lastInferenceTime = video.currentTime;
      try {
        const result = detector.detectForVideo(video, now);
        const people = result.detections.filter(d => d.categories.some(c => c.categoryName.toLowerCase() === 'person' && c.score >= 0.4));
        draw(people);
        counts.push(people.length);
        if (counts.length > 5) counts.shift();
        const sorted = [...counts].sort((a, b) => a - b), count = sorted[Math.floor(sorted.length / 2)];
        const confidence = people.length ? people.reduce((sum, d) => sum + d.categories.find(c => c.categoryName.toLowerCase() === 'person').score, 0) / people.length : 0.8;
        reading.textContent = `${count} people visible · local camera · ${zone.selectedOptions[0].text}`;
        if (now - lastPublish > 1_000) {
          lastPublish = now;
          const capturedAt = Date.now();
          publishCrowdEstimate({
            source: `Local camera · ${zone.selectedOptions[0].text}`,
            capturedAt,
            zones: [{ id: zone.value, people: count, areaM2: Number(area.value), confidence, capturedAt }]
          });
        }
      } catch (error) {
        const message = `Detection error: ${error.message || 'could not process camera frame'}`;
        stop();
        reading.textContent = message;
        return;
      }
    }
    frame = requestAnimationFrame(tick);
  }

  let lastInferenceTime = -1;
  startButton.addEventListener('click', async () => {
    if (loading) return;
    const thisRun = ++runId;
    loading = true;
    startButton.disabled = true;
    reading.textContent = 'Requesting camera permission…';
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera needs HTTPS or localhost.');
      const cameraStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      if (thisRun !== runId) { cameraStream.getTracks().forEach(track => track.stop()); return; }
      stream = cameraStream;
      video.srcObject = stream;
      await video.play();
      reading.textContent = 'Loading local person detector. The first load needs internet access.';
      const loadedDetector = await loadDetector();
      if (thisRun !== runId) { loadedDetector.close(); detector = null; return; }
      startButton.hidden = true;
      stopButton.hidden = false;
      reading.textContent = 'Counting people visible to this camera…';
      frame = requestAnimationFrame(tick);
    } catch (error) {
      if (thisRun !== runId) return;
      stream?.getTracks().forEach(track => track.stop());
      stream = null;
      video.srcObject = null;
      reading.textContent = error.name === 'NotAllowedError'
        ? 'Camera permission was declined. Allow camera access to count people.'
        : `Could not start local counting: ${error.message || 'camera/model unavailable'}`;
    } finally {
      if (thisRun === runId) { loading = false; startButton.disabled = false; }
    }
  });
  stopButton.addEventListener('click', stop);
  zone.addEventListener('change', () => {
    counts = [];
    if (stream) reading.textContent = `Aim the camera at ${zone.selectedOptions[0].text} to update its count.`;
  });
  area.addEventListener('change', () => {
    area.value = Math.max(10, Math.min(10_000, Number(area.value) || 250));
  });
  return { stop };
}
