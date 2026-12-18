// Download helpers: sanitize config-derived path parts and resolve honestly
// (null) when a download fails or times out.

export function sanitizePathPart(value) {
  const cleaned = String(value ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^\.+/, '_')
    .trim();
  return cleaned || '_';
}

export function runStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

// One folder per run so repeated runs never overwrite each other.
export function runOutputFolder(cfg, stamp = runStamp()) {
  const base = (cfg.outputDir || 'playwright-automations').replace(/\/$/, '');
  return cfg.timestampOutput === false ? base : `${base}/${stamp}`;
}

export function dataUrlToDownload(filename, dataUrl) {
  return new Promise((resolve) => {
    chrome.downloads.download({ url: dataUrl, filename, conflictAction: 'overwrite', saveAs: false }, (id) => {
      if (chrome.runtime.lastError || id == null) {
        resolve(null);
        return;
      }
      let timer;
      const finish = (value) => {
        clearTimeout(timer);
        chrome.downloads.onChanged.removeListener(listener);
        resolve(value);
      };
      const listener = (delta) => {
        if (delta.id !== id || !delta.state) return;
        if (delta.state.current === 'complete') finish(id);
        else if (delta.state.current === 'interrupted') finish(null);
      };
      timer = setTimeout(() => finish(null), 15000);
      chrome.downloads.onChanged.addListener(listener);
    });
  });
}
