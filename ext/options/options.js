// Options page: edit/validate the config, import/export it as a file, and keep
// credentials out of chrome.storage.local.

import { mergeSecrets, splitSecrets, validateConfig } from '../lib/config.js';
import { requestOriginPermission } from '../lib/permissions.js';

const textEl = document.getElementById('configText');
const msgEl = document.getElementById('msg');
const logEl = document.getElementById('log');

function flash(text, ok) {
  msgEl.textContent = text;
  msgEl.className = ok ? 'ok' : 'err';
  setTimeout(() => (msgEl.textContent = ''), 5000);
}

async function load() {
  const { pwConfig } = await chrome.storage.local.get('pwConfig');
  const { pwSecrets = {} } = await chrome.storage.session.get('pwSecrets');
  if (pwConfig) textEl.value = JSON.stringify(mergeSecrets(pwConfig, pwSecrets), null, 2);
}

document.getElementById('loadExample').addEventListener('click', async () => {
  const res = await fetch(chrome.runtime.getURL('lib/config.example.json'));
  textEl.value = JSON.stringify(await res.json(), null, 2);
});

document.getElementById('save').addEventListener('click', async () => {
  let parsed;
  try {
    parsed = JSON.parse(textEl.value);
  } catch (error) {
    flash(`Invalid JSON: ${error.message}`, false);
    return;
  }
  const errors = validateConfig(parsed);
  if (errors.length) {
    flash(errors[0], false);
    return;
  }
  const originOk = await requestOriginPermission(parsed.baseUrl);
  const { config, secrets } = splitSecrets(parsed);
  await chrome.storage.local.set({ pwConfig: config });
  await chrome.storage.session.set({ pwSecrets: secrets });
  flash(originOk ? 'Saved.' : `Saved, but site access for ${parsed.baseUrl} was not granted.`, originOk);
});

document.getElementById('exportConfig').addEventListener('click', () => {
  const blob = new Blob([textEl.value], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'playwright-automations.config.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});

document.getElementById('importConfig').addEventListener('click', () => document.getElementById('importFile').click());

document.getElementById('importFile').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  textEl.value = await file.text();
  event.target.value = '';
  flash(`Loaded ${file.name} \u2014 review and save.`, true);
});

document.getElementById('clearSecrets').addEventListener('click', async () => {
  await chrome.storage.session.remove('pwSecrets');
  flash('Saved credentials cleared. Paste them again before running.', true);
});

async function refreshLog() {
  const { pwLog = [] } = await chrome.storage.session.get('pwLog');
  logEl.textContent = pwLog.join('\n');
  logEl.scrollTop = logEl.scrollHeight;
}

chrome.storage.session.onChanged.addListener(refreshLog);
refreshLog();
load();
