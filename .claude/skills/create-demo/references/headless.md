# Evidence with no screen: routes, queries, Workers, scripts

## Contents

- [A simple case](#a-simple-case)
- [Database evidence](#database-evidence)
- [Booting the app to call a route](#booting-the-app-to-call-a-route)
- [Bundling a Worker module into a harness](#bundling-a-worker-module-into-a-harness)
- [An npm script against a stand-in server](#an-npm-script-against-a-stand-in-server)

## A simple case

```bash
npm run demo -- exec "$DOC" bash "curl -s localhost:3000/api/items | head -c 400"
```

## Database evidence

**A migration, SQL function or constraint** is shown on a throwaway Postgres, before it's deployed: a
`.mjs` beside the doc boots one with `startCluster` (`database/src/cluster.ts`), applies every
migration with `bootstrapSupabase` and `applyMigrations` (`database/src/migrate.ts`), calls the
function as the app would, and prints the rows. `docs/demos/digest-pause/claim-while-paused.mjs` is
the worked example: fixed instants far from the wall clock, and no ids or timestamps in the output,
so `verify` stays green.

**A live database** is queried through `npm run psql -w database -- -c "<sql>"`, **never an inlined connection
URI**: the doc records the command verbatim and the repo is public. The wrapper reads the URL from
`frontend/.env.local`, so the command holds no secret and still reproduces for anyone with that file.
`psql "$DATABASE_URL"` is no substitute (psql gets the full URI, password included, on its argv), and
never assign a credential inline (`NAME=value cmd`).

## Booting the app to call a route

Run the app against the in-memory Supabase mock (`frontend/scripts/mock-supabase.mjs`, see the
`playwright` skill). `docs/demos/habit-read-endpoint/` is the worked example. The first two mistakes
below both surface as every route answering `{"error":"TypeError: fetch failed"}`.

- **Build after exporting the mock's URL, unconditionally.** Next inlines `NEXT_PUBLIC_*` at
  **build** time, so a `[ -d .next ] || npm run build` guard silently reuses a build pointing at
  whatever port the last build used (the E2E harness rebuilds on its own port every run).
- **Kill the whole process tree.** `npm run start` spawns `next-server` as a grandchild (npm → sh →
  next-server), so killing the npm PID, or its direct children with `pkill -P "$APP"`, leaves it
  holding the port, and the *next* run is answered by that stale server. Walk the tree with a
  recursive `pgrep -P` (`docs/demos/alf-261-day-2-wiki/with-app.sh`), and `pkill -f '[n]ext-server'`
  before re-running a block that died (bracket the first letter, or `-f` matches your own shell).
- **A session-gated route (`withSession`) needs a real auth cookie, not the API key.** Mint it in
  node: `createServerClient` from `@supabase/ssr` with a `cookies.setAll` that captures into a map,
  then `auth.signInWithPassword` against the mock. The library writes its own cookie name and
  encoding, which you send as `Cookie:` (`docs/demos/alf-261-day-2-wiki/send-contract.mjs`).
- **A route that calls a third-party API the mock doesn't emulate** (GitHub search or stats): preload
  a `fetch` stub into the server with `NODE_OPTIONS="--import <stub>.mjs" npm run start`, answering
  only that host and passing everything else to the real `fetch`
  (`docs/demos/alf-268-project-sourced-pr-ratio/github-stub.mjs`). `rm -rf .next/cache/fetch-cache`
  before starting, since a `next: { revalidate }` hit left by an earlier run never reaches the stub,
  and sort anything the stub logs: a `Promise.all` fan-out reaches it in no fixed order.

## Bundling a Worker module into a harness

The `sweep-harness.mjs` pattern (`docs/demos/llm-inbox-classifier/`):

- esbuild's ESM output throws `Dynamic require of "process" is not supported` when a dependency ships
  CommonJS (`yaml` does). Give the bundle a real `require` via `banner: { js: "import { createRequire }
  from 'node:module'; const require = createRequire(import.meta.url);" }`.
- A frontend `lib/` module in the same bundle needs `server-only` stubbed by an `onResolve` plugin,
  since it throws outside a React server build (`docs/demos/reader-web-version-link/evidence.mjs`).
- Never bundle a base commit's file out of `git show <sha>:…` for a "before" column: a shallow clone
  lacks the sha and later changes to its imports break the build, so `verify` rots. Record the before
  state in a `note` and `exec` only the working tree.

## An npm script against a stand-in server

When a harness serves a fake third-party API and runs the script itself, launch the script with async
`spawn`, never `spawnSync`: the sync call blocks the event loop the stand-in answers on, so every
request the child makes times out. The Anthropic SDK honours `ANTHROPIC_BASE_URL`, so the same
stand-in can answer the model's `/v1/messages`
(`docs/demos/alf-272-to-reader/eval-with-stand-in.mjs`).
