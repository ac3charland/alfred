/** The check run's name on the pull request. */
export const CHECK_NAME = 'merge-conflict';

export interface Pull {
  number: number;
  sha: string;
}

export type Conclusion = 'failure' | 'success';

export interface CheckRun {
  sha: string;
  conclusion: Conclusion;
  title: string;
  summary: string;
}

/** The GitHub calls the check needs. */
export interface GitHub {
  openPulls: () => Promise<Pull[]>;
  /** The conclusion of the newest `merge-conflict` check on a commit, if it has one. */
  lastConclusion: (sha: string) => Promise<string | undefined>;
  createCheck: (run: CheckRun) => Promise<void>;
}

export interface Options {
  base: string;
  github: GitHub;
  /** The files that stop a pull request merging; empty when it merges cleanly. */
  conflicts: (pull: Pull) => string[];
  log: (line: string) => void;
}

/**
 * Put a failed check on every open pull request that no longer merges, and clear it from one that
 * merges again. A check is posted only when the answer changes, so a session watching the pull
 * request is woken once per conflict rather than on every merge to the base branch.
 *
 * Returns false when any pull request couldn't be checked. The others still are.
 */
export async function checkPulls({ base, github, conflicts, log }: Options): Promise<boolean> {
  let ok = true;
  for (const pull of await github.openPulls()) {
    try {
      log(`#${String(pull.number)}: ${await checkPull(pull, base, github, conflicts(pull))}`);
    } catch (error) {
      ok = false;
      log(
        `#${String(pull.number)}: could not check: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return ok;
}

async function checkPull(
  { sha }: Pull,
  base: string,
  github: GitHub,
  files: string[],
): Promise<string> {
  const flagged = (await github.lastConclusion(sha)) === 'failure';

  if (files.length > 0) {
    if (flagged) return 'still conflicts, already flagged';
    await github.createCheck({
      sha,
      conclusion: 'failure',
      title: `Conflicts with ${base}`,
      summary: [
        `A merge to \`${base}\` put this pull request in conflict. Update the branch from \`${base}\` and resolve:`,
        '',
        ...files.map((file) => `- \`${file}\``),
      ].join('\n'),
    });
    return `conflicts in ${files.join(', ')}`;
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
