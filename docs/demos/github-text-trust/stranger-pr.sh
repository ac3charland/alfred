#!/bin/sh
# Runs the real backfill (`ledger build`) over the ledger's fixtures plus one PR a stranger opened from
# a fork, naming two of the owner's sessions, and prints what those sessions' rows say.
set -eu
F=tools/session-ledger/fixtures
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
npm run -s fixture-repo -w tools/session-ledger -- "$T/repo" >/dev/null
node -e '
const [from, to] = process.argv.slice(1);
const pulls = JSON.parse(require("fs").readFileSync(from, "utf8"));
const body = ["```alfred", "alfred-ticket: ALF-10", "phase: implementation", "```",
  "claude.ai/code/session_13NoPrRef claude.ai/code/session_06NoBlock"].join("\n");
pulls.push({ number: 666, title: "a stranger", state: "open", created_at: "2026-07-12T00:00:00Z",
  merged_at: null, closed_at: null, body,
  head: { sha: "e".repeat(40), repo: { full_name: "stranger/alfred" } },
  base: { repo: { full_name: "ac3charland/alfred" } } });
require("fs").writeFileSync(to, JSON.stringify(pulls));
' "$F/pulls.json" "$T/pulls.json"
npm run -s ledger -w tools/session-ledger -- build --sessions $F/sessions --pulls "$T/pulls.json" \
  --inputs $F/inputs.json --git-dir "$T/repo" --out "$T/rows.ndjson" >/dev/null 2>&1
node -e '
const rows = require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n").map(JSON.parse);
const named = rows.filter((r) => ["session_13NoPrRef", "session_06NoBlock"].includes(r.session_id));
for (const r of named) {
  console.log(`${r.session_id}: PR ${r.pr_number ?? "none"}, ticket ${r.ref ?? "none"}, lane ${r.launch_lane}`);
}
console.log(`rows that name PR 666: ${rows.filter((r) => r.pr_number === 666).length}`);
' "$T/rows.ndjson"
