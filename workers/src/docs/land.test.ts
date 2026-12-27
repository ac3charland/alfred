import { spyOnFetch } from '../fetch-stub';
import { type DocEvent, changeGist, landDocs, planDoc, sessionIdFrom } from './land';

const env = {
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  GITHUB_TOKEN: 'pat-123',
};

const REFINEMENT: DocEvent = {
  phase: 'refinement',
  action: 'opened',
  merged: false,
  open: true,
  ownBranch: true,
};

describe('planDoc', () => {
  it.each(['opened', 'reopened', 'synchronize', 'edited'])(
    'lists a spec in review when its open PR is %s',
    (action) => {
      expect(planDoc({ ...REFINEMENT, action })).toBe('in_review');
    },
  );

  it('ignores an edit or a push on a PR that is no longer open', () => {
    expect(planDoc({ ...REFINEMENT, action: 'edited', open: false })).toBeUndefined();
    expect(planDoc({ ...REFINEMENT, action: 'synchronize', open: false })).toBeUndefined();
  });

  it('marks a spec merged or closed by how its PR closed', () => {
    const closed = { ...REFINEMENT, action: 'closed', open: false };
    expect(planDoc({ ...closed, merged: true })).toBe('merged');
    expect(planDoc({ ...closed, merged: false })).toBe('closed');
  });

  it('lands a spike only when its PR merges', () => {
    const spike: DocEvent = { ...REFINEMENT, phase: 'spike' };
    for (const action of ['opened', 'reopened', 'synchronize', 'edited']) {
      expect(planDoc({ ...spike, action })).toBeUndefined();
    }
    const closed = { ...spike, action: 'closed', open: false };
    expect(planDoc({ ...closed, merged: false })).toBeUndefined();
    expect(planDoc({ ...closed, merged: true })).toBe('merged');
  });

  it.each(['implementation', 'epic-refinement', 'epic-implementation'] as const)(
    'never lands a document for the %s phase',
    (phase) => {
      expect(planDoc({ ...REFINEMENT, phase })).toBeUndefined();
      const closed = { ...REFINEMENT, phase, action: 'closed', merged: true, open: false };
      expect(planDoc(closed)).toBeUndefined();
    },
  );

  it('ignores every event of a PR from a fork', () => {
    expect(planDoc({ ...REFINEMENT, ownBranch: false })).toBeUndefined();
    const closed = { ...REFINEMENT, action: 'closed', merged: true, open: false };
    expect(planDoc({ ...closed, ownBranch: false })).toBeUndefined();
  });

  it('ignores actions that change nothing about the document', () => {
    expect(planDoc({ ...REFINEMENT, action: 'labeled' })).toBeUndefined();
    expect(planDoc({ ...REFINEMENT, action: 'auto_merge_enabled' })).toBeUndefined();
  });
});

describe('sessionIdFrom', () => {
  it('takes the last session link in the description', () => {
    const body = [
      'Follows https://claude.ai/code/session_01OLD.',
      '',
      '🤖 Generated with [Claude Code](https://claude.com/claude-code)',
      'https://claude.ai/code/session_01NEWabc',
    ].join('\n');
    expect(sessionIdFrom(body)).toBe('session_01NEWabc');
  });

  it('finds none in a description without one', () => {
    expect(sessionIdFrom('see https://claude.ai/code')).toBeUndefined();
    expect(sessionIdFrom('')).toBeUndefined();
  });
});

describe('changeGist', () => {
  it("reads the spec's own change sentence as plain text on one line", () => {
    const html = `<h1>Title</h1><p class="change" id="change">The Reader gains a
      <em>Specs &amp; spikes</em> list.</p><p>Later</p>`;
    expect(changeGist(html)).toBe('The Reader gains a Specs & spikes list.');
  });

  it('reads it whatever the attribute order, and past a longer id', () => {
    const html =
      '<p id="changes">no</p><p data-id="change">no</p><div id=\'change\' class="c">Yes.</div>';
    expect(changeGist(html)).toBe('Yes.');
  });

  it('finds none in a document without the element, or with an empty one', () => {
    expect(changeGist('# A markdown spec\n\nid="change"')).toBeUndefined();
    expect(changeGist('<p id="change"> </p>')).toBeUndefined();
  });
});

describe('landDocs', () => {
  const landing = {
    refs: ['ALF-1', 'ALF-2'],
    kind: 'spec' as const,
    state: 'in_review' as const,
    path: 'docs/specs/ALF-1.html',
    prUrl: 'https://github.com/o/r/pull/5',
    prUpdatedAt: '2026-12-24T10:00:00Z',
    landedAt: '2026-12-24T10:00:00Z',
    sessionId: undefined,
    file: { markdown: '<p id="change">One.\u0000</p>', sha: 'blob-1' },
  };

  it('calls the landing once per ticket, with every argument present', async () => {
    const spy = spyOnFetch().mockImplementation(() => Promise.resolve(Response.json({ id: 'd' })));
    await landDocs(env, { ...landing, refs: ['ALF-1', 'ALF-2', 'ALF-1'] });

    expect(spy).toHaveBeenCalledTimes(2);
    const [url, init] = spy.mock.calls[0] ?? [];
    expect(url).toBe('https://proj.supabase.co/rest/v1/rpc/land_project_doc');
    const sent = JSON.parse(init?.body as string) as Record<string, unknown>;
    // Absent values are sent as JSON null: PostgREST finds the function by its argument names.
    expect(sent).toEqual({
      p_ref: 'ALF-1',
      p_kind: 'spec',
      p_state: 'in_review',
      p_path: 'docs/specs/ALF-1.html',
      p_pr_url: 'https://github.com/o/r/pull/5',
      p_pr_updated_at: '2026-12-24T10:00:00Z',
      p_landed_at: '2026-12-24T10:00:00Z',
      p_sha: 'blob-1',
      p_body: '<p id="change">One.</p>',
      p_gist: 'One.',
      p_session_id: JSON.parse('null') as unknown,
    });
  });

  it('logs a ticket that fails to land and still lands the others', async () => {
    const errors = jest.spyOn(console, 'error').mockReturnValue();
    const spy = spyOnFetch()
      .mockResolvedValueOnce(new Response('boom', { status: 500 }))
      .mockResolvedValueOnce(Response.json({ id: 'd' }));
    await expect(landDocs(env, landing)).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('docs: ALF-1 did not land'));
  });
});
