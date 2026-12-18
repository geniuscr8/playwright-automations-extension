// Screenshot gallery flow: per group, expand discoverFrom routes, log in if
// configured, then capture every route (optionally once per viewport: desktop,
// mobile, or custom views) over one CDP session.

import { applyViewport, captureFullPage, clearViewport, resolveViews } from './capture.js';
import { withDebugger } from './debugger.js';
import { autoScroll } from './scroll.js';
import { gotoUrl } from './tabs.js';
import { doLoginOrRegister } from './auth.js';
import { dataUrlToDownload, runOutputFolder, sanitizePathPart } from './downloads.js';
import { appendLog } from './log.js';
import { CancelError, setProgress, throwIfCancelled } from './run-state.js';
import { base64Utf8, sleep } from './util.js';
import { buildGalleryHtml } from './gallery.js';

// Injected into the page; must be fully self-contained.
function harvestLinks(selector, limit) {
  const anchors = Array.from(document.querySelectorAll(selector || 'a[href]'));
  const out = [];
  for (const a of anchors) {
    if (out.length >= limit) break;
    try {
      const url = new URL(a.getAttribute('href'), location.href);
      out.push(url.pathname + url.search);
    } catch {
      /* skip unparseable href */
    }
  }
  return out;
}

export async function runScreenshots(cfg) {
  const baseUrl = (cfg.baseUrl || '').replace(/\/$/, '');
  const navTimeoutMs = cfg.navTimeoutMs || 60000;
  const pageDelayMs = cfg.pageDelayMs ?? 600;
  const scrollPauseMs = cfg.scrollPauseMs ?? 120;
  const imageType = cfg.imageType === 'png' ? 'png' : 'jpeg';
  const ext = imageType === 'png' ? 'png' : 'jpg';
  const imageQuality = cfg.imageQuality || 92;
  const folder = runOutputFolder(cfg);
  const resultsByGroup = {};

  for (const [groupName, group] of Object.entries(cfg.groups || {})) {
    throwIfCancelled();
    const safeGroup = sanitizePathPart(groupName);
    const groupResults = [];
    resultsByGroup[groupName] = groupResults;
    await appendLog(`\u25C6 Group "${groupName}"`);

    const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
    try {
      // Expand discoverFrom routes first (script injection, no CDP needed).
      const expanded = [];
      for (const route of group.routes || []) {
        if (!route.discoverFrom) {
          expanded.push(route);
          continue;
        }
        try {
          await gotoUrl(tab.id, `${baseUrl}${route.discoverFrom}`, navTimeoutMs);
          await sleep(300);
          const [{ result: paths } = {}] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: harvestLinks,
            args: [route.linkSelector || 'a[href]', route.limit || 1],
          });
          (paths || []).forEach((path, i) => {
            expanded.push({ path, name: `${route.name}-${i + 1}`, label: `${route.label || route.name} ${i + 1}` });
          });
        } catch (error) {
          groupResults.push({
            name: route.name,
            label: route.label || route.name,
            path: route.discoverFrom,
            ok: false,
            error: error.message,
          });
        }
      }

      const total = expanded.reduce((sum, route) => sum + resolveViews(cfg, route, group).length, 0);
      let done = 0;

      await withDebugger(tab.id, async (send) => {
        const captureOne = async (route) => {
          const label = route.label || route.name;
          const views = resolveViews(cfg, route, group);
          for (const view of views) {
            const suffix = views.length > 1 || view.name !== 'desktop' ? `-${sanitizePathPart(view.name)}` : '';
            const fullLabel = `${label} (${view.name})`;
            try {
              await applyViewport(send, view);
              await gotoUrl(tab.id, `${baseUrl}${route.path}`, navTimeoutMs);
              await sleep(pageDelayMs);
              if (cfg.scrollPage !== false) await autoScroll(send, { pauseMs: scrollPauseMs });
              const b64 = await captureFullPage(send, { format: imageType, quality: imageQuality, viewport: view });
              const file = `${safeGroup}/${sanitizePathPart(route.name)}${suffix}.${ext}`;
              const id = await dataUrlToDownload(`${folder}/${file}`, `data:image/${imageType};base64,${b64}`);
              const ok = id != null;
              await appendLog(ok ? `  \u2714 ${fullLabel} \u2192 ${file}` : `  \u26A0 ${fullLabel} \u2014 download failed`);
              groupResults.push({ name: `${route.name}${suffix}`, label: fullLabel, path: route.path, ok, file });
            } catch (error) {
              await appendLog(`  \u26A0 ${fullLabel} failed: ${error.message}`);
              groupResults.push({ name: `${route.name}${suffix}`, label: fullLabel, path: route.path, ok: false, error: error.message });
            } finally {
              await clearViewport(send);
            }
            done++;
            await setProgress(done, total, fullLabel);
          }
        };

        for (const route of expanded.filter((r) => r.captureBeforeLogin)) {
          throwIfCancelled();
          await captureOne(route);
        }

        if (group.auth) {
          const creds = {
            email: group.auth.testEmail || group.auth.email,
            password: group.auth.testPassword || group.auth.password,
            name: group.auth.testUserName || 'Test User',
          };
          if (!creds.email || !creds.password) {
            await appendLog(`  \u26A0 ${groupName}: missing test credentials in the auth block \u2014 continuing anonymously`);
          } else {
            await appendLog(`  \uD83D\uDD10 Logging in (${creds.email})\u2026`);
            let ok = await doLoginOrRegister(tab.id, { auth: group.auth, creds, baseUrl, navTimeoutMs, isRegister: false }).catch(
              () => false
            );
            if (!ok && group.auth.autoRegister !== false) {
              await appendLog('  \u26A0 Login failed \u2014 attempting auto-register\u2026');
              await doLoginOrRegister(tab.id, { auth: group.auth, creds, baseUrl, navTimeoutMs, isRegister: true }).catch(() => {});
              ok = await doLoginOrRegister(tab.id, { auth: group.auth, creds, baseUrl, navTimeoutMs, isRegister: false }).catch(
                () => false
              );
            }
            await appendLog(ok ? '  \u2714 Logged in' : '  \u26A0 Login may have failed \u2014 protected pages may redirect');
          }
        }

        for (const route of expanded.filter((r) => !r.captureBeforeLogin)) {
          throwIfCancelled();
          await captureOne(route);
        }
      });
    } catch (error) {
      if (error instanceof CancelError) throw error;
      await appendLog(`  \u26A0 Group "${groupName}" aborted: ${error.message}`);
    } finally {
      await chrome.tabs.remove(tab.id).catch(() => {});
    }
  }

  const html = buildGalleryHtml(resultsByGroup, cfg.projectName || 'Playwright Captures');
  const id = await dataUrlToDownload(`${folder}/gallery.html`, `data:text/html;base64,${base64Utf8(html)}`);
  await appendLog(id != null ? '\u25A3 Gallery written: gallery.html' : '  \u26A0 Gallery download failed');
  return resultsByGroup;
}
