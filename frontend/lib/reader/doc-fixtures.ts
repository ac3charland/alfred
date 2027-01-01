import type { CodeStory, Project, ProjectDoc, ProjectDocListItem } from '@/lib/types';

/**
 * Seed builders for the Specs & spikes view, shared by the unit tests, the stories and the
 * Playwright suite, as `fixtures.ts` is for posts. No jest or Playwright import, for its reason.
 */

const AT = '2026-12-24T12:00:00.000Z';

/** A document. Defaults to merged, unread findings with a pending summary. */
export function makeProjectDoc(
  overrides: Partial<ProjectDoc & ProjectDocListItem> = {},
): ProjectDoc & ProjectDocListItem {
  const kind = overrides.kind ?? 'spike';
  return {
    id: crypto.randomUUID(),
    project_id: 'project-1',
    item_id: null,
    kind,
    path: kind === 'spec' ? 'docs/specs/ALF-1.html' : 'docs/spikes/ALF-1.html',
    title: overrides.item_id === undefined ? 'Untitled findings' : null,
    state: 'merged',
    pr_url: null,
    pr_updated_at: null,
    body: null,
    sha: 'sha-1',
    needs_fetch: false,
    session_id: null,
    landed_at: AT,
    read_at: null,
    seen_at: null,
    updated_since_seen: false,
    gist: null,
    action_items: [],
    sent_action_items: [],
    summary_state: kind === 'spec' ? 'none' : 'pending',
    attempts: 0,
    last_error: null,
    summarizing_since: null,
    model_called_at: null,
    summarized_at: null,
    model: null,
    prompt_version: null,
    created_at: AT,
    story: null,
    session: null,
    ...overrides,
  };
}

/** The `v_code_stories` row a document joins to. */
export function makeDocStory(overrides: Partial<CodeStory> = {}): CodeStory {
  return {
    item_id: 'item-1',
    project_id: 'project-1',
    epic_id: 'epic-1',
    ref_number: 1,
    ref: 'ALF-1',
    factory_state: 'ready_for_dev',
    lane: 'human',
    spec_path: null,
    spec_sha: null,
    refinement_pr_url: null,
    implementation_pr_url: null,
    blocked_reason: null,
    blocked_from: null,
    requires_refinement: true,
    code_created_at: AT,
    code_updated_at: AT,
    title: 'A story',
    notes: null,
    source_url: null,
    item_created_at: AT,
    project_key: 'ALF',
    project_name: 'alfred',
    repo_owner: 'ac3charland',
    repo_name: 'alfred',
    epic_name: 'Epic',
    epic_ref: 'ALF-0',
    epic_archived_at: null,
    epic_spec_path: null,
    created_by_agent: false,
    source_session_id: null,
    priority: 1,
    ...overrides,
  };
}

/** The project a document belongs to. */
export function makeDocProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'project-1',
    created_at: AT,
    name: 'alfred',
    key: 'ALF',
    repo_owner: 'ac3charland',
    repo_name: 'alfred',
    github_url: null,
    ref_seq: 0,
    description: null,
    color: null,
    cloud_environment: null,
    exclude_from_pr_ratio: false,
    ...overrides,
  };
}
