#!/usr/bin/env bash
# A clone whose origin/main lags the remote, with one change committed on top of the remote's
# main. Runs demo-lint (as this branch builds it) before and after `git fetch`.
# Usage: stale-ref-scenario.sh <path-to-touch>
# The "remote" is a local bare repo sharing this checkout's objects, so nothing touches the
# network or this checkout's refs. Commits are plumbing (commit-tree): scratch, no hooks to run.
set -euo pipefail
repo="$(git rev-parse --show-toplevel)"
main=120bd085            # the remote's main: where ALF-223 branched
stale="$main~3"          # what this clone last fetched: three merges, with code, behind
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
git clone --quiet --bare --shared "$repo" "$tmp/remote.git"
git -C "$tmp/remote.git" update-ref refs/heads/main "$main"
git -C "$tmp/remote.git" symbolic-ref HEAD refs/heads/main
git clone --quiet --shared --no-checkout --single-branch --branch main "$tmp/remote.git" "$tmp/work"
cd "$tmp/work"
git update-ref refs/remotes/origin/main "$(git rev-parse "$stale")"
git read-tree "$main"
blob="$( (git show "$main:$1" 2>/dev/null || true; echo "scratch line") | git hash-object -w --stdin)"
git update-index --add --cacheinfo "100644,$blob,$1"
git update-ref --no-deref HEAD "$(git commit-tree "$(git write-tree)" -p "$main" -m scenario)"
lint() { node "$repo/tools/demo-lint/src/cli.ts" --branch scratch/scenario | sed "s|[./]*$repo/docs/demos|docs/demos|g" || true; }
echo "\$ changed: $1 — origin/main three merges behind the remote"
lint
git fetch --quiet origin
echo "\$ git fetch origin"
lint
