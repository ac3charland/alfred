#!/usr/bin/env bash
# What CI now does with an autofixable violation that was committed. In a throwaway worktree,
# commit history-grid's unescaped selector (what main shipped), let frontend lint --fix repair
# it, then run CI's "Fail if the checks rewrote files" step, read out of ci.yml verbatim.
# The worktree borrows this checkout's node_modules; the commit is plumbing (commit-tree).
set -uo pipefail
repo="$(git rev-parse --show-toplevel)"
file=frontend/components/habits/history-grid.stories.tsx
tree="$(mktemp -d)"
trap 'git -C "$repo" worktree remove --force "$tree" >/dev/null 2>&1' EXIT
git -C "$repo" worktree add --quiet --detach "$tree" HEAD
cd "$tree"
ln -s "$repo/node_modules" node_modules
ln -s "$repo/frontend/node_modules" frontend/node_modules
sed -i 's/\[data-date="${CSS.escape(date)}"\]/[data-date="${date}"]/' "$file"
git add "$file"
git checkout --quiet --detach "$(git commit-tree "$(git write-tree)" -p HEAD -m scenario)"
echo "\$ committed: [data-date=\"\${date}\"], the unescaped selector main shipped"
npm run -s lint -w frontend >/dev/null 2>&1
echo "\$ npm run lint -w frontend   (exit $?: --fix repaired it in this checkout)"
step="$(awk '/name: Fail if the checks rewrote files/{f=1;next} f&&/run: \|/{r=1;next} r&&/^ {10}/{sub(/^ {10}/,"");print;next} r{exit}' .github/workflows/ci.yml)"
echo "\$ CI step: Fail if the checks rewrote files"
# The borrowed node_modules is a symlink, which .gitignore's directory pattern doesn't match;
# CI installs a real directory. Exclude the link so the step sees only what lint did.
printf '/node_modules\n' >"$tree.exclude"
GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.excludesFile GIT_CONFIG_VALUE_0="$tree.exclude" \
  bash -c "$step" 2>&1
echo "exit $?"
rm -f "$tree.exclude"
