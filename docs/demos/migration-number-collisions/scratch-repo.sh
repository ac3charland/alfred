# Sourced by the demo's blocks, from the repo root: a throwaway git repo holding a copy of this
# repo's real migrations, so no block opens a pull request or touches `main`. The copy stops at
# SEEDED, so the blocks print the same thing after later migrations land.
SEEDED=0065_repair_pasted_session_refs.sql
ROOT=$PWD
SCRATCH=$(mktemp -d)
MIGRATIONS=$SCRATCH/database/migrations
trap 'rm -rf "$SCRATCH"' EXIT

g() {
  git -C "$SCRATCH" -c user.name=demo -c user.email=demo@example.com -c commit.gpgsign=false "$@"
}

mkdir -p "$MIGRATIONS"
for file in "$ROOT"/database/migrations/*.sql; do
  cp "$file" "$MIGRATIONS/"
  if [ "${file##*/}" = "$SEEDED" ]; then break; fi
done
echo "$SEEDED" >"$MIGRATIONS/LATEST"
g init -q -b main
g add -A
g commit -qm seed

add() { printf -- '-- %s\n' "$1" >"$MIGRATIONS/$1"; }
latest() { echo "$1" >"$MIGRATIONS/LATEST"; }

# Lint the scratch migrations with the real linter; arguments are passed through.
lint() {
  report=$(npm run --silent lint:migrations -w tools/migration-lint -- "$MIGRATIONS" "$@" 2>&1)
  status=$?
  printf '%s\n' "$report" | sed "s|[^ ]*$(basename "$SCRATCH")/||g"
  echo "exit $status"
}

# The three rules the `unique-numbers` CI job runs.
NUMBERING='--rule unique-number --rule no-gaps --rule latest-migration'

# A branch off main that adds these migrations, names the last in LATEST, and must pass every rule.
branch() {
  g checkout -q -b "$1" main
  name=$1
  shift
  for file; do add "$file"; done
  latest "$file"
  echo "$name adds $*, LATEST = $file, lint: $(lint | tail -1)"
  g add -A
  g commit -qm "$name"
  g checkout -q main
}

merge() {
  g merge -q --no-ff --no-edit "$1"
  echo "merged $1 into main"
}

# What GitHub's merge box answers: does the branch still merge into main as it is now?
merge_box() {
  tried=$(g merge-tree --write-tree --name-only --no-messages main "$1")
  if [ $? -eq 0 ]; then
    echo "$1 -> main: merges cleanly"
  else
    echo "$1 -> main: CONFLICT in $(printf '%s\n' "$tried" | sed 1d)"
  fi
}
