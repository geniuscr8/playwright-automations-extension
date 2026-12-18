// Emit ext/lib/config.schema.json from CONFIG_SCHEMA (single source of truth).
// Run with: npm run schema

import { writeFileSync } from 'node:fs';
import { CONFIG_SCHEMA } from '../ext/lib/config.js';

const schema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Playwright Automations config',
  description: 'Configuration for the Playwright Automations web extension.',
  ...CONFIG_SCHEMA,
};

const out = new URL('../ext/lib/config.schema.json', import.meta.url);
writeFileSync(out, JSON.stringify(schema, null, 2) + '\n');
console.log(`Wrote ${out.pathname}`);
