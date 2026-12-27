#!/usr/bin/env bash
# Boot the real Next app against the in-memory Supabase + stand-in Instapaper the E2E suite uses,
# run `send-contract.mjs` against it, and tear everything down again.
#
#   docs/demos/alf-289-further-reading/with-app.sh
#
# The four INSTAPAPER_* values are the E2E suite's fakes; INSTAPAPER_API_URL points the route at
# the mock process, whose `folders/list` answers one "To Reader" folder (id 77) and which records
# every `bookmarks/add` it is sent. Ports are the demo's own (mock 54333, app 3012).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE/../../../frontend"

export MOCK_SUPABASE_PORT=54333
export NEXT_PUBLIC_SUPABASE_URL=http://localhost:54333
export NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_mock
export SUPABASE_SERVICE_ROLE_KEY=sb_secret_mock
export INGEST_API_KEY=demo-ingest-key
export INSTAPAPER_CONSUMER_KEY=mock-consumer-key
export INSTAPAPER_CONSUMER_SECRET=mock-consumer-secret
export INSTAPAPER_ACCESS_TOKEN=mock-access-token
export INSTAPAPER_ACCESS_TOKEN_SECRET=mock-access-token-secret
export INSTAPAPER_API_URL=http://localhost:54333
export APP_URL=http://localhost:3012 MOCK_URL=http://localhost:54333

# Unconditionally: Next inlines NEXT_PUBLIC_* at build time, so a cached build talks to another mock.
npm run build >/dev/null 2>&1

node scripts/mock-supabase.mjs >/dev/null 2>&1 &
MOCK=$!
npm run start -- -p 3012 >/dev/null 2>&1 &
APP=$!
# `npm run start` spawns next-server as a grandchild: kill the whole tree.
kill_tree() {
  for child in $(pgrep -P "$1"); do kill_tree "$child"; done
  kill "$1" 2>/dev/null || true
}
cleanup() { kill_tree "$APP"; kill_tree "$MOCK"; }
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

node "$HERE/send-contract.mjs"
