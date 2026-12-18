// API CRUD smoke test. Pure helpers are exported for unit tests.

import { buildReports } from './gallery.js';
import { appendLog } from './log.js';
import { CancelError, isCancelRequested, setProgress } from './run-state.js';
import { dataUrlToDownload, runOutputFolder } from './downloads.js';
import { base64Utf8, sleep } from './util.js';

export function getByPath(obj, dotPath) {
  if (!obj || !dotPath) return undefined;
  return dotPath.split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
}

// `rand` is generated once per payload so {{rand}} stays consistent across
// every field of the same request (e.g. name and slug).
export function applyTemplate(value, ts, rand = String(Math.floor(100000 + Math.random() * 900000))) {
  if (typeof value === 'string') {
    return value.replaceAll('{{ts}}', String(ts)).replaceAll('{{rand}}', rand).replaceAll('{{iso}}', new Date(ts).toISOString());
  }
  if (Array.isArray(value)) return value.map((v) => applyTemplate(v, ts, rand));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, v] of Object.entries(value)) out[key] = applyTemplate(v, ts, rand);
    return out;
  }
  return value;
}

export function extractId(json, resource) {
  const candidates = [];
  if (resource.idPath) candidates.push(resource.idPath);
  candidates.push('id', 'data.id');
  const singular = String(resource.name || '')
    .replace(/ies$/, 'y')
    .replace(/s$/, '');
  if (singular) candidates.push(`${singular}.id`, `data.${singular}.id`);
  for (const candidate of candidates) {
    const value = getByPath(json, candidate);
    if (value !== undefined && value !== null) return value;
  }
  return null;
}

export function listData(json) {
  if (Array.isArray(json)) return json;
  if (json && Array.isArray(json.data)) return json.data;
  return null;
}

const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'PUT', 'DELETE', 'OPTIONS']);

export async function runApiCrud(cfg) {
  const api = cfg.api;
  if (!api) throw new Error('No "api" section in the config \u2014 see lib/config.example.json.');
  const baseUrl = (cfg.baseUrl || '').replace(/\/$/, '');
  const basePath = (api.basePath || '').replace(/\/$/, '');
  const API = `${baseUrl}${basePath.startsWith('/') || !basePath ? basePath : '/' + basePath}`;
  const allowMutation = api.allowMutation === true;
  const loginCfg = api.login || null;
  const timeoutMs = api.requestTimeoutMs ?? cfg.requestTimeoutMs ?? 15000;
  const retries = Math.max(0, api.retries ?? 1);
  const globalHeaders = api.headers || {};
  const folder = runOutputFolder(cfg);
  const resources = api.resources || [];
  const checks = api.checks || [];

  const results = [];
  let token = null;

  const total =
    (loginCfg ? 1 : 0) +
    resources.length * (allowMutation ? 4 : 1) +
    checks.length +
    (api.logoutPath ? 1 : 0) +
    (api.logoutPath && api.checkAfterLogoutPath ? 1 : 0);
  let done = 0;

  async function run(name, fn) {
    const start = Date.now();
    let record;
    try {
      const { ok, status, details } = await fn();
      record = { test: name, passed: !!ok, status, duration_ms: Date.now() - start, timestamp: new Date().toISOString(), details };
      await appendLog(`  [${record.passed ? 'PASS' : 'FAIL'}] ${name} -> ${status}`);
    } catch (error) {
      record = {
        test: name,
        passed: false,
        status: 0,
        duration_ms: Date.now() - start,
        timestamp: new Date().toISOString(),
        details: { error: error.message },
      };
      await appendLog(`  [FAIL] ${name} -> error: ${error.message}`);
    }
    done++;
    await setProgress(done, total, name);
    return record;
  }

  async function apiCall(method, path, body, { auth = true, headers = {}, bodyType = 'json', retry = false } = {}) {
    const merged = { Accept: 'application/json', ...globalHeaders, ...headers };
    let payload;
    if (body !== undefined && body !== null) {
      if (bodyType === 'form') {
        payload = new URLSearchParams(body).toString();
        merged['Content-Type'] = merged['Content-Type'] || 'application/x-www-form-urlencoded';
      } else {
        payload = JSON.stringify(body);
        merged['Content-Type'] = merged['Content-Type'] || 'application/json';
      }
    }
    if (auth && token) merged.Authorization = `Bearer ${token}`;

    const maxAttempts = 1 + retries;
    let lastError;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const canRetry = attempt < maxAttempts - 1 && (retry || IDEMPOTENT_METHODS.has(method));
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(`${API}${path}`, { method, headers: merged, body: payload, signal: controller.signal });
        const text = await res.text();
        let json = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          json = { raw: text.slice(0, 500) };
        }
        if (res.status >= 500 && canRetry) {
          await sleep(300 * (attempt + 1));
          continue;
        }
        return { status: res.status, ok: res.ok, json };
      } catch (error) {
        lastError = error;
        if (canRetry) {
          await sleep(300 * (attempt + 1));
          continue;
        }
        break;
      } finally {
        clearTimeout(timer);
      }
    }
    const message = lastError?.name === 'AbortError' ? `Request timed out after ${timeoutMs}ms` : lastError?.message || 'Request failed';
    throw new Error(message);
  }

  async function saveReports() {
    const { jsonReport, md, summary } = buildReports(results, {
      title: api.title || 'API CRUD Test',
      baseUrl: API,
      meta: { allow_mutation: allowMutation },
    });
    const jsonId = await dataUrlToDownload(`${folder}/api-crud-test.json`, `data:application/json;base64,${base64Utf8(jsonReport)}`);
    const mdId = await dataUrlToDownload(`${folder}/api-crud-test.md`, `data:text/markdown;base64,${base64Utf8(md)}`);
    await appendLog(
      jsonId != null && mdId != null ? '\u25A3 Reports saved: api-crud-test.json / api-crud-test.md' : '  \u26A0 Report download failed'
    );
    return summary;
  }

  await appendLog(`\u25A3 ${api.title || 'API CRUD Test'} \u2014 ${API}`);
  await appendLog(allowMutation ? '  Mutation: ENABLED' : '  Mutation: disabled (read-only)');

  const isExpected = (result, expected) => (Array.isArray(expected) && expected.length ? expected.includes(result.status) : result.ok);

  if (loginCfg) {
    if (!loginCfg.email || !loginCfg.password) {
      throw new Error('api.login.email / api.login.password are required in the config to log in.');
    }
    const loginRecord = await run('Login', async () => {
      const r = await apiCall(
        'POST',
        loginCfg.path || '/login',
        { email: loginCfg.email, password: loginCfg.password, ...(loginCfg.extra || {}) },
        { auth: false }
      );
      if (r.ok) token = getByPath(r.json, loginCfg.tokenField || 'token') || null;
      return { ok: r.ok && !!token, status: r.status };
    });
    if (!loginRecord.passed) {
      // Save the partial report instead of silently returning it.
      await saveReports();
      return { results, summary: buildReports(results, { title: api.title || 'API CRUD Test', baseUrl: API }).summary };
    }
  }

  async function runResource(resource) {
    const rows = [];
    const ts = Date.now();
    const rand = String(Math.floor(100000 + Math.random() * 900000));
    const payload = applyTemplate(resource.payload || {}, ts, rand);
    const updatePayload = applyTemplate(resource.updatePayload || resource.payload || {}, ts, rand);
    const expected = resource.expectStatus;
    const opts = { headers: resource.headers, bodyType: resource.bodyType };
    let id = null;

    if (allowMutation) {
      rows.push(
        await run(`POST ${resource.path} (create ${resource.name})`, async () => {
          const r = await apiCall('POST', resource.path, payload, { ...opts, retry: resource.retryCreate === true });
          if (isExpected(r, expected)) id = extractId(r.json, resource);
          return { ok: isExpected(r, expected), status: r.status, details: { id } };
        })
      );
    }

    rows.push(
      await run(`GET ${resource.path} (list ${resource.name})`, async () => {
        const r = await apiCall('GET', resource.path, undefined, opts);
        const data = listData(r.json);
        let ok = isExpected(r, expected);
        if (resource.expectListArray) ok = ok && Array.isArray(data);
        if (!id && data && data.length && resource.idFromListFirst) id = extractId(data[0], resource) || data[0].id || null;
        return { ok, status: r.status, details: { count: Array.isArray(data) ? data.length : undefined, id } };
      })
    );

    if (allowMutation && id) {
      const method = resource.updateMethod || 'PUT';
      rows.push(
        await run(`${method} ${resource.path}/{id} (update ${resource.name})`, async () => {
          const r = await apiCall(method, `${resource.path}/${id}`, updatePayload, opts);
          return { ok: isExpected(r, expected), status: r.status };
        })
      );
    }

    if (allowMutation && id && resource.cleanup !== false) {
      rows.push(
        await run(`DELETE ${resource.path}/{id} (cleanup ${resource.name})`, async () => {
          const r = await apiCall('DELETE', `${resource.path}/${id}`, undefined, opts);
          return { ok: isExpected(r, expected), status: r.status };
        })
      );
    }
    return rows;
  }

  if (api.parallelResources) {
    const rowsByResource = await Promise.all(resources.map(runResource));
    rowsByResource.forEach((rows) => results.push(...rows));
  } else {
    for (const resource of resources) {
      if (isCancelRequested()) throw new CancelError();
      results.push(...(await runResource(resource)));
    }
  }

  for (const check of checks) {
    if (isCancelRequested()) throw new CancelError();
    results.push(
      await run(check.name || `GET ${check.path}`, async () => {
        const r = await apiCall(check.method || 'GET', check.path, check.body, { headers: check.headers, bodyType: check.bodyType });
        const expected = check.expectStatus || [200];
        return { ok: expected.includes(r.status), status: r.status, details: { expected } };
      })
    );
  }

  if (api.logoutPath) {
    results.push(
      await run(`POST ${api.logoutPath} (logout)`, async () => {
        const r = await apiCall('POST', api.logoutPath, {});
        return { ok: r.ok, status: r.status };
      })
    );
    token = null;
    if (api.checkAfterLogoutPath) {
      results.push(
        await run(`GET ${api.checkAfterLogoutPath} after logout (should fail)`, async () => {
          const r = await apiCall('GET', api.checkAfterLogoutPath);
          return { ok: r.status === 401 || r.status === 403, status: r.status, details: { expected: '401/403' } };
        })
      );
    }
  }

  const summary = await saveReports();
  await appendLog(`\u25A3 Done: ${summary.passed} passed, ${summary.failed} failed (${summary.pass_rate})`);
  return { results, summary };
}
