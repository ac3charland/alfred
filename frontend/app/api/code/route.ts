import { withSession } from '@/lib/api/auth';
import { parseQueryParams, parseRequestBody } from '@/lib/api/parsing';
import { jsonError, jsonOk } from '@/lib/api/responses';
import { createCodeSchema, listCodeQuerySchema } from '@/lib/api/schemas';
import { mapSupabaseError } from '@/lib/api/supabase-errors';
import { getCodeStoryList } from '@/lib/data/code';
import { CODE_ITEM_COLUMNS } from '@/lib/data/code-columns';

// ---------------------------------------------------------------------------
// GET /api/code — code stories (the flattened v_code_stories view), never with spec text:
// the open ones; `?scope=finished[&project=id]` the done and abandoned ones;
// `?ids=a,b` those stories in any state.
// ---------------------------------------------------------------------------

export const GET = withSession(async (_session, request) => {
  const query = parseQueryParams(request, listCodeQuerySchema);
  if (query instanceof Response) return query;

  const { data, error } = await getCodeStoryList(query);
  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }

  return jsonOk(data);
});

// ---------------------------------------------------------------------------
// POST /api/code — create a code story. Two shapes, one route (see createCodeSchema):
//
// - The **gate** (`{ item_id, project_id, epic_id, requires_refinement? }`) admits a
//   pre-existing item via `enter_code_module`: it flips the item to `code`, clears its
//   task-only fields (so converting a task with a due date / subtasks is safe), and creates
//   the sidecar.
// - **New story** (`{ title, notes?, project_id, epic_id, requires_refinement? }`, no
//   `item_id`) mints a fresh item AND its sidecar in one step via `create_code_story` — no
//   inbox row to admit.
//
// Both land the `code_items` sidecar with a server-allocated ref and return that row. It
// starts at `needs_refinement`, unless the body sends `requires_refinement: false` — the New
// Story dialog's "Needs refinement" checkbox, or a `Bug:` / `Spike:` title on either shape
// (ALF-215) — which lands the story straight in `ready_for_dev`.
// ---------------------------------------------------------------------------

export const POST = withSession(async (session, request) => {
  const { supabase } = session;

  const input = await parseRequestBody(request, createCodeSchema);
  if (input instanceof Response) return input;

  // The gate carries an `item_id`; the new-story shape does not — branch on its presence.
  const rpc =
    'item_id' in input
      ? supabase.rpc('enter_code_module', {
          p_item: input.item_id,
          p_project: input.project_id,
          p_epic: input.epic_id,
          // Omit the arg when the body didn't carry it so the RPC's own `default true` applies.
          ...(input.requires_refinement === undefined
            ? {}
            : { p_requires_refinement: input.requires_refinement }),
        })
      : supabase.rpc('create_code_story', {
          p_project: input.project_id,
          p_epic: input.epic_id,
          p_title: input.title,
          // p_notes is `string | undefined` (the RPC defaults a missing arg to NULL), so an
          // absent / null notes value omits the arg rather than passing null.
          ...(input.notes === null || input.notes === undefined ? {} : { p_notes: input.notes }),
          // Same treatment for the refinement mark: omit the arg when the body didn't carry it
          // so the RPC's own `default true` applies.
          ...(input.requires_refinement === undefined
            ? {}
            : { p_requires_refinement: input.requires_refinement }),
        });

  // Name the columns, so the reply never carries the spec's text.
  const { data, error } = await rpc.select(CODE_ITEM_COLUMNS).single();

  if (error) {
    const { status, message } = mapSupabaseError(error);
    return jsonError(status, message);
  }

  return jsonOk(data, 201);
});
