const TEXTURE_KEY = 'berkeley-walk-shirt-texture-v1';
const CELL_WIDTH = 58;
const CELL_HEIGHT = 116;

function blankTexture() {
  return null;
}

function readTexture() {
  try {
    const dataUrl = localStorage.getItem(TEXTURE_KEY);
    if (!dataUrl) return blankTexture();
    const image = new Image();
    image.src = dataUrl;
    return image;
  } catch {
    return blankTexture();
  }
}

export function applyShirtTexture(spriteSheet, texture) {
  if (!texture?.complete || !texture.naturalWidth) return spriteSheet;
  const result = document.createElement('canvas');
  result.width = spriteSheet.width;
  result.height = spriteSheet.height;
  const ctx = result.getContext('2d');
  ctx.drawImage(spriteSheet, 0, 0);
  ctx.imageSmoothingEnabled = false;

  // The walker sheet has five animation frames across and four facings down.
  // A tapered clipping path approximates the shirt area in each 58 x 116 cell.
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 5; column++) {
      const x = column * CELL_WIDTH;
      const y = row * CELL_HEIGHT;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x + 20, y + 37);
      ctx.lineTo(x + 38, y + 37);
      ctx.lineTo(x + 42, y + 43);
      ctx.lineTo(x + 40, y + 68);
      ctx.lineTo(x + 18, y + 68);
      ctx.lineTo(x + 16, y + 43);
      ctx.closePath();
      ctx.clip();
      ctx.globalAlpha = 0.86;
      ctx.drawImage(texture, x + 16, y + 36, 26, 34);
      ctx.restore();
    }
  }
  return result;
}

export function setupAvatar(onTextureChange) {
  const dialog = document.querySelector('#avatar-dialog');
  const video = dialog.querySelector('video');
  const captureCanvas = dialog.querySelector('canvas');
  const message = dialog.querySelector('[data-avatar-message]');
  const startButton = dialog.querySelector('[data-camera-start]');
  const captureButton = dialog.querySelector('[data-camera-capture]');
  const useButton = dialog.querySelector('[data-camera-use]');
  const clearButton = dialog.querySelector('[data-camera-clear]');
  let stream = null;
  let capturedTexture = null;

  function stopCamera() {
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    video.srcObject = null;
    startButton.hidden = false;
    captureButton.hidden = true;
  }

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      message.textContent = 'Camera access needs HTTPS or localhost in a supported browser.';
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }
      });
      video.srcObject = stream;
      await video.play();
      message.textContent = 'Fit your shoulders and waist inside the frame, then capture.';
      startButton.hidden = true;
      captureButton.hidden = false;
    } catch (error) {
      message.textContent = error.name === 'NotAllowedError'
        ? 'Camera permission was declined. Allow access in your browser to scan a shirt.'
        : 'Could not open the camera. You can keep using the default walker.';
    }
  }

  startButton.addEventListener('click', startCamera);
  dialog.querySelector('[data-camera-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', stopCamera);

  captureButton.addEventListener('click', () => {
    if (!video.videoWidth || !video.videoHeight) return;
    const height = Math.min(video.videoHeight * 0.76, video.videoWidth / 0.75);
    const width = height * 0.75;
    const left = (video.videoWidth - width) / 2;
    const top = (video.videoHeight - height) / 2;
    captureCanvas.width = 26;
    captureCanvas.height = 34;
    const ctx = captureCanvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(video, left, top, width, height, 0, 0, captureCanvas.width, captureCanvas.height);
    capturedTexture = new Image();
    capturedTexture.onload = () => {
      useButton.hidden = false;
      message.textContent = 'Preview captured shirt texture. Use it on your walker or retake.';
    };
    capturedTexture.src = captureCanvas.toDataURL('image/png');
    stopCamera();
    captureCanvas.hidden = false;
  });

  useButton.addEventListener('click', () => {
    if (!capturedTexture?.complete) return;
    try { localStorage.setItem(TEXTURE_KEY, capturedTexture.src); } catch {}
    onTextureChange(capturedTexture);
    message.textContent = 'Shirt texture applied. It stays in this browser until you clear it.';
    useButton.hidden = true;
    captureCanvas.hidden = true;
  });

  clearButton.addEventListener('click', () => {
    try { localStorage.removeItem(TEXTURE_KEY); } catch {}
    capturedTexture = null;
    captureCanvas.hidden = true;
    useButton.hidden = true;
    onTextureChange(null);
    message.textContent = 'Custom shirt cleared. The default walker is restored.';
  });

  document.querySelector('#scan-torso').addEventListener('click', () => {
    message.textContent = 'Camera access stays on this device. Nothing is uploaded.';
    captureCanvas.hidden = true;
    useButton.hidden = true;
    dialog.showModal();
  });

  const saved = readTexture();
  if (saved) saved.onload = () => onTextureChange(saved);
  return { dispose: stopCamera };
}
