import {
  DAILY_FILING_CEILING,
  type FileTicketInput,
  OPEN_TICKET_LIMIT,
  fileCodeTicket,
  listOpenCodeTickets,
} from './agent-tickets';
import {
  type AgentTicketDouble,
  type AgentTicketRows,
  makeAgentTicketDouble,
} from './agent-tickets-double';

jest.mock('server-only', () => ({}));

const ALF = {
  id: 'p-alf',
  key: 'ALF',
  name: 'Alfred',
  repo_owner: 'ac3charland',
  repo_name: 'alfred',
  created_at: '2026-01-01T00:00:00Z',
};
const SITE = {
  id: 'p-site',
  key: 'WEB',
  name: 'Website',
  repo_owner: 'ac3charland',
  repo_name: 'site',
  created_at: '2026-01-02T00:00:00Z',
};
const EPICS = [
  { id: 'e-live', project_id: ALF.id, ref: 'ALF-12', archived_at: null },
  { id: 'e-dead', project_id: ALF.id, ref: 'ALF-13', archived_at: '2026-02-01T00:00:00Z' },
  { id: 'e-site', project_id: SITE.id, ref: 'WEB-4', archived_at: null },
];
const TITLE = 'Bug: The export drops tasks due today';
const HOUR = 60 * 60 * 1000;

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function double(seed: Partial<AgentTicketRows> = {}): AgentTicketDouble {
  return makeAgentTicketDouble({ projects: [ALF, SITE], epics: EPICS, ...seed });
}

/** A code item waiting in an Inbox. */
function inboxItem(title: string, overrides: AgentTicketRows['items'][number] = {}) {
  return {
    id: `i-${title}`,
    title,
    item_type: 'code' as const,
    status: 'active' as const,
    intended_project_id: ALF.id,
    dispatched_at: null,
    created_by_agent: false,
    source_session_id: null,
    created_at: ago(48 * HOUR),
    ...overrides,
  };
}

function story(
  refNumber: number,
  title: string,
  overrides: AgentTicketRows['stories'][number] = {},
) {
  return {
    item_id: `s-${String(refNumber)}`,
    title,
    ref: `ALF-${String(refNumber)}`,
    ref_number: refNumber,
    factory_state: 'ready_for_dev' as const,
    project_id: ALF.id,
    ...overrides,
  };
}

const file = (db: AgentTicketDouble, input: Partial<FileTicketInput> = {}) =>
  fileCodeTicket(db.client, { project: 'ALF', title: TITLE, notes: 'It drops them.', ...input });

describe('fileCodeTicket', () => {
  it('adds one flagged, undispatched code item under the project', async () => {
    const db = double();

    await expect(
      file(db, { epic_ref: 'alf-12', session_id: 'session_01AbCd' }),
    ).resolves.toStrictEqual({ outcome: 'filed', projectKey: 'ALF' });

    expect(db.rows.items).toStrictEqual([
      {
        id: expect.any(String) as string,
        created_at: expect.any(String) as string,
        title: TITLE,
        notes: 'It drops them.',
        item_type: 'code',
        status: 'active',
        intended_project_id: ALF.id,
        intended_epic_id: 'e-live',
        created_by_agent: true,
        source_session_id: 'session_01AbCd',
      },
    ]);
  });

  it('files without an epic or session when neither is given', async () => {
    const db = double();
    await file(db);
    expect(db.rows.items[0]).toMatchObject({
      intended_epic_id: null,
      created_by_agent: true,
      source_session_id: null,
    });
  });

  it('stores the id a container knows itself by in the form claude.ai links to', async () => {
    const db = double();
    await file(db, { session_id: 'cse_01AbCd' });
    expect(db.rows.items[0]?.source_session_id).toBe('session_01AbCd');
  });

  it.each(['ac3charland/alfred', 'AC3Charland/Alfred', 'ALF', 'alf', 'Alfred', 'aLFRED'])(
    'matches the project named %s',
    async (project) => {
      const db = double();
      await file(db, { project });
      expect(db.rows.items[0]?.intended_project_id).toBe(ALF.id);
    },
  );

  it('refuses an unknown project, naming the registered ones', async () => {
    const db = double();
    await expect(file(db, { project: 'someone/else' })).resolves.toStrictEqual({
      outcome: 'refused',
      reason:
        'No project matches "someone/else". Registered projects: ALF (ac3charland/alfred), WEB (ac3charland/site).',
    });
    expect(db.rows.items).toHaveLength(0);
  });

  it('refuses a name two projects share, but still takes either key', async () => {
    const db = double({ projects: [ALF, { ...SITE, name: 'alfred' }] });
    await expect(file(db, { project: 'Alfred' })).resolves.toMatchObject({
      outcome: 'refused',
      reason: expect.stringContaining('More than one project is named "Alfred"') as string,
    });
    await expect(file(db, { project: 'WEB' })).resolves.toMatchObject({ outcome: 'filed' });
  });

  it.each([
    ['archived', 'ALF-13'],
    ['another project’s', 'WEB-4'],
    ['unknown', 'ALF-99'],
  ])('refuses an %s epic', async (_kind, epic_ref) => {
    const db = double();
    await expect(file(db, { epic_ref })).resolves.toStrictEqual({
      outcome: 'refused',
      reason: `${epic_ref} is not a live epic of ALF.`,
    });
    expect(db.rows.items).toHaveLength(0);
  });

  it('does not file a title already waiting in the Inbox, whatever its case', async () => {
    const db = double({ items: [inboxItem(TITLE.toUpperCase())] });
    await expect(file(db)).resolves.toStrictEqual({
      outcome: 'already_open',
      projectKey: 'ALF',
      ticket: { title: TITLE.toUpperCase(), ref: null, state: 'inbox' },
    });
    expect(db.rows.items).toHaveLength(1);
  });

  it('does not file the title of an open story, and says which', async () => {
    const db = double({ stories: [story(391, TITLE)] });
    await expect(file(db)).resolves.toStrictEqual({
      outcome: 'already_open',
      projectKey: 'ALF',
      ticket: { title: TITLE, ref: 'ALF-391', state: 'ready_for_dev' },
    });
    expect(db.rows.items).toHaveLength(0);
  });

  it.each(['done', 'abandoned'] as const)(
    'files again the title of a story that is %s',
    async (factory_state) => {
      const db = double({ stories: [story(391, TITLE, { factory_state })] });
      await expect(file(db, { session_id: 'session_02' })).resolves.toMatchObject({
        outcome: 'filed',
      });
    },
  );

  it('treats another project’s ticket, and one that is no code ticket, as no duplicate', async () => {
    const db = double({
      items: [
        inboxItem(TITLE, { intended_project_id: SITE.id }),
        inboxItem(TITLE, { item_type: 'task' }),
        inboxItem(TITLE, { status: 'completed' }),
      ],
    });
    await expect(file(db)).resolves.toMatchObject({ outcome: 'filed' });
  });

  it.each([
    ['Bug: 100% of rows_vanish', 'Bug: 100 of the rowsXvanish'],
    ['Bug: *.md is skipped', 'Bug: x.md is skipped'],
    [String.raw`Bug: C:\temp is skipped`, 'Bug: C:temp is skipped'],
  ])('compares %s as text, not as a pattern', async (title, lookalike) => {
    const db = double({ items: [inboxItem(lookalike)] });
    await expect(file(db, { title })).resolves.toMatchObject({ outcome: 'filed' });
    await expect(file(db, { title })).resolves.toMatchObject({ outcome: 'already_open' });
  });

  it('does not file a session’s own title twice, even once the first copy is done', async () => {
    const db = double();
    await file(db, { session_id: 'cse_01AbCd' });
    const [first] = db.rows.items;
    db.rows.stories.push(story(400, TITLE, { item_id: first?.id ?? '', factory_state: 'done' }));

    await expect(
      file(db, { session_id: 'session_01AbCd', title: TITLE.toLowerCase() }),
    ).resolves.toStrictEqual({ outcome: 'already_filed' });
    expect(db.rows.items).toHaveLength(1);
  });

  it('reports a copy that a parallel call filed first as already filed', async () => {
    const db = double();
    db.beforeInsert = () => {
      db.rows.items.push(inboxItem(TITLE, { source_session_id: 'session_01AbCd' }));
    };
    await expect(file(db, { session_id: 'session_01AbCd' })).resolves.toStrictEqual({
      outcome: 'already_filed',
    });
    expect(db.rows.items).toHaveLength(1);
  });

  it('refuses past the daily ceiling, counting every flagged item whoever filed it', async () => {
    const flagged = (index: number, age: number) =>
      inboxItem(`Bug: number ${String(index)}`, {
        id: `f-${String(index)}`,
        created_by_agent: true,
        intended_project_id: index % 2 === 0 ? ALF.id : SITE.id,
        created_at: ago(age),
      });
    const db = double({
      items: [
        // Neither the owner's own captures nor yesterday's filings count.
        inboxItem('Mine', { created_at: ago(HOUR) }),
        flagged(100, 25 * HOUR),
        ...Array.from({ length: DAILY_FILING_CEILING - 1 }, (_, index) =>
          flagged(index, 23 * HOUR),
        ),
      ],
    });

    await expect(file(db)).resolves.toMatchObject({ outcome: 'filed' });
    const before = db.rows.items.length;
    await expect(file(db, { title: 'Bug: one too many' })).resolves.toMatchObject({
      outcome: 'refused',
      reason: expect.stringContaining('already filed 30 tickets in the last 24 hours') as string,
    });
    expect(db.rows.items).toHaveLength(before);
  });

  it('throws when the database is down, rather than filing unchecked', async () => {
    const db = double();
    db.isDown = true;
    await expect(file(db)).rejects.toThrow('connection refused');
  });
});

describe('listOpenCodeTickets', () => {
  it('lists the project’s open tickets by title, ref and state, and nothing else', async () => {
    const db = double({
      items: [
        inboxItem('Newer', { created_at: ago(HOUR), notes: 'private' }),
        inboxItem('Older', { created_at: ago(2 * HOUR) }),
        inboxItem('Elsewhere', { intended_project_id: SITE.id }),
        inboxItem('A task', { item_type: 'task' }),
        inboxItem('Finished', { status: 'completed' }),
        inboxItem('Dispatched', { dispatched_at: ago(HOUR) }),
      ],
      stories: [
        story(391, 'In review', { factory_state: 'ready_for_review', notes: 'private' }),
        story(390, 'Ready'),
        story(389, 'Done', { factory_state: 'done' }),
        story(388, 'Dropped', { factory_state: 'abandoned' }),
        story(4, 'Elsewhere too', { project_id: SITE.id }),
      ],
    });

    await expect(listOpenCodeTickets(db.client, 'ac3charland/alfred')).resolves.toStrictEqual({
      outcome: 'listed',
      projectKey: 'ALF',
      isCut: false,
      tickets: [
        { title: 'Older', ref: null, state: 'inbox' },
        { title: 'Newer', ref: null, state: 'inbox' },
        { title: 'Ready', ref: 'ALF-390', state: 'ready_for_dev' },
        { title: 'In review', ref: 'ALF-391', state: 'ready_for_review' },
      ],
    });
    // The database is never asked for more than that either.
    expect(db.selects.filter(({ table }) => table !== 'projects')).toStrictEqual([
      { table: 'task_items', columns: 'title' },
      { table: 'v_code_stories', columns: 'title, ref, factory_state' },
    ]);
  });

  it('drops the oldest tickets past the limit and says it did', async () => {
    const stories = Array.from({ length: OPEN_TICKET_LIMIT }, (_, index) =>
      story(index + 1, `Story ${String(index + 1)}`),
    );
    const db = double({ stories });
    await expect(listOpenCodeTickets(db.client, 'ALF')).resolves.toMatchObject({ isCut: false });

    db.rows.items.push(inboxItem('Waiting'));
    const result = await listOpenCodeTickets(db.client, 'ALF');
    if (result.outcome !== 'listed') throw new Error('expected a listing');
    expect(result.isCut).toBe(true);
    expect(result.tickets).toHaveLength(OPEN_TICKET_LIMIT);
    expect(result.tickets[0]?.title).toBe('Waiting');
    expect(result.tickets[1]?.title).toBe('Story 2');
    expect(result.tickets.at(-1)?.title).toBe('Story 200');
  });

  it('refuses an unknown project', async () => {
    await expect(listOpenCodeTickets(double().client, 'NOPE')).resolves.toMatchObject({
      outcome: 'refused',
      reason: expect.stringContaining('ALF (ac3charland/alfred)') as string,
    });
  });
});
