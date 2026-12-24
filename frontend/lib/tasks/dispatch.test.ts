import { tempId } from '@/lib/tree';
import type { ItemType } from '@/lib/types';

import {
  DISPATCH_READY_LABEL,
  type DispatchBlocker,
  articleSentToast,
  dispatchReadiness,
  researchSentToast,
  rowDispatchAction,
  summarizeBlockers,
} from './dispatch';

function candidate(
  overrides: Partial<{
    id: string;
    item_type: ItemType;
    folder_id: string | null;
    intended_project_id: string | null;
    intended_epic_id: string | null;
    title: string;
    source_url: string | null;
    notes: string | null;
  }> = {},
) {
  return {
    id: overrides.id ?? 'real-id',
    item_type: overrides.item_type ?? 'unclassified',
    folder_id: overrides.folder_id ?? null,
    intended_project_id: overrides.intended_project_id ?? null,
    intended_epic_id: overrides.intended_epic_id ?? null,
    title: overrides.title ?? 'A capture',
    source_url: overrides.source_url ?? null,
    notes: overrides.notes ?? null,
  };
}

/** The readiness context for an instance with no wiki writer — the default everywhere. */
const WIKI_OFF = { wikiWritable: false, researchConfigured: false, instapaperConfigured: false };
/** The readiness context for a deployment whose wiki writer is configured. */
const WIKI_ON = { wikiWritable: true, researchConfigured: false, instapaperConfigured: false };
/** The readiness context for a deployment whose research Routine is configured. */
const RESEARCH_ON = { wikiWritable: false, researchConfigured: true, instapaperConfigured: false };

/** The readiness context for a deployment that can save to Instapaper. */
const INSTAPAPER_ON = {
  wikiWritable: false,
  researchConfigured: false,
  instapaperConfigured: true,
};

describe('dispatchReadiness — article rows', () => {
  const LINK = 'https://a.example/x';

  it('is ready with one link in its title', () => {
    const row = candidate({ item_type: 'article', title: LINK });
    expect(dispatchReadiness(row, false, INSTAPAPER_ON)).toEqual({ ready: true });
  });

  it.each([
    ['source_url', { source_url: LINK }],
    ['the notes', { notes: `see ${LINK}` }],
  ])('is ready with its one link in %s', (_label, fields) => {
    const row = candidate({ item_type: 'article', ...fields });
    expect(dispatchReadiness(row, false, INSTAPAPER_ON)).toEqual({ ready: true });
  });

  it('needs a link when no field has one', () => {
    const row = candidate({ item_type: 'article', title: 'That zoning essay' });
    expect(dispatchReadiness(row, false, INSTAPAPER_ON)).toEqual({
      ready: false,
      blocker: 'needs a link',
    });
  });

  it('has more than one link when a field has several', () => {
    const row = candidate({ item_type: 'article', title: `${LINK} https://a.example/y` });
    expect(dispatchReadiness(row, false, INSTAPAPER_ON)).toEqual({
      ready: false,
      blocker: 'has more than one link',
    });
  });

  // First match wins, in the order the owner could act on them.
  it('names the blockers in order: saving, Instapaper, subtasks, then the link', () => {
    const blocker = (
      row: ReturnType<typeof candidate>,
      hasChildren: boolean,
      configured: boolean,
    ) =>
      dispatchReadiness(row, hasChildren, { ...INSTAPAPER_ON, instapaperConfigured: configured });
    const linkless = candidate({ item_type: 'article' });
    const saving = candidate({ item_type: 'article', id: tempId() });

    expect(blocker(saving, true, false)).toMatchObject({ blocker: 'still saving' });
    expect(blocker(linkless, true, false)).toMatchObject({ blocker: 'Instapaper not connected' });
    expect(blocker(linkless, true, true)).toMatchObject({ blocker: 'has subtasks' });
    expect(blocker(linkless, false, true)).toMatchObject({ blocker: 'needs a link' });
  });
});

describe('articleSentToast', () => {
  it('says one article lands in the Reader within a few minutes', () => {
    expect(articleSentToast(1)).toEqual({
      message: 'Sent 1 article to Reader — it lands within a few minutes',
      href: '/reader',
    });
  });

  it('counts several in the plural', () => {
    expect(articleSentToast(3)).toEqual({
      message: 'Sent 3 articles to Reader — they land within a few minutes',
      href: '/reader',
    });
  });
});

describe('dispatchReadiness', () => {
  // The readiness table, row by row: what each shape needs before Dispatch will send it.
  it('a task with a folder is ready', () => {
    expect(
      dispatchReadiness(candidate({ item_type: 'task', folder_id: 'f1' }), false, WIKI_OFF),
    ).toEqual({
      ready: true,
    });
  });

  it('a task with subtasks is still ready — the dispatch cascades over its subtree', () => {
    expect(
      dispatchReadiness(candidate({ item_type: 'task', folder_id: 'f1' }), true, WIKI_OFF),
    ).toEqual({
      ready: true,
    });
  });

  it('a task without a folder needs a folder', () => {
    expect(dispatchReadiness(candidate({ item_type: 'task' }), false, WIKI_OFF)).toEqual({
      ready: false,
      blocker: 'needs a folder',
    });
  });

  it('a code item with both hints and no children is ready', () => {
    expect(
      dispatchReadiness(
        candidate({ item_type: 'code', intended_project_id: 'p1', intended_epic_id: 'e1' }),
        false,
        WIKI_OFF,
      ),
    ).toEqual({ ready: true });
  });

  it('a code item without a project needs a project (before the epic)', () => {
    expect(dispatchReadiness(candidate({ item_type: 'code' }), false, WIKI_OFF)).toEqual({
      ready: false,
      blocker: 'needs a project',
    });
  });

  it('a code item with a project but no epic needs an epic', () => {
    expect(
      dispatchReadiness(
        candidate({ item_type: 'code', intended_project_id: 'p1' }),
        false,
        WIKI_OFF,
      ),
    ).toEqual({ ready: false, blocker: 'needs an epic' });
  });

  it('a code item with children dispatches from its own row menu, whatever its hints', () => {
    // An epic-shaped row goes through convert_to_code_epic, not enter_code_module — full hints
    // don't change that, and the bulk bar has no epic path.
    expect(
      dispatchReadiness(
        candidate({ item_type: 'code', intended_project_id: 'p1', intended_epic_id: 'e1' }),
        true,
        WIKI_OFF,
      ),
    ).toEqual({ ready: false, blocker: 'dispatch from its own row menu' });
  });

  it('an unclassified row is never ready', () => {
    expect(dispatchReadiness(candidate(), false, WIKI_OFF)).toEqual({
      ready: false,
      blocker: 'needs a type',
    });
  });

  // A knowledge row goes to the wiki, so its one label is the wiki being there to take it.
  it('a childless knowledge row is ready when the wiki is writable', () => {
    expect(dispatchReadiness(candidate({ item_type: 'knowledge' }), false, WIKI_ON)).toEqual({
      ready: true,
    });
  });

  it('a knowledge row with children has subtasks', () => {
    expect(dispatchReadiness(candidate({ item_type: 'knowledge' }), true, WIKI_ON)).toEqual({
      ready: false,
      blocker: 'has subtasks',
    });
  });

  it('a knowledge row on an instance with no wiki writer is blocked: wiki not connected', () => {
    expect(dispatchReadiness(candidate({ item_type: 'knowledge' }), false, WIKI_OFF)).toEqual({
      ready: false,
      blocker: 'wiki not connected',
    });
  });

  it('wiki not connected wins over has subtasks — the gap the row cannot fix', () => {
    expect(dispatchReadiness(candidate({ item_type: 'knowledge' }), true, WIKI_OFF)).toEqual({
      ready: false,
      blocker: 'wiki not connected',
    });
  });

  it('a knowledge row still carrying a temp id is still saving', () => {
    expect(
      dispatchReadiness(candidate({ id: tempId(), item_type: 'knowledge' }), false, WIKI_ON),
    ).toEqual({ ready: false, blocker: 'still saving' });
  });

  // A research row goes to the Routine, so its one label is the Routine being there to fire.
  it('a childless research row is ready when research is configured', () => {
    expect(dispatchReadiness(candidate({ item_type: 'research' }), false, RESEARCH_ON)).toEqual({
      ready: true,
    });
  });

  it('a research row with children has subtasks', () => {
    expect(dispatchReadiness(candidate({ item_type: 'research' }), true, RESEARCH_ON)).toEqual({
      ready: false,
      blocker: 'has subtasks',
    });
  });

  it('a research row on an instance with no research Routine is blocked: research not connected', () => {
    expect(dispatchReadiness(candidate({ item_type: 'research' }), false, WIKI_OFF)).toEqual({
      ready: false,
      blocker: 'research not connected',
    });
  });

  it('research not connected wins over has subtasks — the gap the row cannot fix', () => {
    expect(dispatchReadiness(candidate({ item_type: 'research' }), true, WIKI_OFF)).toEqual({
      ready: false,
      blocker: 'research not connected',
    });
  });

  it('a research row still carrying a temp id is still saving', () => {
    expect(
      dispatchReadiness(candidate({ id: tempId(), item_type: 'research' }), false, RESEARCH_ON),
    ).toEqual({ ready: false, blocker: 'still saving' });
  });

  it('the wiki being writable does not ready a research row, nor research a knowledge row', () => {
    expect(dispatchReadiness(candidate({ item_type: 'research' }), false, WIKI_ON)).toEqual({
      ready: false,
      blocker: 'research not connected',
    });
    expect(dispatchReadiness(candidate({ item_type: 'knowledge' }), false, RESEARCH_ON)).toEqual({
      ready: false,
      blocker: 'wiki not connected',
    });
  });

  it('the wiki being writable readies no other type', () => {
    expect(dispatchReadiness(candidate(), false, WIKI_ON)).toEqual({
      ready: false,
      blocker: 'needs a type',
    });
    expect(dispatchReadiness(candidate({ item_type: 'task' }), false, WIKI_ON)).toEqual({
      ready: false,
      blocker: 'needs a folder',
    });
  });

  it('a row still carrying a temp id is still saving, whatever else it has', () => {
    expect(
      dispatchReadiness(
        candidate({ id: tempId(), item_type: 'task', folder_id: 'f1' }),
        false,
        WIKI_OFF,
      ),
    ).toEqual({ ready: false, blocker: 'still saving' });
  });
});

describe('DISPATCH_READY_LABEL', () => {
  // ALF-178: the row's ready cue and the bulk bar's disabled hint both read this one constant,
  // so the wording can't fork between the two surfaces.
  it('is the wording a ready row and the bulk bar share', () => {
    expect(DISPATCH_READY_LABEL).toBe('Ready to dispatch');
  });
});

describe('researchSentToast', () => {
  // Both surfaces that send research off — the bulk bar and a row's own Dispatch — say the same
  // thing and link to the same place, so the wording lives here once.
  it('names one question in the singular, linked to the Reader', () => {
    expect(researchSentToast(1)).toEqual({
      message: 'Sent 1 question to research',
      href: '/reader',
    });
  });

  it('counts several questions in the plural, linked to the Reader', () => {
    expect(researchSentToast(3)).toEqual({
      message: 'Sent 3 questions to research',
      href: '/reader',
    });
  });
});

describe('summarizeBlockers', () => {
  it('names the article blockers, singular and plural', () => {
    expect(summarizeBlockers(['has more than one link', 'needs a link'])).toBe(
      '2 not ready — 1 needs a link, 1 has more than one link',
    );
    expect(
      summarizeBlockers([
        'needs a link',
        'needs a link',
        'has more than one link',
        'has more than one link',
        'Instapaper not connected',
        'Instapaper not connected',
      ]),
    ).toBe('6 not ready — 2 need a link, 2 have more than one link, 2 Instapaper not connected');
  });

  it('orders the link blockers after the epic, and Instapaper after research', () => {
    expect(
      summarizeBlockers([
        'still saving',
        'Instapaper not connected',
        'research not connected',
        'has subtasks',
        'has more than one link',
        'needs a link',
        'needs an epic',
      ]),
    ).toBe(
      '7 not ready — 1 needs an epic, 1 needs a link, 1 has more than one link, ' +
        '1 has subtasks, 1 research not connected, 1 Instapaper not connected, 1 still saving',
    );
  });

  it('is null for an all-ready selection', () => {
    expect(summarizeBlockers([])).toBeNull();
  });

  it('groups blockers by reason with counts', () => {
    expect(summarizeBlockers(['needs a folder', 'needs an epic'])).toBe(
      '2 not ready — 1 needs a folder, 1 needs an epic',
    );
  });

  it('pluralises the verb when a reason repeats', () => {
    expect(summarizeBlockers(['needs a folder', 'needs a folder', 'needs a type'])).toBe(
      '3 not ready — 1 needs a type, 2 need a folder',
    );
  });

  it('keeps a stable reason order regardless of selection order', () => {
    const blockers: DispatchBlocker[] = ['still saving', 'needs an epic', 'needs a type'];
    expect(summarizeBlockers(blockers)).toBe(
      '3 not ready — 1 needs a type, 1 needs an epic, 1 still saving',
    );
  });

  it('phrases the two knowledge blockers for one and for many', () => {
    expect(summarizeBlockers(['has subtasks'])).toBe('1 not ready — 1 has subtasks');
    expect(summarizeBlockers(['has subtasks', 'has subtasks'])).toBe(
      '2 not ready — 2 have subtasks',
    );
    expect(summarizeBlockers(['wiki not connected'])).toBe('1 not ready — 1 wiki not connected');
    expect(
      summarizeBlockers(['wiki not connected', 'wiki not connected', 'wiki not connected']),
    ).toBe('3 not ready — 3 wiki not connected');
  });

  it('phrases research not connected the same for one and for many', () => {
    expect(summarizeBlockers(['research not connected'])).toBe(
      '1 not ready — 1 research not connected',
    );
    expect(summarizeBlockers(['research not connected', 'research not connected'])).toBe(
      '2 not ready — 2 research not connected',
    );
  });

  it('orders research not connected right after wiki not connected', () => {
    const blockers: DispatchBlocker[] = [
      'still saving',
      'dispatch from its own row menu',
      'research not connected',
      'wiki not connected',
      'has subtasks',
    ];
    expect(summarizeBlockers(blockers)).toBe(
      '5 not ready — 1 has subtasks, 1 wiki not connected, 1 research not connected, 1 dispatch from its own row menu, 1 still saving',
    );
  });

  it('orders the knowledge blockers after the epic and before the row-menu reason', () => {
    const blockers: DispatchBlocker[] = [
      'still saving',
      'dispatch from its own row menu',
      'wiki not connected',
      'has subtasks',
      'needs an epic',
    ];
    expect(summarizeBlockers(blockers)).toBe(
      '5 not ready — 1 needs an epic, 1 has subtasks, 1 wiki not connected, 1 dispatch from its own row menu, 1 still saving',
    );
  });

  it('reads naturally for the row-menu and still-saving reasons', () => {
    expect(summarizeBlockers(['dispatch from its own row menu'])).toBe(
      '1 not ready — 1 dispatch from its own row menu',
    );
    expect(summarizeBlockers(['still saving', 'still saving'])).toBe(
      '2 not ready — 2 still saving',
    );
  });
});

describe('rowDispatchAction', () => {
  // The row's Dispatch covers one shape the bulk bar can't: an epic-shaped code row, which
  // travels through convert_to_code_epic. Everything else defers to dispatchReadiness, so the
  // two surfaces can never disagree about what "ready" means.
  it('sends a ready task', () => {
    expect(
      rowDispatchAction(candidate({ item_type: 'task', folder_id: 'f1' }), {
        hasChildren: false,
        groupHasTempIds: false,
        wikiWritable: false,
        researchConfigured: false,
        instapaperConfigured: false,
      }),
    ).toEqual({ kind: 'send' });
  });

  it('sends a ready childless code row', () => {
    expect(
      rowDispatchAction(
        candidate({ item_type: 'code', intended_project_id: 'p1', intended_epic_id: 'e1' }),
        {
          hasChildren: false,
          groupHasTempIds: false,
          wikiWritable: false,
          researchConfigured: false,
          instapaperConfigured: false,
        },
      ),
    ).toEqual({ kind: 'send' });
  });

  it('converts a code parent, opening the project dialog when no project is set', () => {
    expect(
      rowDispatchAction(candidate({ item_type: 'code' }), {
        hasChildren: true,
        groupHasTempIds: false,
        wikiWritable: false,
        researchConfigured: false,
        instapaperConfigured: false,
      }),
    ).toEqual({ kind: 'epic', opensDialog: true });
  });

  it('converts a code parent straight away when an intended project is set', () => {
    // No epic hint needed: the conversion CREATES the epic from the parent.
    expect(
      rowDispatchAction(candidate({ item_type: 'code', intended_project_id: 'p1' }), {
        hasChildren: true,
        groupHasTempIds: false,
        wikiWritable: false,
        researchConfigured: false,
        instapaperConfigured: false,
      }),
    ).toEqual({ kind: 'epic', opensDialog: false });
  });

  it('blocks a code parent while any row in the group is still saving', () => {
    // The conversion RPC needs real ids for the parent AND its children.
    expect(
      rowDispatchAction(candidate({ item_type: 'code', intended_project_id: 'p1' }), {
        hasChildren: true,
        groupHasTempIds: true,
        wikiWritable: false,
        researchConfigured: false,
        instapaperConfigured: false,
      }),
    ).toEqual({ kind: 'blocked', blocker: 'still saving' });
  });

  it('blocks an unready row with the blocker readiness names', () => {
    expect(
      rowDispatchAction(candidate({ item_type: 'task' }), {
        hasChildren: false,
        groupHasTempIds: false,
        wikiWritable: false,
        researchConfigured: false,
        instapaperConfigured: false,
      }),
    ).toEqual({ kind: 'blocked', blocker: 'needs a folder' });
    expect(
      rowDispatchAction(candidate(), {
        hasChildren: false,
        groupHasTempIds: false,
        wikiWritable: false,
        researchConfigured: false,
        instapaperConfigured: false,
      }),
    ).toEqual({
      kind: 'blocked',
      blocker: 'needs a type',
    });
  });

  it('blocks a code parent whose own id is still a temp id', () => {
    expect(
      rowDispatchAction(candidate({ id: tempId(), item_type: 'code', intended_project_id: 'p1' }), {
        hasChildren: true,
        groupHasTempIds: false,
        wikiWritable: false,
        researchConfigured: false,
        instapaperConfigured: false,
      }),
    ).toEqual({ kind: 'blocked', blocker: 'still saving' });
  });

  it('sends a childless knowledge row when the wiki is writable', () => {
    expect(
      rowDispatchAction(candidate({ item_type: 'knowledge' }), {
        hasChildren: false,
        groupHasTempIds: false,
        wikiWritable: true,
        researchConfigured: false,
        instapaperConfigured: false,
      }),
    ).toEqual({ kind: 'send' });
  });

  it('blocks a knowledge row with children, and one with no wiki writer', () => {
    // A knowledge parent has no epic-like path of its own: children only block it.
    expect(
      rowDispatchAction(candidate({ item_type: 'knowledge' }), {
        hasChildren: true,
        groupHasTempIds: false,
        wikiWritable: true,
        researchConfigured: false,
        instapaperConfigured: false,
      }),
    ).toEqual({ kind: 'blocked', blocker: 'has subtasks' });
    expect(
      rowDispatchAction(candidate({ item_type: 'knowledge' }), {
        hasChildren: false,
        groupHasTempIds: false,
        wikiWritable: false,
        researchConfigured: false,
        instapaperConfigured: false,
      }),
    ).toEqual({ kind: 'blocked', blocker: 'wiki not connected' });
  });

  it('sends a childless research row when research is configured', () => {
    expect(
      rowDispatchAction(candidate({ item_type: 'research' }), {
        hasChildren: false,
        groupHasTempIds: false,
        wikiWritable: false,
        researchConfigured: true,
        instapaperConfigured: false,
      }),
    ).toEqual({ kind: 'send' });
  });

  it('blocks a research row with children, and one with no research Routine', () => {
    expect(
      rowDispatchAction(candidate({ item_type: 'research' }), {
        hasChildren: true,
        groupHasTempIds: false,
        wikiWritable: false,
        researchConfigured: true,
        instapaperConfigured: false,
      }),
    ).toEqual({ kind: 'blocked', blocker: 'has subtasks' });
    expect(
      rowDispatchAction(candidate({ item_type: 'research' }), {
        hasChildren: false,
        groupHasTempIds: false,
        wikiWritable: false,
        researchConfigured: false,
        instapaperConfigured: false,
      }),
    ).toEqual({ kind: 'blocked', blocker: 'research not connected' });
  });

  it('blocks a row still carrying its own temp id', () => {
    expect(
      rowDispatchAction(candidate({ id: tempId(), item_type: 'task', folder_id: 'f1' }), {
        hasChildren: false,
        groupHasTempIds: false,
        wikiWritable: false,
        researchConfigured: false,
        instapaperConfigured: false,
      }),
    ).toEqual({ kind: 'blocked', blocker: 'still saving' });
  });
});
