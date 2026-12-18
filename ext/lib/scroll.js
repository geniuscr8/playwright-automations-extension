// Scrolling helpers.
// - autoScroll(): driven step-by-step from the worker over CDP, because timers
//   inside a hidden tab are throttled to 1s+ and would make long pages crawl.
// - pageScrollToBottom(): injected into an *active* tab (video flow), where
//   in-page timers run normally.

import { sleep } from './util.js';

export async function autoScroll(send, { pauseMs = 120, stepPx = 400, maxSteps = 300 } = {}) {
  let lastHeight = 0;
  let stable = 0;
  for (let i = 0; i < maxSteps; i++) {
    const { result } = await send('Runtime.evaluate', {
      expression: `(() => {
        window.scrollBy(0, ${stepPx});
        return Math.max(
          document.body ? document.body.scrollHeight : 0,
          document.documentElement ? document.documentElement.scrollHeight : 0
        );
      })()`,
      returnByValue: true,
    });
    const height = result?.value ?? 0;
    if (height === lastHeight) {
      stable++;
      if (stable >= 3 && i > 3) break;
    } else {
      stable = 0;
      lastHeight = height;
    }
    await sleep(pauseMs);
  }
  await send('Runtime.evaluate', { expression: 'window.scrollTo(0, 0)' }).catch(() => {});
}

// Injected into the page; must be fully self-contained.
export function pageScrollToBottom(pauseMs) {
  return new Promise((resolve) => {
    const step = 400;
    const maxIter = 300;
    let itr = 0;
    let lastH = 0;
    const timer = setInterval(() => {
      window.scrollBy(0, step);
      itr++;
      const h = document.body ? document.body.scrollHeight : 0;
      if (itr >= maxIter || (h === lastH && itr > 3)) {
        clearInterval(timer);
        window.scrollTo(0, 0);
        resolve(true);
      }
      lastH = h;
    }, pauseMs);
  });
}
