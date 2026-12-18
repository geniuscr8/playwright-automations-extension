// Thin wrapper around the chrome.debugger (CDP) session for a tab.

export const CDP_VERSION = '1.3';

export async function withDebugger(tabId, fn) {
  await chrome.debugger.attach({ tabId }, CDP_VERSION);
  const send = (method, params) => chrome.debugger.sendCommand({ tabId }, method, params);
  try {
    return await fn(send);
  } finally {
    await chrome.debugger.detach({ tabId }).catch(() => {});
  }
}
