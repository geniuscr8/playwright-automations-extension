// Tab-session video recording (best-effort; experimental).
// tabCapture + an offscreen document running MediaRecorder, since service
// workers have no media APIs. The recorded tab must be active and focused
// when the capture starts.

import { doLoginOrRegister } from './auth.js';
import { gotoUrl } from './tabs.js';
import { ensureOffscreen } from './offscreen.js';
import { dataUrlToDownload, runOutputFolder, sanitizePathPart } from './downloads.js';
import { appendLog } from './log.js';
import { sleep } from './util.js';
import { throwIfCancelled } from './run-state.js';
import { pageScrollToBottom } from './scroll.js';

export async function runVideoForGroup(groupName, group, cfg) {
  const baseUrl = (cfg.baseUrl || '').replace(/\/$/, '');
  const navTimeoutMs = cfg.navTimeoutMs || 60000;
  const pageDelayMs = cfg.pageDelayMs ?? 600;
  const scrollPauseMs = cfg.scrollPauseMs ?? 120;
  const folder = runOutputFolder(cfg);
  const countdownMs = cfg.video?.countdownMs ?? 3000;

  const tab = await chrome.tabs.create({ url: 'about:blank', active: true });
  let recording = false;
  try {
    await chrome.windows.update(tab.windowId, { focused: true });

    if (countdownMs > 0) {
      await appendLog(`  \u23F1 Recording starts in ${Math.round(countdownMs / 1000)}s \u2014 keep this tab focused`);
      await sleep(countdownMs);
    }

    await ensureOffscreen();
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
    const startResult = await chrome.runtime.sendMessage({ type: 'pw-video-start', streamId, audio: cfg.video?.audio === true });
    if (!startResult?.ok) throw new Error(startResult?.error || 'Could not start recording');
    recording = true;
    await sleep(500);

    if (group.auth) {
      const creds = {
        email: group.auth.testEmail || group.auth.email,
        password: group.auth.testPassword || group.auth.password,
        name: group.auth.testUserName || 'Test User',
      };
      if (creds.email && creds.password) {
        await doLoginOrRegister(tab.id, { auth: group.auth, creds, baseUrl, navTimeoutMs, isRegister: false }).catch(() => {});
      }
    }

    for (const route of group.routes || []) {
      throwIfCancelled();
      await gotoUrl(tab.id, `${baseUrl}${route.path}`, navTimeoutMs);
      await sleep(pageDelayMs);
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageScrollToBottom, args: [scrollPauseMs] }).catch(() => {});
      await sleep(400);
    }
  } finally {
    if (recording) {
      const b64 = await chrome.runtime.sendMessage({ type: 'pw-video-stop' }).catch(() => null);
      if (b64) {
        const file = `${folder}/videos/${sanitizePathPart(groupName)}-session.webm`;
        const id = await dataUrlToDownload(file, `data:video/webm;base64,${b64}`);
        await appendLog(id != null ? `\u25A3 Video saved: ${file}` : '  \u26A0 Video download failed');
      } else {
        await appendLog('  \u26A0 Video recording returned no data');
      }
    }
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

export async function runVideo(cfg) {
  for (const [groupName, group] of Object.entries(cfg.groups || {})) {
    throwIfCancelled();
    if (cfg.video?.only && !cfg.video.only.includes(groupName)) continue;
    await appendLog(`\u25C6 Recording group "${groupName}"`);
    await runVideoForGroup(groupName, group, cfg);
  }
}
