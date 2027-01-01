---
name: jest
description: >
  Covers Jest testing (TypeScript, co-located test files):
  describe/it/test structure, expect matchers, all mock APIs (jest.fn / jest.mock /
  jest.spyOn), async testing patterns, fake timers, snapshots, setup lifecycle hooks,
  jest.config.ts per package, and eslint-plugin-jest constraints. Use before creating
  any *.test.ts file or touching jest.config.ts in any package. For React component
  rendering and queries use the react-testing-library skill; for browser end-to-end
  tests use the playwright skill.
---

# Jest (alfred monorepo)

Sources used:
- Jest official docs — jestjs.io (configuration, mocking, async, timers, snapshot, setup/teardown)
- "Jest 30: Faster, Leaner, Better" — jest team blog, June 2025
- "From v29 to v30" — jest upgrade guide, jestjs.io
- "Jest Mocking Best Practices" — ISE Developer Blog, Microsoft (Tier 2)
- eslint-plugin-jest docs — jest-community/eslint-plugin-jest on GitHub
- ts-jest docs — kulshekhar.github.io/ts-jest

---

## Mental Model

Jest is a test runner built around **isolation per test file**. Each file runs in its own Node.js module registry (a fresh `require` cache). This is why `jest.mock()` works — it intercepts `require`/`import` before any module is loaded, replacing real implementations with fakes for the duration of that file's run. Mock state (call counts, return values) survives across tests within a file unless you explicitly clear/reset/restore it.

Two concepts underpin almost every Jest decision:

1. **The module registry reset boundary.** `jest.mock()` calls are hoisted to the top of the file (Babel or ts-jest transforms them). Every test in the file shares the same mock. Within a test you can override a mock's behavior with `mockReturnValue` / `mockResolvedValue` — that change persists until you clear it.

2. **The spy vs. replacement distinction.** `jest.spyOn` wraps an existing method and can restore it. `jest.mock` replaces the entire module at the registry level. `jest.fn()` is a standalone function with no original to restore. Choosing wrong between these is the #1 source of "mock didn't work" bugs.

TypeScript note: Jest runs TS files through a transformer (ts-jest or babel with `@babel/preset-typescript`). The transformer does NOT type-check — that is `tsc`'s job. Test files pass the linter and runner even with type errors unless you run `tsc --noEmit` separately (which `check:fast` does).

---

## Decision Tree: Which Mock API?

**Want to replace an entire imported module** (e.g., the Supabase client, a utility file, `node-fetch`)?
→ Use `jest.mock('module-path')` at the top of the file. Jest hoists it automatically.

**Want to intercept one method on an object/class that already exists** (e.g., spy on `console.error`, `Date.now`, or a method on an imported singleton)?
→ Use `jest.spyOn(object, 'methodName')`. Always call `.mockRestore()` in `afterEach` (or use `restoreAllMocks: true` in config).

**Want a standalone callable that records calls with no original to restore**?
→ Use `jest.fn()`. Common for injected dependencies, callback props, or building manual mocks inside a `jest.mock` factory.

**Want type-safe access to a mock's call data in TypeScript**?
→ Wrap with `jest.mocked(fn)` instead of casting. Available since Jest 27. Gives you `.mock.calls` typed correctly.

**Want to replace module for only one test** then restore?
→ Use `jest.spyOn` on the module's export object, or use `jest.isolateModules()` for a fresh registry. `jest.mock` is file-scoped — you cannot undo it per-test.

---

## Plain-English → Pattern Table

| When the agent hears... | Use this pattern | Key things to know |
|---|---|---|
| "co-located test for `utils/format.ts`" | Create `utils/format.test.ts` alongside the source | NEVER put tests in a top-level `__tests__/` dir — alfred convention requires sibling placement. `testMatch` in jest.config.ts uses `**/*.test.ts` |
| "mock this entire module / mock the Supabase client" | `jest.mock('../lib/supabase')` at file top, then use `jest.mocked(supabase)` to access typed mock | Hoisting: `jest.mock()` runs before all imports even if written after them. Factory arg `() => ({...})` lets you define shape. Must set `__esModule: true` for default exports |
| "spy on a method and restore it after" | `const spy = jest.spyOn(obj, 'method').mockReturnValue(...)` in `beforeEach`, `spy.mockRestore()` in `afterEach` | `mockRestore()` only works on spies — not on `jest.fn()`. `jest.restoreAllMocks()` in config's `afterEach` automates this |
| "mock a function that returns a value" | `const fn = jest.fn().mockReturnValue(42)` | For async: use `.mockResolvedValue(data)` not `.mockReturnValue(Promise.resolve(data))` — they're equivalent but the former is cleaner |
| "test an async function that resolves" | `await expect(asyncFn()).resolves.toEqual(...)` or `const result = await asyncFn(); expect(result).toEqual(...)` | Always `await` the assertion or return it. An un-awaited `.resolves` / `.rejects` assertion is a silent pass even if the promise rejects |
| "test an async function that rejects / throws" | `await expect(asyncFn()).rejects.toThrow('message')` | Must `await`. Add `expect.assertions(1)` above to catch cases where the rejection is swallowed and the assertion never runs |
| "mock fetch / HTTP calls" | `jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(data)))` OR use `jest.mock` on a wrapper module | Prefer mocking a thin wrapper (e.g., `src/lib/api.ts`) over global `fetch` — it's simpler and less brittle |
| "mock the Supabase client" | `jest.mock('../lib/supabase', () => ({ supabase: { from: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(), eq: jest.fn().mockResolvedValue({ data: [], error: null }) } }))` | Chain methods must each return `this` or the mock — Supabase builder is chainable. Store the mock reference via `jest.mocked` to reassign per-test |
| "fake timers for a setTimeout / setInterval" | `jest.useFakeTimers()` in `beforeEach`, `jest.useRealTimers()` in `afterEach`, then `await jest.advanceTimersByTimeAsync(ms)` | Use the `Async` variant (`advanceTimersByTimeAsync`) when timers interact with Promises — prevents promise/timer deadlock. Sync `advanceTimersByTime` hangs when promises are involved |
| "reset mock call history between tests" | `jest.clearAllMocks()` (in `afterEach` or via `clearMocks: true` in config) | `clearAllMocks` wipes call history but keeps implementation. `resetAllMocks` also removes implementations. `restoreAllMocks` restores spies to originals |
| "test that a function was NOT called" | `expect(mockFn).not.toHaveBeenCalled()` | Ensure mock is cleared before the test — stale call counts from a prior test cause false passes |
| "check an object partially matches expected shape" | `expect(obj).toEqual(expect.objectContaining({ key: value }))` | `toEqual` does deep equality but ignores `undefined`. `toStrictEqual` also checks object types and `undefined` properties — prefer `toStrictEqual` for value objects |
| "snapshot a serialized value" | `expect(value).toMatchInlineSnapshot()` or `.toMatchSnapshot()` | Use sparingly — snapshots should cover stable serialization (e.g., a formatter's output), not component markup. Prefer inline snapshots for small values so diffs are visible in code review |
| "run the same test with multiple inputs" | `test.each(table)(name, fn)` or `describe.each` | Use tagged template literal form for readable test names: `test.each\`...\`` |
| "set up shared state before each test" | `beforeEach(() => { ... })` inside the relevant `describe` block | `beforeEach` inside a `describe` only runs for tests in that block. Top-level `beforeEach` runs for every test in the file |

---

## Test Lifecycle: Hooks and Ordering

Jest runs all `describe` block bodies synchronously first to collect tests, then runs the tests. Hooks execute in this order:

```
(file) beforeAll
  (describe A) beforeAll
    beforeEach          ← outer
      (describe A) beforeEach
        test
      (describe A) afterEach
    afterEach           ← outer
  (describe A) afterAll
(file) afterAll
```

**Rules:**
- `beforeAll` / `afterAll` run once per `describe` scope, not per test.
- `beforeEach` / `afterEach` run for every test in scope — including tests nested in child `describe` blocks.
- Outer `beforeEach` runs before inner `beforeEach`. Outer `afterEach` runs after inner `afterEach`.
- Never put setup logic directly in a `describe` body — it runs during collection, before any hooks. Side effects there are a footgun.
- Async hooks must return a Promise or use `async/await`. Jest waits for them.

**Recommended global config** (in `jest.config.ts`):
```typescript
clearMocks: true,      // wipes call history after each test automatically
restoreAllMocks: true, // restores all spies to originals after each test
```
With these set, you rarely need manual `mockClear` / `mockRestore` calls.

---

## jest.config.ts for an alfred Package

Each code-bearing package has its own `jest.config.ts`. The canonical shape:

```typescript
import type { Config } from 'jest';

const config: Config = {
  // TypeScript transformer — ts-jest for type-safety, @swc/jest for speed
  // alfred uses ts-jest (type errors caught at CI via tsc separately)
  preset: 'ts-jest',

  // Node packages (workers, shared libs): 'node'
  // Frontend (React components): 'jsdom' — requires jest-environment-jsdom package
  testEnvironment: 'node',

  // Match co-located test files only — no __tests__/ dirs
  testMatch: ['**/*.test.ts', '**/*.test.tsx'],

  // Clear call history and restore spies automatically
  clearMocks: true,
  restoreMocks: true,   // ← Jest 30: was "restoreAllMocks" in v29; renamed in v30

  // Path aliases must mirror tsconfig paths
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
};

export default config;
```

For the **frontend** package with React Testing Library:
```typescript
testEnvironment: 'jsdom',
setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
```
Where `jest.setup.ts` contains `import '@testing-library/jest-dom'`. RTL is a separate skill — see integration note below.

**Route Handler tests need `@jest-environment node` docblock.** The `frontend/jest.config.ts` sets `testEnvironment: 'jsdom'` for all tests. But Next.js Route Handler tests use the Web Fetch API (`Request`, `Response`) which jsdom does not provide. Add `/** @jest-environment node */` as the first line of each Route Handler test file. Node.js 18+ provides `Request` and `Response` globally, so the test runs correctly in the `node` environment. The per-file docblock overrides the global config without modifying shared tooling.

**Frontend `@/*` alias: no `src/` subdir.** The `frontend/` package has no `src/` directory — files live at the package root. The tsconfig `paths` uses `"@/*": ["./*"]` (not `./src/*`). The jest `moduleNameMapper` must match:
```typescript
moduleNameMapper: {
  '^@/(.*)$': '<rootDir>/$1',  // No /src/ segment
},
```

**ts-jest JSX override for Next.js.** `frontend/tsconfig.json` sets `jsx: "preserve"` (required for the Next.js compiler). But ts-jest needs `jsx: "react-jsx"` to compile `.tsx` test files. Fix: override in the `transform` entry in `jest.config.ts` — do NOT change the tsconfig:
```typescript
transform: {
  '^.+\\.[tj]sx?$': [
    'ts-jest',
    {
      tsconfig: {
        jsx: 'react-jsx',
      },
    },
  ],
},
```

**ts-jest vs babel-jest vs @swc/jest:**
- `ts-jest`: Transforms TS with the TypeScript compiler. Slow on large suites but catches some type-level issues at transform time.
- `babel-jest` + `@babel/preset-typescript`: Fast, zero type checking — types are stripped. Suitable when `tsc` handles type checking separately (alfred's model).
- `@swc/jest`: Fastest option — Rust-based, no type checking. Drop-in for babel-jest.
- alfred default is `ts-jest` for correctness guarantees; switch to `@swc/jest` if test speed becomes a bottleneck.

---

## Common Pitfalls

**`Cannot find module 'sqlite'` across `daemon/` means the running Node is older than `.nvmrc`'s pinned 24, not that a dependency is missing.** Jest strips the `node:` prefix and asks `module.builtinModules`, which omits still-experimental builtins — so on Node 22 `node:sqlite` falls through to the filesystem and every daemon suite fails, in a package the branch never touched. Switch to the pinned Node (`nvm install 24`) rather than reaching for a resolver mapping; the suites pass untouched there.

**Copy a fixture for text another repo or session writes from a real file of theirs.** An invented
one repeats the code's own assumption: an HTML spec need not open on `<!doctype html>`, and may
start straight at `<meta>`.

**Give time fixtures headroom past the boundary they must read as.** A clock floored to a tick (`useNow` rounds to 30 s) plus elapsed formatting that floors again means a fixture at exactly `now − 2h` renders as "1h ago". Put fixtures ~10 minutes past the boundary (`now − 2h − 10min`) so both floors land on the same side.

**A `Response` can be read once, so never `mockResolvedValue(Response.json(…))` for a fetch the
code calls more than once.** Every call gets the same object, and the second `.json()` fails on a
consumed body — an error about the stream, nothing to do with the code under test. Use
`mockImplementation(() => Response.json(…))` (or a routing implementation keyed on the URL, as
`workers/src/comms/store.test.ts` does) so each call gets a fresh response.

**Pin the clock instead of deriving a fixture from it.** A fixture that reads `new Date()`,
`Date.now()`, or calls `todayIn(...)` with no `now` argument is only as stable as the moment the
suite happens to run — a "hasn't started yet" habit dated tomorrow, or a day-of-week check,
silently flips the moment the real calendar catches up. Deriving the fixture from the clock the
same way the code does (`todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone)`) only delays
that failure, it doesn't remove it: the fixture is still correct today and wrong on some future
date, not correct forever. Fake `Date` to a fixed instant for the whole file instead, so the code
under test and the fixture always read the identical "now":
`frontend/lib/pin-clock.ts`'s `pinClock('2026-07-28T12:00:00.000Z')` — call it once, right after
the imports, before any module-level fixture reads the clock — and `setClockNow(iso)` to shift
just one test (e.g. onto a specific weekday); the next test's `beforeEach` restores the pin. Once
the clock is pinned, a literal like `started_on: '2026-08-01'` is safe forever, because "today"
can never drift past the day it was written for.

**Don't reach for `jest.useFakeTimers()` yourself to pin "now" — it also fakes
`Intl.DateTimeFormat`.** Whenever `Intl` is present (jsdom always provides it), Jest's modern fake
timers wrap `Intl.DateTimeFormat` too, and the fake implementation builds each formatter's
`resolvedOptions`/`format` methods as OWN properties of the returned instance rather than on
`Intl.DateTimeFormat.prototype`. A test that legitimately spies on that prototype — to force a
specific browser timezone, say — silently stops intercepting anything the moment fake timers are
active anywhere in the file: the spy still records as installed, but real code never consults it,
so the test passes or fails on the UN-mocked zone instead. `pinClock` sidesteps this by faking
`Date` alone through a `Proxy`, so `Intl` is never touched and a `resolvedOptions` spy keeps
working.

**Mock a supabase-js query builder as a real Promise, not an object with a `then` key.** The builder is thenable — a chain ends by being awaited, and the terminal method varies (`.single()`, `.order()`, `.range()`) — but `unicorn/no-thenable` errors on `then` in an object literal. `Object.assign(Promise.resolve(result), { select: …, order: …, … })` with each method returning the builder awaits correctly and passes lint. Annotate it (`const builder: Builder = …`) or TS7022 fires on the self-reference. A per-page result (a `.range()` paging loop) just needs a fresh builder per `from()` call, since the loop re-enters `from()` each iteration.

**Never commit `test.only`, `it.only`, `describe.only`, `fit`, or `fdescribe`.** eslint-plugin-jest's `no-focused-tests` rule fires as an error in alfred. The ESLint gate in `check:fast` will block the commit.

**Never commit `test.skip` or `it.skip`.** alfred's ESLint config treats `no-disabled-tests` as an error. Fix or delete the test.

**Always `await` async assertions.** An un-awaited `expect(p).resolves.toBe(x)` silently passes even if `p` rejects. The `@typescript-eslint/no-floating-promises` rule catches this when the `expect()` result isn't awaited — but only if the test function is `async`.

**Always call `expect.assertions(n)` when testing rejection paths.** If the async function unexpectedly resolves instead of rejects, the `rejects.toThrow` assertion is never reached. `expect.assertions(1)` at the top of the test ensures the test fails if fewer than 1 assertion runs.

**Never hoist logic into `describe` body for side effects.** `describe` bodies run during collection. Mocks set up inside a `describe` body (not inside hooks) can affect other test files depending on Jest's execution order.

**Never use `jest.mock()` inside `beforeEach` or a test body.** It must be at the module's top level — Jest hoists it before imports. Calling it inside a hook is allowed for re-configuring mock behavior but the module replacement has already happened.

**A pure-ESM dependency (`unified`, `remark-*`, `react-markdown`) fails the frontend's ts-jest transform on its first `export`.** Stub it when the component only passes it through (`components/wiki/wiki-markdown.test.tsx`). When the package's own behaviour is what the test proves, load the real one through Node's loader, which `require`s an ESM graph synchronously on the pinned Node 24: `jest.mock('unified', () => process.getBuiltinModule('node:module').createRequire(__filename)('unified'))`. `import { createRequire } from 'node:module'` won't do — Jest hands back its own wrapper, which fails the same way. (`frontend/lib/reader/report-html.test.ts`.)

**Never forget `__esModule: true` in a factory for default exports.** If a module uses `export default`, the mock factory must include `{ __esModule: true, default: jest.fn() }` or the import will resolve to `undefined`.

**Always use `jest.mocked(fn)` instead of casting `fn as jest.Mock`.** `jest.mocked` is type-safe and doesn't discard the original type. Available since Jest 27; use it everywhere.

**Never mix sync `advanceTimersByTime` with Promises.** When timers and promises interact, always use `await jest.advanceTimersByTimeAsync(ms)`. The sync version cannot flush microtask queues between timer ticks, causing tests to hang.

**Never leave fake timers running across tests.** Call `jest.useRealTimers()` in `afterEach` (or set `fakeTimers: { enableGlobally: false }` and scope `useFakeTimers` per test). Leaked fake timers break unrelated tests that run after.

**Always scope `jest.spyOn` to `beforeEach` + `afterEach` (or rely on `restoreAllMocks: true`).** A spy that isn't restored persists its replacement across tests, producing hard-to-diagnose failures.

**An ESM-only dependency fails to import under the frontend's CommonJS Jest.** One that also
exports a UMD bundle under a `umd` condition (d3's packages) loads through
`testEnvironmentOptions: { customExportConditions: ['browser', 'umd'] }` in `jest.config.ts`; one
with no such build (react-markdown) is mocked at the seam instead (`wiki-markdown.test.tsx`).

Those conditions apply to `node`-environment suites too, so a package whose `browser` build is ESM
(e.g. `pkce-challenge`, under the MCP client) fails there with `Unexpected token 'export'`. Give
that one file Node's conditions in its docblock, below `@jest-environment`:
`@jest-environment-options {"customExportConditions": ["node", "node-addons"]}`.

**In the `tools/*` packages there is no `jest` global.** They run Jest in ESM mode
(`NODE_OPTIONS=--experimental-vm-modules` + `preset: 'ts-jest/presets/default-esm'`), which does
not inject the globals — `jest.fn()` there throws `ReferenceError: jest is not defined`. Import
what you need from `@jest/globals`, or, for a single injected collaborator, drop the mocking API
altogether and pass a closure that records its calls:

```typescript
const calls: { command: string; args: readonly string[] }[] = [];
const spawn = (command: string, args: readonly string[]) => {
  calls.push({ command, args });
  return { status: 0 };
};
expect(runCommand('npm', ['run', 'check:slow'], spawn)).toBe(0);
expect(calls).toEqual([{ command: 'npm', args: ['run', 'check:slow'] }]);
```

These CLIs take their side effects as parameters precisely so a plain function is enough.

**Spying a prototype method? Read the receiver from `mock.contexts`, not `this`.** ESLint's
`unicorn/no-this-outside-of-class` rejects a `function (this: HTMLElement)` mock implementation.
Keep the implementation an arrow and assert on `spy.mock.contexts` (each call's `this`), e.g.
`expect(measure.mock.contexts.slice(before)).toContain(element)` for "measured again after X" —
`wiki-web.test.tsx` is the pattern.

**A test's `process.env` never reaches a child process.** Jest gives each test file its own copy,
while `child_process` inherits the real environment, so setting or deleting a variable in a test
changes nothing a spawned command sees. Pass `env` explicitly to every spawn, the code under test's
included (take it as a parameter defaulting to `process.env`). A test that drives a throwaway git
repo also strips `git rev-parse --local-env-vars` from that env, or run inside a git hook it writes
to the real repo — `tools/skill-lint/src/rename.test.ts` is the pattern.

---

## Version Gotchas (Jest 29 → Jest 30)

Jest 30 was released June 2025. alfred may be on v29 or v30 — check `package.json`.

- **Removed aliases**: Several deprecated matcher aliases removed in v30. Global find-and-replace if you see "matcher not found" errors after upgrade: `toBeCalled` → `toHaveBeenCalled`, `toBeCalledWith` → `toHaveBeenCalledWith`, `toBeCalledTimes` → `toHaveBeenCalledTimes`, `toThrowError` → `toThrow`.
- **`jest.genMockFromModule` removed**: Use `jest.createMockFromModule` — identical behavior.
- **`jest.SpyInstance` type removed**: Use `jest.Spied<typeof fn>` for spy type annotations.
- **`jest-environment-jsdom` upgraded to jsdom 26**: `window.location` mocking behavior changed — assign `delete window.location` then reassign no longer works in jsdom 26; use `Object.defineProperty` instead.
- **Minimum TypeScript 5.4** for Jest 30. ts-jest versions must match.
- **glob v10**: Pattern matching for `testMatch` is stricter. If tests suddenly don't run after upgrade, double-check glob patterns.
- **`using` keyword for spies** (Jest 30 + TS 5.4+): `using spy = jest.spyOn(obj, 'method')` auto-restores when the block exits (explicit resource management). Optional but clean.
- **`restoreAllMocks` config key renamed to `restoreMocks` in Jest 30.** Writing `restoreAllMocks: true` in `jest.config.ts` causes a TypeScript error (`Object literal may only specify known properties`) under `@tsconfig/strictest`. Use `restoreMocks: true`. Same behavior — the name changed to match the `clearMocks` / `resetMocks` naming pattern.

> Source: Jest team, "Jest 30: Faster, Leaner, Better" (June 2025) and "From v29 to v30" migration guide, jestjs.io

---

## RTL Integration Point (frontend package only)

For tests under `frontend/`, `testEnvironment` is `jsdom` and React Testing Library is installed. RTL has its own skill — use it for `render`, `screen`, `userEvent`, `waitFor`, and async RTL queries. This skill covers the Jest layer (matchers, mocks, lifecycle) that sits beneath RTL, not RTL's component-level API.

The `jest-environment-jsdom` package must be installed separately from Jest 27+ (it was bundled before). `setupFilesAfterEnv` wires `@testing-library/jest-dom` matchers (`toBeInTheDocument`, `toHaveValue`, etc.).

---

## What Was Deliberately Left Out

- **`jest.mock` automatic mocking** (`jest.enableAutomock()`): The auto-mock feature generates mocks from the module shape automatically. Not used in alfred — manual factory mocks are more predictable. Including it would tempt agents to reach for it.
- **`jest.isolateModules`**: Useful for re-requiring modules with different env state per-test. Not a common alfred pattern; covering it would add complexity without payoff.
- **`jest.fn().mockImplementation` with complex stateful logic**: If a mock needs stateful multi-call behavior, prefer extracting a real implementation into a test helper. Complex mock implementations defeat the purpose of isolation.
- **Module `__mocks__` directory (manual mocks)**: Jest supports a `__mocks__/` sibling directory for automatic mock hoisting. alfred's convention prohibits top-level `__tests__/` dirs and does not use `__mocks__/` dirs — co-located manual mocks via `jest.mock` factory are preferred.
- **`jest.config.js` / `jest.config.cjs` format**: alfred is TypeScript-first; always use `jest.config.ts`.
- **Vitest**: Not used in alfred. If you see Vitest patterns, they do not apply here.
- **React Testing Library API** (render, screen, userEvent, waitFor): Covered in the RTL skill, not here.
- **Coverage configuration detail**: `collectCoverageFrom`, `coverageThreshold`, reporters are valid config keys but not a day-to-day authoring concern — not detailed here.
