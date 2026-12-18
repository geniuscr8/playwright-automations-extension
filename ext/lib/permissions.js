// Runtime permission helpers. Powerful permissions (debugger, tabCapture) and
// site access are declared as optional in the manifest and only requested when
// a feature actually needs them.

export function originPattern(baseUrl) {
  try {
    const url = new URL(baseUrl);
    if (!/^https?:$/.test(url.protocol)) return null;
    return `${url.protocol}//${url.host}/*`;
  } catch {
    return null;
  }
}

export async function hasOriginPermission(baseUrl) {
  const origin = originPattern(baseUrl);
  if (!origin) return false;
  return chrome.permissions.contains({ origins: [origin] });
}

export async function requestOriginPermission(baseUrl) {
  const origin = originPattern(baseUrl);
  if (!origin) return false;
  if (await chrome.permissions.contains({ origins: [origin] })) return true;
  return chrome.permissions.request({ origins: [origin] });
}

const ACTION_PERMISSIONS = {
  runScreenshots: [], // debugger is a required permission (Chrome does not allow it to be optional)
  runVideo: ['tabCapture'],
  runApiCrud: [],
};

// Must be called from a user gesture (popup button click).
export async function ensureRunPermissions(action, baseUrl) {
  const wanted = ACTION_PERMISSIONS[action] || [];
  const origin = originPattern(baseUrl);

  const permissions = [];
  for (const name of wanted) {
    if (!(await chrome.permissions.contains({ permissions: [name] }))) permissions.push(name);
  }
  const origins = [];
  if (origin && !(await chrome.permissions.contains({ origins: [origin] }))) origins.push(origin);

  if (!permissions.length && !origins.length) return true;

  const request = {};
  if (permissions.length) request.permissions = permissions;
  if (origins.length) request.origins = origins;
  return chrome.permissions.request(request);
}
