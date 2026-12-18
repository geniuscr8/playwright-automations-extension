// Logging, status badge and notifications.
// All log writes are serialized through a promise queue so concurrent
// appendLog() calls cannot clobber each other (read-modify-write race).

let logQueue = Promise.resolve();

export function appendLog(line) {
  logQueue = logQueue
    .then(async () => {
      const { pwLog = [] } = await chrome.storage.session.get('pwLog');
      const ts = new Date().toLocaleTimeString('en-US', { hour12: false });
      pwLog.push(`[${ts}] ${line}`);
      await chrome.storage.session.set({ pwLog: pwLog.slice(-500) });
    })
    .catch(() => {});
  return logQueue;
}

const STATUS_BADGES = {
  idle: { text: '', color: '#2e7d32' },
  running: { text: 'RUN', color: '#1565c0' },
  error: { text: 'ERR', color: '#c62828' },
  interrupted: { text: 'INT', color: '#ef6c00' },
};

export async function setStatus(status) {
  await chrome.storage.session.set({ pwStatus: status });
  const badge = STATUS_BADGES[status] || STATUS_BADGES.idle;
  try {
    await chrome.action.setBadgeBackgroundColor({ color: badge.color });
    await chrome.action.setBadgeText({ text: badge.text });
  } catch {
    // The action API can be unavailable while the extension is being torn down.
  }
}

export async function notify(title, message) {
  try {
    if (!chrome.notifications) return;
    const granted = await chrome.permissions.contains({ permissions: ['notifications'] });
    if (!granted) return;
    chrome.notifications.create({ type: 'basic', iconUrl: 'icons/icon128.png', title, message });
  } catch {
    // Notifications are best-effort only.
  }
}
