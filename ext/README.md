# Playwright Automations - Web Extension

A Chrome (Manifest V3) port of the `playwright-automations` OpenCode skill/plugin:
config-driven screenshot galleries, tab-session video, and API CRUD smoke tests,
rebuilt on real browser-extension APIs instead of Node + Playwright.

| Original (Node/Playwright)            | Extension equivalent                                                       |
| ------------------------------------- | -------------------------------------------------------------------------- |
| `chromium.launch()` + CDP screenshots | `chrome.debugger` (the same CDP calls Playwright uses)                     |
| `context.recordVideo`                 | `chrome.tabCapture` + offscreen document + `MediaRecorder`                 |
| `fetch()` API CRUD test               | `fetch()` in the background service worker                                 |
| Node `fs` writes to `screenshots/`    | `chrome.downloads` into `Downloads/<outputDir>/<timestamp>/`               |
| `ADMIN_EMAIL` / env vars              | credentials in the saved config (`auth.testEmail`, `api.login.email`, ...) |

## Install (unpacked)

1. Open `chrome://extensions` and enable **Developer mode**.
2. **Load unpacked** and select this folder.
3. Click the extension icon -> **Edit config** -> **Load example config**, adapt it, then **Save config**.
   Saving asks for site access to your `baseUrl` origin.
4. Click the icon and run **Screenshot gallery**, **API CRUD test**, or **Session video**.
   The first video run asks for the `tabCapture` permission.

## Capturing mobile and desktop views

Screenshots are captured once per requested view. The defaults are:

```jsonc
"captureViews": ["desktop", "mobile"],
"views": {
  "desktop": { "width": 1440, "height": 900 },
  "mobile":  { "width": 390, "height": 844, "mobile": true, "deviceScaleFactor": 2, "touch": true }
}
```

- `captureViews` is the global list (`["desktop"]` if omitted).
- `group.views` overrides it for one group; `route.views` overrides it for one route.
- Any view field can be overridden per view: `width`, `height`, `mobile`, `deviceScaleFactor`, `touch`, `userAgent`.
- Files are suffixed by view when more than one view is captured (or when the view is not `desktop`):
  `admin/dashboard-mobile.jpg`, `admin/dashboard-desktop.jpg`.
- Mobile emulation sets the viewport, touch events, and (if you provide `userAgent`) the UA string.
  Some sites still render desktop navigation from the UA alone - set `views.mobile.userAgent` if needed.
- View emulation applies while capturing; it is cleared afterwards so login flows stay unaffected.

## Config schema

See `lib/config.example.json` for a full worked example. The JSON Schema lives in
`lib/config.schema.json` (generated from `CONFIG_SCHEMA` in `lib/config.js` with
`npm run schema`), so editors autocomplete it.

## Generate a config from an existing project

`scripts/generate-config.mjs` scans a project and writes a config you can paste into the
options page (or import):

```bash
npm run generate-config -- /path/to/project --out playwright.config.generated.json
npm run generate-config -- ../my-app --merge my-existing.config.json
```

It detects Next.js, Remix, Gatsby, Astro, SvelteKit, Nuxt, SolidStart, TanStack Router,
React Router/Vue Router/Angular, Express/Fastify/NestJS, Laravel, Django (incl. DRF
routers), Rails, Phoenix, FastAPI/Flask, Spring, Ktor, Go HTTP, Rust (Axum/Actix/Rocket),
WordPress, Shopify and OpenAPI/Swagger specs. Highlights:

- Dynamic routes (`/blog/[slug]`, `/blog/$slug`, `:id`) become `discoverFrom` routes
  that harvest links from their nearest static parent instead of being dropped.
- Login/registration paths are detected from real password forms, not just file names.
- `--merge <file>` keeps your manual edits (credentials, payloads, checks) while adding
  newly discovered routes and resources.
- Test credentials come from `--login-email` / `--login-password` or
  `PW_TEST_EMAIL` / `PW_TEST_PASSWORD` (never scraped from `.env`).
- API resources, `basePath`, login endpoint and health checks are inferred from the
  routes/OpenAPI spec. Mutation stays disabled until you fill in payload shapes.

The generated config is validated against `validateConfig` before it is written.

Top-level keys:

| Key                                                          | Meaning                                                                                                                                                                                                                                           |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `baseUrl`                                                    | Target site (required). Site access is requested for this origin.                                                                                                                                                                                 |
| `outputDir`                                                  | Downloads subfolder (default `playwright-automations`).                                                                                                                                                                                           |
| `timestampOutput`                                            | `false` to skip the per-run timestamp subfolder (default `true`).                                                                                                                                                                                 |
| `imageType` / `imageQuality`                                 | `jpeg` (default) or `png`, JPEG quality.                                                                                                                                                                                                          |
| `pageDelayMs`, `scrollPauseMs`, `scrollPage`, `navTimeoutMs` | Capture pacing. `scrollPage: false` skips scrolling.                                                                                                                                                                                              |
| `captureViews`, `views`                                      | Viewport emulation (see above).                                                                                                                                                                                                                   |
| `groups.<name>.routes[]`                                     | `path`, `name` (file name), `label`, `captureBeforeLogin`, `discoverFrom`, `linkSelector`, `limit`, `views`.                                                                                                                                      |
| `groups.<name>.auth`                                         | `loginPath`, `registerPath`, `successUrlContains`, `testEmail`, `testPassword`, `testUserName`, `autoRegister`, `selectors`.                                                                                                                      |
| `api.*`                                                      | Same shape as the skill: `basePath`, `allowMutation`, `login`, `resources`, `checks`, `logoutPath`. Extras: `headers`, `retries`, `requestTimeoutMs`, `parallelResources`; resources accept `headers`, `bodyType`, `expectStatus`, `retryCreate`. |
| `video.only`, `video.countdownMs`, `video.audio`             | Video group filter, countdown, tab audio.                                                                                                                                                                                                         |

Template placeholders in API payloads: `{{ts}}`, `{{iso}}`, `{{rand}}` (the random value is consistent across all fields of one request).

## Output

Everything is saved under `Downloads/playwright-automations/<timestamp>/`:

- `gallery.html` + `<group>/<route>[-<view>].jpg` - open the HTML file to browse the gallery.
- `api-crud-test.json` / `.md` - same report format as the Node version.
- `videos/<group>-session.webm`.

## Permissions and privacy

- **Required at install:** `storage`, `downloads`, `scripting`, `offscreen`, `debugger` (Chrome does not allow `debugger` to be optional).
- **Requested on demand:** `tabCapture` (video), `notifications`,
  and site access for the configured origin only (`optional_host_permissions`).
- **No remote code**, no analytics, no third-party endpoints. Network requests go only to your configured `baseUrl`.
- Credentials are split out of the saved config into `chrome.storage.session` (cleared on browser restart).
  Reports and logs never include passwords or Authorization headers.

## Known limitations

- Video recording is best-effort: the recorded tab must be focused when capture starts; don't switch windows mid-recording.
- Very tall pages (>16000 px) are captured in segments and stitched; fixed/sticky elements may repeat at segment boundaries.
- Mobile emulation is viewport/touch based, not a full device emulation.
- No dynamic route discovery beyond `discoverFrom` + `linkSelector`.

## Troubleshooting

- **"Cannot attach debugger"** - close DevTools for the target tab and retry; only one debugger client is allowed.
- **Multiple download prompts** - allow them once per site; each screenshot is a separate download.
- **Video is black/empty** - keep the tab focused during the countdown and recording; switch `video.audio` off if the tab has no audio.
- **"Permission denied"** - reopen the popup and allow the requested permission; site access can also be granted from the options page by re-saving the config.
- **Run shows `interrupted`** - Chrome restarted the service worker mid-run; just run again.

## Development

```bash
npm install        # dev tooling only (eslint, prettier, @types/chrome, puppeteer)
npm test           # node --test unit tests for the pure modules
npm run test:e2e   # loads the extension in Chrome (needs a display; use xvfb-run on CI)
npm run lint
npm run format
npm run schema     # regenerate lib/config.schema.json from CONFIG_SCHEMA
npm run zip        # dist/playwright-automations-extension.zip
```
