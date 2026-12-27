/**
 * The Reader tick's document leg: one spec or findings document a tick, into a slot the posts left.
 *
 * It finishes what the webhook that landed the document couldn't. That one gets about thirty
 * seconds after its response, too short for a model call, and GitHub may not have answered it. So
 * one pass here does whatever a document still needs, in this order:
 *
 *   lease → its text → its date → store both → the summary → the final write
 *
 * A webhook can land a newer version at any point, and it always wins. Storing the text compares
 * the row with what this tick read, and the final write is filtered on this tick's lease, which a
 * landing of new text clears.
 *
 * Failures here belong to the document, never to the tick: they go to `summary.docs`, because
 * `summary.failures` holds back the Reader's own "last success".
 */
import { changeGist } from '../docs/land';
import { type RepoFile, type RepoFileDate, lastCommitDate, readRepoFile } from '../github';
import { storable } from '../storable';
import { fetchJson, restQueryUrl } from '../supabase';
import { DOC_PROMPT_VERSION, type DocSummary, buildDocRequest } from './doc-prompt';
import { JSON_NULL, countRows, patchRows } from './store';
import { requestSummary } from './summarize';
import type { ReaderEnv, SummaryOutcome } from './types';
import { leaseFreeFilter } from './worklist';

/** How many counted failures a document gets before the tick leaves it alone. */
export const DOC_ATTEMPT_CEILING = 3;

/** Why the leg took nothing. None of them is a failure. */
export type ReaderDocSkip = 'unconfigured' | 'no free slot' | 'none due' | 'capped' | 'taken';

/** What the leg did on a tick where it took a document. */
export interface ReaderDocTally {
  /** The ticket, or the file when there is none. */
  doc: string;
  /** Its text came from GitHub this tick. */
  fetched: boolean;
  /** `stored` is a document that needed no summary, or whose summary waits on the daily ceiling. */
  outcome: 'summarized' | 'stored' | 'refused' | 'counted' | 'uncounted' | 'superseded';
  /** Everything that went wrong, a document's date included. */
  failures: string[];
}

export type ReaderDocReport = ReaderDocTally | { skipped: ReaderDocSkip };

interface WireDoc {
  id: string;
  kind: 'spec' | 'spike';
  state: 'in_review' | 'merged';
  path: string;
  title: string | null;
  pr_url: string | null;
  pr_updated_at: string | null;
  body: string | null;
  sha: string | null;
  needs_fetch: boolean;
  landed_at: string | null;
  summary_state: string;
  attempts: number;
  project: { name: string; repo_owner: string; repo_name: string };
  story: { ref: string; spec_markdown: string | null; item: { title: string } | null } | null;
}

/** Foreign keys are named, so a second path between two of the tables can't make this ambiguous. */
const DOC_SELECT = [
  'id,kind,state,path,title,pr_url,pr_updated_at,body,sha,needs_fetch,landed_at,summary_state',
  'attempts',
  'project:projects!project_docs_project_id_fkey(name,repo_owner,repo_name)',
  'story:code_items!project_docs_item_id_fkey(ref,spec_markdown,item:items!code_items_item_id_fkey(title))',
].join(',');

/** The newest document with something left to do, whether or not a summary is part of it. */
async function dueDoc(
  env: ReaderEnv,
  now: Date,
  options: { countSummaries: boolean },
): Promise<WireDoc | undefined> {
  const reasons = ['landed_at.is.null', 'needs_fetch.is.true'];
  if (options.countSummaries) reasons.push('summary_state.eq.pending');
  const rows = await fetchJson<WireDoc[]>(
    env,
    restQueryUrl(env, 'project_docs', {
      select: DOC_SELECT,
      state: 'neq.closed',
      attempts: `lt.${String(DOC_ATTEMPT_CEILING)}`,
      and: `(or(${reasons.join(',')}),or${leaseFreeFilter(now)})`,
      order: 'landed_at.desc.nullslast,created_at.desc,id.asc',
      limit: '1',
    }),
    {},
    'GET project_docs',
  );
  return rows[0];
}

/** The ref a document's text is read at: its PR's head in review, else the default branch. */
function refOf(doc: WireDoc): string | undefined {
  if (doc.state !== 'in_review') return undefined;
  const number = /\/pull\/(\d+)/.exec(doc.pr_url ?? '')?.[1];
  return number === undefined ? undefined : `refs/pull/${number}/head`;
}

/**
 * The daily ceiling, read at most once a tick and only when a summary is wanted. Counted over the
 * stamp every call leaves, as the posts' own ceiling is.
 */
function dailyCeiling(env: ReaderEnv, now: Date, cap: number): () => Promise<boolean> {
  let spent: Promise<boolean> | undefined;
  const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return () => {
    spent ??= countRows(env, 'project_docs', {
      model_called_at: `gte.${midnight.toISOString()}`,
    }).then((calls) => calls >= cap);
    return spent;
  };
}

interface DocLegContext {
  now: Date;
  /** How many of the tick's posts are still unspoken for. */
  slots: number;
  dailyCap: number;
  model: string;
  apiKey: string;
}

/**
 * Take one document, or say why not. `ran` is whether it spent a post's worth of the request
 * budget. Never throws: a throw is this leg's failure, and the posts go on.
 */
export async function runDocLeg(
  env: ReaderEnv,
  context: DocLegContext,
): Promise<{ ran: boolean; report: ReaderDocReport }> {
  const token = env.GITHUB_TOKEN ?? '';
  if (token === '') return { ran: false, report: { skipped: 'unconfigured' } };
  if (context.slots <= 0) return { ran: false, report: { skipped: 'no free slot' } };

  const tally: ReaderDocTally = { doc: '?', fetched: false, outcome: 'uncounted', failures: [] };
  try {
    const capped = dailyCeiling(env, context.now, context.dailyCap);
    let doc = await dueDoc(env, context.now, { countSummaries: true });
    if (doc === undefined) return { ran: false, report: { skipped: 'none due' } };
    const onlySummary = doc.landed_at !== null && !doc.needs_fetch && textOf(doc) !== undefined;
    if (onlySummary && (await capped())) {
      // The ceiling is on model calls: a document that only needs its text doesn't wait for it.
      doc = await dueDoc(env, context.now, { countSummaries: false });
      if (doc === undefined) return { ran: true, report: { skipped: 'capped' } };
    }
    tally.doc = doc.story?.ref ?? doc.path;
    const taken = await takeDoc({ ...env, GITHUB_TOKEN: token }, doc, context, capped, tally);
    return { ran: true, report: taken ? tally : { skipped: 'taken' } };
  } catch (error) {
    // The lease stays, and its staleness bound frees the row: a document that throws every time
    // then waits a quarter of an hour between tries instead of heading the queue every tick.
    tally.failures.push(error instanceof Error ? error.message : String(error));
    return { ran: true, report: tally };
  }
}

/** The text already stored for a document: its own while it has one, else its story's. */
function textOf(doc: WireDoc): string | undefined {
  return doc.body ?? doc.story?.spec_markdown ?? undefined;
}

/** What `store_project_doc_text` returns: the row, or every column null when a webhook won. */
interface StoredDoc {
  id: string | null;
  summary_state: string;
  attempts: number;
}

async function storeDoc(
  env: ReaderEnv,
  doc: WireDoc,
  learned: { file: { markdown: string; sha: string } | undefined; date: string | undefined },
): Promise<StoredDoc | undefined> {
  const text = learned.file?.markdown ?? textOf(doc);
  const gist = doc.kind === 'spec' && text !== undefined ? changeGist(text) : undefined;
  const stored = await fetchJson<StoredDoc>(
    env,
    restQueryUrl(env, 'rpc/store_project_doc_text', {}),
    {
      method: 'POST',
      body: JSON.stringify({
        p_id: doc.id,
        p_state: doc.state,
        p_pr_updated_at: doc.pr_updated_at,
        p_sha: learned.file?.sha ?? JSON_NULL,
        p_body: learned.file?.markdown ?? JSON_NULL,
        p_gist: gist ?? JSON_NULL,
        p_landed_at: learned.date ?? JSON_NULL,
      }),
    },
    'POST rpc/store_project_doc_text',
  );
  return stored.id === null ? undefined : stored;
}

/** Do everything one document needs. False when another tick took it first. */
async function takeDoc(
  env: ReaderEnv & { GITHUB_TOKEN: string },
  doc: WireDoc,
  context: DocLegContext,
  capped: () => Promise<boolean>,
  tally: ReaderDocTally,
): Promise<boolean> {
  const nowIso = context.now.toISOString();
  const leased = await patchRows(
    env,
    'project_docs',
    { id: `eq.${doc.id}`, or: leaseFreeFilter(context.now) },
    { summarizing_since: nowIso },
  );
  if (leased === 0) return false;

  /** The one write that ends the pass. It matches only while this tick still holds the row. */
  const finish = (updates: Record<string, unknown>): Promise<number> =>
    patchRows(
      env,
      'project_docs',
      { id: `eq.${doc.id}`, summarizing_since: `eq.${nowIso}` },
      { ...updates, summarizing_since: JSON_NULL },
    );

  const { repo_owner: owner, repo_name: repo } = doc.project;
  let file: { markdown: string; sha: string } | undefined;
  if (doc.needs_fetch || textOf(doc) === undefined) {
    const read: RepoFile = await readRepoFile(env, owner, repo, doc.path, refOf(doc));
    if (!read.ok) {
      tally.failures.push(read.error);
      tally.outcome = read.counted ? 'counted' : 'uncounted';
      await finish(failure(doc.attempts, doc.summary_state, read));
      return true;
    }
    file = { markdown: storable(read.markdown), sha: read.sha };
    tally.fetched = true;
  }

  let date: RepoFileDate | undefined;
  if (doc.landed_at === null) date = await lastCommitDate(env, owner, repo, doc.path);
  if (date?.ok === false) tally.failures.push(date.error);

  let state = { summary_state: doc.summary_state, attempts: doc.attempts };
  // A spec already holding its text still has its gist to take, whether or not GitHub dated it.
  const gistOwed = doc.kind === 'spec' && textOf(doc) !== undefined;
  if (file !== undefined || date?.ok === true || gistOwed) {
    const stored = await storeDoc(env, doc, {
      file,
      date: date?.ok === true ? date.date : undefined,
    });
    if (stored === undefined) {
      // A newer version landed while this one was being read. It is due in its own right.
      tally.outcome = 'superseded';
      await finish({});
      return true;
    }
    state = stored;
  }

  // A missing date alone never costs a document its summary, only its place in the order.
  const undated = date?.ok === false && date.counted ? { attempts: state.attempts + 1 } : {};

  const text = file?.markdown ?? textOf(doc);
  if (state.summary_state !== 'pending' || text === undefined || (await capped())) {
    tally.outcome = 'stored';
    await finish(undated);
    return true;
  }

  const outcome = await requestSummary(
    buildDocRequest({
      project: doc.project.name,
      ref: doc.story?.ref,
      title: questionOf(doc),
      path: doc.path,
      text,
    }),
    { apiKey: context.apiKey, model: context.model },
  );
  await finish({ ...undated, ...outcomeUpdates(outcome, state, context, tally) });
  return true;
}

/** The question a spike answered: its title without the prefix that marks it as one. */
function questionOf(doc: WireDoc): string {
  return (doc.story?.item?.title ?? doc.title ?? doc.path).replace(/^\s*spike:\s*/i, '');
}

/** A failure's columns. The third counted one ends a pending summary; the row stays readable. */
function failure(
  attempts: number,
  summaryState: string,
  failed: { error: string; counted: boolean },
): Record<string, unknown> {
  if (!failed.counted) return { last_error: failed.error };
  const next = attempts + 1;
  return {
    attempts: next,
    last_error: failed.error,
    ...(next >= DOC_ATTEMPT_CEILING && summaryState === 'pending'
      ? { summary_state: 'failed' }
      : {}),
  };
}

/**
 * The columns one summary call writes, tallied as it goes. The posts' own outcome table
 * (`applyOutcome` in `scheduled.ts`): every call that may have been billed stamps
 * `model_called_at`, and a systemic failure charges the document nothing.
 */
function outcomeUpdates(
  outcome: SummaryOutcome<DocSummary>,
  state: { summary_state: string; attempts: number },
  context: DocLegContext,
  tally: ReaderDocTally,
): Record<string, unknown> {
  const nowIso = context.now.toISOString();
  switch (outcome.kind) {
    case 'done': {
      tally.outcome = 'summarized';
      return {
        gist: outcome.summary.gist,
        action_items: outcome.summary.action_items,
        summary_state: 'done',
        summarized_at: nowIso,
        model_called_at: nowIso,
        model: context.model,
        prompt_version: DOC_PROMPT_VERSION,
        last_error: JSON_NULL,
      };
    }
    case 'refused': {
      tally.outcome = 'refused';
      return {
        summary_state: 'refused',
        last_error: outcome.explanation ?? JSON_NULL,
        model_called_at: nowIso,
      };
    }
    case 'counted':
    case 'uncounted': {
      tally.outcome = outcome.kind;
      tally.failures.push(outcome.error);
      return {
        ...failure(state.attempts, state.summary_state, {
          error: outcome.error,
          counted: outcome.kind === 'counted',
        }),
        model_called_at: nowIso,
      };
    }
    default: {
      tally.failures.push(`${outcome.reason}: ${outcome.error}`);
      return {};
    }
  }
}
