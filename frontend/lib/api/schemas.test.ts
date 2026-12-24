import {
  CLOUD_ENVIRONMENT_MAX,
  convertCodeEpicSchema,
  createCodeSchema,
  createFolderSchema,
  createItemSchema,
  createProjectSchema,
  createWeeklyPlanItemsSchema,
  listItemsQuerySchema,
  moveCodeInProjectSchema,
  moveCodeSchema,
  recurrenceSchema,
  reorderCodeSchema,
  updateCodeSchema,
  updateEpicSchema,
  updateFolderSchema,
  updateItemSchema,
  updateProjectSchema,
} from './schemas';

describe('createItemSchema', () => {
  it('accepts a minimal body with title', () => {
    const result = createItemSchema.safeParse({ title: 'Buy milk' });
    expect(result.success).toBe(true);
  });

  it('accepts raw Siri body with text field only', () => {
    const result = createItemSchema.safeParse({ text: 'Add to shopping list' });
    expect(result.success).toBe(true);
  });

  it('rejects body with neither title nor text', () => {
    const result = createItemSchema.safeParse({ notes: 'just notes' });
    expect(result.success).toBe(false);
  });

  it('provides error path ["title"] when neither title nor text provided', () => {
    const result = createItemSchema.safeParse({ notes: 'just notes' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues[0];
      expect(issue).toBeDefined();
      expect(issue?.path).toStrictEqual(['title']);
      expect(issue?.message).toBe('Either "title" or "text" is required');
    }
  });

  it('accepts all optional fields', () => {
    const result = createItemSchema.safeParse({
      title: 'A task',
      notes: 'some notes',
      source_url: 'https://example.com',
      raw_capture: 'raw',
      item_type: 'task',
      due_date: '2026-12-31T00:00:00Z',
      folder_id: undefined,
      parent_id: undefined,
    });
    expect(result.success).toBe(true);
  });

  it('rejects invalid item_type', () => {
    const result = createItemSchema.safeParse({ title: 'x', item_type: 'invalid' });
    expect(result.success).toBe(false);
  });

  it('accepts item_type "unclassified"', () => {
    expect(createItemSchema.safeParse({ title: 'x', item_type: 'unclassified' }).success).toBe(
      true,
    );
  });

  it('accepts item_type "code"', () => {
    expect(createItemSchema.safeParse({ title: 'x', item_type: 'code' }).success).toBe(true);
  });

  it('accepts item_type "knowledge"', () => {
    expect(createItemSchema.safeParse({ title: 'x', item_type: 'knowledge' }).success).toBe(true);
  });

  it('rejects empty string as item_type', () => {
    expect(createItemSchema.safeParse({ title: 'x', item_type: '' }).success).toBe(false);
  });

  it('accepts a uuid intended_project_id (ALF-62)', () => {
    const result = createItemSchema.safeParse({
      title: 'Add dark mode',
      item_type: 'code',
      intended_project_id: 'e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8',
    });
    expect(result.success).toBe(true);
  });

  it('accepts null intended_project_id (ALF-62)', () => {
    expect(createItemSchema.safeParse({ title: 'x', intended_project_id: null }).success).toBe(
      true,
    );
  });

  it('rejects a non-uuid intended_project_id (ALF-62)', () => {
    expect(
      createItemSchema.safeParse({ title: 'x', intended_project_id: 'not-a-uuid' }).success,
    ).toBe(false);
  });
});

describe('updateItemSchema', () => {
  it('accepts an empty object (all optional)', () => {
    const result = updateItemSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it('accepts status "active"', () => {
    expect(updateItemSchema.safeParse({ status: 'active' }).success).toBe(true);
  });

  it('accepts status "completed"', () => {
    expect(updateItemSchema.safeParse({ status: 'completed' }).success).toBe(true);
  });

  it('rejects invalid status', () => {
    const result = updateItemSchema.safeParse({ status: 'archived' });
    expect(result.success).toBe(false);
  });

  it('rejects empty string status', () => {
    expect(updateItemSchema.safeParse({ status: '' }).success).toBe(false);
  });

  it('accepts a date-only due_date from <input type="date">', () => {
    // Regression: the UI date picker yields "YYYY-MM-DD"; a datetime-only schema
    // would 400, silently breaking the whole due-date feature.
    expect(updateItemSchema.safeParse({ due_date: '2026-12-31' }).success).toBe(true);
  });

  it('accepts a full ISO datetime due_date with UTC offset', () => {
    expect(updateItemSchema.safeParse({ due_date: '2026-12-31T00:00:00Z' }).success).toBe(true);
  });

  it('accepts a full ISO datetime due_date with a non-UTC offset', () => {
    // Ensures offset: true is required (not offset: false which would reject +05:30).
    expect(updateItemSchema.safeParse({ due_date: '2026-12-31T00:00:00+05:30' }).success).toBe(
      true,
    );
  });

  it('accepts null to clear nullable fields (due_date, notes, folder_id)', () => {
    expect(
      updateItemSchema.safeParse({ due_date: null, notes: null, folder_id: null }).success,
    ).toBe(true);
  });

  it('rejects a non-date due_date string', () => {
    expect(updateItemSchema.safeParse({ due_date: 'not-a-date' }).success).toBe(false);
  });

  it('accepts a valid recurrence rule and accepts null to clear it', () => {
    expect(
      updateItemSchema.safeParse({
        recurrence: { freq: 'daily', interval: 1, end: { type: 'never' } },
      }).success,
    ).toBe(true);
    expect(updateItemSchema.safeParse({ recurrence: null }).success).toBe(true);
  });

  it('rejects an invalid recurrence rule', () => {
    expect(
      updateItemSchema.safeParse({ recurrence: { freq: 'fortnightly', interval: 1 } }).success,
    ).toBe(false);
  });

  it('accepts each valid priority level and null to clear it', () => {
    expect(updateItemSchema.safeParse({ priority: 'high' }).success).toBe(true);
    expect(updateItemSchema.safeParse({ priority: 'medium' }).success).toBe(true);
    expect(updateItemSchema.safeParse({ priority: 'low' }).success).toBe(true);
    expect(updateItemSchema.safeParse({ priority: null }).success).toBe(true);
  });

  it('rejects an unknown priority level', () => {
    expect(updateItemSchema.safeParse({ priority: 'urgent' }).success).toBe(false);
  });

  it('accepts both pre-factory hints as UUIDs and null to clear them', () => {
    // Both hints became PATCHable in ALF-170 — before that the project hint was insert-only.
    const id = '00000000-0000-4000-8000-000000000042';
    expect(updateItemSchema.safeParse({ intended_project_id: id }).success).toBe(true);
    expect(updateItemSchema.safeParse({ intended_epic_id: id }).success).toBe(true);
    expect(
      updateItemSchema.safeParse({ intended_project_id: null, intended_epic_id: null }).success,
    ).toBe(true);
  });

  it('rejects a non-UUID value for either hint', () => {
    expect(updateItemSchema.safeParse({ intended_project_id: 'ALF' }).success).toBe(false);
    expect(updateItemSchema.safeParse({ intended_epic_id: 'ALF-104' }).success).toBe(false);
  });
});

describe('recurrenceSchema', () => {
  it('accepts each frequency with a valid end', () => {
    expect(
      recurrenceSchema.safeParse({ freq: 'daily', interval: 1, end: { type: 'never' } }).success,
    ).toBe(true);
    expect(
      recurrenceSchema.safeParse({
        freq: 'weekly',
        interval: 2,
        byweekday: [1, 3, 5],
        end: { type: 'never' },
      }).success,
    ).toBe(true);
    expect(
      recurrenceSchema.safeParse({
        freq: 'monthly',
        interval: 1,
        monthly: { kind: 'positional', setpos: -1, weekday: 5 },
        end: { type: 'never' },
      }).success,
    ).toBe(true);
    expect(
      recurrenceSchema.safeParse({ freq: 'yearly', interval: 1, end: { type: 'never' } }).success,
    ).toBe(true);
  });

  it('accepts the on_date and after end conditions', () => {
    expect(
      recurrenceSchema.safeParse({
        freq: 'daily',
        interval: 1,
        end: { type: 'on_date', until: '2026-08-01' },
      }).success,
    ).toBe(true);
    expect(
      recurrenceSchema.safeParse({ freq: 'daily', interval: 1, end: { type: 'after', count: 5 } })
        .success,
    ).toBe(true);
  });

  it('rejects an interval below 1', () => {
    expect(
      recurrenceSchema.safeParse({ freq: 'daily', interval: 0, end: { type: 'never' } }).success,
    ).toBe(false);
  });

  it('rejects an after count below 1', () => {
    expect(
      recurrenceSchema.safeParse({ freq: 'daily', interval: 1, end: { type: 'after', count: 0 } })
        .success,
    ).toBe(false);
  });

  it('rejects an empty byweekday array', () => {
    expect(
      recurrenceSchema.safeParse({
        freq: 'weekly',
        interval: 1,
        byweekday: [],
        end: { type: 'never' },
      }).success,
    ).toBe(false);
  });

  it('rejects byweekday on a non-weekly rule', () => {
    expect(
      recurrenceSchema.safeParse({
        freq: 'daily',
        interval: 1,
        byweekday: [1],
        end: { type: 'never' },
      }).success,
    ).toBe(false);
  });

  it('rejects a weekly rule with no byweekday', () => {
    expect(
      recurrenceSchema.safeParse({ freq: 'weekly', interval: 1, end: { type: 'never' } }).success,
    ).toBe(false);
  });

  it('rejects monthly metadata on a non-monthly rule', () => {
    expect(
      recurrenceSchema.safeParse({
        freq: 'daily',
        interval: 1,
        monthly: { kind: 'day_of_month' },
        end: { type: 'never' },
      }).success,
    ).toBe(false);
  });

  it('rejects a monthly rule with no mode', () => {
    expect(
      recurrenceSchema.safeParse({ freq: 'monthly', interval: 1, end: { type: 'never' } }).success,
    ).toBe(false);
  });

  it('rejects an out-of-range weekday', () => {
    expect(
      recurrenceSchema.safeParse({
        freq: 'weekly',
        interval: 1,
        byweekday: [7],
        end: { type: 'never' },
      }).success,
    ).toBe(false);
  });
});

describe('createFolderSchema', () => {
  it('requires name', () => {
    expect(createFolderSchema.safeParse({}).success).toBe(false);
  });

  it('rejects empty string name', () => {
    expect(createFolderSchema.safeParse({ name: '' }).success).toBe(false);
  });

  it('accepts valid name', () => {
    expect(createFolderSchema.safeParse({ name: 'Work' }).success).toBe(true);
  });
});

describe('updateFolderSchema', () => {
  it('rejects an empty body — a PATCH must change something', () => {
    expect(updateFolderSchema.safeParse({}).success).toBe(false);
  });

  it('accepts a name-only body', () => {
    expect(updateFolderSchema.safeParse({ name: 'Work' }).success).toBe(true);
  });

  it('accepts a description-only body', () => {
    expect(updateFolderSchema.safeParse({ description: 'Anything about my health.' }).success).toBe(
      true,
    );
  });

  it('accepts a null description — clearing the column', () => {
    expect(updateFolderSchema.safeParse({ description: null }).success).toBe(true);
  });

  it('accepts a description of exactly 500 characters', () => {
    expect(updateFolderSchema.safeParse({ description: 'x'.repeat(500) }).success).toBe(true);
  });

  it('rejects a description over 500 characters (a 400, not a Postgres CHECK 500)', () => {
    expect(updateFolderSchema.safeParse({ description: 'x'.repeat(501) }).success).toBe(false);
  });
});

describe('updateProjectSchema', () => {
  it.each([
    ['RealPlay', 'RealPlay'],
    ['  env_01AbC  ', 'env_01AbC'],
    ['', null],
    [' '.repeat(3), null],
    [null, null],
  ])('normalises the cloud environment %p to %p', (input, expected) => {
    const result = updateProjectSchema.safeParse({ cloud_environment: input });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toStrictEqual({ cloud_environment: expected });
  });

  it.each([3, true, 'x'.repeat(CLOUD_ENVIRONMENT_MAX + 1), 'Real\nPlay', 'Real\tPlay'])(
    'rejects the cloud environment %p',
    (environment) => {
      expect(updateProjectSchema.safeParse({ cloud_environment: environment }).success).toBe(false);
    },
  );

  it('rejects an empty body — a PATCH must change something', () => {
    expect(updateProjectSchema.safeParse({}).success).toBe(false);
  });

  it('accepts a description', () => {
    expect(updateProjectSchema.safeParse({ description: 'My task system.' }).success).toBe(true);
  });

  it('accepts a null description — clearing the column', () => {
    expect(updateProjectSchema.safeParse({ description: null }).success).toBe(true);
  });

  it('rejects a description over 500 characters', () => {
    expect(updateProjectSchema.safeParse({ description: 'x'.repeat(501) }).success).toBe(false);
  });

  it('strips a name / key / github_url a caller tries to smuggle in', () => {
    const result = updateProjectSchema.safeParse({
      description: 'Described',
      name: 'Renamed',
      key: 'XXX',
      github_url: 'https://github.com/someone/else',
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toStrictEqual({ description: 'Described' });
  });

  it.each(['blue', 'amber', 'green', 'red', 'teal'])('accepts the palette colour %s', (color) => {
    expect(updateProjectSchema.safeParse({ color }).success).toBe(true);
  });

  it('accepts a null colour — back to Automatic', () => {
    expect(updateProjectSchema.safeParse({ color: null }).success).toBe(true);
  });

  it.each(['violet', '#ff0000', 'Blue', '', 3])('rejects the off-palette colour %p', (color) => {
    expect(updateProjectSchema.safeParse({ color }).success).toBe(false);
  });

  it.each([true, false])('accepts exclude_from_pr_ratio: %p', (excluded) => {
    const result = updateProjectSchema.safeParse({ exclude_from_pr_ratio: excluded });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toStrictEqual({ exclude_from_pr_ratio: excluded });
  });

  it.each(['true', 1, null])('rejects the non-boolean exclude_from_pr_ratio %p', (excluded) => {
    expect(updateProjectSchema.safeParse({ exclude_from_pr_ratio: excluded }).success).toBe(false);
  });
});

describe('listItemsQuerySchema', () => {
  it('parses inbox=true as boolean true', () => {
    const result = listItemsQuerySchema.safeParse({ inbox: 'true' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.inbox).toBe(true);
  });

  it('parses inbox=false as boolean false', () => {
    const result = listItemsQuerySchema.safeParse({ inbox: 'false' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.inbox).toBe(false);
  });

  it('rejects inbox with an invalid value', () => {
    const result = listItemsQuerySchema.safeParse({ inbox: 'yes' });
    expect(result.success).toBe(false);
  });

  it('defaults with no params', () => {
    const result = listItemsQuerySchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it('accepts status "active"', () => {
    expect(listItemsQuerySchema.safeParse({ status: 'active' }).success).toBe(true);
  });

  it('accepts status "completed"', () => {
    expect(listItemsQuerySchema.safeParse({ status: 'completed' }).success).toBe(true);
  });

  it('accepts status "all"', () => {
    expect(listItemsQuerySchema.safeParse({ status: 'all' }).success).toBe(true);
  });

  it('rejects invalid status', () => {
    const result = listItemsQuerySchema.safeParse({ status: 'archived' });
    expect(result.success).toBe(false);
  });

  it('rejects empty string status', () => {
    expect(listItemsQuerySchema.safeParse({ status: '' }).success).toBe(false);
  });
});

describe('createProjectSchema', () => {
  const base = { name: 'Alfred', github_url: 'https://github.com/o/r' };

  it('takes an optional cloud environment, trimmed, with blank meaning none', () => {
    const named = createProjectSchema.safeParse({
      ...base,
      key: 'ALF',
      cloud_environment: ' alfred ',
    });
    expect(named.success && named.data.cloud_environment).toBe('alfred');
    const blank = createProjectSchema.safeParse({ ...base, key: 'ALF', cloud_environment: ' ' });
    expect(blank.success && blank.data.cloud_environment).toBeNull();
    const absent = createProjectSchema.safeParse({ ...base, key: 'ALF' });
    expect(absent.success && absent.data.cloud_environment).toBeUndefined();
  });

  it('accepts a 3-char key: uppercase letter then two upper-alnum', () => {
    expect(createProjectSchema.safeParse({ ...base, key: 'AL1' }).success).toBe(true);
  });

  it('rejects a key not anchored at the start (must begin with the uppercase letter)', () => {
    // Without the ^ anchor, "1ABC" would match "ABC" mid-string and wrongly pass.
    expect(createProjectSchema.safeParse({ ...base, key: '1ABC' }).success).toBe(false);
  });

  it('rejects a key longer than 3 chars (must be anchored at the end)', () => {
    // Without the $ anchor, "ABCD" would match the "ABC" prefix and wrongly pass.
    expect(createProjectSchema.safeParse({ ...base, key: 'ABCD' }).success).toBe(false);
  });

  it('surfaces the explicit key-format message on a bad key', () => {
    const result = createProjectSchema.safeParse({ ...base, key: 'ab' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.message.includes('exactly 3 characters'))).toBe(
        true,
      );
    }
  });
});

describe('updateEpicSchema', () => {
  it('accepts archived_at as an ISO datetime with a non-UTC offset (offset must be allowed)', () => {
    // offset:true is required — offset:false (or {}) would reject the +05:30 timestamp.
    expect(updateEpicSchema.safeParse({ archived_at: '2026-06-20T00:00:00+05:30' }).success).toBe(
      true,
    );
  });

  it('rejects an empty patch body (the refine requires at least one field)', () => {
    const result = updateEpicSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.message.includes('At least one of'))).toBe(true);
    }
  });
});

describe('updateCodeSchema factory_state enum', () => {
  it.each([
    'needs_refinement',
    'in_refinement',
    'ready_for_dev',
    'in_development',
    'in_agent_review',
    'ready_for_review',
    'done',
    'blocked',
    'abandoned',
  ])('accepts the factory state %s', (state) => {
    expect(updateCodeSchema.safeParse({ factory_state: state }).success).toBe(true);
  });

  it('rejects an empty-string factory state', () => {
    expect(updateCodeSchema.safeParse({ factory_state: '' }).success).toBe(false);
  });
});

describe('updateCodeSchema optional fields + epic move', () => {
  const epicId = '123e4567-e89b-42d3-a456-426614174000';

  it('accepts a factory_state-only body', () => {
    expect(updateCodeSchema.safeParse({ factory_state: 'in_refinement' }).success).toBe(true);
  });

  it('accepts an epic_id-only body (factory_state is now optional)', () => {
    expect(updateCodeSchema.safeParse({ epic_id: epicId }).success).toBe(true);
  });

  it('accepts both factory_state and epic_id together', () => {
    expect(updateCodeSchema.safeParse({ factory_state: 'done', epic_id: epicId }).success).toBe(
      true,
    );
  });

  it('rejects a non-uuid epic_id', () => {
    expect(updateCodeSchema.safeParse({ epic_id: 'not-a-uuid' }).success).toBe(false);
  });

  it('rejects an empty patch body (the refine requires factory_state, epic_id, or the mark)', () => {
    expect(updateCodeSchema.safeParse({}).success).toBe(false);
  });

  it('rejects a blocked_reason-only body (a companion never travels alone)', () => {
    expect(updateCodeSchema.safeParse({ blocked_reason: 'why' }).success).toBe(false);
  });

  it('accepts a requires_refinement-only body — the mark IS something to update', () => {
    expect(updateCodeSchema.safeParse({ requires_refinement: false }).success).toBe(true);
  });

  it('accepts requires_refinement alongside a factory_state', () => {
    expect(
      updateCodeSchema.safeParse({ factory_state: 'ready_for_dev', requires_refinement: false })
        .success,
    ).toBe(true);
  });

  it('rejects a non-boolean requires_refinement', () => {
    expect(updateCodeSchema.safeParse({ requires_refinement: 'false' }).success).toBe(false);
  });

  it('names all three updatable fields in the empty-body message', () => {
    const result = updateCodeSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe(
        'At least one of "factory_state", "epic_id", or "requires_refinement" is required',
      );
    }
  });
});

describe('createCodeSchema (the gate / new-story union) and the refinement mark', () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174000';
  const epicId = '223e4567-e89b-42d3-a456-426614174000';
  const itemId = '323e4567-e89b-42d3-a456-426614174000';
  const NEW_STORY = { title: 'Wire the webhook', project_id: projectId, epic_id: epicId };

  it('accepts the flag on a new-story body', () => {
    const result = createCodeSchema.safeParse({ ...NEW_STORY, requires_refinement: false });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toHaveProperty('requires_refinement', false);
    }
  });

  it('accepts a new-story body without the flag (the RPC default applies)', () => {
    const result = createCodeSchema.safeParse(NEW_STORY);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).not.toHaveProperty('requires_refinement');
    }
  });

  it('rejects a non-boolean flag on a new-story body', () => {
    expect(createCodeSchema.safeParse({ ...NEW_STORY, requires_refinement: 'nope' }).success).toBe(
      false,
    );
  });

  it('keeps the flag on a GATE body — a Bug:/Spike: task skips refinement too (ALF-215)', () => {
    const result = createCodeSchema.safeParse({
      item_id: itemId,
      project_id: projectId,
      epic_id: epicId,
      requires_refinement: false,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toHaveProperty('requires_refinement', false);
    }
  });

  it('accepts a GATE body without the flag (the RPC default applies)', () => {
    const result = createCodeSchema.safeParse({
      item_id: itemId,
      project_id: projectId,
      epic_id: epicId,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).not.toHaveProperty('requires_refinement');
    }
  });

  it('rejects a non-boolean flag on a GATE body', () => {
    expect(
      createCodeSchema.safeParse({
        item_id: itemId,
        project_id: projectId,
        epic_id: epicId,
        requires_refinement: 'nope',
      }).success,
    ).toBe(false);
  });
});

describe('reorderCodeSchema (the Backlog swap)', () => {
  it('accepts two distinct refs', () => {
    expect(reorderCodeSchema.safeParse({ a: 'ALF-1', b: 'ALF-2' }).success).toBe(true);
  });

  it('rejects swapping a story with itself', () => {
    expect(reorderCodeSchema.safeParse({ a: 'ALF-1', b: 'ALF-1' }).success).toBe(false);
  });

  it('rejects an empty ref', () => {
    expect(reorderCodeSchema.safeParse({ a: '', b: 'ALF-2' }).success).toBe(false);
  });

  it('rejects a missing ref', () => {
    expect(reorderCodeSchema.safeParse({ a: 'ALF-1' }).success).toBe(false);
  });
});

describe('moveCodeSchema (the Backlog jump to top/bottom)', () => {
  it('accepts a ref with to_top true or false', () => {
    expect(moveCodeSchema.safeParse({ ref: 'ALF-1', to_top: true }).success).toBe(true);
    expect(moveCodeSchema.safeParse({ ref: 'ALF-1', to_top: false }).success).toBe(true);
  });

  it('rejects an empty ref', () => {
    expect(moveCodeSchema.safeParse({ ref: '', to_top: true }).success).toBe(false);
  });

  it('rejects a missing to_top', () => {
    expect(moveCodeSchema.safeParse({ ref: 'ALF-1' }).success).toBe(false);
  });

  it('rejects a non-boolean to_top', () => {
    expect(moveCodeSchema.safeParse({ ref: 'ALF-1', to_top: 'top' }).success).toBe(false);
  });
});

describe('convertCodeEpicSchema (the epic conversion)', () => {
  const ITEM = '11111111-1111-4111-8111-111111111111';
  const PROJECT = '22222222-2222-4222-8222-222222222222';

  it('accepts an item id and a project id', () => {
    expect(convertCodeEpicSchema.safeParse({ item_id: ITEM, project_id: PROJECT }).success).toBe(
      true,
    );
  });

  it('rejects a missing project_id', () => {
    expect(convertCodeEpicSchema.safeParse({ item_id: ITEM }).success).toBe(false);
  });

  it('rejects a missing item_id', () => {
    expect(convertCodeEpicSchema.safeParse({ project_id: PROJECT }).success).toBe(false);
  });

  it('rejects a non-uuid id', () => {
    expect(convertCodeEpicSchema.safeParse({ item_id: 'ALF-1', project_id: PROJECT }).success).toBe(
      false,
    );
  });
});

describe('moveCodeInProjectSchema (the Backlog jump to top/bottom of project)', () => {
  it('accepts a ref with to_top true or false', () => {
    expect(moveCodeInProjectSchema.safeParse({ ref: 'ALF-1', to_top: true }).success).toBe(true);
    expect(moveCodeInProjectSchema.safeParse({ ref: 'ALF-1', to_top: false }).success).toBe(true);
  });

  it('rejects an empty ref', () => {
    expect(moveCodeInProjectSchema.safeParse({ ref: '', to_top: true }).success).toBe(false);
  });

  it('rejects a missing to_top', () => {
    expect(moveCodeInProjectSchema.safeParse({ ref: 'ALF-1' }).success).toBe(false);
  });

  it('rejects a non-boolean to_top', () => {
    expect(moveCodeInProjectSchema.safeParse({ ref: 'ALF-1', to_top: 'top' }).success).toBe(false);
  });
});

/** Parse a batch of the given roots — the shape every case below varies one field of. */
function batch(...items: unknown[]) {
  return createWeeklyPlanItemsSchema.safeParse({ items });
}

describe('createWeeklyPlanItemsSchema — the per-type matrix', () => {
  it('defaults a root with no item_type to unclassified', () => {
    const result = batch({ title: "Decide what Q4's third rock is" });
    expect(result.success).toBe(true);
    expect(result.data?.items[0]?.item_type).toBe('unclassified');
  });

  it('accepts a task root carrying a due date, a priority and children', () => {
    const result = batch({
      item_type: 'task',
      title: 'Ship the motivic harness spike',
      notes: 'Timebox to Tuesday morning',
      due_date: '2026-09-08',
      priority: 'high',
      children: [
        { title: "Re-read last week's findings doc" },
        { title: 'Write the harness skeleton', due_date: '2026-09-08T09:00:00Z' },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('accepts a code root with children but rejects a due date or a priority on it', () => {
    expect(
      batch({ item_type: 'code', title: 'Per-voice mute', children: [{ title: 'Mute state' }] })
        .success,
    ).toBe(true);
    expect(batch({ item_type: 'code', title: 'x', due_date: '2026-09-08' }).success).toBe(false);
    expect(batch({ item_type: 'code', title: 'x', priority: 'high' }).success).toBe(false);
  });

  it('rejects a due date or a priority on an unclassified root', () => {
    expect(batch({ title: 'x', due_date: '2026-09-08' }).success).toBe(false);
    expect(batch({ title: 'x', priority: 'low' }).success).toBe(false);
  });

  it('rejects children on an unclassified root — the DB CHECK forbids the shape', () => {
    expect(batch({ title: 'x', children: [{ title: 'y' }] }).success).toBe(false);
  });

  it('rejects a child stating its own item_type — a child inherits its root family', () => {
    const result = batch({
      item_type: 'task',
      title: 'x',
      children: [{ title: 'y', item_type: 'task' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects a grandchild — children are one level deep', () => {
    const result = batch({
      item_type: 'task',
      title: 'x',
      children: [{ title: 'y', children: [{ title: 'z' }] }],
    });
    expect(result.success).toBe(false);
  });

  it("rejects a due date on a code root's child, which inherits the code family", () => {
    const result = batch({
      item_type: 'code',
      title: 'x',
      children: [{ title: 'y', due_date: '2026-09-08' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects an unknown key rather than dropping it, so a typo is loud', () => {
    expect(batch({ title: 'x', folder_id: '6f1a2b3c-4d5e-6f70-8192-a3b4c5d6e7f8' }).success).toBe(
      false,
    );
    expect(batch({ item_type: 'task', title: 'x', status: 'completed' }).success).toBe(false);
    expect(batch({ item_type: 'code', title: 'x', intended_project_id: null }).success).toBe(false);
  });

  it('rejects a blank or whitespace-only title', () => {
    expect(batch({ title: '' }).success).toBe(false);
    expect(batch({ title: ' '.repeat(3) }).success).toBe(false);
    expect(batch({ item_type: 'task', title: 'x', children: [{ title: '' }] }).success).toBe(false);
  });

  it('rejects an empty batch — there is nothing to create', () => {
    expect(createWeeklyPlanItemsSchema.safeParse({ items: [] }).success).toBe(false);
  });

  it('requires the items key', () => {
    expect(createWeeklyPlanItemsSchema.safeParse({}).success).toBe(false);
  });

  it('counts the 100-node cap over roots AND children together', () => {
    const hundredRoots = Array.from({ length: 100 }, (_, index) => ({
      title: `root ${String(index)}`,
    }));
    expect(createWeeklyPlanItemsSchema.safeParse({ items: hundredRoots }).success).toBe(true);
    expect(
      createWeeklyPlanItemsSchema.safeParse({ items: [...hundredRoots, { title: 'one too many' }] })
        .success,
    ).toBe(false);

    // One root carrying 100 children is 101 nodes, and fails for the same reason.
    const bigFamily = {
      item_type: 'task',
      title: 'root',
      children: Array.from({ length: 100 }, (_, index) => ({ title: `child ${String(index)}` })),
    };
    expect(createWeeklyPlanItemsSchema.safeParse({ items: [bigFamily] }).success).toBe(false);
  });
});

describe('due_time', () => {
  it('accepts a 24-hour HH:MM time beside a date on create and update', () => {
    expect(
      createItemSchema.safeParse({ title: 'x', due_date: '2026-10-04', due_time: '15:00' }).success,
    ).toBe(true);
    expect(updateItemSchema.safeParse({ due_date: '2026-10-04', due_time: '09:30' }).success).toBe(
      true,
    );
    expect(updateItemSchema.safeParse({ due_time: '00:00' }).success).toBe(true);
    expect(updateItemSchema.safeParse({ due_time: '23:59' }).success).toBe(true);
  });

  it('accepts null to clear the time', () => {
    expect(updateItemSchema.safeParse({ due_time: null }).success).toBe(true);
    expect(updateItemSchema.safeParse({ due_date: null, due_time: null }).success).toBe(true);
  });

  it.each(['3pm', '25:00', '15:00:00', '9:30', '12:60', ''])(
    'rejects the malformed time %j',
    (time) => {
      expect(updateItemSchema.safeParse({ due_time: time }).success).toBe(false);
      expect(
        createItemSchema.safeParse({ title: 'x', due_date: '2026-10-04', due_time: time }).success,
      ).toBe(false);
    },
  );

  it('rejects a create whose time has no date in the same body', () => {
    expect(createItemSchema.safeParse({ title: 'x', due_time: '15:00' }).success).toBe(false);
    expect(
      createItemSchema.safeParse({ title: 'x', due_date: null, due_time: '15:00' }).success,
    ).toBe(false);
    // A null time needs no date.
    expect(createItemSchema.safeParse({ title: 'x', due_time: null }).success).toBe(true);
  });

  it('rejects an update that sets a time while clearing the date', () => {
    expect(updateItemSchema.safeParse({ due_date: null, due_time: '15:00' }).success).toBe(false);
  });
});
