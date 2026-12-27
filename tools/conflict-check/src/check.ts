import type { Merge } from './git.ts';

/** The check run's name on the pull request. */
export const CHECK_NAME = 'merge-conflict';

export type Conclusion = 'failure' | 'success';

export interface CheckRun {
  sha: string;
  conclusion: Conclusion;
  title: string;
  summary: string;
}

/** An open pull request, as far as this tool reads one. */
export interface Pull {
  number: number;
  /** Its head branch's name, in whichever repository holds it. */
  branch: string;
  /** Whether that repository is this one, rather than a fork. */
  sameRepo: boolean;
  autoMerge: boolean;
}

/** The GitHub calls the check needs. */
export interface GitHub {
  /** The open pull requests into the base branch. */
  openPulls: () => Promise<Pull[]>;
  /** The conclusion of the newest `merge-conflict` check on a commit, if it has one. */
  lastConclusion: (sha: string) => Promise<string | undefined>;
  createCheck: (run: CheckRun) => Promise<void>;
}

/** A pull request's head commit, and what merging it into the base branch does. */
export type PullMerge = Merge & { sha: string };

/** The git side of bringing a pull request's branch up to date with the base branch. */
export interface BranchUpdate {
  isBehind: (sha: string) => boolean;
  /** Merge the base branch into the branch and push it. Throws when the push is refused. */
  push: (branch: string, sha: string, tree: string) => void;
}

export interface Options {
  base: string;
  /** The pull requests to check. */
  pulls: Pull[];
  github: GitHub;
  merge: (pull: number) => PullMerge;
  /** Updating branches. Absent without the key that lets the job push. */
  update?: BranchUpdate;
  log: (line: string) => void;
}

/**
 * Put a failed check on every given pull request that no longer merges, and clear it from one that
 * merges again. A check is posted only when the answer changes, so a session watching the pull
 * request is woken once per conflict rather than on every merge to the base branch.
 *
 * One that merges cleanly but is behind, and is waiting on auto-merge, gets the base branch merged
 * into it: GitHub won't merge it until it is up to date, and never updates it by itself.
 *
 * Returns false when any pull request couldn't be checked. The others still are. A refused update
 * isn't a failure: it means the branch moved, and its owner's push is the newer state.
 */
export async function checkPulls(options: Options): Promise<boolean> {
  const { base, pulls, github, merge, update, log } = options;
  if (update === undefined) log('Branch updates are off: BRANCH_UPDATE_KEY is not set.');
  let ok = true;
  for (const pull of pulls) {
    const name = `#${String(pull.number)}`;
    try {
      const merged = merge(pull.number);
      log(`${name}: ${await checkPull(merged, base, github)}`);
      const updated = update === undefined ? undefined : updatePull(pull, merged, base, update);
      if (updated !== undefined) log(`${name}: ${updated}`);
    } catch (error) {
      ok = false;
      log(`${name}: could not check: ${describe(error)}`);
    }
  }
  return ok;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Bring one waiting pull request's branch up to date. Undefined when there is nothing to do. */
function updatePull(
  pull: Pull,
  { sha, tree }: PullMerge,
  base: string,
  update: BranchUpdate,
): string | undefined {
  // No tree means a conflict, which is the branch owner's to resolve.
  if (!pull.autoMerge || !pull.sameRepo || tree === undefined) return undefined;
  if (!update.isBehind(sha)) return undefined;
  try {
    update.push(pull.branch, sha, tree);
  } catch (error) {
    return `left ${pull.branch} alone, the update was refused: ${describe(error)}`;
  }
  return `merged ${base} into ${pull.branch}`;
}

async function checkPull(
  { sha, conflict, files }: PullMerge,
  base: string,
  github: GitHub,
): Promise<string> {
  const flagged = (await github.lastConclusion(sha)) === 'failure';

  if (conflict) {
    if (flagged) return 'still conflicts, already flagged';
    const where =
      files.length > 0
        ? files.map((file) => `- \`${file}\``)
        : ['Git names no single file. A renamed or split directory can cause that.'];
    await github.createCheck({
      sha,
      conclusion: 'failure',
      title: `Conflicts with ${base}`,
      summary: [
        `This pull request no longer merges into \`${base}\`. Update the branch from \`${base}\` and resolve:`,
        '',
        ...where,
      ].join('\n'),
    });
    return `conflicts in ${files.length > 0 ? files.join(', ') : 'no single file'}`;
  }

  if (!flagged) return 'merges cleanly';
  await github.createCheck({
    sha,
    conclusion: 'success',
    title: `Merges cleanly into ${base}`,
    summary: `A later merge to \`${base}\` removed the conflict.`,
  });
  return 'merges cleanly again, flag cleared';
}
