---
branch: alf-382/replay-277-sonnet-medium
---

# ALF-277: a launch no longer crashes Alfred's open story

*2026-12-27T19:20:22.866Z*

Launching writes `code_items.factory_state`. Postgres leaves an unchanged large `spec_markdown` out of that UPDATE, the store copied the missing key in as `undefined`, and the open story crashed on `spec.trim()`. Reproduced on local Postgres 16 with wal2json (table `code_items(item_id, factory_state, spec_markdown)`, a 64,000-character spec, then an UPDATE of `factory_state` only). The change record lists just `item_id` and `factory_state`. Not re-run by `verify` (needs a scratch cluster).

What the store now does with such a payload: the absent column is dropped from the patch, so the held spec survives; an explicit `null` still clears it.

```bash
node --experimental-strip-types --no-warnings --input-type=module -e "
import { presentColumns } from './frontend/lib/supabase/realtime.ts';
const held = { factory_state: 'ready_for_dev', spec_markdown: 'The plan' };
const row = { factory_state: 'in_development' };
const patch = { factory_state: row.factory_state, spec_markdown: row.spec_markdown };
console.log('before:', { ...held, ...patch });
console.log('after: ', { ...held, ...presentColumns(patch) });
console.log('null:  ', { ...held, ...presentColumns({ spec_markdown: null }) });
"
```

```output
before: { factory_state: 'in_development', spec_markdown: undefined }
after:  { factory_state: 'in_development', spec_markdown: 'The plan' }
null:   { factory_state: 'ready_for_dev', spec_markdown: null }
```
