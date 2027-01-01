/**
 * The column lists every list read and write reply selects, in place of `*`. None names
 * `spec_markdown`: the spec snapshots are by far the heaviest columns in the module, so their text
 * is read only for the one ticket, epic or document being opened. Each list is pinned by a test
 * against a fixture's own keys, so a migration that adds a column fails there until it is listed.
 */

/** Every `v_code_stories` column but the spec's text. */
export const CODE_STORY_COLUMNS = [
  'item_id',
  'item_created_at',
  'title',
  'notes',
  'source_url',
  'created_by_agent',
  'source_session_id',
  'project_id',
  'project_key',
  'project_name',
  'repo_owner',
  'repo_name',
  'epic_id',
  'epic_name',
  'epic_ref',
  'epic_spec_path',
  'epic_archived_at',
  'ref',
  'ref_number',
  'factory_state',
  'lane',
  'priority',
  'requires_refinement',
  'blocked_from',
  'blocked_reason',
  'spec_path',
  'spec_sha',
  'refinement_pr_url',
  'implementation_pr_url',
  'code_created_at',
  'code_updated_at',
].join(',');

/** Every `epics` column but the spec's text. */
export const EPIC_COLUMNS = [
  'id',
  'project_id',
  'name',
  'notes',
  'ref',
  'ref_number',
  'archived_at',
  'created_at',
  'refinement_pr_url',
  'spec_path',
  'spec_sha',
].join(',');

/** Every `code_items` column but the spec's text: what a write that returns the sidecar sends. */
export const CODE_ITEM_COLUMNS = [
  'item_id',
  'project_id',
  'epic_id',
  'ref',
  'ref_number',
  'factory_state',
  'lane',
  'priority',
  'priority_rev',
  'requires_refinement',
  'blocked_from',
  'blocked_reason',
  'spec_path',
  'spec_sha',
  'refinement_pr_url',
  'implementation_pr_url',
  'created_at',
  'updated_at',
  'done_at',
].join(',');

/** The slim `code_sessions` columns a session link needs, never a prompt or a session record. */
export const SESSION_LINK_COLUMNS = 'session_id,ref,repo,launch_lane,session_created_at';
