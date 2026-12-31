import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

import { MCP_API_KEY, makeItem } from './support/constants';
import { expect, test } from './support/fixtures';

/**
 * The alfred connector end to end: a real MCP client files a bug over HTTP, and the owner sees who
 * filed it from the Inbox through to the story it becomes.
 */

const PROJECT = {
  color: null,
  description: null,
  cloud_environment: null,
  exclude_from_pr_ratio: false,
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Alfred',
  key: 'ALF',
  repo_owner: 'ac3charland',
  repo_name: 'alfred',
  github_url: null,
  ref_seq: 4,
  created_at: new Date(Date.UTC(2024, 0, 1)).toISOString(),
};
const EPIC = {
  id: '22222222-2222-4222-8222-222222222222',
  project_id: PROJECT.id,
  name: 'Core',
  notes: null,
  ref_number: 1,
  ref: 'ALF-1',
  archived_at: null,
  spec_path: null,
  spec_sha: null,
  spec_markdown: null,
  refinement_pr_url: null,
  created_at: new Date(Date.UTC(2024, 0, 2)).toISOString(),
};
const TITLE = 'Bug: the digest lists a task twice';

test('a ticket filed over MCP is badged in the Inbox, and stays so on the story it becomes', async ({
  page,
  seed,
  baseURL,
}) => {
  await seed({
    projects: [PROJECT],
    epics: [EPIC],
    items: [makeItem('Refactor the parser', { item_type: 'code' })],
  });
  await page.goto('/?view=inbox');
  await expect(page.getByRole('listitem').filter({ hasText: 'Refactor' })).toBeVisible();

  const client = new Client({ name: 'e2e', version: '0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/api/mcp', baseURL), {
      requestInit: { headers: { Authorization: `Bearer ${MCP_API_KEY}` } },
    }),
  );
  const filing = {
    name: 'file_code_ticket',
    arguments: {
      project: 'ac3charland/alfred',
      title: TITLE,
      notes: 'It joins on the series id.',
      epic_ref: 'ALF-1',
      session_id: 'cse_01Filed',
    },
  };
  const filed = await client.callTool(filing);
  expect(filed.content).toEqual([
    { type: 'text', text: 'Filed in the Inbox of ALF. It has no ref until it is dispatched.' },
  ]);
  const retried = await client.callTool(filing);
  expect(JSON.stringify(retried.content)).toContain('Not filed: this session already filed');
  await client.close();

  await page.reload();
  const badge = { name: 'Filed by a Claude session' };
  const row = page.getByRole('listitem').filter({ hasText: TITLE });
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('img', badge)).toBeVisible();
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Refactor' }).getByRole('img', badge),
  ).toHaveCount(0);

  await row.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Dispatch', exact: true }).click();
  await expect(page.getByText(/created alf-5/i)).toBeVisible();

  // A fresh load, so the flag comes from the stored story rather than the row just dispatched.
  await page.goto(`/code/${PROJECT.id}`);
  const card = page
    .getByRole('region', { name: 'Ready for Dev' })
    .getByRole('button', { name: new RegExp(TITLE) });
  await expect(card.getByRole('img', badge)).toBeVisible();
  await card.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('img', badge)).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Filed by Claude session' })).toHaveAttribute(
    'href',
    'https://claude.ai/code/session_01Filed',
  );
});
