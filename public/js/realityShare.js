const REALITY_ORIGIN = 'http://localhost:5180';

/** Open Reality Studio synchronously from a user gesture, then transfer an image after its ready handshake. */
export async function shareToReality(blob, name, removeWhite = false) {
  const studio = window.open(`${REALITY_ORIGIN}/studio.html?from=${encodeURIComponent(location.origin)}`, '_blank');
  if (!studio) throw new Error('Allow pop-ups for AirPen, then try Send to Reality again.');
  try { blob = await blob; } catch (error) { studio.close(); throw error; }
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
      if (event.origin !== REALITY_ORIGIN || event.source !== studio) return;
      if (event.data?.type === 'reality:ready') {
        studio.postMessage({ type: 'airpen:asset', blob, name, removeWhite }, REALITY_ORIGIN);
      } else if (event.data?.type === 'reality:object-ready') finish();
      else if (event.data?.type === 'reality:error') finish(new Error(event.data.message || 'Reality Studio could not import the image.'));
    };
    const timer = setTimeout(() => finish(new Error('Reality Studio did not respond. Start it at localhost:5180 and try again.')), 20000);
    window.addEventListener('message', onMessage);
  });
}
