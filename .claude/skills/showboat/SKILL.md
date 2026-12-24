---
name: showboat
description: >
  Builds and verifies a "demo doc" via the tools/showboat CLI (`npm run demo -- <command>`): init,
  note, exec, image, video, pop, verify, extract and pr-link, plus the markdown format they write.
  Use when running a demo command, when one refuses a write or `verify` reports a mismatch, or when
  editing tools/showboat. Trigger on: "showboat", "npm run demo", "verify the demo", "demo verify
  failing", "pr-link", "demo CLI". For deciding what a demo must show and capturing it, use the
  create-demo skill.
---

# showboat — the demo-doc CLI

`tools/showboat` is a small, **self-contained** TypeScript CLI (modeled on Simon Willison's
[showboat](https://github.com/simonw/showboat)) that builds a markdown **demo doc**: commentary,
executed commands with their captured output, and images. It runs on Node alone, with no network and
no environment-specific setup. What a demo has to show, and how to capture it, is the `create-demo`
skill's job.

## Running it

Always go through the root script, never the tool directly:

```bash
npm run demo -- <command> [args]
```

Paths resolve from the repo root, where you run npm.

### Where a doc lives

Each doc gets its **own folder**, named for the feature: `docs/demos/<feature>/<name>.md`, with its
images beside it. `init` creates the folder and stamps the current branch into the doc's front matter
(`branch: <name>`; override with `--branch <name>`, handy on a detached HEAD). `demo-lint` enforces
both at pre-push: no loose files in `docs/demos/`, and a doc that claims the branch.

## Commands

| Command | What it does |
| --- | --- |
| `init <file> <title> [--branch <name>]` | Start a new doc (H1 title + ISO timestamp). Records the current branch in YAML front matter so `demo-lint` accepts a semantically-named folder; `--branch` overrides the detected branch. |
| `note <file> [text]` | Append commentary. Reads stdin if `text` is omitted. Refuses a secret. |
| `exec <file> <lang> [code]` | Run code, capture output, append both. Echoes the output and **exits with the command's exit code**. Reads stdin if `code` is omitted. Refuses a secret in the code (without running it) or in the output. |
| `image <file> <path \| '![alt](path)'>` | Copy an image next to the doc and embed it. Only PNG/GIF/JPEG/WebP (by signature) or SVG text; anything else exits 2. |
| `video <file> <webm> [alt]` | Convert a Playwright `.webm` recording to an animated **GIF** (≤ 640px wide, 15fps; in WASM, no system `ffmpeg`), save it next to the doc, embed it as an image, and **delete the `.webm`**. GitHub renders GIFs inline but not `.webm`. |
| `pop <file>` | Remove the most recent entry (an exec drops its code *and* output). Use after a command errored and you don't want it in the doc. |
| `verify <file> [--output <new>]` | Re-run every exec block and diff against the recorded output. Exit 1 on any mismatch, 0 if all match. `--output` writes a refreshed copy. |
| `extract <file> [--filename <name>]` | Print the `showboat` commands that recreate the doc. |
| `pr-link <file>` | Print the live, clickable GitHub **blob** link for the doc — owner/repo from `origin`, branch from `HEAD` — to paste into the PR body. |

Global: `--workdir <dir>` sets the directory exec blocks run in (default: cwd).
`--version`, `--help`.

**Multi-line commentary:** `\n` inside a double-quoted `note` argument reaches the doc as
the literal two characters. Pipe the text in on stdin (a quoted heredoc), use a
`$'para one\n\npara two'` bash string, or make one `note` call per paragraph.

**Every command appends, so revise by hand.** Editing a note's prose or a table in the markdown is
fine; never hand-edit an `output` block, re-run it (`verify --output`).

**`image` takes no caption argument** — every word after `<file>` is joined into the *path*,
so a trailing caption produces `ENOENT: … 'shot.png My caption'`. Put the caption in a `note`
immediately before the `image`.

**Give `image` a source outside the doc's folder.** It *copies* the file in under a derived name
(`<doc-stem>-image-<n>.<ext>`), so a source already there is a self-copy and dies on `copyFileSync`.

**To replace a published image, overwrite its PNG in place** (`<doc-stem>-image-<n>.png`). A second
`image` only appends a new embed and leaves the old one pointing at the stale shot.

`exec` languages: `bash`/`sh`/`shell`/`zsh`/`console` (and anything unrecognized)
run through the system shell; `node`/`js`/`javascript` run via `node -e`;
`python`/`python3` via `python3 -c`. Prefer `bash` and `node` so `verify` works in
every environment.

**The `bash` tag is a syntax highlight, not an interpreter — the block runs under
`/bin/sh`** (dash on Linux). A bashism prints `Bad substitution` *to the captured
output* and the block carries on, so the doc ships a wall of errors and `verify`
still passes because it reproduces them exactly. Array slicing (`"${@:2}"`), `+=(…)`
on an array, and `<<<` are the ones that bite; `shift` + `"$@"`, functions,
`${v:-default}` and `$( )` are all fine. A script the block *invokes* keeps its own
`#!/usr/bin/env bash`, so only the block body is constrained.

**Every write refuses a secret** (exit 1, nothing written): a doc that would hold a secret pattern, or
the value of a credential from the environment or the repo's gitignored env files. `exec` also refuses
before running the command. See the `secret-scan` skill.

## Linking the demo in the PR

The PR body needs a **clickable** link that opens the doc rendered, screenshots and all, not a bare
path. Generate it:

```bash
npm run demo -- pr-link docs/demos/<feature>/<name>.md
# → 📝 **Demo:** [docs/demos/…/<name>.md](/<owner>/<repo>/blob/<branch>/docs/demos/…/<name>.md)
```

It takes `<owner>/<repo>` from `origin` and `<branch>` from `HEAD`. Paste it as is with the `gh` CLI;
the GitHub MCP tools can turn it into inline code, so there link the demo's folder instead (`gh-cli`
skill). If the branch already has a PR without the link, add it.

## How `verify` works (and how to keep it green)

`verify` re-executes each exec block in the doc's workdir and compares the fresh
output to what's recorded; image and note entries are skipped. Keep demos
reproducible:

- Prefer deterministic commands. Pipe noisy output through `tail`/`head`/`grep`,
  or `sort` it, so it's stable.
- Avoid timestamps, random ports, absolute temp paths, and anything machine- or
  time-specific in captured output.
- Color is already disabled (the runner sets `NO_COLOR`/`FORCE_COLOR`), so you
  don't need to.
- **Node deprecation warnings on stderr are non-deterministic** — `exec` captures
  stdout **and** stderr, and a `DEP0040`-style warning (e.g. the `punycode` notice that
  fires when running `node tools/showboat/src/cli.ts …`) prints `(node:<pid>) …` with a
  PID that changes every run, so `verify` diffs forever. When you only care about a
  command's stdout/result, redirect its stderr (`… 2>/dev/null`) in the `exec` block.
- **Nothing re-runs `verify` for you, so a committed doc rots silently.** Change behaviour an
  existing demo captured — or a *shared* harness several demos drive
  (`docs/demos/llm-inbox-classifier/sweep-harness.mjs`) — and its recorded output goes on
  claiming something that no longer happens, ungated. `verify --output <new>` every doc that
  exercises the code you touched, and commit the refreshed output with the change.
- **A green `verify` means "reproducible", not "worked".** A block whose command *failed*
  reproduces its failure exactly, so `verify` passes on it and a broken capture ships as
  evidence — `docs/demos/pr-ratio/pr-ratio.md` still carries a `sed: can't read …` in place of
  the query dump it meant to show. `verify` can't catch this; **read each captured output**
  and confirm it says what the surrounding prose claims.
- **Don't put a triple-backtick fenced code block inside a `note`.** Notes are raw
  markdown, so an embedded fence is reparsed as an `exec` block on the next load —
  it injects a stray empty `output` block, and `verify` will then try to *run* that
  text. Show a command you're only mentioning with **inline** backticks; run a
  command for real with `exec`.

## Markdown format

```markdown
# Title

*2026-06-10T12:00:00.000Z*

A note.

```bash
echo hi
```

```output
hi
```
```

This matches upstream showboat closely, so a doc here could later be re-driven by
the real Go binary if we ever vendor it.

## Maintaining the tool (gotchas)

The CLI is run straight from TypeScript source via Node's native type-stripping
(`node tools/showboat/src/cli.ts`) — there is **no build step**. That imposes
constraints when editing `tools/showboat/src/`:

- **Import local modules with the explicit `.ts` extension** (`./document.ts`).
  Node's loader throws `ERR_MODULE_NOT_FOUND` on extensionless relative imports.
  `tsconfig` sets `allowImportingTsExtensions` + `noEmit`; the package ESLint
  config sets `import/extensions` to require `ts: 'always'`; Jest strips the `.ts`
  via `moduleNameMapper` so it resolves the same module at test time.
- **Erasable syntax only** — no `enum`, `namespace`, parameter properties, or
  `import =`. `tsconfig` enforces this with `erasableSyntaxOnly: true`.
- **No `process.exit()`** — `unicorn/no-process-exit` forbids it (and it can
  truncate piped output). Return an exit code from `main` and set
  `process.exitCode` instead.
- **Quote `exec` code carefully.** It's one shell string; wrap multi-word code in
  quotes. `extract` already POSIX-quotes regenerated commands.
- Tests run under ts-jest ESM: `npm run test -w tools/showboat` sets
  `NODE_OPTIONS=--experimental-vm-modules`.
- **A `video` that writes its GIF and then hangs** has lost the `ffmpeg.exit()` teardown. That, the
  pinned v0.11 ffmpeg and the hidden `fetch` are explained in `src/ffmpeg.ts`.

Everything is gated by the package's own `check:fast` (typecheck → lint → format →
test), which the root fan-out runs on every commit.
