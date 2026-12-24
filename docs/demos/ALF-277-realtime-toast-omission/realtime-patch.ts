// Pushes a realtime UPDATE row shaped the way Supabase delivers it (the unchanged, TOASTed
// `spec_markdown` key ABSENT) through the store's real projection + reducer, and prints the
// open story's spec before and after the ALF-277 fix's column filter.
import {
  codeItemToStoryPatch,
  codeReducer,
  withoutOmittedColumns,
} from '../../../frontend/lib/stores/code-store';

const spec = '<!doctype html><html><body>Plan for ALF-281</body></html>';
const story = { item_id: 'i1', ref: 'ALF-281', factory_state: 'ready_for_dev', spec_markdown: spec };
const state = { projects: [], epics: [], stories: [story] } as never;

// The launch writes factory_state; spec_markdown is untouched, so Realtime omits it.
const payloadNew = { item_id: 'i1', ref: 'ALF-281', factory_state: 'in_development' } as never;
console.log('payload.new has spec_markdown key:', 'spec_markdown' in (payloadNew as object));

const show = (label: string, patch: object) => {
  const next = codeReducer(state, { type: 'patchStory', itemId: 'i1', patch } as never);
  const s = (next as unknown as { stories: { factory_state: string; spec_markdown: unknown }[] })
    .stories[0];
  console.log(`${label}: factory_state=${String(s?.factory_state)} spec_markdown=${JSON.stringify(s?.spec_markdown)}`);
};

show('raw patch (pre-fix)     ', codeItemToStoryPatch(payloadNew));
show('filtered patch (ALF-277)', withoutOmittedColumns(codeItemToStoryPatch(payloadNew)));
