#!/usr/bin/env bash
# Commit one change on top of a pinned main commit, in a throwaway worktree, then ask both
# check:slow gates what they make of that branch. Usage: scope-scenario.sh <path-to-touch> [--demo-lint]
# The commit is made with plumbing (write-tree/commit-tree): a scratch commit, no hooks to run.
set -euo pipefail
repo="$(git rev-parse --show-toplevel)"
base=120bd085 # origin/main when ALF-223 branched; pinned so the output never drifts
tree="$(mktemp -d)"
trap 'git -C "$repo" worktree remove --force "$tree" >/dev/null 2>&1 || true' EXIT
git -C "$repo" worktree add --quiet --detach "$tree" "$base"
cd "$tree"
mkdir -p "$(dirname "$1")"
echo "scratch line" >>"$1"
git add -A
commit="$(git commit-tree "$(git write-tree)" -p HEAD -m scenario)"
git checkout --quiet --detach "$commit"
echo "\$ changed: $1"
node "$repo/tools/check-scope/src/cli.ts" echo "(the slow package suites would run here)"
# demo-lint only for a prose change: on a code change its verdict depends on whether this
# machine's origin/main is current, which is not something a pinned scenario can hold still.
if [ "${2:-}" = "--demo-lint" ]; then node "$repo/tools/demo-lint/src/cli.ts" --branch scratch/scenario; fi
