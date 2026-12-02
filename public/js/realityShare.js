const REALITY_ORIGIN = 'http://localhost:5180';

/** Open Reality Studio synchronously from a user gesture, then transfer an image after its ready handshake. */
export async function shareToReality(blob, name, removeWhite = false) {
  const reality = window.open(`${REALITY_ORIGIN}/?from=${encodeURIComponent(location.origin)}`, '_blank');
  if (!reality) throw new Error('Allow pop-ups for AirPen, then try Send to Reality again.');
  window.dispatchEvent(new Event('airpen:handoff'));
  try { blob = await blob; } catch (error) { reality.close(); throw error; }
  if (!(blob instanceof Blob) || !blob.type.startsWith('image/')) throw new Error('Choose or generate an image first.');

  await new Promise((resolve, reject) => {
    let done = false;
    const finish = (error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      error ? reject(error) : resolve();
    };
    const onMessage = (event) => {
      if (event.origin !== REALITY_ORIGIN || event.source !== reality) return;
      if (event.data?.type === 'reality:ready') {
        reality.postMessage({ type: 'airpen:asset', blob, name, removeWhite }, REALITY_ORIGIN);
      } else if (event.data?.type === 'reality:object-ready') finish();
      else if (event.data?.type === 'reality:error') finish(new Error(event.data.message || 'Reality Studio could not import the image.'));
    };
    const timer = setTimeout(() => finish(new Error('Reality Studio did not respond. Start it at localhost:5180 and try again.')), 20000);
    window.addEventListener('message', onMessage);
  });
}
