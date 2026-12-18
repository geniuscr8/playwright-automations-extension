// Popup UI: reflects run status/progress from session storage and starts or
// cancels runs. Permissions are requested lazily on the first run.

import { ensureRunPermissions } from '../lib/permissions.js';

const statusEl = document.getElementById('status');
const logEl = document.getElementById('log');
const progressEl = document.getElementById('progress');
const progressFill = document.getElementById('progressFill');
const progressLabel = document.getElementById('progressLabel');
const cancelBtn = document.getElementById('cancelRun');
const runButtons = Array.from(document.querySelectorAll('button[data-action]'));

function setRunButtonsDisabled(disabled) {
  runButtons.forEach((button) => (button.disabled = disabled));
}

async function refresh() {
  const { pwStatus = 'idle', pwLog = [], pwProgress = null } = await chrome.storage.session.get(['pwStatus', 'pwLog', 'pwProgress']);
  const running = pwStatus === 'running';
  statusEl.textContent = pwStatus;
  statusEl.className = `badge ${pwStatus}`;
  logEl.textContent = pwLog.join('\n');
  logEl.scrollTop = logEl.scrollHeight;
  setRunButtonsDisabled(running);
  cancelBtn.hidden = !running;
  if (running && pwProgress) {
    progressEl.hidden = false;
    const pct = pwProgress.total ? Math.min(100, Math.round((pwProgress.done / pwProgress.total) * 100)) : 0;
    progressFill.style.width = `${pct}%`;
    progressLabel.textContent = `${pwProgress.done}/${pwProgress.total}${pwProgress.label ? ` \u2014 ${pwProgress.label}` : ''}`;
  } else {
    progressEl.hidden = true;
  }
}

async function run(action) {
  const { pwConfig } = await chrome.storage.local.get('pwConfig');
  if (!pwConfig) {
    statusEl.textContent = 'no config';
    chrome.runtime.openOptionsPage();
    return;
  }
  const granted = await ensureRunPermissions(action, pwConfig.baseUrl);
  if (!granted) {
    statusEl.textContent = 'permission denied';
    return;
  }
  await chrome.runtime.sendMessage({ action });
}

runButtons.forEach((button) => button.addEventListener('click', () => run(button.dataset.action)));
cancelBtn.addEventListener('click', () => chrome.runtime.sendMessage({ action: 'cancel' }));

document.getElementById('crawlTab').addEventListener('click', async () => {
  const { pwConfig } = await chrome.storage.local.get('pwConfig');
  if (!pwConfig) {
    chrome.runtime.openOptionsPage();
    return;
  }
  const granted = await ensureRunPermissions('runApiCrud', pwConfig.baseUrl);
  if (!granted) {
    statusEl.textContent = 'permission denied';
    return;
  }
  const result = await chrome.runtime.sendMessage({ action: 'crawlTab' });
  statusEl.textContent = result?.ok ? `crawled ${result.count}` : result?.error || 'crawl failed';
});
document.getElementById('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());

chrome.storage.session.onChanged.addListener(refresh);
refresh();
