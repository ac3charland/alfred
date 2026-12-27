#!/usr/bin/env node
// What the classifier Worker asks for, from its own modules (bundled from workers/src): which types
// each capture is offered, and the query that picks the captures to judge. `fetch` is replaced by a
// recorder that answers an empty list; no model and no database is called.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { build } from 'esbuild';

const workers = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../workers/src');
const out = mkdtempSync(path.join(tmpdir(), 'alf-346-'));
await build({
  stdin: {
    contents: "export { buildRequest } from './prompt'; export { fetchEligibleItems } from './supabase';",
    resolveDir: workers,
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: path.join(out, 'worker.mjs'),
  logLevel: 'error',
});
const { buildRequest, fetchEligibleItems } = await import(
  pathToFileURL(path.join(out, 'worker.mjs')).href
);
rmSync(out, { recursive: true });

const LINK = 'https://example.org/why-ferries-are-late';
console.log('types the model may answer:');
for (const [label, item] of [
  ['Read this <link>', { title: `Read this ${LINK}` }],
  ['Book the dentist', { title: 'Book the dentist' }],
  ['Reply to this, link in source', { title: 'Reply to this post', source_url: LINK }],
]) {
  const { schema } = buildRequest({
    item: { id: '1', item_type: 'unclassified', classify_attempts: 0, ...item },
    world: { folders: [], projects: [], epics: [] },
    examples: [],
    timeZone: 'America/Chicago',
    now: new Date('2026-12-24T18:00:00Z'),
  });
  console.log(`  ${label.padEnd(30)} ${schema.properties.item_type.anyOf[0].enum.join(', ')}`);
}

globalThis.fetch = async (url) => {
  console.log('\nrows the sweep reads:');
  for (const [key, value] of new URL(url).searchParams) {
    if (key !== 'select') console.log(`  ${key}=${value}`);
  }
  return new Response('[]');
};
await fetchEligibleItems(
  { SUPABASE_URL: 'https://db.example.org', SUPABASE_SERVICE_ROLE_KEY: 'unused' },
  { limit: 25, attemptCeiling: 5 },
);
