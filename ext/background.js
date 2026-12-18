// Playwright Automations - Web Extension background service worker.
// Thin entry point: run orchestration, message routing, lifecycle recovery.

import { appendLog, notify, setStatus } from './lib/log.js';
import { CancelError, clearProgress, requestCancel, resetCancel } from './lib/run-state.js';
import { getConfig, saveConfig } from './lib/config.js';
import { runScreenshots } from './lib/screenshots.js';
import { runApiCrud } from './lib/api-crud.js';
import { runVideo } from './lib/video.js';

let runPromise = null;

async function executeRun(action) {
  resetCancel();
  await clearProgress();
  await setStatus('running');
  await appendLog(`\u25B6 Starting: ${action}`);
  try {
    const cfg = await getConfig();
    if (action === 'runScreenshots') await runScreenshots(cfg);
    else if (action === 'runApiCrud') await runApiCrud(cfg);
    else if (action === 'runVideo') await runVideo(cfg);
    else throw new Error(`Unknown action: ${action}`);
    await appendLog(`\u2714 Finished: ${action}`);
    await setStatus('idle');
    await notify('Playwright Automations', `Finished: ${action}`);
  } catch (error) {
    if (error instanceof CancelError) {
      await appendLog('\u25A0 Cancelled');
      await setStatus('idle');
    } else {
      await appendLog(`\u2716 Error: ${error.message}`);
      await setStatus('error');
      await notify('Playwright Automations', `Failed: ${action} \u2014 ${error.message}`);
    }
  } finally {
    await clearProgress();
  }
}

function startRun(action) {
  if (runPromise) {
    appendLog('A run is already in progress \u2014 cancel it first.');
    return runPromise;
  }
  runPromise = executeRun(action).finally(() => {
    runPromise = null;
  });
  return runPromise;
}

const RUN_ACTIONS = new Set(['runScreenshots', 'runApiCrud', 'runVideo']);

// Injected into the page; must be fully self-contained.
function harvestSameOriginLinks(origin, limit) {
  const out = [];
  const seen = new Set();
  for (const anchor of document.querySelectorAll('a[href]')) {
    try {
      const url = new URL(anchor.getAttribute('href'), location.href);
      if (url.origin !== origin) continue;
      if (/\.(css|js|mjs|png|jpe?g|svg|ico|pdf|xml|json|webp|woff2?)$/i.test(url.pathname)) continue;
      const path = url.pathname + url.search;
      if (seen.has(path)) continue;
      seen.add(path);
      out.push(path);
      if (out.length >= limit) break;
    } catch {
      /* skip unparseable href */
    }
  }
  return out;
}

function routeName(path, used) {
  const base =
    path === '/'
      ? 'home'
      : path
          .replace(/^\/+|\/+$/g, '')
          .replace(/[^a-zA-Z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .toLowerCase() || 'home';
  let name = base;
  let i = 2;
  while (used.has(name)) name = `${base}-${i++}`;
  used.add(name);
  return name;
}

// Harvest same-origin links from the active tab into a "crawled" group.
async function crawlActiveTab() {
  const cfg = await getConfig();
  const base = new URL(cfg.baseUrl);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id == null || !tab.url) throw new Error('No active tab.');
  let origin;
  try {
    origin = new URL(tab.url).origin;
  } catch {
    throw new Error('The active tab is not a web page.');
  }
  if (origin !== base.origin) throw new Error(`Open a page on ${base.origin} first (active tab: ${origin}).`);

  const [{ result: links } = {}] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: harvestSameOriginLinks,
    args: [base.origin, 50],
  });
  const paths = links || [];
  if (!paths.length) return { ok: true, count: 0 };

  const group = cfg.groups?.crawled || { routes: [] };
  group.routes = group.routes || [];
  const existingPaths = new Set(group.routes.map((r) => r.path));
  const usedNames = new Set(Object.values(cfg.groups || {}).flatMap((g) => (g.routes || []).map((r) => r.name)));
  let added = 0;
  for (const path of paths) {
    if (existingPaths.has(path)) continue;
    existingPaths.add(path);
    group.routes.push({ path, name: routeName(path, usedNames), label: path === '/' ? 'Home' : path.split('/').filter(Boolean).pop() });
    added++;
  }
  cfg.groups = { ...(cfg.groups || {}), crawled: group };
  await saveConfig(cfg);
  await appendLog(`\u25A3 Crawled ${added} new route(s) from ${tab.url} into group "crawled"`);
  return { ok: true, count: added };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.action) return undefined;

  if (msg.action === 'cancel') {
    requestCancel().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.action === 'crawlTab') {
    crawlActiveTab()
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (RUN_ACTIONS.has(msg.action)) {
    // Respond immediately: long runs must not keep the message channel open.
    startRun(msg.action);
    sendResponse({ started: true });
    return false;
  }

  sendResponse({ ok: false, error: `Unknown action: ${msg.action}` });
  return false;
});

chrome.commands?.onCommand.addListener((command) => {
  if (command === 'run-screenshots') startRun('runScreenshots');
  else if (command === 'cancel-run') requestCancel();
});

// A run can be orphaned when Chrome terminates the service worker mid-run.
// Mark it as interrupted on the next startup (skip if a new run just started).
(async () => {
  try {
    const { pwStatus } = await chrome.storage.session.get('pwStatus');
    if (!runPromise && pwStatus === 'running') {
      await setStatus('interrupted');
      await appendLog('\u26A0 Previous run was interrupted (service worker restarted).');
    }
  } catch {
    // First install: session storage may be empty.
  }
})();
