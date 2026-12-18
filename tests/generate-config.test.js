import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateConfig } from '../ext/lib/config.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = join(root, 'scripts', 'generate-config.mjs');

// Creates a throwaway project from { relativePath: content } and runs the generator.
function generate(files, args = []) {
  const dir = mkdtempSync(join(tmpdir(), 'pw-gen-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content ?? '');
  }
  const out = join(dir, 'config.json');
  execFileSync(process.execPath, [script, dir, '--out', out, ...args], { stdio: 'pipe' });
  return { dir, cfg: JSON.parse(readFileSync(out, 'utf8')) };
}

const routePaths = (group) => (group?.routes || []).map((r) => r.path);

test('Next.js: root page, admin auth, API resources, dynamic discoverFrom', () => {
  const { cfg } = generate({
    'package.json': JSON.stringify({ dependencies: { next: '14.0.0' }, scripts: { dev: 'next dev' } }),
    'app/page.tsx': '',
    'app/about/page.tsx': '',
    'app/admin/login/page.tsx': '',
    'app/api/products/route.ts': 'export async function GET() {}',
    'app/blog/page.tsx': '',
    'app/blog/[slug]/page.tsx': '',
  });

  assert.equal(cfg.baseUrl, 'http://localhost:3000');
  assert.ok(routePaths(cfg.groups.public).includes('/'));
  assert.ok(routePaths(cfg.groups.public).includes('/about'));
  assert.equal(cfg.groups.admin.auth.loginPath, '/admin/login');
  assert.deepEqual(
    cfg.api.resources.map((r) => r.path),
    ['/products']
  );

  const dynamic = cfg.groups.public.routes.find((r) => r.discoverFrom);
  assert.equal(dynamic.discoverFrom, '/blog');
  assert.equal(dynamic.path, '/blog/[slug]');
  assert.match(dynamic.linkSelector, /\/blog\//);
  assert.deepEqual(validateConfig(cfg), []);
});

test('Laravel: .env base URL and admin login group', () => {
  const { cfg } = generate({
    artisan: '',
    '.env': 'APP_URL=http://localhost:8000\n',
    'composer.json': JSON.stringify({ require: { 'laravel/framework': '^11' } }),
    'routes/web.php': `
      Route::get('/', fn () => view('home'));
      Route::get('/products', fn () => 'products');
      Route::get('/admin/login', fn () => 'admin login');
      Route::resource('admin/products', ProductController::class);
    `,
    'resources/views/login.blade.php': '<form action="/admin/login" method="post"><input type="password" name="password"></form>',
  });

  assert.equal(cfg.baseUrl, 'http://localhost:8000');
  assert.equal(cfg.groups.admin.auth.loginPath, '/admin/login');
  assert.ok(routePaths(cfg.groups.admin).includes('/admin/products'));
});

test('FastAPI: router prefix, resources, login and health check', () => {
  const { cfg } = generate({
    'main.py': `
from fastapi import FastAPI, APIRouter
app = FastAPI()
router = APIRouter(prefix="/api/v1")

@app.get("/health")
def health(): return {"ok": True}

@router.get("/items")
def items(): return []

@router.post("/login")
def login(): return {"token": "x"}
`,
  });

  assert.equal(cfg.api.basePath, '/api/v1');
  assert.deepEqual(
    cfg.api.resources.map((r) => r.path),
    ['/items']
  );
  assert.equal(cfg.api.login.path, '/login');
  assert.equal(cfg.api.checks[0].path, '/health');
});

test('Express + OpenAPI: prefix and resources from the spec', () => {
  const { cfg } = generate({
    'package.json': JSON.stringify({ dependencies: { express: '4.19.0' } }),
    'server.js': `app.get('/health', (req, res) => res.json({ ok: true }));`,
    'openapi.json': JSON.stringify({
      openapi: '3.0.0',
      paths: { '/api/v1/orders': { get: {} }, '/api/v1/orders/{id}': { get: {}, delete: {} }, '/api/v1/login': { post: {} } },
    }),
  });

  assert.equal(cfg.api.basePath, '/api/v1');
  assert.deepEqual(
    cfg.api.resources.map((r) => r.path),
    ['/orders']
  );
  assert.equal(cfg.api.login.path, '/login');
});

test('Remix: flat file routes and dynamic parent discovery', () => {
  const { cfg } = generate({
    'package.json': JSON.stringify({ dependencies: { '@remix-run/react': '2.0.0' } }),
    'app/routes/_index.tsx': '',
    'app/routes/blog._index.tsx': '',
    'app/routes/blog.$slug.tsx': '',
    'app/routes/about.tsx': '',
  });

  const paths = routePaths(cfg.groups.public);
  assert.ok(paths.includes('/'));
  assert.ok(paths.includes('/blog'));
  assert.ok(paths.includes('/about'));
  assert.equal(cfg.groups.public.routes.find((r) => r.discoverFrom)?.discoverFrom, '/blog');
});

test('Phoenix: routes and resources', () => {
  const { cfg } = generate({
    'lib/app_web/router.ex': `
      scope "/", AppWeb do
        get "/", PageController, :home
        live "/products", ProductLive
        resources "/users", UserController
      end
    `,
  });
  const paths = routePaths(cfg.groups.public);
  assert.ok(paths.includes('/'));
  assert.ok(paths.includes('/products'));
  assert.ok(paths.includes('/users'));
});

test('Rust (Axum): route macros become API endpoints', () => {
  const { cfg } = generate({
    'src/main.rs': `
      let app = Router::new()
        .route("/users", get(list_users))
        .route("/users", post(create_user));
    `,
  });
  assert.ok(cfg.api.resources.some((r) => r.path === '/users'));
});

test('WordPress: wp-login page and wp-json resources', () => {
  const { cfg } = generate({
    'wp-config.php': '<?php // config',
    'wp-content/themes/x/style.css': '',
  });
  assert.ok(routePaths(cfg.groups.public).includes('/wp-login.php'));
  assert.equal(cfg.api.basePath, '/wp-json/wp/v2');
  assert.deepEqual(cfg.api.resources.map((r) => r.path).sort(), ['/pages', '/posts']);
});

test('--merge keeps manual edits and adds new routes', () => {
  const first = generate({
    'package.json': JSON.stringify({ dependencies: { next: '14.0.0' } }),
    'app/page.tsx': '',
    'app/admin/login/page.tsx': '',
  });

  const existing = {
    ...first.cfg,
    baseUrl: 'https://staging.example.com',
    groups: {
      ...first.cfg.groups,
      public: {
        ...first.cfg.groups.public,
        routes: [...first.cfg.groups.public.routes, { path: '/custom', name: 'custom', label: 'Custom' }],
      },
    },
  };
  const mergePath = join(first.dir, 'merge-input.json');
  writeFileSync(mergePath, JSON.stringify(existing, null, 2));

  // Add a route to the same project and merge the regenerated config.
  mkdirSync(join(first.dir, 'app', 'pricing'), { recursive: true });
  writeFileSync(join(first.dir, 'app', 'pricing', 'page.tsx'), '');

  const out = join(first.dir, 'merged.json');
  execFileSync(process.execPath, [script, first.dir, '--out', out, '--merge', mergePath], { stdio: 'pipe' });
  const merged = JSON.parse(readFileSync(out, 'utf8'));

  assert.equal(merged.baseUrl, 'https://staging.example.com');
  const paths = routePaths(merged.groups.public);
  assert.ok(paths.includes('/custom'), 'manual route preserved');
  assert.ok(paths.includes('/pricing'), 'new route added');
});
