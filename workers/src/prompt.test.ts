import {
  type ClassifyRequest,
  type Correction,
  EXAMPLE_LIMIT,
  PROMPT_VERSION,
  buildRequest,
  buildSchema,
  referenceDate,
  selectExamples,
} from './prompt';
import type { ClosedWorld, SweepItem } from './verdict';

const WORLD: ClosedWorld = {
  folders: [
    { id: 'folder-health', name: 'Health', description: 'Appointments and checkups' },
    { id: 'folder-errands', name: 'Errands', description: undefined },
  ],
  projects: [{ id: 'project-alf', key: 'ALF', name: 'alfred', description: 'The task app itself' }],
  epics: [
    { id: 'epic-classifier', ref: 'ALF-171', name: 'LLM classifier', project_id: 'project-alf' },
  ],
};

const EMPTY_WORLD: ClosedWorld = { folders: [], projects: [], epics: [] };

function makeItem(overrides: Partial<SweepItem> = {}): SweepItem {
  return {
    id: 'item-1',
    title: 'Book dentist appointment',
    notes: undefined,
    raw_capture: undefined,
    source_url: undefined,
    item_type: 'unclassified',
    priority: undefined,
    due_date: undefined,
    due_time: undefined,
    folder_id: undefined,
    intended_project_id: undefined,
    intended_epic_id: undefined,
    classify_attempts: 0,
    ...overrides,
  };
}

function makeCorrection(overrides: Partial<Correction> = {}): Correction {
  return {
    captured_text: 'call the vet',
    field: 'priority',
    direction: 'filled_in',
    guessed_value: undefined,
    chosen_value: 'high',
    ...overrides,
  };
}

function requestFor(overrides: {
  item?: SweepItem;
  world?: ClosedWorld;
  corrections?: Correction[];
}): ClassifyRequest {
  return buildRequest({
    item: overrides.item ?? makeItem(),
    world: overrides.world ?? WORLD,
    examples: overrides.corrections ?? [],
    timeZone: 'America/Chicago',
    now: new Date('2024-01-01T05:30:00Z'),
  });
}

describe('constants', () => {
  it('pins the prompt version and the example limit', () => {
    expect(PROMPT_VERSION).toBe(6);
    expect(EXAMPLE_LIMIT).toBe(12);
  });
});

describe('buildSchema', () => {
  it('produces the exact schema shape from a fully populated world', () => {
    expect(buildSchema(WORLD)).toEqual({
      type: 'object',
      additionalProperties: false,
      required: [
        'item_type',
        'priority',
        'due_date',
        'due_time',
        'folder_id',
        'intended_project_id',
        'intended_epic_id',
      ],
      properties: {
        item_type: {
          anyOf: [{ enum: ['task', 'code', 'knowledge', 'research'] }, { type: 'null' }],
        },
        priority: { anyOf: [{ enum: ['high', 'medium', 'low'] }, { type: 'null' }] },
        due_date: { anyOf: [{ type: 'string', format: 'date' }, { type: 'null' }] },
        due_time: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        folder_id: { anyOf: [{ enum: ['folder-health', 'folder-errands'] }, { type: 'null' }] },
        intended_project_id: { anyOf: [{ enum: ['project-alf'] }, { type: 'null' }] },
        intended_epic_id: { anyOf: [{ enum: ['epic-classifier'] }, { type: 'null' }] },
      },
    });
  });

  it('offers due_time as a nullable plain string, validated in code rather than by a format', () => {
    const schema = buildSchema(WORLD);
    const properties = schema['properties'] as Record<string, unknown>;
    expect(properties['due_time']).toEqual({ anyOf: [{ type: 'string' }, { type: 'null' }] });
    expect(schema['required']).toContain('due_time');
  });

  it('keeps due_time unchanged whether or not the type is pinned', () => {
    const pinned = buildSchema(WORLD, 'task')['properties'] as Record<string, unknown>;
    expect(pinned['due_time']).toEqual({ anyOf: [{ type: 'string' }, { type: 'null' }] });
  });

  it('collapses an empty id list to a bare null type, never an empty enum', () => {
    const schema = buildSchema(EMPTY_WORLD);
    const properties = schema['properties'] as Record<string, unknown>;
    expect(properties['folder_id']).toEqual({ type: 'null' });
    expect(properties['intended_project_id']).toEqual({ type: 'null' });
    expect(properties['intended_epic_id']).toEqual({ type: 'null' });
    // item_type / priority always have a fixed, non-empty set — an empty world must not touch them.
    expect(properties['item_type']).toEqual({
      anyOf: [{ enum: ['task', 'code', 'knowledge', 'research'] }, { type: 'null' }],
    });
  });

  // Structured output then makes echoing the held type the only legal answer, which is the whole
  // point: a model that read a hand-typed `task` as `code` would have every field of its verdict
  // dropped — the task-only ones by validation, the code-only ones by the merge — and the row
  // stamped anyway. One wasted call, zero fields, no second chance.
  it.each(['task', 'code', 'knowledge', 'research', 'article'] as const)(
    'pins item_type to a single-value enum with no null branch for a held %s',
    (heldType) => {
      const properties = buildSchema(WORLD, heldType)['properties'] as Record<string, unknown>;
      expect(properties['item_type']).toEqual({ enum: [heldType] });
    },
  );

  it('changes nothing but item_type when the type is pinned', () => {
    const unpinned = buildSchema(WORLD);
    expect(buildSchema(WORLD, 'task')).toEqual({
      ...unpinned,
      properties: {
        ...(unpinned['properties'] as Record<string, unknown>),
        item_type: { enum: ['task'] },
      },
    });
  });
});

describe('referenceDate', () => {
  it('renders today in the zone as YYYY-MM-DD plus the spelled-out weekday', () => {
    // Jan 1 2024 was a Monday.
    expect(referenceDate('UTC', new Date('2024-01-01T12:00:00Z'))).toEqual({
      date: '2024-01-01',
      weekday: 'Monday',
    });
  });

  it('resolves against the target zone, not the UTC day the instant falls in', () => {
    // 05:30 UTC on Jan 1 is 23:30 the day before in America/Chicago (UTC-6 in winter).
    const now = new Date('2024-01-01T05:30:00Z');
    expect(referenceDate('America/Chicago', now)).toEqual({
      date: '2023-12-31',
      weekday: 'Sunday',
    });
    // The same instant, read in UTC, is still "today" — proving the zone, not the clock, decides.
    expect(referenceDate('UTC', now)).toEqual({ date: '2024-01-01', weekday: 'Monday' });
  });
});

describe('the closed-world block', () => {
  it('renders a described folder as "id  name — description"', () => {
    const { system } = requestFor({});
    expect(system).toContain('folder-health  Health — Appointments and checkups');
  });

  it('renders an undescribed folder as the name alone — no dash, no placeholder', () => {
    const { system } = requestFor({});
    expect(system).toContain('folder-errands  Errands');
    expect(system).not.toContain('Errands —');
    expect(system).not.toContain('Errands (no description)');
  });

  it('treats an empty-string description the same as an absent one', () => {
    const world: ClosedWorld = {
      ...WORLD,
      folders: [{ id: 'folder-work', name: 'Work', description: '' }],
    };
    const { system } = requestFor({ world });
    expect(system).toContain('folder-work  Work');
    expect(system).not.toContain('Work —');
  });

  it('renders a project as "id  KEY · name — description"', () => {
    const { system } = requestFor({});
    expect(system).toContain('project-alf  ALF · alfred — The task app itself');
  });

  it('renders an epic as "id  REF · name" only — never a description or notes', () => {
    const { system } = requestFor({});
    expect(system).toContain('epic-classifier  ALF-171 · LLM classifier');
    expect(system).not.toContain('ALF-171 · LLM classifier —');
  });

  it('omits a section entirely when its list is empty, independently per section', () => {
    const world: ClosedWorld = { folders: [], projects: WORLD.projects, epics: WORLD.epics };
    const { system } = requestFor({ world });
    expect(system).not.toContain('Folders');
    expect(system).toContain('Projects');
    expect(system).toContain('Epics');
  });

  it('omits all three sections for a fresh, fully empty world', () => {
    const { system } = requestFor({ world: EMPTY_WORLD });
    expect(system).not.toContain('Folders');
    expect(system).not.toContain('Projects');
    expect(system).not.toContain('Epics');
  });
});

describe('the system preamble', () => {
  // The model has no prior about alfred, so the preamble has to carry the setting itself. Each
  // assertion below stands for one thing a reader with zero context needs before the rules that
  // follow mean anything — not the wording, which is free to change, but the fact being stated.
  it('establishes where this is happening, without assuming the reader knows alfred', () => {
    const { system } = requestFor({});
    expect(system).toContain("alfred is one person's personal task system");
    expect(system).toContain('holding list');
    expect(system).toContain('Inbox');
  });

  it('says what this step produces and that it is only a suggestion the owner reviews', () => {
    const { system } = requestFor({});
    expect(system).toContain('exactly one captured item');
    expect(system).toContain('files nothing, completes nothing');
    expect(system).toContain('overwrite anything you set');
  });

  it('explains why a blank beats a wrong answer, which is what the rules below rest on', () => {
    const { system } = requestFor({});
    expect(system).toContain('null is always a legal answer');
    expect(system).toContain('a wrong answer costs more than a blank one');
  });

  it('grounds all five item_type values, so "work on alfred itself" below is readable', () => {
    const { system } = requestFor({});
    expect(system).toContain('ordinary to-do (`task`)');
    expect(system).toContain("alfred's own codebase (`code`)");
    expect(system).toContain(
      'idea or piece of knowledge worth keeping, with nothing to do about it (`knowledge`)',
    );
    expect(system).toContain(
      'a question the owner wants researched on the web and written up as a report (`research`)',
    );
    expect(system).toContain('a link to a piece of writing the owner wants to read (`article`)');
  });
});

describe('the abstention rules', () => {
  it('states every field-specific abstention rule and the no-rewrite rule', () => {
    const { system } = requestFor({});
    // The whole sentence in one assertion, not fragments: a fragment-by-fragment check would still
    // pass if a clause like "as work on alfred itself" or the closing "It may stay null." were
    // dropped from the middle of it.
    expect(system).toContain(
      'item_type: answer only when the text clearly reads as a task, as work on alfred itself, ' +
        'as an idea to keep with no action in it, as a question to research, or as an article to ' +
        'read. A capture that asks the owner to look up, try, or do something with an idea, or to ' +
        'read something it gives no link to, is a task, not knowledge. It may stay null.',
    );
    expect(system).toContain('Never infer it from urgency');
    expect(system).toContain('No default guess');
    expect(system).toContain('Never invent a folder');
    expect(system).toContain('Never invent either');
    expect(system).toContain('Never rewrite, tidy, or summarise the captured text');
    expect(system).toContain('writing metadata only');
  });
});

describe('the due_time rule', () => {
  it('names all seven fields the schema defines', () => {
    const { system } = requestFor({});
    expect(system).toContain(
      'item_type, priority, due_date, due_time, folder_id, intended_project_id, and intended_epic_id',
    );
  });

  it('answers only for a stated clock time, with the phrasings that count', () => {
    const { system } = requestFor({});
    expect(system).toContain('due_time: answer only when the text states a clock time');
    for (const phrase of ['“at 3”', '“3pm”', '“15:30”', '“noon”']) {
      expect(system).toContain(phrase);
    }
  });

  it('never infers a time from a part of day', () => {
    const { system } = requestFor({});
    expect(system).toContain('“tonight”');
    expect(system).toContain('“this afternoon”');
    expect(system).toContain('Never infer a time from a part of day');
  });

  it('dates a time that names no day to today, and never gives a time without a due_date', () => {
    const { system } = requestFor({});
    expect(system).toContain('names no day, due_date is today');
    expect(system).toContain('Never answer due_time without a due_date');
  });

  it('asks for the time as 24-hour HH:MM', () => {
    expect(requestFor({}).system).toContain('24-hour HH:MM');
  });
});

describe('the task / research / knowledge boundary', () => {
  it('says what research is, with the phrasings that signal it', () => {
    const { system } = requestFor({});
    expect(system).toContain(
      'Research is an open question to be answered from outside sources and written up',
    );
    expect(system).toContain('“research…”');
    expect(system).toContain('“what’s the evidence on…”');
    expect(system).toContain('“is X worth it for us”');
    expect(system).toContain('“compare A vs B”');
  });

  it('counts asking which product to get as research, and buying a settled one as a task', () => {
    const { system } = requestFor({});
    expect(system).toContain(
      'Asking which product to buy is research too (“best robot vacuum under $400”, “find me a ' +
        'good desk lamp”): the choice is the question.',
    );
    expect(system).toContain(
      'Buying something already settled (“buy milk”, “order more furnace filters”) stays a task.',
    );
  });

  it('keeps a quick lookup or errand a task and a thought to keep knowledge', () => {
    const { system } = requestFor({});
    expect(system).toContain(
      'A quick lookup or errand (“look up the dentist’s hours”) stays a task, and a thought to ' +
        'keep stays knowledge.',
    );
  });

  it('abstains when the call is between task and research', () => {
    const { system } = requestFor({});
    expect(system).toContain('When unsure between task and research, answer null.');
  });

  // Dispatching a research row fires a metered Routine run, unlike every other label, so the
  // prompt has to say why this one boundary is drawn tighter than the rest.
  it('says a dispatched research label spends a research run, so it needs a clear case', () => {
    const { system } = requestFor({});
    expect(system).toContain(
      'A Research label that gets dispatched spends a research run, so abstain unless it is ' +
        'clearly research.',
    );
  });
});

describe('the article boundary', () => {
  it('says an article is a capture whose point is reading the piece it links to', () => {
    const { system } = requestFor({});
    expect(system).toContain(
      'Article is a capture whose point is to read the piece it links to (“read this”, a headline ' +
        'and its link).',
    );
  });

  it('keeps a link that only supports something to do a task or code, and abstains when unsure', () => {
    const { system } = requestFor({});
    expect(system).toContain(
      'A link that only supports something to do (“book this hotel”, “fix the bug in this PR”) ' +
        'stays a task or code. When unsure whether it is an article, answer null.',
    );
  });
});

describe('when article is offered', () => {
  const LINK = 'https://example.com/ferries';

  function offered(item: Partial<SweepItem>): unknown {
    const { schema } = requestFor({ item: makeItem(item) });
    return (schema['properties'] as Record<string, unknown>)['item_type'];
  }

  const WITH_ARTICLE = {
    anyOf: [{ enum: ['task', 'code', 'knowledge', 'research', 'article'] }, { type: 'null' }],
  };
  const WITHOUT_ARTICLE = {
    anyOf: [{ enum: ['task', 'code', 'knowledge', 'research'] }, { type: 'null' }],
  };

  it.each<[string, Partial<SweepItem>]>([
    ['the title holds a link', { title: `Why ferries are late ${LINK}` }],
    ['the captured text holds one', { title: 'Why ferries are late', raw_capture: `x ${LINK}` }],
    ['the scheme is shouted', { title: 'HTTP://example.com/ferries' }],
  ])('offers it when %s', (_when, item) => {
    expect(offered(item)).toEqual(WITH_ARTICLE);
  });

  // An item captured from a Reader post carries that post's own link in both fields, and "do
  // something about this post" must not become "read it again".
  it.each<[string, Partial<SweepItem>]>([
    ['there is no link anywhere', {}],
    ['only the notes hold one', { notes: LINK }],
    ['only the source holds one', { source_url: LINK }],
    ['the address has no scheme', { title: 'example.com/ferries' }],
  ])('leaves it out when %s', (_when, item) => {
    expect(offered(item)).toEqual(WITHOUT_ARTICLE);
  });

  it('pins a row that is already an article, link or no link', () => {
    expect(offered({ item_type: 'article' })).toEqual({ enum: ['article'] });
  });
});

describe('the per-item user message', () => {
  it('always carries the title, and omits notes/raw_capture/source_url when absent', () => {
    const { user } = requestFor({ item: makeItem({ title: 'Water the plants' }) });
    expect(user).toBe('Title: Water the plants');
  });

  it('carries notes, raw_capture and source_url when present', () => {
    const { user } = requestFor({
      item: makeItem({
        title: 'Renew passport',
        notes: 'Expires next spring',
        raw_capture: 'renew passport before the trip',
        source_url: 'https://example.com/passport',
      }),
    });
    expect(user).toBe(
      [
        'Title: Renew passport',
        'Notes: Expires next spring',
        'Captured text: renew passport before the trip',
        'Source: https://example.com/passport',
      ].join('\n'),
    );
  });

  it.each(['task', 'code', 'knowledge', 'research', 'article'] as const)(
    'names a held %s and says it is settled',
    (heldType) => {
      const { user } = requestFor({ item: makeItem({ item_type: heldType }) });
      expect(user).toContain(`Already classified by the owner: ${heldType}.`);
      expect(user).toContain(`judge only the fields that apply to a ${heldType}`);
    },
  );

  it('says nothing of the sort for an item nobody has typed yet', () => {
    const { user } = requestFor({ item: makeItem() });
    expect(user).not.toContain('Already classified by the owner');
  });
});

describe('buildRequest', () => {
  it('pins the schema from the type the item itself holds, not from the world', () => {
    const { schema } = requestFor({ item: makeItem({ item_type: 'code' }) });
    const properties = schema['properties'] as Record<string, unknown>;
    expect(properties['item_type']).toEqual({ enum: ['code'] });
  });

  it('leaves the nullable enum in place for an unclassified item', () => {
    const { schema } = requestFor({ item: makeItem() });
    const properties = schema['properties'] as Record<string, unknown>;
    expect(properties['item_type']).toEqual({
      anyOf: [{ enum: ['task', 'code', 'knowledge', 'research'] }, { type: 'null' }],
    });
  });
});

describe('selectExamples', () => {
  it('keeps all three directions represented when the log is lopsided', () => {
    const filledIn = Array.from({ length: 10 }, (_, index) =>
      makeCorrection({ captured_text: `filled-${String(index)}`, direction: 'filled_in' }),
    );
    const corrections = [
      makeCorrection({
        captured_text: 'the-one-blank',
        direction: 'blanked',
        guessed_value: 'high',
        chosen_value: undefined,
      }),
      makeCorrection({
        captured_text: 'the-one-change',
        direction: 'changed',
        guessed_value: 'low',
        chosen_value: 'high',
      }),
      ...filledIn,
    ];

    const examples = selectExamples(corrections, WORLD);

    expect(examples).toHaveLength(EXAMPLE_LIMIT);
    expect(examples.filter((example) => example.direction === 'blanked')).toHaveLength(1);
    expect(examples.filter((example) => example.direction === 'changed')).toHaveLength(1);
    expect(examples.filter((example) => example.direction === 'filled_in')).toHaveLength(10);
  });

  it('respects recency inside a bucket and skips an exhausted bucket instead of stalling', () => {
    const corrections = [
      makeCorrection({ captured_text: 'the-blank', direction: 'blanked' }),
      makeCorrection({ captured_text: 'the-change', direction: 'changed' }),
      makeCorrection({ captured_text: 'newest', direction: 'filled_in' }),
      makeCorrection({ captured_text: 'middle', direction: 'filled_in' }),
      makeCorrection({ captured_text: 'oldest', direction: 'filled_in' }),
    ];

    const examples = selectExamples(corrections, WORLD);

    // Fewer than EXAMPLE_LIMIT survivors: every one comes back, and the draw terminates rather than
    // looping forever once every bucket has run dry.
    expect(examples).toHaveLength(5);
    const filledInOrder = examples
      .filter((example) => example.direction === 'filled_in')
      .map((e) => e.captured_text);
    expect(filledInOrder).toEqual(['newest', 'middle', 'oldest']);
  });

  it('drops unresolvable examples before the draw, so a full 12 still comes back', () => {
    const resolvable = (['blanked', 'changed', 'filled_in'] as const).flatMap((direction) =>
      Array.from({ length: 4 }, (_, index) =>
        makeCorrection({
          captured_text: `ok-${direction}-${String(index)}`,
          direction,
          field: 'priority',
        }),
      ),
    );
    const unresolvable = Array.from({ length: 3 }, (_, index) =>
      makeCorrection({
        captured_text: `ghost-${String(index)}`,
        direction: 'blanked',
        field: 'folder_id',
        guessed_value: 'folder-deleted-long-ago',
        chosen_value: undefined,
      }),
    );

    const examples = selectExamples([...unresolvable, ...resolvable], WORLD);

    expect(examples).toHaveLength(12);
    expect(examples.some((example) => example.captured_text.startsWith('ghost'))).toBe(false);
  });

  it('drops an id-field example only when a non-absent side fails to resolve, not a scalar field', () => {
    const corrections = [
      makeCorrection({
        field: 'folder_id',
        guessed_value: 'folder-health',
        chosen_value: 'folder-errands',
      }),
      makeCorrection({
        field: 'folder_id',
        guessed_value: 'folder-ghost',
        chosen_value: undefined,
      }),
      makeCorrection({ field: 'priority', guessed_value: undefined, chosen_value: 'low' }),
    ];

    const examples = selectExamples(corrections, WORLD);

    expect(examples).toHaveLength(2);
    expect(examples.some((example) => example.guessed_value === 'folder-ghost')).toBe(false);
  });
});

describe('the example block', () => {
  it('resolves ids to human names rather than echoing the raw id', () => {
    const { system } = requestFor({
      corrections: [
        makeCorrection({
          captured_text: 'file the health form',
          field: 'folder_id',
          direction: 'changed',
          guessed_value: 'folder-errands',
          chosen_value: 'folder-health',
        }),
      ],
    });

    expect(system).toContain('Chosen: Health');
    expect(system).toContain('Guessed: Errands');
    expect(system).not.toContain('Chosen: folder-health');
  });

  it('renders an absent side as "none"', () => {
    const { system } = requestFor({
      corrections: [
        makeCorrection({
          captured_text: 'call the plumber',
          field: 'priority',
          direction: 'filled_in',
          guessed_value: undefined,
          chosen_value: 'high',
        }),
      ],
    });

    expect(system).toContain('Guessed: none');
  });

  it('is entirely absent for an empty corrections log', () => {
    const { system } = requestFor({ corrections: [] });
    expect(system).not.toContain('Examples of past corrections');
  });
});
