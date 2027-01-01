#!/usr/bin/env bash
# Boot the real Next app against the in-memory Supabase mock the E2E suite uses, run one of this
# folder's scripts against it, and tear it all down.
#
#   docs/demos/ALF-384-agent-tickets/with-app.sh <script.mjs> [screenshot-dir]
#
# Ports are the demo's own (mock 54334, app 3013 and 3014), never the E2E suite's (54331, 3000). The keys
# are the E2E harness's placeholders, not credentials.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SCRIPT="$HERE/$1"
SHOTS="${2:-$(mktemp -d)}"
SHOTS="$(mkdir -p "$SHOTS" && cd "$SHOTS" && pwd)"
cd "$HERE/../../../frontend"

export MOCK_SUPABASE_PORT=54334
export NEXT_PUBLIC_SUPABASE_URL=http://localhost:54334
export NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_mock
export SUPABASE_SERVICE_ROLE_KEY=sb_secret_mock
export INGEST_API_KEY=mock_ingest_key LEDGER_API_KEY=mock_ledger_key MCP_API_KEY=mock_mcp_key
# The mock's one login: a throwaway password minted per run, which both it and the scripts read.
export E2E_USER_EMAIL=demo@alfred.test E2E_USER_PASSWORD="$(node -e 'console.log(crypto.randomUUID())')"
export APP_URL=http://localhost:3013 KEYLESS_URL=http://localhost:3014 MOCK_URL=http://localhost:54334

# Unconditionally: Next inlines NEXT_PUBLIC_* at build time, and the E2E harness rebuilds .next
# against its own port, so a cached build would talk to the wrong mock.
npm run build >/dev/null 2>&1

node scripts/mock-supabase.mjs >/dev/null 2>&1 &
MOCK=$!
npm run start -- -p 3013 >/dev/null 2>&1 &
APP=$!
# The same build with MCP_API_KEY unset, to show the connector stays shut without it.
env -u MCP_API_KEY npm run start -- -p 3014 >/dev/null 2>&1 &
KEYLESS=$!
# `npm run start` spawns next-server as a grandchild: kill the whole tree.
kill_tree() {
  for child in $(pgrep -P "$1"); do kill_tree "$child"; done
  kill "$1" 2>/dev/null || true
}
cleanup() { kill_tree "$APP"; kill_tree "$KEYLESS"; kill_tree "$MOCK"; }
trap cleanup EXIT
wait_for() {
  local name="$1"
  shift
  for _ in $(seq 120); do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "with-app.sh: $name did not come up within 120s" >&2
  exit 1
}
wait_for "the mock backend" curl -sf "$MOCK_URL/__mock__/health"
wait_for "the app" curl -s -o /dev/null "$APP_URL/login"
wait_for "the app without a key" curl -s -o /dev/null "$KEYLESS_URL/login"

TZ=UTC node "$SCRIPT" "$SHOTS"
