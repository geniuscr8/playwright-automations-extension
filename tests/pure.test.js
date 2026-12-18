import test from 'node:test';
import assert from 'node:assert/strict';

import { buildGalleryHtml, buildReports, escapeHtml } from '../ext/lib/gallery.js';
import { applyTemplate, extractId, listData } from '../ext/lib/api-crud.js';
import { mergeSecrets, splitSecrets, validateConfig } from '../ext/lib/config.js';
import { runStamp, sanitizePathPart } from '../ext/lib/downloads.js';
import { resolveViews } from '../ext/lib/capture.js';

test('escapeHtml escapes quotes and angle brackets', () => {
  assert.equal(escapeHtml(`<a href="x">O'Brien & co</a>`), '&lt;a href=&quot;x&quot;&gt;O&#39;Brien &amp; co&lt;/a&gt;');
});

test('gallery uses data attributes, not inline onclick', () => {
  const html = buildGalleryHtml({
    public: [{ name: 'home', label: "O'Brien", path: '/', ok: true, file: 'public/home.jpg' }],
  });
  assert.ok(!html.includes('onclick='));
  assert.ok(html.includes('data-file="public/home.jpg"'));
  assert.ok(html.includes('data-label="O&#39;Brien"'));
  assert.ok(html.includes('addEventListener'));
});

test('gallery renders failed captures without a file', () => {
  const html = buildGalleryHtml({ g: [{ name: 'x', label: 'X', path: '/x', ok: false, error: 'boom' }] });
  assert.ok(html.includes('capture failed') === false);
  assert.ok(html.includes('boom'));
});

test('applyTemplate keeps {{rand}} consistent across fields', () => {
  const out = applyTemplate({ a: '{{rand}}', b: ['{{rand}}'], c: { d: '{{rand}}' } }, 123);
  assert.equal(out.a, out.b[0]);
  assert.equal(out.a, out.c.d);
});

test('applyTemplate expands ts and iso', () => {
  assert.equal(applyTemplate('{{ts}}', 1000), '1000');
  assert.equal(applyTemplate('{{iso}}', 0), '1970-01-01T00:00:00.000Z');
});

test('extractId falls back through common shapes', () => {
  assert.equal(extractId({ data: { id: 7 } }, { name: 'products' }), 7);
  assert.equal(extractId({ product: { id: 3 } }, { name: 'products' }), 3);
  assert.equal(extractId({ nope: true }, { name: 'products' }), null);
});

test('listData handles arrays and {data: []}', () => {
  assert.deepEqual(listData([1, 2]), [1, 2]);
  assert.deepEqual(listData({ data: [3] }), [3]);
  assert.equal(listData({ items: [] }), null);
});

test('splitSecrets/mergeSecrets round-trip the config', () => {
  const cfg = {
    baseUrl: 'https://example.com',
    groups: { admin: { auth: { testEmail: 'a@b.c', testPassword: 'hunter2' } } },
    api: { login: { email: 'a@b.c', password: 'pw', tokenField: 'token' } },
  };
  const { config, secrets } = splitSecrets(cfg);
  assert.equal(config.groups.admin.auth.testPassword, undefined);
  assert.equal(config.groups.admin.auth.testEmail, 'a@b.c');
  assert.equal(config.api.login.tokenField, 'token');
  assert.equal(secrets['groups.admin.auth.testPassword'], 'hunter2');
  assert.deepEqual(mergeSecrets(config, secrets), cfg);
});

test('validateConfig reports missing baseUrl and route fields', () => {
  assert.ok(validateConfig({}).some((e) => e.includes('baseUrl')));
  assert.ok(validateConfig({ baseUrl: 'not a url' }).some((e) => e.includes('valid URL')));
  const errors = validateConfig({ baseUrl: 'https://x.test', groups: { g: { routes: [{ path: '/a' }] } } });
  assert.ok(errors.some((e) => e.includes('name is required')));
  assert.deepEqual(validateConfig({ baseUrl: 'https://x.test', groups: {}, api: {} }), []);
});

test('sanitizePathPart removes traversal and separators', () => {
  const cleaned = sanitizePathPart('../../etc/passwd');
  assert.ok(!cleaned.includes('/'));
  assert.ok(!cleaned.includes('..'));
  assert.equal(sanitizePathPart('a:b*c?d'), 'a_b_c_d');
});

test('runStamp is filesystem friendly', () => {
  assert.match(runStamp(new Date(2026, 11, 18, 5, 4, 3)), /^2026-12-18_05-04-03$/);
});

test('resolveViews: defaults, global, group and route overrides', () => {
  assert.deepEqual(
    resolveViews({}, {}).map((v) => v.name),
    ['desktop']
  );
  assert.deepEqual(
    resolveViews({ captureViews: ['desktop', 'mobile'] }, {}).map((v) => v.name),
    ['desktop', 'mobile']
  );
  assert.deepEqual(
    resolveViews({ captureViews: ['desktop', 'mobile'] }, {}, { views: ['mobile'] }).map((v) => v.name),
    ['mobile']
  );
  assert.deepEqual(
    resolveViews({ captureViews: ['desktop', 'mobile'] }, { views: ['desktop'] }).map((v) => v.name),
    ['desktop']
  );
  const [mobile] = resolveViews({ views: { mobile: { width: 412 } } }, { views: ['mobile'] });
  assert.equal(mobile.width, 412);
  assert.equal(mobile.mobile, true);
});

test('buildReports computes pass rate', () => {
  const { summary, md, json } = buildReports(
    [
      { test: 'a', passed: true, status: 200, duration_ms: 1, timestamp: 't' },
      { test: 'b', passed: false, status: 500, duration_ms: 2, timestamp: 't' },
    ],
    { title: 'API', baseUrl: 'http://x' }
  );
  assert.equal(summary.total, 2);
  assert.equal(summary.passed, 1);
  assert.equal(summary.pass_rate, '50.0%');
  assert.ok(md.includes('| 1 | a | PASS |'));
  assert.equal(JSON.parse(json).failed, 1);
});
