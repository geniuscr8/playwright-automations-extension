#!/usr/bin/env node
// Auto-generate a playwright-automations config by scanning a project.
// Zero dependencies. The result is validated against ext/lib/config.js.
//
// Usage:
//   node scripts/generate-config.mjs [projectDir] [options]
//
// Options:
//   --out <file>        Write the config to a file (default: stdout)
//   --merge <file>      Merge into an existing config, keeping manual edits
//   --base-url <url>    Override the auto-detected base URL
//   --login-email <e>   Test account email (or PW_TEST_EMAIL)
//   --login-password <p> Test account password (or PW_TEST_PASSWORD)
//   --views <a,b>       captureViews list (default: desktop)
//   --no-api            Omit the "api" section
//   --limit <n>         Max routes per group (default: 20)
//   --help

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { validateConfig } from '../ext/lib/config.js';

const HELP = `Auto-generate a playwright-automations config by scanning a project.

Usage: node scripts/generate-config.mjs [projectDir] [options]

Options:
  --out <file>         Write the config to a file (default: stdout)
  --merge <file>       Merge into an existing config, keeping manual edits
  --base-url <url>     Override the auto-detected base URL
  --login-email <e>    Test account email (default: $PW_TEST_EMAIL or placeholder)
  --login-password <p> Test account password (default: $PW_TEST_PASSWORD or placeholder)
  --views <a,b>        captureViews list (default: desktop)
  --no-api             Omit the "api" section
  --limit <n>          Max routes per group (default: 20)
  --help               Show this help
`;

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);
const opts = { out: null, merge: null, baseUrl: null, views: ['desktop'], api: true, limit: 20, loginEmail: null, loginPassword: null };
let projectDir = process.cwd();

for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === '--out') opts.out = argv[++i];
  else if (arg === '--merge') opts.merge = argv[++i];
  else if (arg === '--base-url') opts.baseUrl = argv[++i];
  else if (arg === '--login-email') opts.loginEmail = argv[++i];
  else if (arg === '--login-password') opts.loginPassword = argv[++i];
  else if (arg === '--views')
    opts.views = String(argv[++i] || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  else if (arg === '--no-api') opts.api = false;
  else if (arg === '--limit') opts.limit = Math.max(1, parseInt(argv[++i], 10) || 20);
  else if (arg === '--help' || arg === '-h') {
    console.log(HELP);
    process.exit(0);
  } else if (!arg.startsWith('-')) projectDir = arg;
}

const projectRoot = resolve(projectDir);
if (!existsSync(projectRoot) || !statSync(projectRoot).isDirectory()) {
  console.error(`Not a directory: ${projectRoot}`);
  process.exit(1);
}

const credentialEmail = opts.loginEmail || process.env.PW_TEST_EMAIL || 'test@example.com';
const credentialPassword = opts.loginPassword || process.env.PW_TEST_PASSWORD || 'change-me';

// ---------------------------------------------------------------------------
// File discovery (bounded)
// ---------------------------------------------------------------------------

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  'vendor',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'target',
  'bin',
  'obj',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  'tmp',
  'storage',
  '.idea',
  '.vscode',
  'Pods',
  '.gradle',
  '.dart_tool',
]);
const TEXT_EXTS = new Set([
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.mjs',
  '.cjs',
  '.vue',
  '.svelte',
  '.astro',
  '.php',
  '.py',
  '.rb',
  '.go',
  '.java',
  '.kt',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.md',
  '.txt',
  '.xml',
  '.gradle',
  '.kts',
  '.rs',
  '.ex',
  '.exs',
  '.liquid',
  '.html',
  '.htm',
  '.erb',
  '.twig',
  '.ejs',
  '.hbs',
  '.blade',
]);
const SPECIAL_FILES = new Set([
  'package.json',
  'composer.json',
  'gemfile',
  'artisan',
  'manage.py',
  'go.mod',
  'pom.xml',
  'dockerfile',
  'makefile',
  'pyproject.toml',
  'requirements.txt',
  'build.gradle',
  'build.gradle.kts',
  'wp-config.php',
  'wp-login.php',
]);
const MAX_FILES = 4000;
const MAX_BYTES = 512 * 1024;

function isTextFile(name) {
  const lower = name.toLowerCase();
  if (/^\.env/.test(lower)) return true;
  if (SPECIAL_FILES.has(lower)) return true;
  if (/^docker-compose.*\.(ya?ml)$/.test(lower)) return true;
  if (/^readme(\.md|\.txt)?$/.test(lower)) return true;
  return TEXT_EXTS.has(extname(lower));
}

function listFiles(root) {
  const out = [];
  const walk = (dir, rel) => {
    if (out.length >= MAX_FILES) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= MAX_FILES) return;
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        walk(abs, relPath);
        continue;
      }
      if (!entry.isFile()) continue;
      if (entry.name.startsWith('.') && !/^\.env/.test(entry.name)) continue;
      if (!isTextFile(entry.name)) continue;
      try {
        if (statSync(abs).size > MAX_BYTES) continue;
      } catch {
        continue;
      }
      out.push(relPath);
    }
  };
  walk(root, '');
  return out;
}

const files = listFiles(projectRoot);
const contentCache = new Map();
function read(rel) {
  if (!contentCache.has(rel)) {
    try {
      contentCache.set(rel, readFileSync(join(projectRoot, rel), 'utf8'));
    } catch {
      contentCache.set(rel, '');
    }
  }
  return contentCache.get(rel);
}
const has = (name) => files.includes(name);
const readIf = (name) => (has(name) ? read(name) : '');

// ---------------------------------------------------------------------------
// Route collection
// ---------------------------------------------------------------------------

const pageRoutes = new Map();
const dynamicPages = new Map();
const apiRoutes = new Map();
const detected = new Set();

const DYNAMIC_SEGMENT = /[:*[\]{}()$<>]/;

function normalizePath(raw) {
  let path = String(raw || '/').trim();
  if (!path) path = '/';
  if (!path.startsWith('/')) path = '/' + path;
  path = path.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
  return path;
}

function joinPath(...parts) {
  return normalizePath(parts.filter((p) => p != null && p !== '').join('/'));
}

function isAssetPath(path) {
  if (/\.(css|js|mjs|ts|tsx|jsx|json|xml|txt|map|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|eot|mp4|webm|pdf)$/i.test(path)) return true;
  return /^\/(?:_next|_nuxt|static|assets|public|media|fonts|images|favicon)\b/.test(path);
}

function addPage(rawPath, source) {
  const path = normalizePath(rawPath);
  if (isAssetPath(path)) return;
  if (DYNAMIC_SEGMENT.test(path)) {
    if (!dynamicPages.has(path)) dynamicPages.set(path, { path, source });
    return;
  }
  if (!pageRoutes.has(path)) pageRoutes.set(path, { path, source });
}

function addApi(rawPath, method, source) {
  const path = normalizePath(rawPath);
  if (DYNAMIC_SEGMENT.test(path)) return;
  const key = `${method} ${path}`;
  if (!apiRoutes.has(key)) apiRoutes.set(key, { path, method, source });
}

// --- Next.js (app + pages routers) -----------------------------------------
const pkgJson = (() => {
  try {
    return JSON.parse(readIf('package.json') || '{}');
  } catch {
    return {};
  }
})();
const deps = { ...(pkgJson.dependencies || {}), ...(pkgJson.devDependencies || {}) };

if (deps.next || files.some((f) => /(^|\/)next\.config\.(js|mjs|ts)$/.test(f))) {
  detected.add('Next.js');
  for (const file of files) {
    if (/^(src\/)?app\/(.*\/)?page\.(js|jsx|ts|tsx|mdx)$/.test(file)) {
      const route = file
        .replace(/^(src\/)?app/, '')
        .replace(/\/?page\.(js|jsx|ts|tsx|mdx)$/, '')
        .replace(/\/\([^)]*\)/g, '');
      addPage(route || '/', file);
    } else if (/^(src\/)?pages\/.+\.(js|jsx|ts|tsx)$/.test(file)) {
      if (/^pages\/api\//.test(file)) {
        addApi(file.replace(/^pages/, '').replace(/\.(js|jsx|ts|tsx)$/, ''), 'GET', file);
      } else if (!/\/(_app|_document|_error|404|500)\./.test(file)) {
        const route =
          file
            .replace(/^pages/, '')
            .replace(/\.(js|jsx|ts|tsx)$/, '')
            .replace(/\/index$/, '') || '/';
        addPage(route, file);
      }
    } else if (/^(src\/)?app\/(.*\/)?route\.(js|ts)$/.test(file)) {
      const route = file.replace(/^(src\/)?app/, '').replace(/\/route\.(js|ts)$/, '');
      const text = read(file);
      const methods = [
        ...new Set(
          [...text.matchAll(/export\s+(?:async\s+)?(?:function\s+|const\s+)(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)].map((m) => m[1])
        ),
      ];
      for (const method of methods.length ? methods : ['GET']) addApi(route, method, file);
    }
  }
}

// --- Remix ----------------------------------------------------------------
if (files.some((f) => /^app\/routes\/.+\.(jsx?|tsx?)$/.test(f))) {
  detected.add('Remix');
  for (const file of files.filter((f) => /^app\/routes\/.+\.(jsx?|tsx?)$/.test(f))) {
    const rel = file.replace(/^app\/routes\//, '').replace(/\.(jsx?|tsx?)$/, '');
    const parts = rel
      .split('.')
      .map((seg) => (seg === '_index' || seg.startsWith('_') ? '' : seg.replace(/^\$/, ':')))
      .filter(Boolean);
    addPage('/' + parts.join('/'), file);
  }
}

// --- Gatsby ---------------------------------------------------------------
if (deps.gatsby || files.some((f) => /^gatsby-config\.(js|ts)$/.test(f))) {
  detected.add('Gatsby');
  for (const file of files.filter((f) => /^src\/pages\/.+\.(js|jsx|ts|tsx|md|mdx)$/.test(f))) {
    const route =
      file
        .replace(/^src\/pages/, '')
        .replace(/\.(js|jsx|ts|tsx|md|mdx)$/, '')
        .replace(/\/index$/, '') || '/';
    addPage(route, file);
  }
}

// --- SolidStart -----------------------------------------------------------
if (deps['@solidjs/start'] || deps['solid-start']) {
  detected.add('SolidStart');
  for (const file of files.filter((f) => /^src\/routes\/.+\.(jsx|tsx|js|ts)$/.test(f) && !/\/_/.test(f))) {
    const route =
      file
        .replace(/^src\/routes/, '')
        .replace(/\.(jsx|tsx|js|ts)$/, '')
        .replace(/\/index$/, '') || '/';
    addPage(route, file);
  }
}

// --- TanStack Router ------------------------------------------------------
if (deps['@tanstack/react-router'] || deps['@tanstack/solid-router']) {
  detected.add('TanStack Router');
  for (const file of files) {
    if (!SPA_EXTS.has(extname(file))) continue;
    for (const m of read(file).matchAll(/createFileRoute\(\s*['"]([^'"]+)['"]/g)) addPage(m[1], file);
  }
}

// --- File-based frameworks: Astro, SvelteKit, Nuxt -------------------------
for (const file of files) {
  if (/^src\/pages\/.+\.(astro|md|mdx)$/.test(file)) {
    detected.add('Astro');
    addPage(
      file
        .replace(/^src\/pages/, '')
        .replace(/\.(astro|md|mdx)$/, '')
        .replace(/\/index$/, '') || '/',
      file
    );
  } else if (/^src\/routes\/.*\/\+page\.(svelte|js|ts)$/.test(file)) {
    detected.add('SvelteKit');
    addPage(file.replace(/^src\/routes/, '').replace(/\/\+page\.(svelte|js|ts)$/, '') || '/', file);
  } else if (/^pages\/.+\.vue$/.test(file) && deps.nuxt) {
    detected.add('Nuxt');
    addPage(
      file
        .replace(/^pages/, '')
        .replace(/\.vue$/, '')
        .replace(/\/index$/, '') || '/',
      file
    );
  }
}

// --- SPA routers: React Router, Vue Router, Angular ------------------------
const SPA_EXTS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro']);
const ROUTER_HINT = /(vue-router|react-router|RouterModule|createBrowserRouter|createRouter|routes?\s*[:=])/i;
for (const file of files) {
  if (!SPA_EXTS.has(extname(file))) continue;
  const text = read(file);
  if (!ROUTER_HINT.test(text)) continue;
  for (const m of text.matchAll(/\bpath\s*:\s*['"`]([^'"`]+)['"`]/g)) addPage(m[1], file);
  for (const m of text.matchAll(/<Route\b[^>]*\bpath\s*=\s*["']([^"']+)["']/g)) addPage(m[1], file);
}

// --- Express / Fastify / Koa ----------------------------------------------
for (const file of files) {
  if (!['.js', '.ts', '.mjs', '.cjs'].includes(extname(file))) continue;
  const text = read(file);
  for (const m of text.matchAll(/\b(?:app|router|server|api|fastify|instance)\.(get|post|put|patch|delete|all)\(\s*['"`]([^'"`]+)['"`]/g)) {
    detected.add('Express-style routes');
    const method = m[1] === 'all' ? 'GET' : m[1].toUpperCase();
    if (method === 'GET') addPage(m[2], file);
    addApi(m[2], method, file);
  }
}

// --- NestJS ---------------------------------------------------------------
if (deps['@nestjs/core']) {
  detected.add('NestJS');
  for (const file of files) {
    if (!/\.controller\.ts$/.test(file)) continue;
    const text = read(file);
    const prefix = text.match(/@Controller\(\s*['"]([^'"]*)['"]\s*\)/)?.[1] || '';
    for (const m of text.matchAll(/@(Get|Post|Put|Patch|Delete)\(\s*['"]([^'"]*)['"]\s*\)/g)) {
      const path = joinPath(prefix, m[2]);
      if (m[1] === 'Get') addPage(path, file);
      addApi(path, m[1].toUpperCase(), file);
    }
  }
}

// --- Laravel --------------------------------------------------------------
if (has('artisan') || readIf('composer.json').includes('laravel/framework')) {
  detected.add('Laravel');
  for (const file of files.filter((f) => /^routes\/.*\.php$/.test(f))) {
    const text = read(file);
    for (const m of text.matchAll(/Route::(get|view|any)\(\s*['"]([^'"]+)['"]/g)) addPage(m[2], file);
    for (const m of text.matchAll(/Route::resource\(\s*['"]([^'"]+)['"]/g)) addPage('/' + m[1].replace(/^\//, ''), file);
  }
}

// --- Django ---------------------------------------------------------------
if (has('manage.py') || /django/i.test(readIf('requirements.txt') + readIf('pyproject.toml'))) {
  detected.add('Django');
  for (const file of files.filter((f) => /(^|\/)urls\.py$/.test(f))) {
    const text = read(file);
    for (const m of text.matchAll(/\b(?:path|re_path|url)\(\s*r?['"]([^'"]+)['"]/g)) {
      let path = m[1]
        .replace(/^\^/, '')
        .replace(/\$$/, '')
        .replace(/<[^>]+>/g, '');
      if (!path.startsWith('/')) path = '/' + path;
      addPage(path, file);
    }
    for (const m of text.matchAll(/router\.register\(\s*r?['"]([^'"]+)['"]/g)) addApi('/' + m[1], 'GET', file);
  }
}

// --- Rails ----------------------------------------------------------------
if (files.includes('config/routes.rb')) {
  detected.add('Rails');
  const text = read('config/routes.rb');
  for (const m of text.matchAll(/^\s*(?:get|match)\s+['"]([^'"]+)['"]/gm)) addPage(m[1], 'config/routes.rb');
  for (const m of text.matchAll(/^\s*resources?\s+:(\w+)/gm)) addPage('/' + m[1], 'config/routes.rb');
  for (const m of text.matchAll(/^\s*root\s+(?:to:\s*)?['"]([^'"]+)['"]/gm)) addPage(m[1] === 'root' ? '/' : m[1], 'config/routes.rb');
}

// --- Phoenix --------------------------------------------------------------
if (files.some((f) => /(^|\/)router\.ex$/.test(f))) {
  detected.add('Phoenix');
  for (const file of files.filter((f) => /(^|\/)router\.ex$/.test(f))) {
    const text = read(file);
    for (const m of text.matchAll(/\b(get|live|post|put|patch|delete)\s+"([^"]+)"/g)) {
      const method = m[1] === 'live' ? 'GET' : m[1].toUpperCase();
      if (method === 'GET') addPage(m[2], file);
      addApi(m[2], method, file);
    }
    for (const m of text.matchAll(/\bresources\s+["']([^"']+)["']/g)) addPage('/' + m[1].replace(/^\//, ''), file);
  }
}

// --- FastAPI / Flask ------------------------------------------------------
for (const file of files.filter((f) => f.endsWith('.py'))) {
  const text = read(file);
  if (!/@\w+\.(get|post|put|patch|delete|route)\(/.test(text)) continue;
  detected.add('FastAPI/Flask');
  const prefixes = new Map();
  for (const m of text.matchAll(/(\w+)\s*=\s*APIRouter\([^)]*prefix\s*=\s*['"]([^'"]+)['"]/g)) prefixes.set(m[1], m[2]);
  for (const m of text.matchAll(/(\w+)\s*=\s*Blueprint\([^)]*url_prefix\s*=\s*['"]([^'"]+)['"]/g)) prefixes.set(m[1], m[2]);
  for (const m of text.matchAll(/@(\w+)\.(get|post|put|patch|delete|route)\(\s*['"]([^'"]+)['"]/g)) {
    const path = joinPath(prefixes.get(m[1]) || '', m[3]);
    const method = m[2] === 'route' ? 'GET' : m[2].toUpperCase();
    if (method === 'GET') addPage(path, file);
    addApi(path, method, file);
  }
}

// --- Spring Boot ----------------------------------------------------------
for (const file of files.filter((f) => /\.(java|kt)$/.test(f))) {
  const text = read(file);
  if (!/@(RequestMapping|GetMapping|PostMapping)/.test(text)) continue;
  detected.add('Spring');
  const classPrefix = text.match(/@RequestMapping\(\s*(?:value\s*=\s*)?["']([^"']+)["']/)?.[1] || '';
  for (const m of text.matchAll(/@(Get|Post|Put|Patch|Delete)Mapping\(\s*(?:value\s*=\s*)?["']([^"']*)["']/g)) {
    const path = joinPath(classPrefix, m[2]);
    if (m[1] === 'Get') addPage(path, file);
    addApi(path, m[1].toUpperCase(), file);
  }
}

// --- Ktor -----------------------------------------------------------------
for (const file of files.filter((f) => f.endsWith('.kt'))) {
  const text = read(file);
  for (const m of text.matchAll(/\b(get|post|put|patch|delete)\(\s*"([^"]+)"\s*\)\s*\{/g)) {
    detected.add('Ktor');
    if (m[1] === 'get') addPage(m[2], file);
    addApi(m[2], m[1].toUpperCase(), file);
  }
}

// --- Go -------------------------------------------------------------------
for (const file of files.filter((f) => f.endsWith('.go'))) {
  const text = read(file);
  if (!/\.(GET|POST|PUT|PATCH|DELETE|HandleFunc|Handle)\(/.test(text)) continue;
  detected.add('Go HTTP');
  for (const m of text.matchAll(/\.(GET|POST|PUT|PATCH|DELETE|HandleFunc|Handle)\(\s*"([^"]+)"/g)) {
    const method = m[1].startsWith('Handle') ? 'GET' : m[1];
    if (method === 'GET') addPage(m[2], file);
    addApi(m[2], method, file);
  }
}

// --- Rust (Axum / Actix / Rocket) -----------------------------------------
for (const file of files.filter((f) => f.endsWith('.rs'))) {
  const text = read(file);
  let found = false;
  for (const m of text.matchAll(/\.route\(\s*"([^"]+)"\s*,\s*(?:web::)?(get|post|put|patch|delete)\(\)?/g)) {
    found = true;
    addApi(m[1], m[2].toUpperCase(), file);
    if (m[2] === 'get') addPage(m[1], file);
  }
  for (const m of text.matchAll(/#\[(get|post|put|patch|delete)\("([^"]+)"\)\]/g)) {
    found = true;
    addApi(m[2], m[1].toUpperCase(), file);
    if (m[1] === 'get') addPage(m[2], file);
  }
  if (found) detected.add('Rust web');
}

// --- WordPress ------------------------------------------------------------
if (files.some((f) => /(^|\/)(wp-config\.php|wp-login\.php)$/.test(f)) || files.some((f) => /^wp-content\//.test(f))) {
  detected.add('WordPress');
  addPage('/wp-login.php', 'wordpress');
  addApi('/wp-json/wp/v2/posts', 'GET', 'wordpress');
  addApi('/wp-json/wp/v2/pages', 'GET', 'wordpress');
}

// --- Shopify --------------------------------------------------------------
if (
  files.some((f) => /^layout\/theme\.liquid$/.test(f)) ||
  (files.some((f) => /^config\/settings_schema\.json$/.test(f)) && files.some((f) => f.endsWith('.liquid')))
) {
  detected.add('Shopify');
  for (const path of ['/', '/collections', '/products', '/cart', '/account/login', '/account/register']) addPage(path, 'shopify-theme');
}

// --- OpenAPI / Swagger ----------------------------------------------------
const specFile = files.find((f) => /(^|\/)(openapi|swagger)\.(json|ya?ml)$/.test(f));
if (specFile) {
  detected.add('OpenAPI');
  const text = read(specFile);
  if (specFile.endsWith('.json')) {
    try {
      const spec = JSON.parse(text);
      for (const [path, methods] of Object.entries(spec.paths || {})) {
        for (const method of Object.keys(methods || {})) {
          if (/^(get|post|put|patch|delete|head|options)$/i.test(method)) addApi(path, method.toUpperCase(), specFile);
        }
      }
    } catch {
      /* malformed spec: ignore */
    }
  } else {
    let currentPath = null;
    for (const line of text.split('\n')) {
      const pathMatch = line.match(/^  (\/[^:]+):\s*$/);
      if (pathMatch) {
        currentPath = pathMatch[1];
        continue;
      }
      const methodMatch = line.match(/^    (get|post|put|patch|delete|head|options):/i);
      if (currentPath && methodMatch) addApi(currentPath, methodMatch[1].toUpperCase(), specFile);
    }
  }
}

// ---------------------------------------------------------------------------
// Auth detection from real password forms (more reliable than path names)
// ---------------------------------------------------------------------------

const formLoginPaths = [];
const formRegisterPaths = [];
for (const file of files) {
  if (!/\.(html?|php|vue|svelte|jsx|tsx|erb|twig|ejs|hbs|liquid)$/i.test(file)) continue;
  const text = read(file);
  if (!/type\s*=\s*["']password["']/i.test(text)) continue;
  for (const m of text.matchAll(/<form\b[^>]*action\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/gi)) {
    const inner = m[2];
    if (!/type\s*=\s*["']password["']/i.test(inner)) continue;
    const passwordFields = (inner.match(/type\s*=\s*["']password["']/gi) || []).length;
    const hasConfirm = passwordFields > 1 || /(confirm|confirmation|repeat|verify)/i.test(inner);
    const action = normalizeFormAction(m[1]);
    if (!action || /^\/api(\/|$)/.test(action)) continue;
    (hasConfirm ? formRegisterPaths : formLoginPaths).push(action);
  }
}

function normalizeFormAction(action) {
  if (!action) return null;
  if (/^https?:\/\//.test(action)) {
    try {
      const url = new URL(action);
      return normalizePath(url.pathname + url.search);
    } catch {
      return null;
    }
  }
  if (action.startsWith('#') || action.startsWith('javascript:')) return null;
  return normalizePath(action);
}

// ---------------------------------------------------------------------------
// Base URL detection
// ---------------------------------------------------------------------------

function detectBaseUrl() {
  const explicit = [];
  const scripted = [];
  const defaults = [];

  for (const file of files.filter((f) => /^\.env/.test(f))) {
    const text = read(file);
    for (const m of text.matchAll(
      /^\s*(APP_URL|BASE_URL|SITE_URL|FRONTEND_URL|NEXT_PUBLIC_SITE_URL|VITE_APP_URL|NUXT_PUBLIC_SITE_URL)\s*=\s*["']?(https?:\/\/[^"'\s#]+)/gm
    )) {
      explicit.push(m[2]);
    }
    for (const m of text.matchAll(/^\s*(PORT|VITE_PORT|APP_PORT|SERVER_PORT)\s*=\s*["']?(\d{2,5})/gm)) {
      scripted.push(`http://localhost:${m[2]}`);
    }
  }

  if (pkgJson.scripts || Object.keys(deps).length) {
    const scripts = Object.values(pkgJson.scripts || {}).join(' ');
    if (deps.next || /\bnext dev\b/.test(scripts)) scripted.push('http://localhost:3000');
    if (deps.vite || /\bvite\b/.test(scripts)) scripted.push('http://localhost:5173');
    if (deps.nuxt || /\bnuxt dev\b/.test(scripts)) scripted.push('http://localhost:3000');
    if (deps.astro || /\bastro dev\b/.test(scripts)) scripted.push('http://localhost:4321');
    if (deps['@angular/core'] || /\bng serve\b/.test(scripts)) scripted.push('http://localhost:4200');
    if (deps['react-scripts'] || /react-scripts start/.test(scripts)) scripted.push('http://localhost:3000');
    if (deps.expo || /\bexpo start\b/.test(scripts)) scripted.push('http://localhost:8081');
    const port = scripts.match(/--port[= ](\d+)/);
    if (port) scripted.unshift(`http://localhost:${port[1]}`);
  }

  const compose = files.find((f) => /^docker-compose.*\.(ya?ml)$/.test(f));
  if (compose) {
    for (const m of read(compose).matchAll(/["']?(\d{2,5}):\d{2,5}["']?/g)) scripted.push(`http://localhost:${m[1]}`);
  }

  if (has('manage.py')) defaults.push('http://localhost:8000');
  if (files.includes('config/routes.rb')) defaults.push('http://localhost:3000');
  if (files.some((f) => /^(pom\.xml|build\.gradle(\.kts)?)$/.test(f))) defaults.push('http://localhost:8080');
  if (has('artisan')) defaults.push('http://localhost:8000');
  if (files.some((f) => f.endsWith('.go'))) defaults.push('http://localhost:8080');
  if (files.some((f) => f.endsWith('.py'))) defaults.push('http://localhost:8000');
  if (has('composer.json')) defaults.push('http://localhost:8000');

  const readme = files.find((f) => /^readme(\.md|\.txt)?$/i.test(f));
  if (readme) {
    for (const m of read(readme).matchAll(/https?:\/\/localhost:\d+/g)) explicit.push(m[0]);
  }

  const url = explicit[0] || scripted[0] || defaults[0] || 'http://localhost:3000';
  return url.replace(/\/+$/, '');
}

// ---------------------------------------------------------------------------
// Build the config
// ---------------------------------------------------------------------------

const projectName = basename(projectRoot)
  .replace(/[-_]+/g, ' ')
  .replace(/\b\w/g, (c) => c.toUpperCase());

const allPages = [...pageRoutes.values()]
  .filter((r) => !/^\/api(\/|$)/.test(r.path))
  .sort((a, b) => (a.path === '/' ? -1 : b.path === '/' ? 1 : a.path.localeCompare(b.path)));

const adminPages = allPages.filter((r) => /^\/admin(\/|$)/.test(r.path));
const protectedPages = allPages.filter(
  (r) => !adminPages.includes(r) && /^\/(account|profile|settings|dashboard|cart|checkout|orders|wishlist)(\/|$)/.test(r.path)
);
const publicPages = allPages.filter((r) => !adminPages.includes(r) && !protectedPages.includes(r));

const loginCandidates = allPages.filter((r) => /(^|\/)(login|signin)$/i.test(r.path));
const registerCandidates = allPages.filter((r) => /(^|\/)(register|signup)$/i.test(r.path));

const formLoginUnique = [...new Set(formLoginPaths)];
const formRegisterUnique = [...new Set(formRegisterPaths)];
const publicLogin = formLoginUnique.find((p) => !/^\/admin/.test(p)) || loginCandidates.find((r) => !/^\/admin/.test(r.path))?.path || null;
const adminLogin = formLoginUnique.find((p) => /^\/admin/.test(p)) || loginCandidates.find((r) => /^\/admin/.test(r.path))?.path || null;
const publicRegister =
  formRegisterUnique.find((p) => !/^\/admin/.test(p)) || registerCandidates.find((r) => !/^\/admin/.test(r.path))?.path || null;
const adminRegister =
  formRegisterUnique.find((p) => /^\/admin/.test(p)) || registerCandidates.find((r) => /^\/admin/.test(r.path))?.path || null;

// Dynamic routes become discoverFrom routes pointing at their nearest static parent.
const dynamicEntries = [];
const seenDynamic = new Set();
for (const route of [...dynamicPages.values()].sort((a, b) => a.path.localeCompare(b.path))) {
  if (/\*|\[\.\.\./.test(route.path)) continue;
  const segments = route.path.split('/').filter(Boolean);
  const firstDynamic = segments.findIndex((s) => DYNAMIC_SEGMENT.test(s));
  if (firstDynamic < 1) continue;
  const parent = '/' + segments.slice(0, firstDynamic).join('/');
  if (!pageRoutes.has(parent)) continue;
  const key = `${parent}|${route.path}`;
  if (seenDynamic.has(key)) continue;
  seenDynamic.add(key);
  dynamicEntries.push({
    path: route.path,
    meta: {
      discoverFrom: parent,
      linkSelector: parent === '/' ? 'a[href]' : `a[href*="${parent}/"]`,
      limit: 10,
    },
  });
  if (dynamicEntries.length >= 15) break;
}

const usedNames = new Set();

function labelFor(path) {
  if (path === '/') return 'Home';
  const last = path.split('/').filter(Boolean).pop() || 'Home';
  return (
    last
      .replace(/[[\]{}:*$]/g, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim() || 'Page'
  );
}

function routeEntry(route, extra = {}) {
  const slugSource = route.path.replace(/[[\]{}:*$]/g, '');
  const base =
    slugSource === '/'
      ? 'home'
      : slugSource
          .replace(/^\/+|\/+$/g, '')
          .replace(/[^a-zA-Z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .toLowerCase() || 'home';
  let name = base;
  let i = 2;
  while (usedNames.has(name)) name = `${base}-${i++}`;
  usedNames.add(name);
  return { path: route.path, name, label: labelFor(route.path), ...(route.meta || {}), ...extra };
}

const isPreLogin = (route) => /(^|\/)(login|signin|register|signup)$/i.test(route.path);

function buildGroup(routeList, authLoginPath, authRegisterPath) {
  const seen = new Set();
  const routes = [];
  for (const route of routeList) {
    if (seen.has(route.path) || routes.length >= opts.limit) continue;
    seen.add(route.path);
    routes.push(routeEntry(route, isPreLogin(route) && !route.meta ? { captureBeforeLogin: true } : {}));
  }
  if (!routes.length) return null;
  const group = { routes };
  if (authLoginPath) {
    group.auth = {
      loginPath: authLoginPath,
      ...(authRegisterPath ? { registerPath: authRegisterPath } : {}),
      testEmail: credentialEmail,
      testPassword: credentialPassword,
      autoRegister: false,
    };
  }
  return group;
}

const parentOf = (entry) => '/' + entry.path.split('/').filter(Boolean).slice(0, -1).join('/');
const adminDynamic = dynamicEntries.filter((entry) => /^\/admin(\/|$)/.test(parentOf(entry)));
const userDynamic = dynamicEntries.filter(
  (entry) =>
    !adminDynamic.includes(entry) && /^\/(account|profile|settings|dashboard|cart|checkout|orders|wishlist)(\/|$)/.test(parentOf(entry))
);
const publicDynamic = dynamicEntries.filter((entry) => !adminDynamic.includes(entry) && !userDynamic.includes(entry));

const groups = {};
const publicGroup = buildGroup(
  publicPages.length || publicDynamic.length ? [...publicPages, ...publicDynamic] : [{ path: '/' }],
  null,
  null
);
if (publicGroup) groups.public = publicGroup;
if (protectedPages.length || userDynamic.length) {
  const userGroup = buildGroup([...protectedPages, ...userDynamic], publicLogin, publicRegister);
  if (userGroup) groups.user = userGroup;
}
if (adminPages.length || adminDynamic.length) {
  const adminGroup = buildGroup([...adminPages, ...adminDynamic], adminLogin || publicLogin, adminRegister || publicRegister);
  if (adminGroup) groups.admin = adminGroup;
}

// --- API section ----------------------------------------------------------
function detectApiPrefix(paths) {
  const apiPaths = paths.filter((p) => /^\/api(\/|$)/.test(p));
  const source = apiPaths.length ? apiPaths : paths;
  const segments = source.map((p) => p.split('/').filter(Boolean));
  const root = segments[0]?.[0];
  if (!segments.length || !['api', 'wp-json'].includes(root)) return '';
  const common = [root];
  // Extend the prefix while every path shares the segment, but never consume
  // the final segment of every path (that one is the resource itself).
  for (let i = 1; ; i++) {
    const candidate = segments[0][i];
    if (candidate === undefined) break;
    if (!segments.every((s) => s[i] === candidate)) break;
    if (segments.every((s) => s.length <= i + 1)) break;
    common.push(candidate);
  }
  return '/' + common.join('/');
}

let api = null;
if (opts.api !== false && apiRoutes.size) {
  const entries = [...apiRoutes.values()];
  const prefix = detectApiPrefix(entries.map((e) => e.path));
  const toRelative = (path) => normalizePath(prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path);

  const loginEntry = entries.find((e) => e.method === 'POST' && /\/login$/i.test(e.path));
  const healthEntry = entries.find((e) => e.method === 'GET' && /\/health$/i.test(e.path));
  const nonResource = new Set([
    'health',
    'healthz',
    'ready',
    'status',
    'metrics',
    'ping',
    'version',
    'login',
    'logout',
    'register',
    'signup',
    'auth',
    'token',
    'refresh',
    'me',
    'profile',
    'config',
    'search',
  ]);
  const skipPaths = new Set([loginEntry, healthEntry].filter(Boolean).map((e) => toRelative(e.path)));

  const resources = new Map();
  for (const entry of entries) {
    if (entry.method !== 'GET') continue;
    const relative = toRelative(entry.path);
    const segments = relative.split('/').filter(Boolean);
    if (segments.length !== 1) continue;
    const name = segments[0];
    if (nonResource.has(name.toLowerCase()) || skipPaths.has('/' + name) || resources.has(name) || resources.size >= 10) continue;
    resources.set(name, { name, path: '/' + name, expectListArray: true, cleanup: true });
  }

  api = {
    title: `${projectName} API CRUD Test`,
    basePath: prefix,
    allowMutation: false,
    requestTimeoutMs: 15000,
    retries: 1,
    ...(loginEntry
      ? { login: { path: toRelative(loginEntry.path), email: credentialEmail, password: credentialPassword, tokenField: 'token' } }
      : {}),
    ...(healthEntry
      ? { checks: [{ name: `GET ${toRelative(healthEntry.path)}`, path: toRelative(healthEntry.path), expectStatus: [200] }] }
      : {}),
    resources: [...resources.values()],
  };
}

const config = {
  projectName,
  baseUrl: opts.baseUrl || detectBaseUrl(),
  outputDir: 'playwright-automations',
  timestampOutput: true,
  imageType: 'jpeg',
  imageQuality: 92,
  pageDelayMs: 600,
  scrollPauseMs: 120,
  scrollPage: true,
  navTimeoutMs: 60000,
  captureViews: opts.views,
  views: {
    desktop: { width: 1440, height: 900 },
    mobile: { width: 390, height: 844, mobile: true, deviceScaleFactor: 2, touch: true },
  },
  groups,
  ...(api ? { api } : {}),
  video: { only: ['public'], countdownMs: 3000, audio: false },
};

// ---------------------------------------------------------------------------
// Merge with an existing config (existing values win; new routes are added)
// ---------------------------------------------------------------------------

function mergeByKey(generated = [], existing = [], key) {
  const map = new Map();
  for (const item of generated || []) map.set(item?.[key], item);
  for (const item of existing || []) {
    const prev = map.get(item?.[key]) || {};
    map.set(item?.[key], { ...prev, ...item });
  }
  return [...map.values()];
}

function mergeConfigs(existing, generated) {
  const merged = { ...generated, ...existing };
  merged.groups = { ...(generated.groups || {}) };
  for (const [name, group] of Object.entries(existing.groups || {})) {
    const gen = merged.groups[name];
    if (!gen) {
      merged.groups[name] = group;
      continue;
    }
    merged.groups[name] = {
      ...gen,
      ...group,
      auth: group.auth || gen.auth,
      routes: mergeByKey(gen.routes, group.routes, 'path'),
    };
    if (!merged.groups[name].auth) delete merged.groups[name].auth;
  }
  if (existing.api || generated.api) {
    const gen = generated.api || {};
    const old = existing.api || {};
    merged.api = {
      ...gen,
      ...old,
      login: old.login || gen.login,
      resources: mergeByKey(gen.resources, old.resources, 'path'),
      checks: mergeByKey(gen.checks, old.checks, 'path'),
    };
    if (!merged.api.login) delete merged.api.login;
    if (!merged.api.resources?.length) delete merged.api.resources;
    if (!merged.api.checks?.length) delete merged.api.checks;
  }
  return merged;
}

let finalConfig = config;
if (opts.merge) {
  const mergePath = resolve(opts.merge);
  if (existsSync(mergePath)) {
    try {
      const existing = JSON.parse(readFileSync(mergePath, 'utf8'));
      finalConfig = mergeConfigs(existing, config);
    } catch (error) {
      console.error(`Could not read --merge file ${mergePath}: ${error.message}`);
      process.exitCode = 1;
    }
  } else {
    console.error(`--merge file not found (${mergePath}); writing the generated config only.`);
  }
}

const errors = validateConfig(finalConfig);
if (errors.length) {
  console.error('Generated config failed validation:');
  for (const error of errors) console.error(` - ${error}`);
  process.exitCode = 1;
}

const json = JSON.stringify(finalConfig, null, 2) + '\n';
if (opts.out) {
  const outPath = resolve(opts.out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, json);
  console.error(`Wrote ${outPath}`);
} else {
  process.stdout.write(json);
}

console.error(`Detected: ${[...detected].join(', ') || 'no framework markers'}`);
console.error(
  `Pages: ${pageRoutes.size}${dynamicEntries.length ? ` (+${dynamicEntries.length} dynamic)` : ''} | API endpoints: ${apiRoutes.size} | baseUrl: ${finalConfig.baseUrl}`
);
