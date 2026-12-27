import {
  type ClosedWorld,
  type SweepItem,
  type Verdict,
  mergeIntoItem,
  parseVerdict,
  validateVerdict,
} from './verdict';

/** Two projects, each with one epic, so a project/epic mismatch can be expressed. */
function buildWorld(): ClosedWorld {
  return {
    folders: [
      { id: 'folder-work', name: 'Work', description: undefined },
      { id: 'folder-home', name: 'Home', description: undefined },
    ],
    projects: [
      { id: 'project-alf', key: 'ALF', name: 'alfred', description: undefined },
      { id: 'project-oth', key: 'OTH', name: 'other', description: undefined },
    ],
    epics: [
      { id: 'epic-alf', ref: 'ALF-1', name: 'Alfred epic', project_id: 'project-alf' },
      { id: 'epic-oth', ref: 'OTH-1', name: 'Other epic', project_id: 'project-oth' },
    ],
  };
}

/** An all-abstaining verdict by default, so each test states only the fields it varies. */
function buildVerdict(overrides: Partial<Verdict> = {}): Verdict {
  return {
    item_type: undefined,
    priority: undefined,
    due_date: undefined,
    due_time: undefined,
    folder_id: undefined,
    intended_project_id: undefined,
    intended_epic_id: undefined,
    ...overrides,
  };
}

/** An eligible Inbox item as the sweep reads it: unclassified, every guessable field empty. */
function buildItem(overrides: Partial<SweepItem> = {}): SweepItem {
  return {
    id: 'item-1',
    title: 'Some captured text',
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

describe('parseVerdict', () => {
  it('round-trips a well-formed body to a Verdict with all seven fields', () => {
    const raw = {
      item_type: 'task',
      priority: 'high',
      due_date: '2026-08-14',
      due_time: '15:00',
      folder_id: 'folder-work',
      intended_project_id: 'project-alf',
      intended_epic_id: 'epic-alf',
    };
    expect(parseVerdict(raw)).toEqual(raw);
  });

  it('reads a JSON null for any field as undefined', () => {
    // Built via JSON.parse, not an object literal: the package bans the `null` literal, and this
    // is also the actual shape a model response arrives in after JSON.parse.
    const raw = JSON.parse(
      '{"item_type":null,"priority":null,"due_date":null,"due_time":null,"folder_id":null,"intended_project_id":null,"intended_epic_id":null}',
    ) as unknown;
    expect(parseVerdict(raw)).toEqual({
      item_type: undefined,
      priority: undefined,
      due_date: undefined,
      due_time: undefined,
      folder_id: undefined,
      intended_project_id: undefined,
      intended_epic_id: undefined,
    });
  });

  it.each<[string, unknown]>([
    ['a string', 'not an object'],
    ['a number', 42],
    ['an array', ['task']],
    ['undefined', undefined],
    // `typeof null === 'object'`, so a bare JSON `null` body slips past a naive object guard and
    // then throws on the first property read. It has to be rejected explicitly.
    ['a bare JSON null body', JSON.parse('null')],
  ])('returns undefined for a non-object body (%s)', (_label, raw) => {
    expect(parseVerdict(raw)).toBeUndefined();
  });

  it('drops item_type to undefined when it is outside the enum, without rejecting the rest', () => {
    const result = parseVerdict({ item_type: 'reminder', priority: 'high' });
    expect(result?.item_type).toBeUndefined();
    expect(result?.priority).toBe('high');
  });

  it("accepts item_type 'knowledge' — it is a legal enum value, not dropped", () => {
    const result = parseVerdict({ item_type: 'knowledge', priority: 'high' });
    expect(result?.item_type).toBe('knowledge');
    expect(result?.priority).toBe('high');
  });

  it("accepts item_type 'research' — it is a legal enum value, not dropped", () => {
    const result = parseVerdict({ item_type: 'research', priority: 'high' });
    expect(result?.item_type).toBe('research');
    expect(result?.priority).toBe('high');
  });

  it("accepts item_type 'article' — it is a legal enum value, not dropped", () => {
    expect(parseVerdict({ item_type: 'article' })?.item_type).toBe('article');
  });

  it('drops priority to undefined when it is outside the enum, without rejecting the rest', () => {
    const result = parseVerdict({ item_type: 'task', priority: 'urgent' });
    expect(result?.item_type).toBe('task');
    expect(result?.priority).toBeUndefined();
  });
});

describe('validateVerdict', () => {
  describe('drops an id that is not in the world that was sent (deleted between prompt and write-back)', () => {
    it('folder_id', () => {
      const verdict = buildVerdict({ item_type: 'task', folder_id: 'folder-ghost' });
      expect(validateVerdict(verdict, buildWorld()).folder_id).toBeUndefined();
    });

    it('intended_project_id', () => {
      const verdict = buildVerdict({ item_type: 'code', intended_project_id: 'project-ghost' });
      expect(validateVerdict(verdict, buildWorld()).intended_project_id).toBeUndefined();
    });

    it('intended_epic_id, keeping a live intended_project_id', () => {
      const verdict = buildVerdict({
        item_type: 'code',
        intended_project_id: 'project-alf',
        intended_epic_id: 'epic-ghost',
      });
      const result = validateVerdict(verdict, buildWorld());
      expect(result.intended_epic_id).toBeUndefined();
      expect(result.intended_project_id).toBe('project-alf');
    });
  });

  it("drops priority, due_date and folder_id when item_type is not 'task'", () => {
    const verdict = buildVerdict({
      item_type: 'code',
      priority: 'high',
      due_date: '2026-08-14',
      folder_id: 'folder-work',
      intended_project_id: 'project-alf',
    });
    const result = validateVerdict(verdict, buildWorld());
    expect(result.priority).toBeUndefined();
    expect(result.due_date).toBeUndefined();
    expect(result.folder_id).toBeUndefined();
    expect(result.intended_project_id).toBe('project-alf');
  });

  it("drops intended_project_id and intended_epic_id when item_type is not 'code'", () => {
    const verdict = buildVerdict({
      item_type: 'task',
      priority: 'high',
      intended_project_id: 'project-alf',
      intended_epic_id: 'epic-alf',
    });
    const result = validateVerdict(verdict, buildWorld());
    expect(result.intended_project_id).toBeUndefined();
    expect(result.intended_epic_id).toBeUndefined();
    expect(result.priority).toBe('high');
  });

  it('drops an intended_epic_id whose epic belongs to a different project than intended_project_id, keeping the project', () => {
    const verdict = buildVerdict({
      item_type: 'code',
      intended_project_id: 'project-alf',
      intended_epic_id: 'epic-oth', // belongs to project-oth, not project-alf
    });
    const result = validateVerdict(verdict, buildWorld());
    expect(result.intended_epic_id).toBeUndefined();
    expect(result.intended_project_id).toBe('project-alf');
  });

  it('drops an intended_epic_id that has no intended_project_id', () => {
    const verdict = buildVerdict({ item_type: 'code', intended_epic_id: 'epic-alf' });
    expect(validateVerdict(verdict, buildWorld()).intended_epic_id).toBeUndefined();
  });

  it.each([
    ['a non-ISO format', '7 August 2026'],
    ['an impossible calendar date', '2026-02-30'],
  ])('drops a due_date that does not name a real YYYY-MM-DD date (%s)', (_label, due_date) => {
    const verdict = buildVerdict({ item_type: 'task', due_date });
    expect(validateVerdict(verdict, buildWorld()).due_date).toBeUndefined();
  });

  it('keeps a real due_date', () => {
    const verdict = buildVerdict({ item_type: 'task', due_date: '2026-08-14' });
    expect(validateVerdict(verdict, buildWorld()).due_date).toBe('2026-08-14');
  });

  it('keeps a valid 24-hour due_time beside a valid due_date on a task', () => {
    const verdict = buildVerdict({ item_type: 'task', due_date: '2026-08-14', due_time: '15:30' });
    const result = validateVerdict(verdict, buildWorld());
    expect(result.due_date).toBe('2026-08-14');
    expect(result.due_time).toBe('15:30');
  });

  it.each(['00:00', '09:05', '23:59'])('keeps the in-range time %s', (due_time) => {
    const verdict = buildVerdict({ item_type: 'task', due_date: '2026-08-14', due_time });
    expect(validateVerdict(verdict, buildWorld()).due_time).toBe(due_time);
  });

  it.each([
    ['a 12-hour spelling', '3pm'],
    ['an hour past 23', '25:00'],
    ['24:00', '24:00'],
    ['minutes past 59', '12:60'],
    ['a time with seconds', '15:00:00'],
    ['an unpadded hour', '9:05'],
    ['an empty string', ''],
  ])('drops a malformed due_time (%s)', (_label, due_time) => {
    const verdict = buildVerdict({ item_type: 'task', due_date: '2026-08-14', due_time });
    const result = validateVerdict(verdict, buildWorld());
    expect(result.due_date).toBe('2026-08-14');
    expect(result.due_time).toBeUndefined();
  });

  it('drops a due_time that has no due_date beside it', () => {
    const verdict = buildVerdict({ item_type: 'task', due_time: '15:00' });
    expect(validateVerdict(verdict, buildWorld()).due_time).toBeUndefined();
  });

  it('drops a due_time whose due_date was itself dropped as invalid', () => {
    const verdict = buildVerdict({ item_type: 'task', due_date: '2026-02-30', due_time: '15:00' });
    const result = validateVerdict(verdict, buildWorld());
    expect(result.due_date).toBeUndefined();
    expect(result.due_time).toBeUndefined();
  });

  it.each(['code', 'knowledge', 'research', 'article'] as const)(
    'drops a due_time on a %s verdict',
    (item_type) => {
      const verdict = buildVerdict({ item_type, due_date: '2026-08-14', due_time: '15:00' });
      expect(validateVerdict(verdict, buildWorld()).due_time).toBeUndefined();
    },
  );

  it('leaves a fully-abstaining verdict untouched — abstention is a legal answer, not a failure', () => {
    const verdict = buildVerdict();
    expect(validateVerdict(verdict, buildWorld())).toEqual(verdict);
  });

  it('keeps a coherent task verdict whole', () => {
    const verdict = buildVerdict({
      item_type: 'task',
      priority: 'medium',
      due_date: '2026-08-14',
      folder_id: 'folder-work',
    });
    expect(validateVerdict(verdict, buildWorld())).toEqual(verdict);
  });

  it('keeps a coherent code verdict whole', () => {
    const verdict = buildVerdict({
      item_type: 'code',
      intended_project_id: 'project-alf',
      intended_epic_id: 'epic-alf',
    });
    expect(validateVerdict(verdict, buildWorld())).toEqual(verdict);
  });

  it('keeps only item_type for a knowledge verdict, dropping a model-supplied priority and folder_id (and every other field)', () => {
    const verdict = buildVerdict({
      item_type: 'knowledge',
      priority: 'high',
      due_date: '2026-08-14',
      folder_id: 'folder-work',
      intended_project_id: 'project-alf',
      intended_epic_id: 'epic-alf',
    });
    expect(validateVerdict(verdict, buildWorld())).toEqual(
      buildVerdict({ item_type: 'knowledge' }),
    );
  });

  it('keeps only item_type for a research verdict, dropping every task- and code-shaped field a model supplied', () => {
    const verdict = buildVerdict({
      item_type: 'research',
      priority: 'high',
      due_date: '2026-08-14',
      folder_id: 'folder-work',
      intended_project_id: 'project-alf',
      intended_epic_id: 'epic-alf',
    });
    expect(validateVerdict(verdict, buildWorld())).toEqual(buildVerdict({ item_type: 'research' }));
  });
});

describe('mergeIntoItem', () => {
  type OverwriteCase = [field: keyof Verdict, item: SweepItem, verdict: Verdict];

  it.each<OverwriteCase>([
    [
      'priority',
      buildItem({ item_type: 'task', priority: 'high' }),
      buildVerdict({ item_type: 'task', priority: 'low' }),
    ],
    [
      'due_date',
      buildItem({ item_type: 'task', due_date: '2026-08-01' }),
      buildVerdict({ item_type: 'task', due_date: '2026-08-14' }),
    ],
    [
      'folder_id',
      buildItem({ item_type: 'task', folder_id: 'folder-home' }),
      buildVerdict({ item_type: 'task', folder_id: 'folder-work' }),
    ],
    [
      'intended_project_id',
      buildItem({ item_type: 'code', intended_project_id: 'project-oth' }),
      buildVerdict({ item_type: 'code', intended_project_id: 'project-alf' }),
    ],
    [
      'intended_epic_id',
      buildItem({ item_type: 'code', intended_epic_id: 'epic-oth' }),
      buildVerdict({ item_type: 'code', intended_epic_id: 'epic-alf' }),
    ],
  ])('never overwrites the existing %s with a different guess', (field, item, verdict) => {
    expect(mergeIntoItem(verdict, item, buildWorld())[field]).toBeUndefined();
  });

  it("treats item_type 'unclassified' as empty, writing the guessed type", () => {
    const item = buildItem({ item_type: 'unclassified' });
    const verdict = buildVerdict({ item_type: 'task', priority: 'medium' });
    const result = mergeIntoItem(verdict, item, buildWorld());
    expect(result.item_type).toBe('task');
    expect(result.priority).toBe('medium');
  });

  it("keeps an item's existing item_type 'code' and drops a task-shaped guess's priority, due_date and folder_id (would violate items_task_only_fields)", () => {
    const item = buildItem({ item_type: 'code' });
    const verdict = buildVerdict({
      item_type: 'task',
      priority: 'high',
      due_date: '2026-08-14',
      folder_id: 'folder-work',
    });
    const result = mergeIntoItem(verdict, item, buildWorld());
    expect(result.item_type).toBeUndefined();
    expect(result.priority).toBeUndefined();
    expect(result.due_date).toBeUndefined();
    expect(result.folder_id).toBeUndefined();
  });

  it('lets an ALF:-prefixed capture keep its project and gain the guessed epic', () => {
    const item = buildItem({ item_type: 'code', intended_project_id: 'project-alf' });
    // The verdict a real sweep produces: `validateVerdict` can never emit an epic without the
    // project that owns it, so a test feeding a bare epic would exercise an unreachable input.
    const verdict = validateVerdict(
      buildVerdict({
        item_type: 'code',
        intended_project_id: 'project-alf',
        intended_epic_id: 'epic-alf',
      }),
      buildWorld(),
    );
    const result = mergeIntoItem(verdict, item, buildWorld());
    expect(result.item_type).toBeUndefined();
    // Already held, so not rewritten — but the epic underneath it is still coherent.
    expect(result.intended_project_id).toBeUndefined();
    expect(result.intended_epic_id).toBe('epic-alf');
  });

  it('drops an epic belonging to a project the item is not going to end up with', () => {
    // The reachable failure: the human's `ALF:` prefix set project-alf, the model coherently
    // proposed project-oth and ITS epic. The merge keeps the human's project, which would strand
    // epic-oth under project-alf — and 0027's items_intended_epic_project is a DEFERRED
    // constraint trigger, so it raises at commit and takes the entire PATCH down with it.
    const item = buildItem({ item_type: 'code', intended_project_id: 'project-alf' });
    const verdict = validateVerdict(
      buildVerdict({
        item_type: 'code',
        intended_project_id: 'project-oth',
        intended_epic_id: 'epic-oth',
      }),
      buildWorld(),
    );
    // The verdict itself is perfectly coherent — that is what makes this reachable.
    expect(verdict.intended_epic_id).toBe('epic-oth');

    const result = mergeIntoItem(verdict, item, buildWorld());
    expect(result.intended_project_id).toBeUndefined();
    expect(result.intended_epic_id).toBeUndefined();
    // Nothing left to write, so no PATCH body at all rather than a doomed one.
    expect(JSON.stringify(result)).toBe('{}');
  });

  it('keeps a guessed epic when the item holds no project of its own', () => {
    const item = buildItem({ item_type: 'unclassified' });
    const verdict = validateVerdict(
      buildVerdict({
        item_type: 'code',
        intended_project_id: 'project-oth',
        intended_epic_id: 'epic-oth',
      }),
      buildWorld(),
    );
    const result = mergeIntoItem(verdict, item, buildWorld());
    expect(result.intended_project_id).toBe('project-oth');
    expect(result.intended_epic_id).toBe('epic-oth');
  });

  it("keeps a held knowledge row's schema pinned — the sweep never retypes it and never adds a field, task- or code-shaped alike", () => {
    const item = buildItem({ item_type: 'knowledge' });
    // Even a model that (wrongly) proposed every task- AND code-shaped field for it: the schema
    // pin makes this unreachable in production, but the merge must still be safe against it. All
    // five other fields have to be exercised together — a guard loosened from `finalType ===
    // 'code'` to `finalType !== 'task'` would still pass a test that only tried the task fields,
    // because it would also (wrongly) let a knowledge row through for project/epic.
    const verdict = buildVerdict({
      item_type: 'knowledge',
      priority: 'high',
      due_date: '2026-08-14',
      folder_id: 'folder-work',
      intended_project_id: 'project-alf',
      intended_epic_id: 'epic-alf',
    });
    const result = mergeIntoItem(verdict, item, buildWorld());
    // Already held, so not rewritten.
    expect(result.item_type).toBeUndefined();
    // The classifier's policy writes nothing else onto a knowledge row — the database itself
    // doesn't forbid a priority or a folder here, so this is `mergeIntoItem` holding the line.
    expect(JSON.stringify(result)).toBe('{}');
  });

  it('never retypes a held knowledge row given a task-shaped verdict, and writes none of its fields', () => {
    const item = buildItem({ item_type: 'knowledge' });
    // The row's own type wins regardless of what the verdict was judged as — the schema pin makes
    // a task-shaped verdict for a held knowledge row unreachable in production, but the merge must
    // still be safe against it.
    const verdict = buildVerdict({
      item_type: 'task',
      priority: 'high',
      due_date: '2026-08-14',
      folder_id: 'folder-work',
    });
    const result = mergeIntoItem(verdict, item, buildWorld());
    expect(result.item_type).toBeUndefined();
    expect(JSON.stringify(result)).toBe('{}');
  });

  it("keeps a held research row's schema pinned — the sweep never retypes it and never adds a field, task- or code-shaped alike", () => {
    const item = buildItem({ item_type: 'research' });
    // All five other fields together, for the same reason as the knowledge row above: a guard
    // loosened from `finalType === 'code'` to `finalType !== 'task'` would still pass a test that
    // only tried the task fields, while wrongly letting a research row through for project/epic.
    const verdict = buildVerdict({
      item_type: 'research',
      priority: 'high',
      due_date: '2026-08-14',
      folder_id: 'folder-work',
      intended_project_id: 'project-alf',
      intended_epic_id: 'epic-alf',
    });
    const result = mergeIntoItem(verdict, item, buildWorld());
    // Already held, so not rewritten — and nothing else is written either: a research row
    // leaves the Inbox by dispatch, not by filing, so a folder or priority on it means nothing.
    expect(result.item_type).toBeUndefined();
    expect(JSON.stringify(result)).toBe('{}');
  });

  it('never retypes a held research row given a task-shaped verdict, and writes none of its fields', () => {
    const item = buildItem({ item_type: 'research' });
    const verdict = buildVerdict({
      item_type: 'task',
      priority: 'high',
      due_date: '2026-08-14',
      folder_id: 'folder-work',
    });
    const result = mergeIntoItem(verdict, item, buildWorld());
    expect(result.item_type).toBeUndefined();
    expect(JSON.stringify(result)).toBe('{}');
  });

  it('writes only the type of a research verdict onto an unclassified row', () => {
    const verdict = validateVerdict(
      buildVerdict({
        item_type: 'research',
        priority: 'high',
        folder_id: 'folder-work',
        intended_project_id: 'project-alf',
      }),
      buildWorld(),
    );
    const result = mergeIntoItem(verdict, buildItem({ item_type: 'unclassified' }), buildWorld());
    expect(JSON.stringify(result)).toBe('{"item_type":"research"}');
  });

  it('writes only the type of an article verdict, whatever else the model supplied', () => {
    const verdict = validateVerdict(
      buildVerdict({
        item_type: 'article',
        priority: 'high',
        due_date: '2026-08-14',
        folder_id: 'folder-work',
        intended_project_id: 'project-alf',
        intended_epic_id: 'epic-alf',
      }),
      buildWorld(),
    );
    expect(verdict).toEqual(buildVerdict({ item_type: 'article' }));
    const result = mergeIntoItem(verdict, buildItem({ item_type: 'unclassified' }), buildWorld());
    expect(JSON.stringify(result)).toBe('{"item_type":"article"}');
  });

  it('never retypes a held article, and writes nothing onto it', () => {
    const verdict = buildVerdict({
      item_type: 'task',
      priority: 'high',
      due_date: '2026-08-14',
      folder_id: 'folder-work',
      intended_project_id: 'project-alf',
    });
    const result = mergeIntoItem(verdict, buildItem({ item_type: 'article' }), buildWorld());
    expect(JSON.stringify(result)).toBe('{}');
  });

  it('carries no field the item already had, so JSON.stringify produces only the keys that will actually be written', () => {
    const item = buildItem({ item_type: 'task', priority: 'high', folder_id: 'folder-work' });
    const verdict = buildVerdict({
      item_type: 'task',
      priority: 'low',
      due_date: '2026-08-14',
      folder_id: 'folder-home',
    });
    const result = mergeIntoItem(verdict, item, buildWorld());
    // Serialised, because that is exactly what becomes the PATCH body: an untouched field is
    // `undefined`, and `JSON.stringify` drops it, so it never reaches the wire at all.
    expect(JSON.stringify(result)).toBe('{"due_date":"2026-08-14"}');
  });

  describe('due_time', () => {
    const timed = buildVerdict({ item_type: 'task', due_date: '2026-10-04', due_time: '15:00' });

    it('writes the time together with a date it is writing in the same update', () => {
      const result = mergeIntoItem(timed, buildItem({ item_type: 'task' }), buildWorld());
      expect(JSON.stringify(result)).toBe('{"due_date":"2026-10-04","due_time":"15:00"}');
    });

    it('writes the time onto an item that already holds that same date, in its timestamptz form', () => {
      const item = buildItem({ item_type: 'task', due_date: '2026-10-04T00:00:00+00:00' });
      const result = mergeIntoItem(timed, item, buildWorld());
      expect(JSON.stringify(result)).toBe('{"due_time":"15:00"}');
    });

    it('writes the time onto an item holding that same date as a bare day', () => {
      const item = buildItem({ item_type: 'task', due_date: '2026-10-04' });
      expect(mergeIntoItem(timed, item, buildWorld()).due_time).toBe('15:00');
    });

    it('never pins a guessed time onto a different, human-chosen day', () => {
      const item = buildItem({ item_type: 'task', due_date: '2026-10-09T00:00:00+00:00' });
      const result = mergeIntoItem(timed, item, buildWorld());
      expect(result.due_time).toBeUndefined();
      expect(JSON.stringify(result)).toBe('{}');
    });

    it('never overwrites a time the item already holds', () => {
      const item = buildItem({
        item_type: 'task',
        due_date: '2026-10-04T00:00:00+00:00',
        due_time: '09:00',
      });
      expect(mergeIntoItem(timed, item, buildWorld()).due_time).toBeUndefined();
    });

    it('never writes a time the verdict holds without a date of its own', () => {
      const undated = buildVerdict({ item_type: 'task', due_time: '15:00' });
      const dated = buildItem({ item_type: 'task', due_date: '2026-10-04T00:00:00+00:00' });
      expect(mergeIntoItem(undated, buildItem({ item_type: 'task' }), buildWorld()).due_time).toBe(
        undefined,
      );
      expect(mergeIntoItem(undated, dated, buildWorld()).due_time).toBeUndefined();
    });

    it('writes no time onto a row that will not be a task', () => {
      const item = buildItem({ item_type: 'code' });
      expect(JSON.stringify(mergeIntoItem(timed, item, buildWorld()))).toBe('{}');
    });
  });
});
