import { makeDocProject, makeDocStory, makeProjectDoc } from '@/lib/reader/doc-fixtures';
import type { CodeFactoryState, CodeSessionLink } from '@/lib/types';

import {
  type DocEntry,
  actionItemsOf,
  canMarkUnread,
  docCaptureNotes,
  docGithubUrl,
  docLine,
  docSession,
  docTitle,
  groupDocs,
  implementable,
  inReadTab,
  isUnread,
  joinDocs,
  storyBadge,
} from './docs';

const STORY = makeDocStory({
  item_id: 'item-1',
  project_id: 'project-1',
  ref: 'ALF-374',
  title: 'Make the epic picker mobile-friendly',
  factory_state: 'ready_for_dev',
});
const SPIKE_STORY = makeDocStory({
  item_id: 'item-2',
  project_id: 'project-1',
  ref: 'ALF-351',
  title: 'Spike: Consolidate the cron triggers',
  factory_state: 'done',
});

function spec(
  doc: Partial<DocEntry['doc']> = {},
  state: CodeFactoryState = 'ready_for_dev',
  blockedFrom: CodeFactoryState | null = null,
): DocEntry {
  return {
    doc: makeProjectDoc({ kind: 'spec', item_id: 'item-1', project_id: 'project-1', ...doc }),
    story: { ...STORY, factory_state: state, blocked_from: blockedFrom },
    project: undefined,
  };
}

function spike(doc: Partial<DocEntry['doc']> = {}): DocEntry {
  return {
    doc: makeProjectDoc({ kind: 'spike', item_id: 'item-2', project_id: 'project-1', ...doc }),
    story: SPIKE_STORY,
    project: undefined,
  };
}

const READ = { read_at: '2026-12-26T10:00:00.000Z' };

/** Where an entry is listed, as one word: the two tabs can never both hold it. */
function tab(entry: DocEntry): 'unread' | 'read' | 'neither' | 'both' {
  const unread = isUnread(entry);
  const read = inReadTab(entry);
  if (unread && read) return 'both';
  if (unread) return 'unread';
  return read ? 'read' : 'neither';
}

const session = (id: string, lane: CodeSessionLink['launch_lane'], at: string) => ({
  session_id: id,
  ref: 'ALF-374',
  repo: 'ac3charland/alfred',
  launch_lane: lane,
  session_created_at: at,
});

const withProject = (entry: DocEntry): DocEntry => ({
  ...entry,
  project: makeDocProject(),
});

describe('which tab a document is in', () => {
  it('lists a spike by its read state alone', () => {
    expect(tab(spike())).toBe('unread');
    expect(tab(spike(READ))).toBe('read');
  });

  it('lists a spec in review as unread until it is marked read, whatever its story says', () => {
    for (const state of ['in_refinement', 'needs_refinement', 'ready_for_dev'] as const) {
      expect(tab(spec({ state: 'in_review' }, state))).toBe('unread');
      expect(tab(spec({ state: 'in_review', ...READ }, state))).toBe('read');
    }
  });

  // Every factory state, for a merged spec nobody has marked: only the ones that still wait for a
  // build are unread, and a build that has started has read it.
  it.each<[CodeFactoryState, CodeFactoryState | null, string, string]>([
    ['needs_refinement', null, 'neither', 'neither'],
    ['in_refinement', null, 'neither', 'neither'],
    ['ready_for_dev', null, 'unread', 'read'],
    ['in_development', null, 'read', 'read'],
    ['in_agent_review', null, 'read', 'read'],
    ['ready_for_review', null, 'read', 'read'],
    ['done', null, 'read', 'read'],
    ['blocked', 'ready_for_dev', 'unread', 'read'],
    ['blocked', 'in_development', 'read', 'read'],
    ['blocked', 'in_refinement', 'neither', 'neither'],
    ['blocked', null, 'neither', 'neither'],
    ['abandoned', null, 'neither', 'neither'],
  ])('a merged spec whose story is %s (from %s) is %s, or %s once marked', (state, from, a, b) => {
    expect(tab(spec({}, state, from))).toBe(a);
    expect(tab(spec(READ, state, from))).toBe(b);
  });

  it('lists nothing whose PR closed unmerged, or whose story is abandoned', () => {
    expect(tab(spec({ state: 'closed' }))).toBe('neither');
    expect(tab(spec({ state: 'closed', ...READ }))).toBe('neither');
    expect(tab(spec({ state: 'in_review' }, 'abandoned'))).toBe('neither');
  });

  it('still lists a document whose story this tab has not loaded', () => {
    expect(tab({ ...spec(), story: undefined })).toBe('unread');
    expect(tab({ ...spec(READ), story: undefined })).toBe('read');
  });

  it('offers Mark unread only where it would move the row', () => {
    expect(canMarkUnread(spike(READ))).toBe(true);
    expect(canMarkUnread(spec(READ))).toBe(true);
    expect(canMarkUnread(spec(READ, 'done'))).toBe(false);
    expect(canMarkUnread(spec({}, 'done'))).toBe(false);
    expect(canMarkUnread(spike())).toBe(false);
  });
});

describe('groupDocs', () => {
  it('splits a tab into Specs and Spikes, newest first and undated last', () => {
    const older = spike({ id: 'older', landed_at: '2026-12-20T00:00:00.000Z' });
    const newer = spike({ id: 'newer', landed_at: '2026-12-24T00:00:00.000Z' });
    const undated = spike({ id: 'undated', landed_at: null });
    const review = spec({ id: 'review', state: 'in_review' });
    const read = spec({ id: 'read', ...READ });

    const unread = groupDocs([undated, older, read, newer, review], 'unread');
    expect(unread.specs.map(({ doc }) => doc.id)).toEqual(['review']);
    expect(unread.spikes.map(({ doc }) => doc.id)).toEqual(['newer', 'older', 'undated']);

    const readTab = groupDocs([undated, older, read, newer, review], 'read');
    expect(readTab.specs.map(({ doc }) => doc.id)).toEqual(['read']);
    expect(readTab.spikes).toEqual([]);
  });
});

describe('joinDocs', () => {
  it('finds each document its story and project, and leaves a ticketless one without a story', () => {
    const doc = makeProjectDoc({ kind: 'spec', item_id: 'item-1', project_id: 'project-1' });
    const loose = makeProjectDoc({ kind: 'spike', item_id: null, project_id: 'project-1' });
    const [first, second] = joinDocs([doc, loose], [STORY, SPIKE_STORY], []);
    expect(first?.story).toBe(STORY);
    expect(second?.story).toBeUndefined();
  });
});

describe('what a row says', () => {
  it("titles a document from its story, without a spike's prefix", () => {
    expect(docTitle(spec())).toBe('Make the epic picker mobile-friendly');
    expect(docTitle(spike())).toBe('Consolidate the cron triggers');
  });

  it('titles a ticketless document from its own title, and an unloaded one from its file', () => {
    const loose = makeProjectDoc({ item_id: null, title: 'LLM wiki' });
    expect(docTitle({ doc: loose, story: undefined, project: undefined })).toBe('LLM wiki');
    const unloaded = makeProjectDoc({ item_id: 'x', path: 'docs/specs/ALF-9.html' });
    expect(docTitle({ doc: unloaded, story: undefined, project: undefined })).toBe('ALF-9.html');
  });

  it('reads the gist, or says why there is none', () => {
    expect(docLine(spike({ summary_state: 'done', gist: 'Yes.' }))).toEqual({
      tone: 'gist',
      text: 'Yes.',
    });
    expect(docLine(spike({ summary_state: 'pending' }))).toEqual({
      tone: 'placeholder',
      text: 'The summary is on its way. Read it now, or check back in a few minutes.',
    });
    expect(docLine(spike({ summary_state: 'failed', last_error: 'schema' }))?.text).toBe(
      'No summary — the model’s output didn’t fit the schema three times. The document is still here; read it or mark it read.',
    );
    expect(docLine(spike({ summary_state: 'refused' }))?.text).toBe(
      'No summary — the model declined to summarise this one. The document is still here; read it or mark it read.',
    );
    expect(
      docLine(spike({ summary_state: 'refused', last_error: 'It asks for a weapon.' }))?.text,
    ).toBe(
      'No summary — It asks for a weapon. The document is still here; read it or mark it read.',
    );
    expect(
      docLine(spike({ summary_state: 'failed', last_error: 'GitHub answered 404' }))?.text,
    ).toContain('No summary — GitHub answered 404. ');
  });

  it('keeps the old gist, dimmed, while a changed document is summarised again', () => {
    expect(docLine(spike({ summary_state: 'pending', gist: 'Old.' }))).toEqual({
      tone: 'superseded',
      text: 'Old.',
    });
  });

  it("draws a spec's gist when it has one and nothing when it hasn't", () => {
    expect(docLine(spec({ summary_state: 'none', gist: 'It fits the screen.' }))?.text).toBe(
      'It fits the screen.',
    );
    expect(docLine(spec({ summary_state: 'none' }))).toBeUndefined();
  });

  it('badges a merged spec with its story state once it is not simply waiting to be built', () => {
    expect(storyBadge(spec({}, 'done'))).toBe('done');
    expect(storyBadge(spec({}, 'blocked', 'ready_for_dev'))).toBe('blocked');
    expect(storyBadge(spec())).toBeUndefined();
    expect(storyBadge(spec({ state: 'in_review' }, 'in_refinement'))).toBeUndefined();
    expect(storyBadge(spike())).toBeUndefined();
  });
});

describe('verbs', () => {
  it('offers Implement on a merged spec that is ready for it, never beside Review PR', () => {
    expect(implementable(spec())).toBe(true);
    expect(implementable(spec({ state: 'in_review' }))).toBe(false);
    expect(implementable(spec({}, 'in_development'))).toBe(false);
    expect(implementable(spec({}, 'blocked', 'ready_for_dev'))).toBe(false);
    expect(implementable(spike())).toBe(false);
    expect(implementable({ ...spec(), story: undefined })).toBe(false);
  });

  it('reads the stored action items, dropping anything malformed', () => {
    const { doc } = spike({
      action_items: [{ title: 'Do it', notes: 'Soon.' }, { title: 3 }, 'x', { title: 'Bare' }],
    });
    expect(actionItemsOf(doc)).toEqual([
      { title: 'Do it', notes: 'Soon.' },
      { title: 'Bare', notes: '' },
    ]);
    expect(actionItemsOf(spike({ action_items: null }).doc)).toEqual([]);
  });
});

describe('docSession', () => {
  it('prefers the newest recorded session of the document’s own lane', () => {
    const sessions = [
      session('session_impl', 'implementation', '2026-12-25T00:00:00Z'),
      session('session_old', 'refinement', '2026-12-20T00:00:00Z'),
      session('session_new', 'refinement', '2026-12-22T00:00:00Z'),
    ];
    expect(docSession(spec({ session_id: 'session_pr' }), sessions)).toEqual({
      id: 'session_new',
      label: 'Refinement session',
    });
  });

  it('falls back to the session the PR named, and to none', () => {
    expect(docSession(spike({ session_id: 'session_pr' }), [])).toEqual({
      id: 'session_pr',
      label: 'Spike session',
    });
    expect(docSession(spike(), [])).toBeUndefined();
  });
});

describe('links and notes', () => {
  it('links the PR while in review and the file on main after', () => {
    const pr = 'https://github.com/ac3charland/alfred/pull/506';
    expect(docGithubUrl(withProject(spec({ state: 'in_review', pr_url: pr })))).toBe(pr);
    expect(docGithubUrl(withProject(spec({ pr_url: pr, path: 'docs/specs/ALF 374.html' })))).toBe(
      'https://github.com/ac3charland/alfred/blob/main/docs/specs/ALF%20374.html',
    );
    expect(docGithubUrl(spec())).toBeUndefined();
  });

  it('follows a finished spec to the archive its implementation moves it to', () => {
    const main = 'https://github.com/ac3charland/alfred/blob/main';
    const done = (path: string) =>
      docGithubUrl({
        ...withProject(spec({ path })),
        story: { ...STORY, factory_state: 'done' },
      });
    expect(done('docs/specs/ALF-374.html')).toBe(`${main}/docs/specs/archive/ALF-374.html`);
    expect(done('docs/specs/archive/ALF-374.html')).toBe(`${main}/docs/specs/archive/ALF-374.html`);
    expect(done('docs/specs/product/SPEC.md')).toBe(`${main}/docs/specs/product/SPEC.md`);
    // Findings stay where they are; every merged spike's story is done.
    expect(docGithubUrl(withProject(spike({ path: 'docs/spikes/ALF-351.html' })))).toBe(
      `${main}/docs/spikes/ALF-351.html`,
    );
  });

  it('notes the title, the ref and the link', () => {
    expect(docCaptureNotes(withProject(spike({ path: 'docs/spikes/ALF-351.html' })))).toBe(
      'From the Reader: “Consolidate the cron triggers” — ALF-351\nhttps://github.com/ac3charland/alfred/blob/main/docs/spikes/ALF-351.html',
    );
  });

  it('names the project when there is no ticket', () => {
    const doc = makeProjectDoc({ item_id: null, title: 'LLM wiki', path: 'docs/spikes/w.html' });
    expect(docCaptureNotes(withProject({ doc, story: undefined, project: undefined }))).toMatch(
      /^From the Reader: “LLM wiki” — alfred\n/,
    );
  });
});

const built = () =>
  makeProjectDoc({
    id: 'doc-built',
    kind: 'spec',
    state: 'merged',
    item_id: 'item-old',
    session_id: null,
  });

const listed = {
  ...built(),
  story: {
    ref: 'ALF-7',
    title: 'Shipped long ago',
    factory_state: 'done' as const,
    blocked_from: null,
  },
  session: {
    session_id: 'cse_1',
    ref: 'ALF-7',
    repo: 'ac3charland/alfred',
    launch_lane: 'refinement' as const,
    session_created_at: null,
  },
};

describe('a document whose story the tab doesn’t hold', () => {
  // A finished story is not loaded up front, so the document carries what judging it needs.
  it('stays read, titled and linked to its session', () => {
    const [entry] = joinDocs([listed], [], [makeDocProject()]);
    if (entry === undefined) throw new Error('no entry');

    expect(isUnread(entry)).toBe(false);
    expect(docTitle(entry)).toBe('Shipped long ago');
    expect(docSession(entry, [])?.id).toBe('cse_1');
    expect(implementable(entry)).toBe(false);
    expect(docGithubUrl(entry)).toContain('/docs/specs/archive/');
  });

  it('prefers the live story once the store holds it', () => {
    const live = makeDocStory({
      item_id: 'item-old',
      ref: 'ALF-7',
      factory_state: 'ready_for_dev',
    });

    const [entry] = joinDocs([listed], [live], []);

    expect(entry?.story).toBe(live);
  });
});
