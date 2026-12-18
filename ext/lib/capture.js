// Full-page screenshots over CDP with optional viewport emulation (desktop /
// mobile / custom) and a segmented fallback for pages taller than the GPU
// texture limit (stitched in the offscreen document).

import { stitchSegments } from './offscreen.js';

const MAX_TEXTURE_PX = 16000;
const SEGMENT_PX = 12000;
const MAX_SEGMENTS = 30;

export const VIEW_PRESETS = {
  desktop: { width: 1280, height: 800, mobile: false, deviceScaleFactor: 1, touch: false },
  mobile: { width: 390, height: 844, mobile: true, deviceScaleFactor: 2, touch: true },
};

// Which views to capture for a route: route.views > group.views >
// cfg.captureViews > desktop. Entries can be preset names ("desktop",
// "mobile") or inline view objects, and cfg.views.<name> can override any
// preset field.
export function resolveViews(cfg = {}, route = {}, group = {}) {
  const requested = route.views || group.views || cfg.captureViews || ['desktop'];
  const overrides = cfg.views || {};
  return requested.map((entry, index) => {
    if (typeof entry === 'string') {
      return { name: entry, ...(VIEW_PRESETS[entry] || VIEW_PRESETS.desktop), ...(overrides[entry] || {}) };
    }
    const name = entry?.name || `view-${index + 1}`;
    return { name, ...VIEW_PRESETS.desktop, ...(VIEW_PRESETS[name] || {}), ...(overrides[name] || {}), ...(entry || {}) };
  });
}

export async function applyViewport(send, view) {
  if (!view) return;
  const width = Math.max(1, Math.round(view.width || 1280));
  const height = Math.max(1, Math.round(view.height || 800));
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: view.deviceScaleFactor ?? 1,
    mobile: !!view.mobile,
    screenWidth: width,
    screenHeight: height,
  });
  if (view.touch !== undefined) {
    await send('Emulation.setTouchEmulationEnabled', { enabled: !!view.touch, maxTouchPoints: 5 }).catch(() => {});
  }
  if (view.userAgent) {
    await send('Emulation.setUserAgentOverride', { userAgent: view.userAgent }).catch(() => {});
  }
}

export async function clearViewport(send) {
  await send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  await send('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
}

export async function captureFullPage(send, { format = 'jpeg', quality = 92, viewport = null } = {}) {
  await send('Page.enable');
  const metrics = await send('Page.getLayoutMetrics');
  const size = metrics.cssContentSize || metrics.contentSize || {};
  const width = Math.max(1, Math.ceil(size.width || 1));
  const height = Math.max(1, Math.ceil(size.height || 1));
  const isPng = format === 'png';

  try {
    if (height <= MAX_TEXTURE_PX) {
      if (!viewport) {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      }
      const shot = await send('Page.captureScreenshot', {
        format: isPng ? 'png' : 'jpeg',
        quality: isPng ? undefined : quality,
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width, height, scale: 1 },
      });
      return shot.data;
    }

    // Very tall page: capture viewport-sized segments and stitch them.
    // Fixed/sticky elements may repeat at segment boundaries.
    const segments = [];
    for (let y = 0; y < height && segments.length < MAX_SEGMENTS; y += SEGMENT_PX) {
      const segmentHeight = Math.min(SEGMENT_PX, height - y);
      await send('Emulation.setDeviceMetricsOverride', {
        width: viewport ? Math.max(width, Math.round(viewport.width || width)) : width,
        height: segmentHeight,
        deviceScaleFactor: viewport?.deviceScaleFactor ?? 1,
        mobile: !!viewport?.mobile,
      });
      await send('Runtime.evaluate', { expression: `window.scrollTo(0, ${y})` });
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      segments.push(shot.data);
    }
    return await stitchSegments(segments, isPng ? 'image/png' : 'image/jpeg', quality / 100);
  } finally {
    if (!viewport) await send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    await send('Runtime.evaluate', { expression: 'window.scrollTo(0, 0)' }).catch(() => {});
  }
}
