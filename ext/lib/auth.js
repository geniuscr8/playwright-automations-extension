// Login / registration autofill. The injected function must stay
// self-contained (it is serialized into the page).

import { sleep } from './util.js';
import { gotoUrl, waitUrlContains } from './tabs.js';

const DEFAULT_SELECTORS = {
  email: ['#email', 'input[name="email"]', 'input[type="email"]', 'input[name="username"]'],
  password: ['#password', 'input[name="password"]', 'input[type="password"]'],
  name: ['#name', 'input[name="name"]', 'input[autocomplete="name"]'],
  confirm: ['#password_confirmation', 'input[name="password_confirmation"]', 'input[name="confirmPassword"]'],
  submit: ['button[type="submit"]', 'input[type="submit"]', 'form button:not([type="button"])'],
};

export function normalizeSelectors(value, fallback) {
  if (!value) return fallback;
  const list = Array.isArray(value) ? value : [value];
  return [...list.filter((s) => typeof s === 'string' && s), ...fallback];
}

// Injected into the page; must be fully self-contained.
export function pageFillAndSubmit({ emailSel, passSel, nameSel, confirmSel, submitSel, email, password, name, isRegister }) {
  function isVisible(el) {
    if (!el) return false;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none') return false;
    return el.getClientRects().length > 0;
  }
  function firstVisible(selectors) {
    for (const sel of selectors || []) {
      const el = document.querySelector(sel);
      if (isVisible(el)) return el;
    }
    return null;
  }
  function setValue(el, value) {
    if (!el) return false;
    el.focus();
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  let ok = true;
  if (isRegister) setValue(firstVisible(nameSel), name);
  ok = setValue(firstVisible(emailSel), email) && ok;
  ok = setValue(firstVisible(passSel), password) && ok;
  if (isRegister) setValue(firstVisible(confirmSel), password);
  const btn = firstVisible(submitSel) || document.querySelector('form button, form input[type="submit"]');
  if (btn) btn.click();
  else {
    const form = document.querySelector('form');
    if (form) form.requestSubmit ? form.requestSubmit() : form.submit();
  }
  return ok;
}

export async function doLoginOrRegister(tabId, { auth, creds, baseUrl, navTimeoutMs, isRegister }) {
  const path = isRegister ? auth.registerPath || '/register' : auth.loginPath;
  if (!path) throw new Error('auth.loginPath is required in the config.');
  await gotoUrl(tabId, `${baseUrl}${path}`, navTimeoutMs);
  await sleep(500);

  const selectors = auth.selectors || {};
  await chrome.scripting.executeScript({
    target: { tabId },
    func: pageFillAndSubmit,
    args: [
      {
        emailSel: normalizeSelectors(selectors.email, DEFAULT_SELECTORS.email),
        passSel: normalizeSelectors(selectors.password, DEFAULT_SELECTORS.password),
        nameSel: normalizeSelectors(selectors.name, DEFAULT_SELECTORS.name),
        confirmSel: normalizeSelectors(selectors.confirm, DEFAULT_SELECTORS.confirm),
        submitSel: normalizeSelectors(selectors.submit, DEFAULT_SELECTORS.submit),
        email: creds.email,
        password: creds.password,
        name: creds.name,
        isRegister,
      },
    ],
  });

  if (auth.successUrlContains) return waitUrlContains(tabId, auth.successUrlContains, 12000);
  await sleep(1000);
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return !!(tab && tab.url && !tab.url.includes(path));
}
