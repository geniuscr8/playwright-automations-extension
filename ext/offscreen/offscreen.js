// Runs in the extension's offscreen document (has DOM + media APIs that a
// service worker lacks). Handles tab video recording and tall-screenshot
// stitching.

let recorder = null;
let chunks = [];
let stream = null;

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(b64, type) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

async function stitch({ segments, mime = 'image/jpeg', quality = 0.92 }) {
  const bitmaps = [];
  for (const b64 of segments) {
    bitmaps.push(await createImageBitmap(base64ToBlob(b64, 'image/png')));
  }
  const width = Math.max(...bitmaps.map((b) => b.width));
  const height = bitmaps.reduce((sum, b) => sum + b.height, 0);
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  let y = 0;
  for (const bitmap of bitmaps) {
    ctx.drawImage(bitmap, 0, y);
    y += bitmap.height;
    if (bitmap.close) bitmap.close();
  }
  const out = await canvas.convertToBlob({ type: mime, quality });
  return blobToBase64(out);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'pw-video-start') {
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: msg.audio === true,
          video: {
            mandatory: {
              chromeMediaSource: 'tab',
              chromeMediaSourceId: msg.streamId,
            },
          },
        });
        chunks = [];
        const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((type) =>
          MediaRecorder.isTypeSupported(type)
        );
        recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size) chunks.push(e.data);
        };
        recorder.start(1000);
        sendResponse({ ok: true });
      } catch (error) {
        console.error('pw-video-start failed', error);
        sendResponse({ ok: false, error: String(error?.message || error) });
      }
    })();
    return true; // async sendResponse
  }

  if (msg?.type === 'pw-video-stop') {
    (async () => {
      try {
        if (!recorder) {
          sendResponse(null);
          return;
        }
        const stopped = new Promise((resolve) => {
          recorder.onstop = resolve;
        });
        recorder.stop();
        await stopped;
        stream?.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunks, { type: 'video/webm' });
        const b64 = await blobToBase64(blob);
        recorder = null;
        chunks = [];
        stream = null;
        sendResponse(b64);
      } catch (error) {
        console.error('pw-video-stop failed', error);
        sendResponse(null);
      }
    })();
    return true; // async sendResponse
  }

  if (msg?.type === 'pw-stitch') {
    stitch(msg)
      .then(sendResponse)
      .catch((error) => {
        console.error('pw-stitch failed', error);
        sendResponse(null);
      });
    return true; // async sendResponse
  }

  return false;
});
