# no-unnecessary-type-assertion autofix vs no-non-null-assertion — `--fix` writes the `!` the next rule bans

**Rule(s):** `@typescript-eslint/no-unnecessary-type-assertion` (autofix) +
`@typescript-eslint/no-non-null-assertion`, under `noUncheckedIndexedAccess`
**Package / scope:** tools/session-ledger (any package whose `lint` runs `eslint --fix`)
**Date / branch:** 2026-12-27 · alf-377/replay-310-opus-medium

## What happened
In a test, a jest mock's call tuple was read as
`const [, init] = fetchFn.mock.calls[0] as Parameters<HookFetch>;`. `npm run lint` (which runs
`eslint --fix`) rewrote it to `fetchFn.mock.calls[0]!` — the assertion only removed `undefined`,
so the autofix replaced it with a non-null assertion — and the same run then failed on
`Forbidden non-null assertion  @typescript-eslint/no-non-null-assertion`.

## Why the rule doesn't fit here
The two rules together leave no assertion-shaped way to say "this index exists": the autofix
silently turns an accepted cast into a banned one, so the author sees an error on code they never
wrote.

## Suggested change
Disable the autofix half only: keep `no-unnecessary-type-assertion` reporting, but run it as a
suggestion rather than a fix (or set `checkLiteralConstAssertions`-style options if upstream adds a
"never fix to `!`" option). Applies to every package.

## Workaround used meanwhile
A small helper that reads the call and throws when it's missing, so no assertion is needed.

## Workarounds to rip out if the rule changes
- [ ] `tools/session-ledger/src/hook/record.test.ts` — `callOf(fetchFn, index)`; could revert to
      indexing `fetchFn.mock.calls[index]` with a cast.
