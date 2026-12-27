/**
 * Fetch a spec file from a project repo via the GitHub Contents API.
 *
 * On refinement- or spike-merge the Worker snapshots that document into Supabase so the detail
 * modal renders it instantly, offline, and without a GitHub token at view time. We read it with a
 * fine-grained PAT (Contents:read) pinned to the merge SHA so the snapshot is exactly what merged.
 */

export interface GithubEnv {
  GITHUB_TOKEN: string;
}

export interface FetchedSpec {
  markdown: string;
  /** The blob sha GitHub reports — stored alongside the markdown for drift detection. */
  sha: string;
}

/** The subset of the Contents API response we use. `content` is base64 (with newlines). */
interface ContentsResponse {
  content: string;
  encoding: string;
  sha: string;
}

/** Decode GitHub's newline-wrapped base64 into a UTF-8 string. */
function decodeBase64Utf8(base64: string): string {
  const binary = atob(base64.replaceAll(/\s/g, ''));
  const bytes = Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
  return new TextDecoder().decode(bytes);
}

/** What reading a file came to. `counted` = GitHub answered and asking again won't change it. */
export type RepoFile =
  | ({ ok: true } & FetchedSpec)
  | { ok: false; error: string; counted: boolean };

/** The date of a file's last commit, or why there is none. */
export type RepoFileDate =
  | { ok: true; date: string }
  | { ok: false; error: string; counted: boolean };

function githubGet(env: GithubEnv, path: string): Promise<Response> {
  return fetch(`https://api.github.com/repos/${path}`, {
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      // GitHub rejects API requests with no User-Agent.
      'User-Agent': 'alfred-software-factory',
    },
  });
}

/**
 * A refusal as a failure. A 404 or a plain 403 is about this repo or file, so it is counted; a
 * rejected token, a rate limit and a 5xx are about GitHub or the deploy, and pass.
 */
function refused(response: Response): { ok: false; error: string; counted: boolean } {
  const { status } = response;
  const limited =
    status === 429 ||
    (status === 403 &&
      (response.headers.get('X-RateLimit-Remaining') === '0' ||
        response.headers.has('Retry-After')));
  return {
    ok: false,
    error: `GitHub answered ${String(status)}`,
    counted: status >= 400 && status < 500 && status !== 401 && !limited,
  };
}

function unreachable(error: unknown): { ok: false; error: string; counted: boolean } {
  const reason = error instanceof Error ? error.message : String(error);
  return { ok: false, error: `GitHub was unreachable: ${reason}`, counted: false };
}

/**
 * GET `/repos/{owner}/{name}/contents/{path}` at `ref` — the default branch without one — and
 * decode it. Never throws.
 */
export async function readRepoFile(
  env: GithubEnv,
  owner: string,
  name: string,
  filePath: string,
  ref?: string,
): Promise<RepoFile> {
  const path = filePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  const query = ref === undefined ? '' : `?ref=${encodeURIComponent(ref)}`;
  try {
    const response = await githubGet(env, `${owner}/${name}/contents/${path}${query}`);
    if (!response.ok) return refused(response);
    const data = await response.json<ContentsResponse>();
    // GitHub sends no content for a file over 1 MB, and never will.
    if (data.encoding !== 'base64') {
      return { ok: false, error: 'GitHub sent no text for the file', counted: true };
    }
    return { ok: true, markdown: decodeBase64Utf8(data.content), sha: data.sha };
  } catch (error) {
    return unreachable(error);
  }
}

/** When `filePath` last changed on the default branch. Never throws. */
export async function lastCommitDate(
  env: GithubEnv,
  owner: string,
  name: string,
  filePath: string,
): Promise<RepoFileDate> {
  const query = new URLSearchParams({ path: filePath, per_page: '1' });
  try {
    const response = await githubGet(env, `${owner}/${name}/commits?${query.toString()}`);
    if (!response.ok) return refused(response);
    const commits = await response.json<{ commit?: { committer?: { date?: string } } }[]>();
    const date = commits[0]?.commit?.committer?.date;
    return date === undefined
      ? { ok: false, error: 'GitHub has no commit for the file', counted: true }
      : { ok: true, date };
  } catch (error) {
    return unreachable(error);
  }
}

/**
 * The document at `ref`, or `undefined` when it can't be fetched (missing, bad ref, auth, network),
 * so the webhook can fall back to the live "view in repo" link rather than failing — the state
 * transition has already been recorded; the snapshot is best-effort.
 */
export async function fetchSpec(
  env: GithubEnv,
  owner: string,
  name: string,
  specPath: string,
  ref: string,
): Promise<FetchedSpec | undefined> {
  const file = await readRepoFile(env, owner, name, specPath, ref);
  return file.ok ? { markdown: file.markdown, sha: file.sha } : undefined;
}
