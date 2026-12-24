// Replays a realtime `code_items` UPDATE whose unchanged TOASTed `spec_markdown` was left out of
// the record, through the store's own projection + reducer — the exact path `handleUpdate` takes.
import { codeItemToStoryPatch, codeReducer, presentFieldsOnly } from '@/lib/stores/code-store';
import type { CodeItem, CodeStory } from '@/lib/types';

const spec = '<!doctype html><html><body>' + 'plan '.repeat(1000) + '</body></html>';
const story = { item_id: 'i1', ref: 'ALF-281', factory_state: 'ready_for_dev', spec_markdown: spec } as CodeStory;
// The launch moved only the state, so Postgres sent every column EXCEPT the unchanged TOASTed spec.
const record = { item_id: 'i1', ref: 'ALF-281', factory_state: 'in_development', spec_path: 'docs/specs/ALF-281.html' } as CodeItem;

const state = { projects: [], epics: [], stories: [story] };
const patched = codeReducer(state, { type: 'patchStory', itemId: 'i1', patch: presentFieldsOnly(codeItemToStoryPatch(record)) }).stories[0];
console.log('spec length on the wire record:', record.spec_markdown?.length ?? '(absent)');
console.log('factory_state after patch:      ', patched?.factory_state);
console.log('spec length after patch:        ', patched?.spec_markdown?.length);
console.log('SpecView guard `spec.trim()`:   ', patched?.spec_markdown?.trim() === '' ? 'empty' : 'renders the plan');
