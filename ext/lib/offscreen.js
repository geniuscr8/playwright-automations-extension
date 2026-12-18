// Offscreen document lifecycle. A single document serves both tab video
// recording and tall-screenshot stitching, so it is created with both reasons
// at once (Chrome allows only one offscreen document per extension).

let creating = null;

export async function ensureOffscreen() {
  if (chrome.offscreen.hasDocument && (await chrome.offscreen.hasDocument())) return;
  if (creating) return creating;
  creating = chrome.offscreen
    .createDocument({
      url: 'offscreen/offscreen.html',
      reasons: ['USER_MEDIA', 'DOM_SCRAPING'],
      justification: 'Record a tab into a WebM file and stitch tall screenshots on a canvas.',
    })
    .catch((error) => {
      if (!/single offscreen/i.test(String(error?.message || error))) throw error;
    })
    .finally(() => {
      creating = null;
    });
  return creating;
}

export async function stitchSegments(segments, mime = 'image/jpeg', quality = 0.92) {
  await ensureOffscreen();
  const b64 = await chrome.runtime.sendMessage({ type: 'pw-stitch', segments, mime, quality });
  if (!b64) throw new Error('Screenshot stitching failed.');
  return b64;
}
