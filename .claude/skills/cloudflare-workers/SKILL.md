---
name: cloudflare-workers
description: >
  Covers Cloudflare Workers development (TypeScript, Wrangler) for the workers/ package:
  the ES-module fetch-handler shape, cron triggers and the scheduled handler, typed Env
  bindings, secrets and env vars, wrangler.toml, wrangler dev and wrangler deploy,
  ctx.waitUntil, fetch to Supabase REST or the Anthropic API, Node.js compat for SDKs, and
  wrangler types. Use when creating or modifying a Worker entrypoint, scheduling recurring
  work, adding or reading a binding/secret, editing wrangler.toml, running or deploying a
  Worker, calling Supabase or an LLM from a Worker, or validating an API key inside one.
  Do NOT use for Next.js API routes (frontend/ package — use the nextjs skill).
---

# Cloudflare Workers Skill

## Mental Model: V8 Isolates, Not Node Processes

A Cloudflare Worker is **not** a Node.js process. It is a JavaScript module executed inside a V8 isolate
on Cloudflare's edge network. The key consequences:

- **No file system, no `process.env`, no `require()`** by default. Everything comes in through the `env`
  parameter or Web-standard globals (`fetch`, `crypto`, `URL`, `Request`, `Response`).
- **Isolates are reused across requests.** Module-level (global) state persists between requests within
  the same isolate. Never store per-request data in module scope; pass it through function arguments.
- **Execution is event-driven.** The runtime calls your exported `fetch` handler for each HTTP request.
  Your handler must return a `Response` (or a `Promise<Response>`) before the isolate is yielded back.
  Code that runs after the response is returned belongs in `ctx.waitUntil(promise)`.
- **CPU time, not wall time.** The free plan allows 10 ms of CPU time; the paid plan allows up to 5 minutes
  (as of March 2025). Time spent awaiting network I/O does not count against the CPU limit, so LLM calls
  and Supabase queries are fine on paid plans.
- **Node.js built-ins are absent unless you opt in.** The `nodejs_compat` compatibility flag adds polyfills
  for `node:crypto`, `node:buffer`, `node:stream`, etc. Most npm SDKs (including `@anthropic-ai/sdk` and
  `@supabase/supabase-js`) require this flag. Without it, you get cryptic `module not found` errors at
  runtime, not at build time.

> Source: Cloudflare Workers docs — "Migrate from Service Workers to ES Modules", "Node.js compatibility",
> "Context (ctx)", "Limits" — developers.cloudflare.com/workers (fetched June 2026)

---

## Decision Tree: Key Forks Before You Write Code

**Module workers vs. service workers?**
Always use module workers (the `export default { fetch }` shape). The `addEventListener('fetch', ...)` form
is the legacy service-worker syntax — it still runs but is explicitly deprecated. Agents trained before 2023
will default to it; always use module syntax instead.

**wrangler.toml vs. wrangler.jsonc?**
Both work. `wrangler.toml` is the traditional format; `wrangler.jsonc` is JSON-with-comments (the format
`npm create cloudflare` now scaffolds by default as of Wrangler v4). Either is fine; use whichever the
project already has. This skill shows TOML examples (more common in existing projects) with JSON equivalents
noted where they differ.

**`[vars]` in wrangler.toml vs. `wrangler secret put`?**
`[vars]` is for non-sensitive config (e.g., environment name, API endpoint URLs). Use `wrangler secret put`
for anything that must be kept out of source control: API keys, tokens, database passwords. Secrets are
encrypted at rest; `[vars]` values appear in plain text in `wrangler.toml`.

**`@cloudflare/workers-types` vs. `wrangler types`?**
Use `wrangler types` (generates `worker-configuration.d.ts`). It produces an `Env` interface that exactly
matches your `wrangler.toml` bindings AND generates runtime types scoped to your `compatibility_date` and
flags. `@cloudflare/workers-types` is a static package that can lag behind your actual runtime. Run
`wrangler types` after every config change; add it to your `prepare` script.

---

## Plain-English → Pattern Table

| When the user/task says... | Pattern to use | Key things to know |
|---|---|---|
| "a Worker endpoint that validates an API key" | Read `Authorization` header; compare with `env.API_KEY` secret using `crypto.subtle.timingSafeEqual()` | Never use `===` for secret comparison — timing side-channel. Encode both values to equal-length buffers first (e.g., via SHA-256 hash). Return `401` before any further processing if validation fails. |
| "store a secret (API key, token, password)" | `npx wrangler secret put MY_SECRET_NAME` then access as `env.MY_SECRET_NAME` in the handler | Put local dev value in `.dev.vars` (dotenv format, never commit). Do not put secrets in `[vars]` — that section is visible in source. |
| "non-sensitive config var (API URL, env name, which model to call)" | `[vars]` section in `wrangler.toml`: `MY_VAR = "value"` | Values are plain text in source; fine for URLs, env names, model ids. Access as `env.MY_VAR`. A var is what turns "try a different model for a week" into a deploy flag rather than a code change. **Report the RESOLVED value from `GET /`** whenever the deploy also passes `--var` on the command line: if a CLI `--var` ever shadowed the file's `[vars]` rather than merging with them, the Worker would silently run on its defaults with no symptom at all, and the health string is what makes that a one-curl check. |
| "call Supabase from a Worker" | `npm install @supabase/supabase-js` + `createClient(env.SUPABASE_URL, env.SUPABASE_KEY)` | Requires `nodejs_compat` flag. Store `SUPABASE_URL` and `SUPABASE_KEY` as secrets via `wrangler secret put`. Instantiate the client inside the handler (not at module level) to keep it request-scoped. |
| "call the Anthropic (Claude) API from a Worker" | `npm install @anthropic-ai/sdk` + `new Anthropic({ apiKey: env.ANTHROPIC_API_KEY })` | Requires `nodejs_compat` flag. Store key as a secret. The SDK uses `fetch` internally — it works with the Workers runtime. For streaming responses, use `stream.toReadableStream()` and return it in the `Response`. |
| "type the env bindings" | Add the field to the hand-written `Env` in `workers/src/index.ts` | Hand-written because `wrangler types` emits bindings, not secrets. Declare every `[vars]` field **optional** (a CLI `--var` can leave it `undefined`) and validate it where its run begins — e.g. `readClassifierVars` in `classifier-config.ts` — then pass the narrowed values on; never cast a field back to optional to test it. |
| "run the Worker locally" | `npx wrangler dev` — serves at `http://localhost:8787` | Reads `.dev.vars` for secrets. Hot-reloads on file save. Use `--remote` flag only if you need live Cloudflare bindings (KV, D1 etc.) — local mode is faster and offline-capable. |
| "deploy the Worker" | Merge to `main` — `.github/workflows/deploy-worker.yml` runs `wrangler deploy` | Deploying by hand is only for a Cloudflare-side emergency; a manual `npx wrangler deploy` needs `wrangler login` first. Secrets set with `wrangler secret put` are already attached to the deployed Worker and are not re-uploaded on deploy. |
| "enable Node.js compat for an SDK" | Add `compatibility_flags = ["nodejs_compat"]` to `wrangler.toml` + set `compatibility_date` to `2024-09-23` or later | With date ≥ 2024-09-23, `nodejs_compat` automatically includes v2 polyfills. Do not use the old `node_compat = true` key — it was removed in Wrangler v4. |
| "run background work after the response" | `ctx.waitUntil(myAsyncFn())` inside the fetch handler | The response is sent immediately; the promise runs for up to 30 seconds after. Use for analytics, cache writes, webhook fire-and-forget. Never `await` work inside `waitUntil` calls — that defeats the purpose. |
| "run something on a schedule (a sweep, a nightly job)" | `[triggers] crons = ["*/2 * * * *"]` in `wrangler.toml` + an `async scheduled(event, env, ctx)` export beside `fetch` | See *Cron triggers* below. `wrangler deploy` registers the schedule, so merging deploys the cron too. **Return/await the promise** — a scheduled invocation is torn down the moment the promise it returns settles. |
| "route requests to different handlers (e.g., POST /tasks)" | Inspect `request.method` and `new URL(request.url).pathname` inside the fetch handler | Workers have one entry point. Build a simple router by hand with `if`/`switch`, or use a micro-router like `itty-router`. No built-in routing. |
| "return JSON from a Worker" | `new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })` | Always set `Content-Type`. `Response` is the Web-standard constructor — no framework needed. |
| "parse a JSON request body" | `const body = await request.json()` inside an `async` handler | `request.body` is a `ReadableStream` — you can only consume it once. Call `.json()`, `.text()`, or `.arrayBuffer()` once and store the result. |

---

## Callback / Lifecycle: The Fetch Handler and ctx

```typescript
// The canonical module-worker shape (TypeScript)
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // env: your typed bindings (secrets, vars, KV, D1, etc.)
    // ctx: execution context — two methods:
    //   ctx.waitUntil(promise)         — run work after response
    //   ctx.passThroughOnException()   — fail-open to origin (avoid this)

    ctx.waitUntil(logToAnalytics(request, env)); // fires after response
    return new Response("ok");
  },
};
```

**Lifecycle guarantees:**
- The `fetch` handler is called once per HTTP request. Return a `Response` to end the request.
- The isolate is yielded after the returned `Promise<Response>` resolves AND all `ctx.waitUntil` promises
  settle (or the 30-second post-response deadline expires).
- `ctx.waitUntil` accepts a single `Promise`. To fire multiple background tasks, wrap them:
  `ctx.waitUntil(Promise.all([task1(), task2()]))`.
- `ctx.passThroughOnException()` makes the Worker silently pass requests to the origin on unhandled
  exceptions. Avoid it — it hides bugs. Use `try/catch` and return structured error responses instead.
- As of August 2025, you can also `import { waitUntil } from 'cloudflare:workers'` to call it from
  deep in your call stack without threading `ctx` everywhere.

> Source: Cloudflare Workers docs — "Context (ctx)", "Fetch Handler", "Directly import waitUntil" changelog
> (2025-08-08) — developers.cloudflare.com/workers (fetched June 2026)

---

## Cron triggers and the `scheduled` handler

A cron trigger is two things: a `[triggers]` block in `wrangler.toml` and a `scheduled` export
beside `fetch` on the same default export. One Worker can serve both; alfred's does.

```toml
[triggers]
crons = ["*/2 * * * *"]   # standard 5-field cron, UTC
```

```typescript
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> { … },

  async scheduled(_event: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    // AWAIT the work. A scheduled invocation is torn down the moment the promise this handler
    // returns settles, so anything not awaited (or not handed to ctx.waitUntil) is silently
    // killed part-way through — no error, just a job that mysteriously half-ran.
    await runSweep(env, new Date());
  },
};
```

- **`wrangler deploy` registers the schedule**, so with a deploy-on-merge workflow, merging is
  also how a cron goes live or changes cadence. There is no separate "install the cron" step.
- **The Free plan allows five cron triggers per ACCOUNT, and alfred uses all five** (tick, poll,
  reader, retention, notify). A sixth fails `wrangler deploy` on the trigger count — add new work
  to the every-minute notify tick's budget (it idles at one RPC) or move to Paid. The To Inbox leg
  is the pattern: gate on `event.scheduledTime`'s minute (never the clock, since a late start would
  skip a run), run after the tick, and only if `NotifyTickSummary.subrequests` leaves the unit's
  worst case. A fetch added to the tick must be counted there.
- **Two schedules must differ AFTER Cloudflare normalizes them, not just as written.** A stepped
  range with a nonzero start is normalized to its offset-free form: `1-59/2 * * * *` is accepted,
  and the schedules API echoes it back verbatim, but the scheduler fires it on the EVEN minute
  alongside `*/2 * * * *` and reports `event.cron` as `*/2 * * * *`. Since `event.cron` is the whole
  dispatch, the second unit becomes **unreachable** — it never runs, every tick silently takes the
  fall-through branch, and nothing errors anywhere. Keep every expression offset-free (`*/2`,
  `*/3`, `17 9 * * *`), and have the handler `console.warn` an `event.cron` that matches no
  constant, so the next collapse shows up in `wrangler tail` instead of hiding.
- **Exercise it without waiting** — `npx wrangler dev --test-scheduled` serves a `/__scheduled`
  endpoint that fires the handler on demand.
- **Keep the handler thin**, exactly as `fetch` delegates to its route handlers: the schedule is
  wiring, and the work it triggers should be a separately testable module.
- **Test it by calling the export directly.** `worker.scheduled(controller, env, ctx)` with a
  stubbed `globalThis.fetch` needs no Workers runtime — the same seam the `fetch` tests use.
  Cast the controller/context as `Parameters<typeof worker.scheduled>[0]` / `[2]`; the real
  `ScheduledController` fields go unread by a handler that only needs `env`.
- **A cadence is a cost decision.** Every tick that finds nothing still pays for whatever query
  it runs to find that out, so the honest brake on a sweep is a hard per-tick item cap plus an
  early return when the work queue is empty — not a shorter interval you later regret.

---

## Common Pitfalls

- **Never store per-request data at module scope.** Isolates reuse across requests. A global `let currentUser = null` will leak data between callers. All request state must flow through the handler parameters.
- **Never use `Math.random()` for security-sensitive values.** It is not cryptographically secure. Use `crypto.randomUUID()` or `crypto.getRandomValues()`.
- **Always use timing-safe comparison for secrets.** `===` leaks timing information. Use `crypto.subtle.timingSafeEqual()` after hashing both values to equal-length buffers.
- **Never put secrets in `[vars]`.** They appear as plain text in `wrangler.toml` and in the dashboard. Use `wrangler secret put` for anything sensitive.
- **Never commit `.dev.vars` or `.env`.** Add `.dev.vars*` and `.env*` to `.gitignore`.
- **Always await Promises or pass them to `ctx.waitUntil`.** Floating (unawaited, unregistered) promises are silently dropped by the runtime. Enable the `no-floating-promises` ESLint rule.
- **Always instantiate third-party SDK clients (Supabase, Anthropic) inside the fetch handler**, not at module scope. Module-scope singletons can hold stale state and share mutable state between requests.
- **There is no `DOMParser`: parse XML with `fast-xml-parser`** (pure JS; `reader/feeds.ts`). It is lenient — malformed markup parses rather than throws, so test the root you expect — and an empty element (`<channel></channel>`) parses to the string `''`, not an object: check a child is *present*, not that it is a record.
- **To cap a response body, read `response.body` in chunks — and cast it to `ReadableStream<Uint8Array>` first.** The Workers types leave a fetch body's chunks untyped, so `getReader()` reads `any` and the type-aware lint fails; `readCapped` in `reader/feed-leg.ts` is the pattern.
- **Never read `request.body` (or call `.json()`, `.text()`, etc.) more than once.** The stream is consumed on first read. Clone with `request.clone()` if you need to read it twice.
- **Never use `XMLHttpRequest`.** It is not supported in the Workers runtime. Use the global `fetch()` API for all outbound HTTP.
- **Always set `Content-Type` on JSON responses.** `new Response(JSON.stringify(x))` without the header returns `text/plain` — callers will silently mis-parse it.
- **Run `wrangler types` after every `wrangler.toml` change.** The generated `worker-configuration.d.ts` drifts from config if you forget.
- **A Worker running older code fails like a *caller* error, so check the deployed build before debugging the caller.** Input the deployed build doesn't understand takes the same "we don't handle this" branch as genuinely bad input — a webhook Worker answered `200 {"ignored":"no alfred frontmatter block"}` to a perfectly valid block for three days simply because the phase it named had merged but never deployed. `GET /` reports the build (`alfred workers ok (build <sha>)`, or `unstamped` when deployed by hand); diff it against `git rev-parse origin/main` **first**. Suspect this whenever behaviour on Cloudflare contradicts the code in front of you.
- **`✘ [ERROR] fetch failed` from `wrangler deploy` is a transport blip, not your code.** It is raised reaching `api.cloudflare.com` *before* wrangler bundles anything, so the diff it appears to indict is a coincidence — and the "check your network connection" warning misleads, since wrangler's own "newer version available" notice in the same output proves the network was up. The tell is the clock: a real deploy bundles for several seconds before printing `Total Upload:`, while this dies in well under one. The workflow retries 3×, so re-run before debugging the diff; a run still red after that has a genuine fault (auth, config, script size).
- **50 subrequests per INVOCATION on the Free plan (1000 on Paid) — and going over throws part-way, it does not degrade.** Every outbound `fetch` counts: each Supabase REST call, each model call, each Gmail read. So any `for … await` over rows is a budget the row count sets, and it fails as `Too many subrequests by single Worker invocation` only once real data arrives — never in tests, which stub `fetch`. Budget each loop explicitly, cap it, and let the remainder ride the next tick (a cron whose backlog drains over several ticks is almost always fine); put the arithmetic in the cap's doc comment so the next edit can see the ceiling it is spending against. Two traps: work that shares ONE invocation shares ONE budget — units on the same cron expression compete, and splitting them onto separate expressions (which must stay distinct once normalized — see *Cron triggers* above) gives each the full 50; and a throw mid-loop leaves the side effects already committed — a poll that stores nothing but moved no cursor re-runs forever, a half-swept tick has already paid for model calls whose verdicts it never wrote.

- **Never use `node_compat = true`** (old boolean) — it was removed in Wrangler v4. Use `compatibility_flags = ["nodejs_compat"]` instead.
- **`@cloudflare/workers-types` vs `@types/jest` conflict in `tsconfig.json`.** If you set `"types": ["@cloudflare/workers-types"]`, Jest globals (`describe`, `it`, `expect`) are not visible — TypeScript errors *"Cannot find name 'describe'"*. Fix: include both: `"types": ["@cloudflare/workers-types", "jest"]`. This means test files see Jest globals globally while source files see CF globals.
- **No Node types in the `workers` package — tests use Web-standard primitives, not `node:*`.** The tsconfig `types` is `["@cloudflare/workers-types", "jest"]` with **no `@types/node`**, so `node:crypto` and `Buffer` fail to type-check even though they'd run under jest's node env. Sign/verify with `crypto.subtle` (HMAC importKey + sign, hex the ArrayBuffer yourself), and base64 with `btoa`/`atob` + `TextEncoder`/`TextDecoder` (loop bytes through `String.fromCodePoint` / `codePointAt` — `unicorn/prefer-code-point` bans `fromCharCode`/`charCodeAt`). This keeps test helpers identical to the runtime the Worker actually targets. Also note `crypto.subtle.timingSafeEqual` is a **Workers-only** extension absent from Node's Web Crypto — hand-roll a constant-time compare so it runs in both.
- **The package's tsconfig `lib` is `ES2023`, so ES2024+ built-ins don't type-check even though the runtime has them.** `String#isWellFormed` / `toWellFormed` (ES2024) fail with "Property … does not exist on type 'string'. Do you need to change your target library?" — ES2024 is past the lib, so replace lone surrogates with a regex instead — `/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g` → `'\uFFFD'` (`storable()` in `src/wiki/page.ts`).
- **A Node-side script under `workers/` needs its own `scripts/tsconfig.json`.** The package tsconfig is `include: ["src"]`, so `scripts/*.ts` sits outside `tsc --noEmit` *and* has no project for the type-aware lint (`projectService`'s `allowDefaultProject` matches only root-level `*.ts`, and ESLint then errors on the file). Add `scripts/tsconfig.json` extending the package one with `"types": ["node"]`, `"rootDir": ".."`, `"allowImportingTsExtensions": true`, `"include": ["."]`. Node runs it directly by stripping the types, but its ESM resolver cannot follow the **extensionless** imports Worker source uses — the failure is an `ERR_MODULE_NOT_FOUND` naming a module the script never mentioned. So write the script's own imports with an explicit `.ts` suffix, and to reach anything under `src/` (whose internal imports you can't change) register a resolve hook that retries a failed *relative* specifier as `<specifier>.ts`: a `scripts/ts-resolve-hooks.mjs` exporting `resolve`, a one-line `scripts/ts-resolve.mjs` calling `register()`, and `node --import ./scripts/ts-resolve.mjs scripts/x.ts` as the npm script. A script that needs nothing from `src/` can skip all of it and stay self-contained.
- **Secret-only `Env` is hand-written, not generated.** `wrangler types` only emits types for `wrangler.toml` **bindings** — secrets set via `wrangler secret put` are invisible to it. So declare an `export interface Env { … }` of your secrets by hand in `src/index.ts`. Type a secret that may genuinely be unset (one nobody has `secret put` yet) as optional and branch on it, rather than discovering its absence as a 401 later.
- **`unicorn/no-null` is on, and JSON speaks `null` — convert at the boundary.** Return/compare `undefined`, never `null`, in Worker source; `| null` in a *type* position is fine and is how you describe a wire shape. Map a fetched row's nulls to `undefined` with `?? undefined` where it is parsed, so the rest of the module never sees one, and let `JSON.stringify` drop the `undefined` keys on the way back out — an object of "only what changed" then serialises to exactly the PATCH body you want, with no filtering step. Two traps: **`typeof null === 'object'`**, so an object-shape guard must reject a bare JSON `null` explicitly or the next property read throws — loose `x == undefined` catches both without writing the banned literal; and in a **test fixture** you cannot write `null` either, so build wire-shaped fixtures from raw JSON text (`new Response('{"notes":null}')`, `JSON.parse('null')`) rather than object literals. The ban reaches test MATCHERS too — `expect(x).toEqual({ field: null })` is flagged the same as a source `null`. A single `const WIRE_NULL: unknown = JSON.parse('null')` deep-equals `null` in both places, so one sentinel serves as both the fixture value and the matcher's expected value (`workers/src/reader/*.test.ts`).
- **`worker.fetch` is optional on `ExportedHandler`.** The TypeScript type for `ExportedHandler<Env>` makes the `fetch` property optional (can be `undefined`). In tests, you must null-check before calling it: `const fetch = worker.fetch; if (!fetch) throw new Error(...)`. Alternatively, type the module's default export as the handler function directly.
- **Casting `new Request(...)` in unit tests.** The standard Web API `Request` constructor produces a `Request<unknown, CfProperties<unknown>>`, but `ExportedHandler.fetch` expects `Request<unknown, IncomingRequestCfProperties<unknown>>`. These are incompatible under `exactOptionalPropertyTypes: true`. Cast with `new Request(url) as unknown as Parameters<typeof fetch>[0]` — this is type-safe for unit tests since the CF-specific fields aren't used.
- **Avoid `async fetch()` when there is no `await`.** `@typescript-eslint/require-await` fires on an `async` function with no `await` expression. If your fetch handler is synchronous, declare it as `fetch(): Response { ... }` — the `ExportedHandler` type accepts both sync and async.
- **`ExportedHandler` fetch signature allows omitting unused parameters.** In TypeScript, you may omit trailing unused parameters: `fetch(): Response` is valid when the handler doesn't need `request`, `env`, or `ctx` — the cleanest option, since there's no placeholder to read past. When a param *can't* be dropped because a later one is used (e.g. `fetch(_request, env)`), prefix the unused one with `_`: the project's ESLint config sets `@typescript-eslint/no-unused-vars` with `argsIgnorePattern: '^_'` (matching TypeScript's `noUnusedParameters`, which already exempts `_`-prefixed params). So `_`-prefix is no longer a "workaround" — it's the supported convention; reach for it whenever a fixed signature forces an unused leading param.

---

## Version Gotchas (as of Wrangler v4, March 2025)

- **Service-worker syntax is legacy.** `addEventListener('fetch', event => { event.respondWith(...) })` still runs but is deprecated. Agents trained before ~2022 will generate this pattern. Always use `export default { async fetch(request, env, ctx) { ... } }`.
- **`wrangler publish` was removed in Wrangler v4.** Use `wrangler deploy`.
- **`node_compat = true` was removed in Wrangler v4.** Use `compatibility_flags = ["nodejs_compat"]`.
- **`wrangler generate` was removed.** Use `npm create cloudflare@latest`.
- **`getBindingsProxy()` was removed.** Use `getPlatformProxy()` for testing bindings in non-Worker environments.
- **`wrangler dev` now defaults to local mode in v4.** In v3 it defaulted to remote. Add `--remote` if you need live Cloudflare bindings during dev.
- **KV and R2 CLI commands now default to local in v4.** Add `--remote` to query production data.
- **`nodejs_compat` v2 is automatic with `compatibility_date >= 2024-09-23`.** You do not need to separately specify `nodejs_compat_v2` — specifying `nodejs_compat` is sufficient when the date is current.
- **`wrangler.jsonc` is the new scaffold default.** `npm create cloudflare@latest` generates `wrangler.jsonc`. Existing projects likely have `wrangler.toml`. Both work. Do not mix them in the same project (Wrangler reads only one).

> Sources: Cloudflare Workers docs — "Migrate from Wrangler v3 to v4" (2025-03-13), "Use the latest JavaScript
> features with Wrangler CLI v4" changelog — developers.cloudflare.com/workers (fetched June 2026)

---

## Canonical File Layout (alfred workers/ context)

```
workers/
  my-worker/
    src/
      index.ts          ← Worker entrypoint (export default { fetch })
    wrangler.toml        ← or wrangler.jsonc
    worker-configuration.d.ts  ← generated by `wrangler types` (do not hand-edit)
    tsconfig.json
    package.json
    .dev.vars            ← local secrets (gitignored)
```

**Minimal `wrangler.toml`** for the alfred LLM-gateway Worker:

```toml
name = "alfred-llm-gateway"
main = "src/index.ts"
compatibility_date = "2025-01-01"
compatibility_flags = ["nodejs_compat"]

[vars]
ENVIRONMENT = "production"

# Secrets (declared for documentation; values set via `wrangler secret put`):
# ANTHROPIC_API_KEY
# SUPABASE_URL
# SUPABASE_KEY
# ALFRED_API_KEY   ← the key callers must present
```

**Minimal TypeScript entrypoint** for the alfred LLM-gateway pattern:

```typescript
// src/index.ts
import { createClient } from "@supabase/supabase-js";
import Anthropic from "@anthropic-ai/sdk";

// Env is generated by `wrangler types` into worker-configuration.d.ts
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // 1. Validate caller API key
    const authHeader = request.headers.get("Authorization") ?? "";
    const provided = authHeader.replace(/^Bearer\s+/i, "");
    if (!(await timingSafeEqual(provided, env.ALFRED_API_KEY))) {
      return new Response("Unauthorized", { status: 401 });
    }

    // 2. Parse request
    const body = await request.json<{ prompt: string }>();

    // 3. Call LLM
    const anthropic = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    const message = await anthropic.messages.create({
      model: env.CLASSIFIER_MODEL, // a [vars] entry, not a literal — see the vars row above
      max_tokens: 1024,
      messages: [{ role: "user", content: body.prompt }],
    });

    // 4. (Optional) persist to Supabase
    const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_KEY);
    ctx.waitUntil(
      supabase.from("llm_calls").insert({ prompt: body.prompt, response: message.content })
    );

    // 5. Return result
    return new Response(JSON.stringify(message.content), {
      headers: { "Content-Type": "application/json" },
    });
  },
};

// Timing-safe string comparison using Web Crypto
async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ka, kb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(ka, kb);
}
```

> Note: never hard-code an Anthropic model id in a Worker — read it from `[vars]` as above, and
> look the current ids up in the `anthropic-api` skill rather than from memory. They change.

---

## What Was Deliberately Left Out (and Why)

- **Durable Objects** — stateful objects with their own storage; not needed for the alfred MVP. Would require a separate entrypoint class extending `DurableObject`.
- **KV / R2 / D1 bindings** — alfred uses Supabase as its database; native Cloudflare storage bindings are out of scope.
- **Cloudflare Queues / Workflows** — useful for durable async work; out of scope for the MVP LLM-gateway pattern.
- **Service bindings (Worker-to-Worker RPC)** — zero-cost inter-Worker calls; not relevant until alfred has multiple Workers that call each other.
- **Wrangler environments (`[env.staging]`)** — multi-environment config; left out to keep the skill focused. Note that vars and secrets are non-inheritable in environments — you must redeclare them per environment block.
- **`@cloudflare/vitest-pool-workers` testing** — runs tests inside the real Workers runtime; left out to keep scope tight. Highly recommended for production but is a separate topic.
- **Streaming LLM responses back to the client** — the pattern (return `new Response(stream.toReadableStream())`) works but was excluded to keep the example simple and focused on the validate-call-persist shape.
- **Hyperdrive** — connection pooling for Postgres; alfred uses Supabase's HTTP client, not a raw Postgres connection, so Hyperdrive doesn't apply.
