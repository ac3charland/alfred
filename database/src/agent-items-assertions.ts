import type { Client } from 'pg';

import { type AssertionResult, attempt } from './assertions.ts';

/**
 * What the database guarantees about an item a Claude session filed: a session id only ever sits
 * beside the flag, one session can't file a title twice, and both columns reach the two views the
 * app reads, before and after the item enters the factory.
 */

const PROJECT = 'a9e17000-0000-0000-0000-000000000001';
const EPIC = 'a9e17000-0000-0000-0000-000000000002';

interface Provenance {
  created_by_agent: boolean;
  source_session_id: string | null;
}

async function asRole<T>(client: Client, role: string, fn: () => Promise<T>): Promise<T> {
  await client.query(`set role ${role}`);
  try {
    return await fn();
  } finally {
    await client.query('reset role');
  }
}

/** File an item the way the MCP route does (as service_role), or with the given columns. */
async function file(
  client: Client,
  title: string,
  { agent = true, session }: { agent?: boolean; session?: string } = {},
): Promise<string> {
  const { rows } = await asRole(client, 'service_role', () =>
    client.query<{ id: string }>(
      `insert into items (title, item_type, intended_project_id, created_by_agent, source_session_id)
       values ($1, 'code', $2, $3, $4) returning id`,
      [title, PROJECT, agent, session],
    ),
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('the insert returned no row');
  return id;
}

/** The SQLSTATE and constraint a write was refused with; throws when it was accepted. */
async function refusal(write: () => Promise<unknown>): Promise<string> {
  try {
    await write();
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return `${code ?? '?'} ${constraint ?? '?'}`;
  }
  throw new Error('the write was accepted');
}

function expectEqual(what: string, actual: unknown, expected: unknown): void {
  const [got, wanted] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (got !== wanted) throw new Error(`${what}: expected ${wanted}, got ${got}`);
}

export async function runAgentItemAssertions(client: Client): Promise<AssertionResult[]> {
  await client.query(
    `insert into projects (id, name, key, repo_owner, repo_name)
     values ($1, 'Agent filing', 'AGF', 'o', 'agent-filing')`,
    [PROJECT],
  );
  await client.query(
    `insert into epics (id, project_id, name, ref_number, ref)
     values ($1, $2, 'Filed bugs', 900, 'AGF-900')`,
    [EPIC, PROJECT],
  );

  const constraintResult = await attempt(
    'an item names a filing session only when it is flagged as agent-filed (ALF-384)',
    async () => {
      const refused = await refusal(() =>
        file(client, 'unflagged with a session', { agent: false, session: 'session_01Check' }),
      );
      expectEqual('an unflagged session id', refused, '23514 items_session_needs_agent');
      // Chat and local sessions have no page to link to, so the flag stands alone.
      await file(client, 'flagged with no session');
      return refused;
    },
  );

  const dedupeResult = await attempt(
    'one session cannot file the same title twice, whatever its case; another session can (ALF-384)',
    async () => {
      await file(client, 'Bug: Repeats', { session: 'session_01Dedupe' });
      const refused = await refusal(() =>
        file(client, 'bug: repeats', { session: 'session_01Dedupe' }),
      );
      expectEqual('the second filing', refused, '23505 items_agent_dedupe');
      await file(client, 'Bug: Repeats', { session: 'session_02Dedupe' });
      await file(client, 'Bug: Repeats');
      await file(client, 'Bug: Repeats');
      return `${refused}; another session and filings with no session id are free to`;
    },
  );

  const viewsResult = await attempt(
    'the agent flag and session id reach task_items, and v_code_stories after dispatch (ALF-384)',
    async () => {
      const id = await file(client, 'Bug: survives dispatch', { session: 'session_01Views' });
      const expected: Provenance = { created_by_agent: true, source_session_id: 'session_01Views' };
      const columns = 'created_by_agent, source_session_id';
      const read = async (view: string, key: string) => {
        const { rows } = await asRole(client, 'authenticated', () =>
          client.query<Provenance>(`select ${columns} from ${view} where ${key} = $1`, [id]),
        );
        return rows[0];
      };
      expectEqual('the Inbox row', await read('task_items', 'id'), expected);
      await asRole(client, 'authenticated', () =>
        client.query(`select enter_code_module($1, $2, $3)`, [id, PROJECT, EPIC]),
      );
      expectEqual('the story row', await read('v_code_stories', 'item_id'), expected);
      return 'both columns read back as authenticated in the Inbox and on the board';
    },
  );

  return [constraintResult, dedupeResult, viewsResult];
}
