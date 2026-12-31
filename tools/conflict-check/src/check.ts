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

export interface Options {
  base: string;
  /** The pull requests to check. */
  pulls: Pull[];
  github: GitHub;
  merge: (pull: number) => PullMerge;
  log: (line: string) => void;
}

/**
 * Put a failed check on every given pull request that no longer merges, and clear it from one that
 * merges again. A check is posted only when the answer changes, so a session watching the pull
 * request is woken once per conflict rather than on every merge to the base branch.
 *
 * Returns false when any pull request couldn't be checked. The others still are.
 */
export async function checkPulls(options: Options): Promise<boolean> {
  const { base, pulls, github, merge, log } = options;
  let ok = true;
  for (const pull of pulls) {
    const name = `#${String(pull.number)}`;
    try {
      log(`${name}: ${await checkPull(merge(pull.number), base, github)}`);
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
