import path from 'node:path';

import type { MigrationsContext } from './migrations.ts';

export type Severity = 'error' | 'warn';

/** The API roles every sequence must grant USAGE to so security-invoker inserts can allocate from it. */
export const REQUIRED_ROLES = ['anon', 'authenticated', 'service_role'] as const;

/** One problem a rule found in the migrations directory. */
export interface Finding {
  /** The id of the rule that produced this finding. */
  readonly rule: string;
  /** `error` fails the lint; `warn` is advisory and never fails it. */
  readonly severity: Severity;
  /** Human-readable explanation plus how to fix it. */
  readonly message: string;
}

/**
 * A lint rule: a pure check over a {@link MigrationsContext}. To add a rule, write
 * one of these and register it in {@link rules} below — nothing else needs to change.
 */
export interface Rule {
  /** Stable id, shown in findings (e.g. `sequence-grant`). */
  readonly name: string;
  /** One-line summary of what the rule enforces. */
  readonly description: string;
  /** Return a finding per problem, or `[]` when the migrations pass. */
  check(migrations: MigrationsContext): Finding[];
}

/**
 * Every sequence a migration creates must grant USAGE to all the API roles. The
 * insert RPCs are `security invoker`, so a column default's `nextval('<seq>')` runs
 * as the *calling* role — which needs USAGE on the sequence or the insert is rejected
 * with `permission denied for sequence`. A `create sequence` that forgets the grant
 * (as 0005 did, fixed in 0008) is exactly this latent 500, caught statically here.
 */
const sequenceGrant: Rule = {
  name: 'sequence-grant',
  description: 'Every created sequence must grant USAGE to anon, authenticated, and service_role.',
  check(migrations) {
    return migrations.createdSequences.flatMap(({ name, file }) => {
      const granted = migrations.sequenceUsageGrants.get(name);
      const missing = REQUIRED_ROLES.filter((role) => !(granted?.has(role) ?? false));
      if (missing.length === 0) return [];
      return [
        {
          rule: 'sequence-grant',
          severity: 'error' as const,
          message: `sequence ${name} (created in ${file}) is missing USAGE grants for: ${missing.join(', ')}. A security-invoker insert allocates from the sequence via nextval() as the calling role, which needs USAGE or the insert is rejected with "permission denied for sequence". Fix: grant usage on sequence ${name} to anon, authenticated, service_role;`,
        },
      ];
    });
  },
};

/**
 * Every view brought back by a bare `create view` must (re-)grant SELECT to all the API roles.
 * A `drop view` drops the view's privileges, and a bare `create view` (unlike `create or replace`,
 * which preserves them) starts from none — so a widen-a-column drop/recreate that forgets to
 * re-grant leaves a `security_invoker` view unreadable by `authenticated`, and every read fails
 * with `permission denied for view …` → a 500. That is exactly the ALF-124 code-story 500 (0014
 * dropped/recreated `v_code_stories` without re-granting; fixed in 0017). The grant must land at or
 * after the recreate — {@link MigrationsContext.viewSelectGrants} already discards earlier grants —
 * so a stale pre-drop grant can't mask the gap.
 */
const viewGrant: Rule = {
  name: 'view-grant',
  description:
    'Every bare `create view` must re-grant SELECT to anon, authenticated, service_role.',
  check(migrations) {
    return migrations.createdViews.flatMap(({ name, file }) => {
      const granted = migrations.viewSelectGrants.get(name);
      const missing = REQUIRED_ROLES.filter((role) => !(granted?.has(role) ?? false));
      if (missing.length === 0) return [];
      return [
        {
          rule: 'view-grant',
          severity: 'error' as const,
          message: `view ${name} (created in ${file}) is missing SELECT grants for: ${missing.join(', ')}. A bare "create view" (and the "drop view" before it) drops the view's privileges; a security-invoker view then can't be read by the calling role and every query fails with "permission denied for view ${name}" (a 500). A prior grant from before the recreate does NOT count — Postgres dropped it. Fix: grant select on ${name} to anon, authenticated, service_role;`,
        },
      ];
    });
  },
};

/**
 * The numbers that several already-applied migrations share, each with the exact filenames that share it.
 * The applier's ledger is keyed by filename, so renaming any of them would make production
 * treat it as unapplied and run it again — they stay as committed. Listing filenames (not just
 * numbers) means another file arriving at one of these numbers still fails {@link uniqueNumber}.
 */
export const LEGACY_SHARED_NUMBERS: ReadonlyMap<number, ReadonlySet<string>> = new Map([
  [31, new Set(['0031_realtime_items.sql', '0031_respace_code_priority.sql'])],
  [41, new Set(['0041_project_color.sql', '0041_reader_instapaper_source.sql'])],
  [42, new Set(['0042_comm_reclassify_failed.sql', '0042_project_pr_ratio_exclusion.sql'])],
  [
    60,
    new Set([
      '0060_agent_review_state.sql',
      '0060_article_item_type.sql',
      '0060_unanswered_alerts.sql',
    ]),
  ],
]);

/** The number a migration filename starts with (`0042_x.sql` → 42), or `undefined` when it has none. */
function migrationNumber(file: string): number | undefined {
  const digits = /^\d+/.exec(file)?.[0];
  return digits === undefined ? undefined : Number.parseInt(digits, 10);
}

/** Every migration that has a number, lowest first; files sharing one stay in filename order. */
function numbered(files: readonly string[]): { number: number; file: string }[] {
  return files
    .flatMap((file) => {
      const number = migrationNumber(file);
      return number === undefined ? [] : [{ number, file }];
    })
    .toSorted((a, b) => a.number - b.number);
}

/** The numbers more than one file claims, each with those files, legacy clashes excepted. */
function clashingNumbers(files: readonly string[]): [number, string[]][] {
  const byNumber = new Map<number, string[]>();
  for (const { number, file } of numbered(files)) {
    byNumber.set(number, [...(byNumber.get(number) ?? []), file]);
  }
  return [...byNumber].filter(([number, sharing]) => {
    const legacy = LEGACY_SHARED_NUMBERS.get(number);
    return sharing.length > 1 && !sharing.every((file) => legacy?.has(file));
  });
}

/** A migration number as it appears in filenames: zero-padded to four digits. */
function formatNumber(number: number): string {
  return String(number).padStart(4, '0');
}

/**
 * No two migrations may share a number, and every migration filename must start with one. A shared
 * number never crashes the applier — its ledger is keyed by filename — but it leaves the pair's order
 * to chance: a fresh database (and the integration suite) applies them by filename, production by
 * whichever merged first. It happens when two branches cut from the same `main` each take the next
 * number and both merge. Numbers are compared as integers, so `42_x.sql` and `0042_y.sql` clash. A
 * `.sql` file with no numeric prefix is still applied (the applier takes every `*.sql`) but can never
 * be checked for a clash, so it fails too. The legacy clashes in {@link LEGACY_SHARED_NUMBERS} are
 * tolerated exactly as committed.
 */
const uniqueNumber: Rule = {
  name: 'unique-number',
  description:
    'No two migrations may share a NNNN number (applied legacy clashes excepted), and every .sql name must start with one.',
  check(migrations) {
    const clashes = clashingNumbers(migrations.migrationFiles).map(([number, files]) => ({
      rule: 'unique-number',
      severity: 'error' as const,
      message: `migration number ${formatNumber(number)} is used by ${String(files.length)} files: ${files.join(', ')}. Usually two branches cut from the same main each took the next number. Their order is then nobody's choice: a fresh database (and the integration suite) applies them by filename, production by whichever merged first. Fix: renumber every migration your branch added, keeping their relative order, so they follow main's highest number (git ls-tree --name-only origin/main database/migrations/ | tail -1) — renaming only the colliding one can move it past a later migration of yours that depends on it. If your branch added neither file, the clash is already on main: see "A clash already on main" in the migration-lint skill. Never rename a migration that is applied (everything on main is): the ledger is keyed by filename, so the new name would run again. After renumbering, update LATEST to your last migration.`,
    }));

    const unnumbered = migrations.migrationFiles.filter(
      (file) => migrationNumber(file) === undefined,
    );
    const strays = unnumbered.map((file) => ({
      rule: 'unique-number',
      severity: 'error' as const,
      message: `migration file "${file}" must start with its number (NNNN_name.sql). The applier still runs every *.sql file, sorted by name, but a name with no numeric prefix can never be checked for a clash.`,
    }));

    return [...clashes, ...strays];
  },
};

/**
 * Numbers run from 1 with none skipped. {@link latestMigration} depends on it: with a gap, two pull
 * requests could each fill it without changing the highest number, so neither would have to edit
 * `LATEST` and both would merge.
 */
const noGaps: Rule = {
  name: 'no-gaps',
  description: 'Every number from 1 to the highest migration number must have a file.',
  check(migrations) {
    const numbers = new Set(numbered(migrations.migrationFiles).map(({ number }) => number));
    let expected = 1;
    while (numbers.has(expected)) expected += 1;
    // Nothing above the first absent number means the run is unbroken.
    if ([...numbers].every((number) => number < expected)) return [];
    return [
      {
        rule: 'no-gaps',
        severity: 'error' as const,
        message: `no migration is numbered ${formatNumber(expected)}, though higher numbers exist. New migrations continue from the highest number without skipping any. Fix: renumber the migrations your branch added, keeping their order, so they follow main's highest number.`,
      },
    ];
  },
};

/**
 * `LATEST` holds the newest migration's filename, so every branch that adds a migration edits the
 * same line. Git then refuses to merge the second of two such pull requests, against `main` as it is
 * at that moment — which no check run earlier can promise. It holds the whole filename because two
 * branches writing the same bare number would make the same edit, and merge cleanly.
 */
const latestMigration: Rule = {
  name: 'latest-migration',
  description: 'LATEST must hold the newest migration filename and one newline, nothing else.',
  check(migrations) {
    const newest = numbered(migrations.migrationFiles).at(-1)?.file;
    if (newest === undefined || migrations.latest === `${newest}\n`) return [];
    // Renumbering a clash can change which file is newest, so naming one now would mislead.
    if (clashingNumbers(migrations.migrationFiles).length > 0) return [];

    const latestPath = path.join(migrations.displayPath, 'LATEST');
    return [
      {
        rule: 'latest-migration',
        severity: 'error' as const,
        message: `LATEST ${describeLatest(migrations.latest, newest)}, but the newest migration is ${newest}. Fix: make ${newest} the only line in ${latestPath}, ending with a newline.`,
      },
    ];
  },
};

/** What `LATEST` holds now, for a message: escaped, so a stray line or line ending shows. */
function describeLatest(latest: string | undefined, newest: string): string {
  if (latest === undefined) return 'is missing';
  if (latest === newest) return `says ${JSON.stringify(latest)} with no trailing newline`;
  return `says ${JSON.stringify(latest.replace(/\n$/, ''))}`;
}

/**
 * The active rule set, applied to the migrations directory in registration order.
 * This array is the extension point: append a {@link Rule} to lint something new.
 */
export const rules: readonly Rule[] = [
  sequenceGrant,
  viewGrant,
  uniqueNumber,
  noGaps,
  latestMigration,
];
