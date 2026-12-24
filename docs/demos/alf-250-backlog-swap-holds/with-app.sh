#!/usr/bin/env bash
# Boot the real Next app against the in-memory Supabase mock the E2E suite uses, run
# backlog-swap.mjs against it, and tear everything down again.
#
#   docs/demos/alf-250-backlog-swap-holds/with-app.sh
#
# Ports are the demo's own (mock 54351, app 3031), never the E2E suite's (54331, 3000).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE/../../../frontend"

export MOCK_SUPABASE_PORT=54351
export NEXT_PUBLIC_SUPABASE_URL=http://localhost:54351
export NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_mock
export SUPABASE_SERVICE_ROLE_KEY=sb_secret_mock
export APP_URL=http://localhost:3031 MOCK_URL=http://localhost:54351

# Unconditionally: Next inlines NEXT_PUBLIC_* at build time, so a cached build would talk to
# the wrong mock.
npm run build >/dev/null 2>&1

node scripts/mock-supabase.mjs >/dev/null 2>&1 &
MOCK=$!
npm run start -- -p 3031 >/dev/null 2>&1 &
APP=$!
# `npm run start` spawns next-server as a grandchild, so kill the whole tree.
kill_tree() {
  for child in $(pgrep -P "$1"); do kill_tree "$child"; done
  kill "$1" 2>/dev/null || true
}
trap 'kill_tree "$APP"; kill_tree "$MOCK"' EXIT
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

node --no-warnings "$HERE/backlog-swap.mjs"
