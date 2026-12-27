/**
 * Landing a document in the Reader's Specs & spikes list: which `pull_request` events put a spec
 * or a spike's findings there, and what the row says.
 *
 * Its own decision beside `planTransition` rather than a flag on its plan, because it listens to
 * more: a push or a description edit leaves the story's state alone and is a no-op there, but a
 * push may have changed the spec under review.
 */
import { htmlToText } from '../comms/email-text';
import type { CodePhase } from '../frontmatter';
import type { FetchedSpec } from '../github';
import { storable } from '../storable';
import { type SupabaseEnv, fetchJson, restQueryUrl } from '../supabase';

export type DocKind = 'spec' | 'spike';
export type DocState = 'in_review' | 'merged' | 'closed';

/** A JSON `null`: this package bans the literal, and PostgREST needs every argument present. */
const JSON_NULL = JSON.parse('null') as unknown;

/** The fields of a `pull_request` event the landing depends on. */
export interface DocEvent {
  phase: CodePhase;
  action: string;
  /** Only meaningful when `action` is `closed`. */
  merged: boolean;
  /** The PR's own state at the event: a description can be edited long after a merge. */
  open: boolean;
  /**
   * The head branch is in the PR's own repo. A public repo takes PRs from anyone, and any
   * description can carry an alfred block, so a fork's never reaches the list.
   */
  ownBranch: boolean;
}

/** The kind of document a phase produces, or undefined for one that produces none of these. */
export function docKindOf(phase: CodePhase): DocKind | undefined {
  if (phase === 'refinement') return 'spec';
  return phase === 'spike' ? 'spike' : undefined;
}

/** The actions that show, or may have changed, a spec under review. */
const REVIEW_ACTIONS: ReadonlySet<string> = new Set([
  'opened',
  'reopened',
  'synchronize',
  'edited',
]);

/**
 * The state one event puts the document in, or undefined when it leaves the list alone. A spec is
 * listed from the moment its PR opens, because reading it is how the owner approves it; a spike
 * asks for no approval, so it is listed once merged.
 */
export function planDoc(event: DocEvent): DocState | undefined {
  const kind = docKindOf(event.phase);
  if (kind === undefined || !event.ownBranch) return undefined;
  if (event.action === 'closed') {
    if (event.merged) return 'merged';
    return kind === 'spec' ? 'closed' : undefined;
  }
  return kind === 'spec' && event.open && REVIEW_ACTIONS.has(event.action)
    ? 'in_review'
    : undefined;
}

/** The Claude Code session a PR description names. The last one: the app appends its own link. */
export function sessionIdFrom(body: string): string | undefined {
  return [...body.matchAll(/claude\.ai\/code\/(session_\w+)/g)].at(-1)?.[1];
}

const CHANGE_ELEMENT = /<(\w+)(?=\s)[^>]*\sid=(["'])change\2[^>]*>([\S\s]*?)<\/\1>/i;

/** A spec's gist: the one-sentence summary its own `#change` element holds. */
export function changeGist(document: string): string | undefined {
  const inner = CHANGE_ELEMENT.exec(document)?.[3];
  if (inner === undefined) return undefined;
  const text = htmlToText(inner).replaceAll(/\s+/g, ' ').trim();
  return text === '' ? undefined : text;
}

/** One document's landing, for every ticket its PR names. */
export interface Landing {
  refs: readonly string[];
  kind: DocKind;
  state: DocState;
  path: string;
  prUrl: string;
  prUpdatedAt: string;
  landedAt: string;
  sessionId: string | undefined;
  /** Undefined when GitHub didn't return it: the row lands anyway and the Reader tick fetches it. */
  file: FetchedSpec | undefined;
}

/**
 * Land the document on each ticket. Never throws: it runs after the webhook's response, where
 * nothing would hear it, so a ticket that fails is logged and the rest go on.
 */
export async function landDocs(env: SupabaseEnv, landing: Landing): Promise<void> {
  const body = landing.file === undefined ? undefined : storable(landing.file.markdown);
  const gist = landing.kind === 'spec' && body !== undefined ? changeGist(body) : undefined;
  for (const ref of new Set(landing.refs)) {
    try {
      await fetchJson<unknown>(
        env,
        restQueryUrl(env, 'rpc/land_project_doc', {}),
        {
          method: 'POST',
          body: JSON.stringify({
            p_ref: ref,
            p_kind: landing.kind,
            p_state: landing.state,
            p_path: landing.path,
            p_pr_url: landing.prUrl,
            p_pr_updated_at: landing.prUpdatedAt,
            p_landed_at: landing.landedAt,
            p_sha: landing.file?.sha ?? JSON_NULL,
            p_body: body ?? JSON_NULL,
            p_gist: gist ?? JSON_NULL,
            p_session_id: landing.sessionId ?? JSON_NULL,
          }),
        },
        'POST rpc/land_project_doc',
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error(`docs: ${ref} did not land: ${reason}`);
    }
  }
}
