// Config storage, secret splitting and schema-driven validation.
// CONFIG_SCHEMA is the single source of truth: validateConfig() walks it and
// `npm run schema` writes it to config.schema.json for editor autocomplete.

const SECRET_KEYS = new Set(['password', 'testPassword', 'apiKey', 'secret', 'token']);

// Move credential-like string values out of the persisted config so they can
// live in chrome.storage.session (wiped when the browser restarts) instead of
// being written to disk in chrome.storage.local.
export function splitSecrets(config) {
  const clean = JSON.parse(JSON.stringify(config ?? {}));
  const secrets = {};
  const walk = (node, path) => {
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      const next = path ? `${path}.${key}` : key;
      if (SECRET_KEYS.has(key) && typeof value === 'string' && value) {
        secrets[next] = value;
        delete node[key];
      } else {
        walk(value, next);
      }
    }
  };
  walk(clean, '');
  return { config: clean, secrets };
}

export function mergeSecrets(config, secrets) {
  const merged = JSON.parse(JSON.stringify(config ?? {}));
  for (const [path, value] of Object.entries(secrets ?? {})) {
    const keys = path.split('.');
    let node = merged;
    for (let i = 0; i < keys.length - 1; i++) {
      if (!node[keys[i]] || typeof node[keys[i]] !== 'object') node[keys[i]] = {};
      node = node[keys[i]];
    }
    node[keys[keys.length - 1]] = value;
  }
  return merged;
}

export const CONFIG_SCHEMA = {
  type: 'object',
  required: ['baseUrl'],
  properties: {
    $schema: { type: 'string' },
    projectName: { type: 'string' },
    baseUrl: { type: 'string', format: 'url' },
    outputDir: { type: 'string' },
    timestampOutput: { type: 'boolean' },
    imageType: { type: 'string', enum: ['jpeg', 'png'] },
    imageQuality: { type: 'number' },
    pageDelayMs: { type: 'number' },
    scrollPauseMs: { type: 'number' },
    scrollPage: { type: 'boolean' },
    navTimeoutMs: { type: 'number' },
    requestTimeoutMs: { type: 'number' },
    captureViews: { type: 'array', items: { type: 'string' } },
    views: { type: 'object', additionalProperties: { $ref: '#/$defs/view' } },
    groups: { type: 'object', additionalProperties: { $ref: '#/$defs/group' } },
    api: { $ref: '#/$defs/api' },
    video: { type: 'object' },
  },
  $defs: {
    view: {
      type: 'object',
      properties: {
        width: { type: 'number' },
        height: { type: 'number' },
        mobile: { type: 'boolean' },
        deviceScaleFactor: { type: 'number' },
        touch: { type: 'boolean' },
        userAgent: { type: 'string' },
      },
    },
    route: {
      type: 'object',
      required: ['path', 'name'],
      properties: {
        path: { type: 'string' },
        name: { type: 'string' },
        label: { type: 'string' },
        captureBeforeLogin: { type: 'boolean' },
        discoverFrom: { type: 'string' },
        linkSelector: { type: 'string' },
        limit: { type: 'number' },
        views: { type: 'array' },
      },
    },
    group: {
      type: 'object',
      properties: {
        views: { type: 'array' },
        auth: { type: 'object' },
        routes: { type: 'array', items: { $ref: '#/$defs/route' } },
      },
    },
    api: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        basePath: { type: 'string' },
        allowMutation: { type: 'boolean' },
        requestTimeoutMs: { type: 'number' },
        retries: { type: 'number' },
        headers: { type: 'object' },
        login: { type: 'object' },
        logoutPath: { type: 'string' },
        checkAfterLogoutPath: { type: 'string' },
        resources: {
          type: 'array',
          items: { type: 'object', required: ['path'], properties: { path: { type: 'string' }, name: { type: 'string' } } },
        },
        checks: {
          type: 'array',
          items: { type: 'object', required: ['path'], properties: { path: { type: 'string' }, name: { type: 'string' } } },
        },
      },
    },
  },
};

function resolveRef(ref, root) {
  return ref
    .replace(/^#\//, '')
    .split('/')
    .reduce((node, part) => (node ? node[part] : undefined), root);
}

function typeMatches(value, type) {
  if (type === 'object') return !!value && typeof value === 'object' && !Array.isArray(value);
  if (type === 'array') return Array.isArray(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  return typeof value === type;
}

const joinPath = (base, key) => (base ? `${base}.${key}` : key);

function validateNode(value, schema, path, root, errors) {
  if (!schema) return;
  if (schema.$ref) {
    validateNode(value, resolveRef(schema.$ref, root), path, root, errors);
    return;
  }
  if (schema.type && !typeMatches(value, schema.type)) {
    errors.push(`${path || 'config'}: expected ${schema.type}.`);
    return;
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${path}: must be one of ${schema.enum.join(', ')}.`);
  }
  if (schema.format === 'url' && typeof value === 'string') {
    try {
      new URL(value);
    } catch {
      errors.push(`${path}: must be a valid URL.`);
    }
  }
  if (schema.type === 'object' && typeMatches(value, 'object')) {
    for (const key of schema.required || []) {
      if (!(key in value)) errors.push(`${joinPath(path, key)} is required.`);
    }
    const props = schema.properties || {};
    for (const [key, childSchema] of Object.entries(props)) {
      if (key in value) validateNode(value[key], childSchema, joinPath(path, key), root, errors);
    }
    if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (!(key in props)) validateNode(child, schema.additionalProperties, joinPath(path, key), root, errors);
      }
    }
  }
  if (schema.type === 'array' && Array.isArray(value) && schema.items) {
    value.forEach((item, index) => validateNode(item, schema.items, `${path}[${index}]`, root, errors));
  }
}

export function validateConfig(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return ['Config must be a JSON object.'];
  const errors = [];
  validateNode(cfg, CONFIG_SCHEMA, '', CONFIG_SCHEMA, errors);
  return errors;
}

export async function getConfig() {
  const { pwConfig } = await chrome.storage.local.get('pwConfig');
  if (!pwConfig) {
    throw new Error('No config saved yet. Open the extension Options page and paste a config.');
  }
  const { pwSecrets = {} } = await chrome.storage.session.get('pwSecrets');
  return mergeSecrets(pwConfig, pwSecrets);
}

export async function saveConfig(cfg) {
  const { config, secrets } = splitSecrets(cfg);
  await chrome.storage.local.set({ pwConfig: config });
  await chrome.storage.session.set({ pwSecrets: secrets });
}
