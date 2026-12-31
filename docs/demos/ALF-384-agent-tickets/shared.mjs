/** What both demo scripts need: the seeded project, the mock's database, and a real MCP client. */
import process from 'node:process';

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

export const APP = process.env.APP_URL;
export const MOCK = process.env.MOCK_URL;
export const PROJECT = '11111111-1111-4111-8111-111111111111';
export const EPIC = '22222222-2222-4222-8222-222222222222';

export const PROJECTS = [
  { id: PROJECT, name: 'Alfred', key: 'ALF', repo_owner: 'ac3charland', repo_name: 'alfred', ref_seq: 400 },
  { id: '33333333-3333-4333-8333-333333333333', name: 'RealPlay', key: 'RPL', repo_owner: 'ac3charland', repo_name: 'realplay', ref_seq: 9 },
];
export const EPICS = [
  { id: EPIC, project_id: PROJECT, name: 'Weekly digest', ref_number: 1, ref: 'ALF-1', spec_path: 'docs/specs/epics/ALF-1.md', spec_sha: 'abc', spec_markdown: '# Epic' },
  { id: '22222222-2222-4222-8222-222222222223', project_id: PROJECT, name: 'Old epic', ref_number: 2, ref: 'ALF-2', archived_at: '2026-01-01T00:00:00Z' },
  { id: '22222222-2222-4222-8222-222222222224', project_id: PROJECTS[1].id, name: 'Player', ref_number: 1, ref: 'RPL-1' },
];

/** A story of the Alfred project: its item and its code_items row. */
export function story(number, title, { state = 'ready_for_dev', project = PROJECT, key = 'ALF', epic = EPIC, ...item } = {}) {
  const id = `44444444-4444-4444-8444-${String(number).padStart(12, '0')}`;
  return {
    item: { id, title, item_type: 'code', dispatched_at: '2026-01-02T00:00:00Z', ...item },
    code: { item_id: id, project_id: project, epic_id: epic, ref_number: number, ref: `${key}-${number}`, factory_state: state },
  };
}

export async function seed(stories = [], items = []) {
  const body = {
    projects: PROJECTS,
    epics: EPICS,
    items: [...items, ...stories.map((s) => s.item)],
    codeItems: stories.map((s) => s.code),
  };
  const response = await fetch(`${MOCK}/__mock__/seed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`seed: ${response.status}`);
}

export async function storedItems() {
  return (await (await fetch(`${MOCK}/__mock__/state`)).json()).items;
}

export async function connect() {
  const client = new Client({ name: 'demo', version: '0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${APP}/api/mcp`), {
      requestInit: { headers: { Authorization: 'Bearer mock_mcp_key' } },
    }),
  );
  return client;
}

export async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  return `${result.isError ? 'ERROR ' : ''}${result.content[0].text}`;
}
