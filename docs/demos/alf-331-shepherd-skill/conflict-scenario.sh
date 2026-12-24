#!/usr/bin/env bash
# Two clones of a throwaway repo: "work" holds our PR branch, "other" merges PRs to main.
set -euo pipefail
watcher="$PWD/.claude/skills/shepherd/scripts/wait-for-conflict.mjs"
dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT; cd "$dir"
for v in $(env | grep -o '^GIT_[A-Z_]*' || true); do unset "$v"; done
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
export GIT_AUTHOR_DATE='2026-01-01T00:00:00Z' GIT_COMMITTER_DATE='2026-01-01T00:00:00Z'
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=commit.gpgsign GIT_CONFIG_VALUE_0=false
land() { (cd other && echo "$2" > "$1" && git add . && git commit -qm "$3" && git push -q origin main) 2>/dev/null; }

git init -q --bare -b main origin.git
git clone -q origin.git other 2>/dev/null; git -C other checkout -qB main
land greeting.txt hello 'chore: seed'
git clone -q origin.git work
cd work; git checkout -qb our-pr; echo 'hello from us' > greeting.txt; git commit -qam 'feat: our greeting'

node "$watcher" --interval 0.2 > ../watch.log & pid=$!
cd ..
land notes.txt hi 'feat: unrelated notes'; sleep 1.5
echo "after an unrelated merge: $(kill -0 $pid && echo still waiting), $(wc -c < watch.log | tr -d ' ') bytes of output"
land greeting.txt 'hello from them' 'feat: their greeting'
code=0; wait $pid || code=$?
echo "after a conflicting merge: exited $code with"; echo; cat watch.log
