// Tab navigation helpers with listener-based waits (no polling).

export function waitForTabComplete(tabId, timeoutMs = 60000) {
  return new Promise((resolve) => {
    let done = false;
    let timer;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve(ok);
    };
    const listener = (id, changeInfo) => {
      if (id === tabId && changeInfo.status === 'complete') finish(true);
    };
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs
      .get(tabId)
      .then((tab) => {
        if (tab && tab.status === 'complete') finish(true);
      })
      .catch(() => finish(false));
    timer = setTimeout(() => finish(false), timeoutMs);
  });
}

export async function gotoUrl(tabId, url, navTimeoutMs = 60000) {
  await chrome.tabs.update(tabId, { url });
  return waitForTabComplete(tabId, navTimeoutMs);
}

export function waitUrlContains(tabId, needle, timeoutMs = 12000) {
  return new Promise((resolve) => {
    let done = false;
    let timer;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve(ok);
    };
    const check = (tab) => {
      if (tab && tab.url && tab.url.includes(needle)) finish(true);
    };
    const listener = (id, changeInfo, tab) => {
      if (id === tabId && changeInfo.url) check(tab);
    };
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs
      .get(tabId)
      .then(check)
      .catch(() => {});
    timer = setTimeout(() => finish(false), timeoutMs);
  });
}
