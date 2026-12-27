import { type PrEvent, planTransition } from './transitions';

const event = (overrides: Partial<PrEvent>): PrEvent => ({
  phase: 'refinement',
  action: 'opened',
  merged: false,
  draft: false,
  prUrl: 'https://github.com/ac3charland/alfred/pull/1',
  specPath: undefined,
  ...overrides,
});

describe('planTransition', () => {
  describe('refinement phase', () => {
    it('opened → no state change, records refinement_pr_url', () => {
      const plan = planTransition(event({ action: 'opened', prUrl: 'https://x/pr/7' }));
      expect(plan).toEqual({
        target: 'story',
        updates: { refinement_pr_url: 'https://x/pr/7' },
        snapshotSpec: false,
      });
    });

    it('closed & merged → ready_for_dev, records spec_path, snapshots', () => {
      const plan = planTransition(
        event({ action: 'closed', merged: true, specPath: 'docs/specs/ALF-42.md' }),
      );
      expect(plan).toEqual({
        target: 'story',
        updates: { factory_state: 'ready_for_dev', spec_path: 'docs/specs/ALF-42.md' },
        snapshotSpec: true,
      });
    });

    it('closed & merged without a spec_path still advances and snapshots', () => {
      const plan = planTransition(event({ action: 'closed', merged: true, specPath: undefined }));
      // toStrictEqual (not toEqual) so a `spec_path: undefined` key — what the `if(specPath !==
      // undefined)` guard would wrongly add if it always ran — is caught as a difference.
      expect(plan).toStrictEqual({
        target: 'story',
        updates: { factory_state: 'ready_for_dev' },
        snapshotSpec: true,
      });
    });

    it('closed & unmerged → reverts to needs_refinement', () => {
      const plan = planTransition(event({ action: 'closed', merged: false }));
      expect(plan).toEqual({
        target: 'story',
        updates: { factory_state: 'needs_refinement' },
        snapshotSpec: false,
      });
    });
  });

  describe('epic-refinement phase', () => {
    it('opened → records refinement_pr_url on the EPIC, no state, no snapshot', () => {
      const plan = planTransition(
        event({ phase: 'epic-refinement', action: 'opened', prUrl: 'https://x/pr/12' }),
      );
      // toStrictEqual so a stray `factory_state` key is caught — epics have no lifecycle.
      expect(plan).toStrictEqual({
        target: 'epic',
        updates: { refinement_pr_url: 'https://x/pr/12' },
        snapshotSpec: false,
      });
    });

    it('closed & merged → records spec_path on the EPIC and snapshots it', () => {
      const plan = planTransition(
        event({
          phase: 'epic-refinement',
          action: 'closed',
          merged: true,
          specPath: 'docs/specs/epics/ALF-12.html',
        }),
      );
      expect(plan).toStrictEqual({
        target: 'epic',
        updates: { spec_path: 'docs/specs/epics/ALF-12.html' },
        snapshotSpec: true,
      });
    });

    it('closed & merged without a spec-path still snapshots nothing extra', () => {
      const plan = planTransition(
        event({ phase: 'epic-refinement', action: 'closed', merged: true, specPath: undefined }),
      );
      expect(plan).toStrictEqual({ target: 'epic', updates: {}, snapshotSpec: true });
    });

    it('closed & UNMERGED is a no-op — an epic has no state to revert', () => {
      expect(
        planTransition(event({ phase: 'epic-refinement', action: 'closed', merged: false })),
      ).toBeUndefined();
    });

    it('never sets factory_state on any epic plan', () => {
      const plans = [
        planTransition(event({ phase: 'epic-refinement', action: 'opened' })),
        planTransition(event({ phase: 'epic-refinement', action: 'closed', merged: true })),
      ];
      for (const plan of plans) {
        expect(plan?.updates.factory_state).toBeUndefined();
      }
    });
  });

  describe('epic-implementation phase', () => {
    // The epic one-shot: one session builds the whole epic spec and opens one PR. An epic has no
    // lifecycle state and no implementation-PR column, so there is nothing to record at either
    // end — the phase exists so the routing stays explicit rather than PATCHing an epic ref
    // against the story table and reporting success on a row that never matched.
    it.each(['opened', 'closed'])('is a no-op on %s', (action) => {
      expect(planTransition(event({ phase: 'epic-implementation', action }))).toBeUndefined();
    });

    it('is a no-op on a merged PR too — nothing about the epic changes', () => {
      expect(
        planTransition(event({ phase: 'epic-implementation', action: 'closed', merged: true })),
      ).toBeUndefined();
    });

    it('never routes at a story, whatever the action', () => {
      // The refs come from one shared per-project counter, so an epic ref can never match a
      // `code_items` row: a story-targeted plan here would look like it worked and change nothing.
      for (const action of ['opened', 'closed', 'edited', 'synchronize']) {
        const plan = planTransition(event({ phase: 'epic-implementation', action, merged: true }));
        expect(plan?.target).not.toBe('story');
      }
    });
  });

  describe('implementation phase', () => {
    it('opened → ready_for_review, records implementation_pr_url', () => {
      const plan = planTransition(
        event({ phase: 'implementation', action: 'opened', prUrl: 'https://x/pr/9' }),
      );
      expect(plan).toEqual({
        target: 'story',
        updates: { factory_state: 'ready_for_review', implementation_pr_url: 'https://x/pr/9' },
        snapshotSpec: false,
      });
    });

    it('closed & merged → done', () => {
      const plan = planTransition(
        event({ phase: 'implementation', action: 'closed', merged: true }),
      );
      expect(plan).toEqual({
        target: 'story',
        updates: { factory_state: 'done' },
        snapshotSpec: false,
      });
    });

    it('closed & unmerged → reverts to ready_for_dev', () => {
      const plan = planTransition(
        event({ phase: 'implementation', action: 'closed', merged: false }),
      );
      expect(plan).toEqual({
        target: 'story',
        updates: { factory_state: 'ready_for_dev' },
        snapshotSpec: false,
      });
    });
  });

  describe('implementation phase, draft PRs (the agent review gate)', () => {
    it('opened as a draft → in_agent_review, records implementation_pr_url', () => {
      const plan = planTransition(
        event({
          phase: 'implementation',
          action: 'opened',
          draft: true,
          prUrl: 'https://x/pr/9',
        }),
      );
      // toStrictEqual: the opened row stays unconditional, so a stray `fromStates` is a failure.
      expect(plan).toStrictEqual({
        target: 'story',
        updates: { factory_state: 'in_agent_review', implementation_pr_url: 'https://x/pr/9' },
        snapshotSpec: false,
      });
    });

    it('opened ready → ready_for_review, unconditionally', () => {
      const plan = planTransition(
        event({
          phase: 'implementation',
          action: 'opened',
          draft: false,
          prUrl: 'https://x/pr/9',
        }),
      );
      expect(plan).toStrictEqual({
        target: 'story',
        updates: { factory_state: 'ready_for_review', implementation_pr_url: 'https://x/pr/9' },
        snapshotSpec: false,
      });
    });

    it('ready_for_review → ready_for_review, only from development or agent review', () => {
      const plan = planTransition(event({ phase: 'implementation', action: 'ready_for_review' }));
      expect(plan).toStrictEqual({
        target: 'story',
        updates: { factory_state: 'ready_for_review' },
        snapshotSpec: false,
        fromStates: ['in_development', 'in_agent_review'],
      });
    });

    it('converted_to_draft → in_agent_review, only from development or ready for review', () => {
      const plan = planTransition(
        event({ phase: 'implementation', action: 'converted_to_draft', draft: true }),
      );
      expect(plan).toStrictEqual({
        target: 'story',
        updates: { factory_state: 'in_agent_review' },
        snapshotSpec: false,
        fromStates: ['in_development', 'ready_for_review'],
      });
    });

    it.each([
      [true, 'done'],
      [false, 'ready_for_dev'],
    ])('closed (merged: %s) while still a draft → %s, from any state', (merged, state) => {
      const plan = planTransition(
        event({ phase: 'implementation', action: 'closed', merged, draft: true }),
      );
      expect(plan).toStrictEqual({
        target: 'story',
        updates: { factory_state: state },
        snapshotSpec: false,
      });
    });
  });

  describe('every other phase ignores the draft flag', () => {
    const otherPhases = ['refinement', 'spike', 'epic-refinement', 'epic-implementation'] as const;

    it.each(otherPhases)('%s no-ops on ready_for_review and converted_to_draft', (phase) => {
      expect(planTransition(event({ phase, action: 'ready_for_review' }))).toBeUndefined();
      expect(
        planTransition(event({ phase, action: 'converted_to_draft', draft: true })),
      ).toBeUndefined();
    });

    it.each(otherPhases)('%s plans opened and closed the same for a draft', (phase) => {
      for (const change of [
        { action: 'opened' },
        { action: 'closed', merged: true },
        { action: 'closed', merged: false },
      ]) {
        const ready = planTransition(event({ phase, ...change, draft: false }));
        expect(planTransition(event({ phase, ...change, draft: true }))).toStrictEqual(ready);
      }
    });

    it('a spike PR opened as a draft still lands in ready_for_review', () => {
      const plan = planTransition(event({ phase: 'spike', action: 'opened', draft: true }));
      expect(plan?.updates.factory_state).toBe('ready_for_review');
    });
  });

  describe('spike phase', () => {
    it('opened → ready_for_review, records the spike PR as implementation_pr_url', () => {
      const plan = planTransition(
        event({ phase: 'spike', action: 'opened', prUrl: 'https://x/pr/5' }),
      );
      // The spike PR reuses implementation_pr_url, so the card's Review PR chip links it with
      // no change to reviewPrUrlFor. toStrictEqual so a stray `spec_path` key is caught — the
      // findings are recorded on MERGE, never when the PR opens.
      expect(plan).toStrictEqual({
        target: 'story',
        updates: { factory_state: 'ready_for_review', implementation_pr_url: 'https://x/pr/5' },
        snapshotSpec: false,
      });
    });

    it('closed & merged → done, records spec_path, snapshots the findings', () => {
      const plan = planTransition(
        event({
          phase: 'spike',
          action: 'closed',
          merged: true,
          specPath: 'docs/spikes/ALF-173-spike-phase.html',
        }),
      );
      // MERGE is the snapshot point — a spike's document only exists on its own PR.
      expect(plan).toEqual({
        target: 'story',
        updates: { factory_state: 'done', spec_path: 'docs/spikes/ALF-173-spike-phase.html' },
        snapshotSpec: true,
      });
    });

    it('closed & merged without a spec-path still finishes the story', () => {
      const plan = planTransition(
        event({ phase: 'spike', action: 'closed', merged: true, specPath: undefined }),
      );
      // toStrictEqual so a stray `spec_path: undefined` key is caught.
      expect(plan).toStrictEqual({
        target: 'story',
        updates: { factory_state: 'done' },
        snapshotSpec: true,
      });
    });

    it('closed & unmerged → reverts to ready_for_dev, where the spike button is offered again', () => {
      const plan = planTransition(event({ phase: 'spike', action: 'closed', merged: false }));
      expect(plan).toStrictEqual({
        target: 'story',
        updates: { factory_state: 'ready_for_dev' },
        snapshotSpec: false,
      });
    });
  });

  it.each(['edited', 'synchronize', 'reopened', 'assigned'])(
    'returns undefined for the no-op action %s',
    (action) => {
      expect(planTransition(event({ action }))).toBeUndefined();
      expect(planTransition(event({ phase: 'implementation', action }))).toBeUndefined();
      expect(planTransition(event({ phase: 'spike', action }))).toBeUndefined();
    },
  );
});
