# Changelog

## 1.1.0

Hardening and feature pass:

- Fixed literal `\u` escapes showing in the popup/options HTML.
- `{{rand}}` is now consistent across all fields of one API request.
- API reports are saved even when login fails; reports use UTF-8 safe base64.
- Video flow can no longer leak its tab when setup fails; start/stop are acknowledged.
- Gallery HTML uses `data-*` attributes + event delegation instead of inline `onclick` (no injection via config values).
- CDP metrics overrides are always cleared; downloads report real failures.
- Scrolling is driven over CDP from the worker instead of throttled in-page timers in hidden tabs.
- Screenshots support desktop/mobile/custom viewport emulation (`captureViews`, `views`, per-group/route overrides).
- Very tall pages are captured in segments and stitched in the offscreen document.
- `debugger`, `tabCapture`, `notifications` and site access are requested on demand where Chrome allows it (`tabCapture`, `notifications`, host access); `debugger` stays install-time because Chrome forbids making it optional.
- Credentials are stored in `chrome.storage.session`, not on disk; options page gained import/export and a clear-credentials button.
- Runs respond immediately, expose progress, can be cancelled, and are marked `interrupted` if the service worker restarts.
- API tests gained timeouts, safe retries, per-resource headers/body types/expected status codes and optional parallelism.
- Background split into modules under `lib/`; unit tests, ESLint/Prettier config, package.json and a zip script added.

## 1.0.0

- Initial Chrome MV3 port of the `playwright-automations` skill.
