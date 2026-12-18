// End-to-end smoke test: loads the unpacked extension in Chrome, saves a
// config, runs the API CRUD suite against a local mock API, and asserts the
// service worker, message routing, fetch, and report generation all worked.
//
// Requires Chrome (Puppeteer). Run with: npm run test:e2e
// On headless Linux CI use xvfb-run; set E2E_HEADLESS=true to try new headless.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const extSource = join(root, 'ext');

function startMockApi() {
  const requests = [];
  let nextId = 1;
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    const key = `${req.method} ${path}`;
    requests.push(key);
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (key === 'POST /api/v1/login') return json(200, { token: 'e2e-token' });
    if (key === 'GET /api/v1/health') return json(200, { ok: true });
    if (key === 'GET /api/v1/products') return json(200, [{ id: 1 }]);
    if (key === 'POST /api/v1/products') return json(201, { id: nextId++ });
    if (/^PUT \/api\/v1\/products\/\d+$/.test(key)) return json(200, { ok: true });
    if (/^DELETE \/api\/v1\/products\/\d+$/.test(key)) {
      res.writeHead(204);
      return res.end();
    }
    return json(404, { error: 'not found', key });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, requests, port: server.address().port }));
  });
}

test('API CRUD smoke test runs end-to-end in Chrome', { timeout: 120000 }, async () => {
  const { server, requests, port } = await startMockApi();
  const workDir = mkdtempSync(join(tmpdir(), 'pw-e2e-'));
  const extDir = join(workDir, 'ext');
  cpSync(extSource, extDir, { recursive: true });

  // Grant the mock origin at install time so the runtime permission dialog
  // never blocks automation.
  const manifest = JSON.parse(readFileSync(join(extDir, 'manifest.json'), 'utf8'));
  manifest.host_permissions = [`http://127.0.0.1:${port}/*`];
  writeFileSync(join(extDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  const browser = await puppeteer.launch({
    headless: process.env.E2E_HEADLESS === 'true',
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, '--no-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    const workerTarget = await browser.waitForTarget(
      (target) => target.type() === 'service_worker' && target.url().startsWith('chrome-extension://')
    );
    const extensionId = new URL(workerTarget.url()).host;

    const popup = await browser.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);

    const config = {
      baseUrl: `http://127.0.0.1:${port}`,
      outputDir: 'pw-e2e',
      timestampOutput: false,
      api: {
        title: 'E2E API CRUD',
        basePath: '/api/v1',
        allowMutation: true,
        login: { path: '/login', email: 'e2e@example.com', password: 'secret', tokenField: 'token' },
        resources: [{ name: 'products', path: '/products', expectListArray: true, payload: { name: 'Test {{rand}}' }, cleanup: true }],
        checks: [{ name: 'GET health', path: '/health', expectStatus: [200] }],
      },
    };
    await popup.evaluate((cfg) => chrome.storage.local.set({ pwConfig: cfg }), config);

    await popup.click('#runApiCrud');

    await popup.waitForFunction(
      async () => {
        const { pwStatus, pwLog = [] } = await chrome.storage.session.get(['pwStatus', 'pwLog']);
        const done = pwLog.some((line) => line.includes('Finished: runApiCrud') || line.includes('Error:'));
        return done && (pwStatus === 'idle' || pwStatus === 'error');
      },
      { timeout: 60000, polling: 250 }
    );

    const { pwStatus, pwLog } = await popup.evaluate(() => chrome.storage.session.get(['pwStatus', 'pwLog']));
    const log = (pwLog || []).join('\n');
    assert.equal(pwStatus, 'idle', log);
    assert.ok(!log.includes('Error:'), log);
    assert.match(log, /\[PASS\] Login/);
    assert.match(log, /\[PASS\] POST \/products/);
    assert.match(log, /\[PASS\] GET \/products/);
    assert.match(log, /\[PASS\] PUT \/products\/\{id\}/);
    assert.match(log, /\[PASS\] DELETE \/products\/\{id\}/);
    assert.match(log, /\[PASS\] GET health/);
    assert.match(log, /Reports saved/);

    assert.ok(requests.includes('POST /api/v1/login'));
    assert.ok(requests.includes('GET /api/v1/products'));
    assert.ok(requests.includes('PUT /api/v1/products/1'));
    assert.ok(requests.includes('DELETE /api/v1/products/1'));
  } finally {
    await browser.close();
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections?.();
    });
    rmSync(workDir, { recursive: true, force: true });
  }
});
