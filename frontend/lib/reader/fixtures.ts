import type { Json } from '@/lib/database.types';
import type {
  ReaderAlertFinding,
  ReaderAlertsOverview,
  ReaderCandidate,
  ReaderFurtherReading,
  ReaderHealth,
  ReaderHealthSnapshot,
  ReaderOverview,
  ReaderPost,
  ReaderPublication,
  ReaderPublicationListItem,
  ReaderRoundupOverview,
} from '@/lib/types';

/** Any kind's stored overview, as a fixture hands one to {@link makeReaderPost}. */
export type StoredReaderOverview = ReaderOverview | ReaderRoundupOverview | ReaderAlertsOverview;

/**
 * Seed builders for the Reader module's two tables — one home, shared by the unit tests, the
 * stories and the Playwright suite (which re-exports them from `e2e/support/constants`), mirroring
 * `lib/comms/fixtures.ts`. Every default is either the migration's own column default or a
 * plausible, deliberately-stated value — a fixture and a real row differ only where the test says
 * so.
 *
 * Deliberately free of any jest/Playwright import: it is imported from Node (the e2e seed
 * builder), the browser (stories) and Jest test files alike.
 */

let sequence = 0;

/** Stable, increasing ISO timestamps so an arrival-ordered list is deterministic. */
function nextTimestamp(): string {
  sequence += 1;
  return new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString();
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * An increasing timestamp anchored to NOW rather than to a fixed date, for the columns the app
 * reads against the clock — `received_at` decides whether a post is inside the worklist's 7-day
 * horizon, so a fixture pinned to a calendar date silently ages out as time passes.
 *
 * It shares the sequence with {@link nextTimestamp}, so successive rows still arrive in the order
 * they were built.
 */
function nextRecentTimestamp(): string {
  sequence += 1;
  return new Date(Date.now() - HOUR_MS + sequence * 1000).toISOString();
}

/** Reset the timestamp sequence — call before building a fresh seed. */
export function resetReaderFixtureClock(): void {
  sequence = 0;
}

/** A roster row. Defaults to an auto-discovered, enabled Substack publication. */
export function makeReaderPublication(
  name: string,
  overrides: Partial<ReaderPublication> = {},
): ReaderPublication {
  const feedUrl = overrides.feed_url ?? null;
  return {
    id: overrides.id ?? crypto.randomUUID(),
    // A feed row has no handle: exactly one of the two is set.
    handle:
      overrides.handle ??
      (feedUrl === null ? `${name.toLowerCase().replaceAll(/\s+/g, '')}@substack.com` : null),
    name,
    domain: overrides.domain ?? null,
    enabled: overrides.enabled ?? true,
    source: overrides.source ?? 'auto',
    notes: overrides.notes ?? null,
    summary_kind: overrides.summary_kind ?? null,
    first_seen_at: overrides.first_seen_at ?? nextTimestamp(),
    created_at: overrides.created_at ?? nextTimestamp(),
    feed_url: feedUrl,
    feed_etag: overrides.feed_etag ?? null,
    feed_last_modified: overrides.feed_last_modified ?? null,
    feed_checked_at: overrides.feed_checked_at ?? null,
    feed_last_success_at: overrides.feed_last_success_at ?? null,
    feed_last_error: overrides.feed_last_error ?? null,
    feed_last_error_at: overrides.feed_last_error_at ?? null,
  };
}

/** A feed on the roster: an owner row with a `feed_url` and no handle. */
export function makeReaderFeed(
  name: string,
  feedUrl: string,
  overrides: Partial<ReaderPublication> = {},
): ReaderPublication {
  return makeReaderPublication(name, { source: 'owner', ...overrides, feed_url: feedUrl });
}

/**
 * A post. Defaults to a fresh, unsummarised newsletter — every state the list renders (done,
 * failed, refused) is stated explicitly via `overrides`, exactly as `makeCommMessage` defaults to
 * unjudged. An Instapaper article is {@link makeReaderArticle}'s.
 */
export function makeReaderPost(
  publicationId: string | null,
  // `overview` is typed as the concrete shape it holds rather than the generated `Json | null`,
  // so a caller (readerFixtureSet, a test, a story) can pass `makeReaderOverview(...)` straight
  // through instead of casting at every call site — this function does the one cast the column's
  // generated type still needs.
  overrides: Partial<Omit<ReaderPost, 'overview'>> & {
    overview?: StoredReaderOverview | null;
  } = {},
): ReaderPost {
  const receivedAt = overrides.received_at ?? nextRecentTimestamp();
  return {
    id: overrides.id ?? crypto.randomUUID(),
    source: overrides.source ?? 'gmail',
    publication_id: publicationId,
    site: overrides.site ?? null,
    feed_entry_id: overrides.feed_entry_id ?? null,
    comm_message_id: overrides.comm_message_id ?? null,
    account_key: overrides.account_key ?? 'gmail-personal',
    gmail_message_id: overrides.gmail_message_id ?? crypto.randomUUID(),
    rfc822_message_id: overrides.rfc822_message_id ?? null,
    title: overrides.title ?? 'Untitled post',
    author: overrides.author ?? null,
    canonical_url: overrides.canonical_url ?? null,
    received_at: receivedAt,
    text: overrides.text ?? null,
    word_count: overrides.word_count ?? 0,
    html_extracted: overrides.html_extracted ?? false,
    headline: overrides.headline ?? null,
    gist: overrides.gist ?? null,
    overview: (overrides.overview as Json | null | undefined) ?? null,
    model: overrides.model ?? null,
    prompt_version: overrides.prompt_version ?? null,
    summary_kind: overrides.summary_kind ?? null,
    summary_kind_pick: overrides.summary_kind_pick ?? null,
    summary_state: overrides.summary_state ?? 'pending',
    summarize_attempts: overrides.summarize_attempts ?? 0,
    last_error: overrides.last_error ?? null,
    summarizing_since: overrides.summarizing_since ?? null,
    model_called_at: overrides.model_called_at ?? null,
    summarized_at: overrides.summarized_at ?? null,
    opened_at: overrides.opened_at ?? null,
    archived_at: overrides.archived_at ?? null,
    text_swept_at: overrides.text_swept_at ?? null,
    html: overrides.html ?? null,
    instapaper_sent_at: overrides.instapaper_sent_at ?? null,
    instapaper_bookmark_id: overrides.instapaper_bookmark_id ?? null,
    wiki_sent_ideas: overrides.wiki_sent_ideas ?? [],
    wiki_sent_evidence: overrides.wiki_sent_evidence ?? [],
    research_brief: overrides.research_brief ?? null,
    research_state: overrides.research_state ?? null,
    research_attempts: overrides.research_attempts ?? 0,
    research_fired_at: overrides.research_fired_at ?? null,
    research_session_url: overrides.research_session_url ?? null,
    research_error: overrides.research_error ?? null,
    research_delivered_at: overrides.research_delivered_at ?? null,
    further_sent_reader: overrides.further_sent_reader ?? [],
    further_sent_instapaper: overrides.further_sent_instapaper ?? [],
    created_at: overrides.created_at ?? receivedAt,
  };
}

let bookmarkSequence = 900_000;

/**
 * An Instapaper article, as the To Reader leg writes one: its bookmark id and its site, none of a
 * newsletter's mail identity, no author, and — until something links its site to a publication —
 * no publication either. Defaults to a fresh, unsummarised article from worksinprogress.co; every
 * state is stated via `overrides`, as for {@link makeReaderPost}.
 */
export function makeReaderArticle(
  overrides: Partial<Omit<ReaderPost, 'overview'>> & {
    overview?: StoredReaderOverview | null;
  } = {},
): ReaderPost {
  bookmarkSequence += 1;
  const site = overrides.site === undefined ? 'worksinprogress.co' : overrides.site;
  return {
    ...makeReaderPost(overrides.publication_id ?? null, {
      title: 'Cities Are Getting Quieter, and It’s Costing Them',
      canonical_url: 'https://worksinprogress.co/issue/quiet-cities',
      word_count: 2760,
      html_extracted: true,
      ...overrides,
    }),
    source: 'instapaper',
    site,
    account_key: null,
    gmail_message_id: null,
    comm_message_id: null,
    rfc822_message_id: null,
    html: null,
    instapaper_bookmark_id: overrides.instapaper_bookmark_id ?? bookmarkSequence,
  };
}

/**
 * A feed post, as the Worker's feed leg writes one: linked to its feed, keyed on the entry's id,
 * dated at the entry's own publish date, with none of a newsletter's mail identity.
 */
export function makeReaderFeedPost(
  feedId: string,
  overrides: Partial<Omit<ReaderPost, 'overview'>> & {
    overview?: StoredReaderOverview | null;
  } = {},
): ReaderPost {
  return {
    ...makeReaderPost(feedId, {
      title: '2026, Week 45',
      canonical_url: 'https://mlarson.org/2026/11/08/2026-week-45/',
      author: 'Mark Larson',
      word_count: 1840,
      html_extracted: true,
      ...overrides,
    }),
    source: 'feed',
    feed_entry_id: overrides.feed_entry_id ?? 'https://mlarson.org/2026/11/08/2026-week-45/',
    account_key: null,
    gmail_message_id: null,
    comm_message_id: null,
    rfc822_message_id: null,
  };
}

/**
 * A research post, as dispatching a research item writes one: the question as its title and
 * brief, none of a newsletter's mail identity, no publication, and no body until the report is
 * delivered. Defaults to a post whose Routine fire was accepted and whose session is still
 * researching; every other phase is stated via `overrides`, as for {@link makeReaderPost}.
 */
export function makeResearchPost(
  overrides: Partial<Omit<ReaderPost, 'overview'>> & {
    overview?: StoredReaderOverview | null;
  } = {},
): ReaderPost {
  const title = overrides.title ?? 'Is a cold-climate heat pump worth it for our Chicago house?';
  const base = makeReaderPost(null, { title, ...overrides });
  return {
    ...base,
    source: 'research',
    account_key: null,
    gmail_message_id: null,
    comm_message_id: null,
    rfc822_message_id: null,
    research_brief: overrides.research_brief ?? title,
    research_state: overrides.research_state ?? 'researching',
    research_attempts: overrides.research_attempts ?? 1,
    research_fired_at:
      overrides.research_fired_at === undefined ? base.created_at : overrides.research_fired_at,
    research_session_url:
      overrides.research_session_url === undefined
        ? 'https://claude.ai/code/session_01ResearchFixture'
        : overrides.research_session_url,
  };
}

/**
 * A roster row as the publications surface reads it — the table row plus the newest post's
 * arrival, which is derived by the view rather than stored. Defaults to a publication that has
 * not had a post yet.
 */
export function makeReaderPublicationListItem(
  name: string,
  overrides: Partial<ReaderPublicationListItem> = {},
): ReaderPublicationListItem {
  return {
    ...makeReaderPublication(name, overrides),
    last_post_at: overrides.last_post_at ?? null,
  };
}

/** An off-roster bulk sender, as the candidates view ranks them. */
export function makeReaderCandidate(
  handle: string,
  overrides: Partial<ReaderCandidate> = {},
): ReaderCandidate {
  return {
    handle,
    name: overrides.name ?? null,
    message_count: overrides.message_count ?? 1,
    last_seen_at: overrides.last_seen_at ?? nextRecentTimestamp(),
  };
}

/**
 * The instant `makeReaderHealth` shapes its presets around when the caller names none — fixed,
 * so a snapshot test of a health surface does not drift with the wall clock.
 */
export const READER_HEALTH_FIXTURE_NOW = '2026-09-18T12:00:00.000Z';

/**
 * The snapshot before anything has been read or has ever run: no health row, no account. What
 * the shell hands the provider when both reads come back empty, and what a surface that is not
 * about health seeds itself with.
 */
export const NO_READER_HEALTH: ReaderHealthSnapshot = { health: undefined, account: undefined };

/**
 * The states the health row can be in, as the surfaces that read it name them. `never` is the
 * row as the migration seeds it — row 1 with every other column still null — which is what "the
 * tick has never run" looks like in a live database; {@link NO_READER_HEALTH} covers the older
 * shape of the same state, a database with no row at all.
 *
 * `preflight` is the misconfigured deploy, and is deliberately close to `never`: the tick fires,
 * fails on its credentials BEFORE it can stamp a run, and writes that error to a row it has
 * otherwise only stamped the cap on — the cap is parsed first, so both the missing-key and the
 * missing-binding failures carry it into the error write. Only the unparsable-config failure has
 * no cap to stamp and leaves that column null too. The two shapes differ by the columns the
 * failure reached and mean opposite things — no cron versus a cron shouting — which is exactly
 * why the preset exists.
 */
export type ReaderHealthPreset = 'live' | 'stalled' | 'ceiling' | 'error' | 'never' | 'preflight';

const MINUTE_MS = 60 * 1000;

/**
 * An override the caller actually stated, or the preset's own value. Distinguishes `null` (a
 * chosen value — every health column is nullable) from `undefined` (not overridden at all),
 * which `??` cannot.
 */
function stated<T>(override: T | undefined, fallback: T): T {
  // A statement, not a ternary: `??` would collapse a deliberate `null` into the fallback, and a
  // conditional EXPRESSION here reads to the linter as exactly that `??`.
  if (override === undefined) return fallback;
  return override;
}

/**
 * The singleton health row in one of its states, shaped relative to `now` — a row read against
 * the clock ("stalled since…", "the cap is spent for today") only means anything relative to an
 * instant, so the same instant the caller renders with is the one it is built from.
 *
 * `stalled` and `error` are the same row: the summariser being stalled IS the tick having
 * recorded a systemic failure more recently than a success. Both names are kept because the two
 * surfaces that read it call the state different things.
 */
export function makeReaderHealth(
  preset: ReaderHealthPreset,
  overrides: Partial<ReaderHealth> = {},
  now: Date = new Date(READER_HEALTH_FIXTURE_NOW),
): ReaderHealth {
  const recently = new Date(now.getTime() - MINUTE_MS).toISOString();
  const today = now.toISOString().slice(0, 10);
  const errored = ['stalled', 'error', 'preflight'].includes(preset);
  // The seeded row: the migration writes row 1 and nothing else, and the tick fills it in from
  // `last_run_at` outwards, so every other column is still null until it first fires — and a
  // pre-flight failure lands on that same untouched row, its error column apart.
  const seeded = preset === 'never' || preset === 'preflight';
  const succeeded = errored ? new Date(now.getTime() - 120 * MINUTE_MS).toISOString() : recently;
  const spent = preset === 'ceiling' ? 30 : 3;

  // Each column reads through `stated`, not `??`, so an override of `null` is a value the caller
  // CHOSE rather than an absent one: every column here is genuinely nullable — "the tick has
  // never succeeded", "no cap has been stamped" — and a builder that could not express them
  // would make each such test spread over its own result to get there.
  return {
    id: stated(overrides.id, 1),
    last_run_at: stated(overrides.last_run_at, seeded ? null : recently),
    last_success_at: stated(overrides.last_success_at, seeded ? null : succeeded),
    last_error: stated(overrides.last_error, errored ? 'ANTHROPIC_API_KEY is not set' : null),
    last_error_at: stated(overrides.last_error_at, errored ? recently : null),
    // The pre-flight row is seeded in every column but this one: its error write carries the cap
    // it had already parsed, which is why a misconfigured deploy can still name the ceiling.
    daily_cap: stated(overrides.daily_cap, preset === 'never' ? null : 30),
    calls_today: stated(overrides.calls_today, seeded ? null : spent),
    calls_day: stated(overrides.calls_day, seeded ? null : today),
    // The To Reader leg's own columns: null on every preset, as on a deployment without the
    // Instapaper secrets. {@link makeInstapaperHealth} states them.
    instapaper_last_success_at: stated(overrides.instapaper_last_success_at, null),
    instapaper_last_error: stated(overrides.instapaper_last_error, null),
    instapaper_last_error_at: stated(overrides.instapaper_last_error_at, null),
    // The To Inbox leg's, null for the same reason. {@link makeToInboxHealth} states them.
    to_inbox_last_success_at: stated(overrides.to_inbox_last_success_at, null),
    to_inbox_last_error: stated(overrides.to_inbox_last_error, null),
    to_inbox_last_error_at: stated(overrides.to_inbox_last_error_at, null),
  };
}

/**
 * The states the To Reader leg's columns can be in: `live` (its last pass was clean), `erroring`
 * (it stopped after succeeding), and `refused` (it has failed since it first ran and never
 * succeeded — here, a missing folder).
 */
export type InstapaperHealthPreset = 'live' | 'erroring' | 'refused';

/** The failure the `erroring` preset stamps, in the words the Worker writes. */
export const INSTAPAPER_CREDENTIALS_ERROR = "Instapaper rejected alfred's credentials";

/** The failure the `refused` preset stamps. */
export const INSTAPAPER_NO_FOLDER_ERROR = 'there is no “To Reader” folder in Instapaper';

/**
 * The leg's three columns in one of its states, relative to `now`, to spread into
 * {@link makeReaderHealth}'s overrides. `erroring` last succeeded 35 minutes ago and has failed
 * every tick since, so its error is newer than that success.
 */
export function makeInstapaperHealth(
  preset: InstapaperHealthPreset,
  now: Date = new Date(READER_HEALTH_FIXTURE_NOW),
): Pick<
  ReaderHealth,
  'instapaper_last_success_at' | 'instapaper_last_error' | 'instapaper_last_error_at'
> {
  const ago = (minutes: number) => new Date(now.getTime() - minutes * MINUTE_MS).toISOString();
  switch (preset) {
    case 'live': {
      return {
        instapaper_last_success_at: ago(3),
        instapaper_last_error: null,
        instapaper_last_error_at: null,
      };
    }
    case 'erroring': {
      return {
        instapaper_last_success_at: ago(35),
        instapaper_last_error: INSTAPAPER_CREDENTIALS_ERROR,
        instapaper_last_error_at: ago(2),
      };
    }
    case 'refused': {
      return {
        instapaper_last_success_at: null,
        instapaper_last_error: INSTAPAPER_NO_FOLDER_ERROR,
        instapaper_last_error_at: ago(2),
      };
    }
  }
}

/** A `done` post's structured take. Defaults to the Import AI mockup's four sections. */
export function makeReaderOverview(overrides: Partial<ReaderOverview> = {}): ReaderOverview {
  return {
    novel_ideas: overrides.novel_ideas ?? [
      'Dexterity evals show a 30–40 point sim-to-real gap that scaling the simulator does not close.',
    ],
    evidence: overrides.evidence ?? [
      'Three eval releases with links; the robotics one includes raw per-task numbers.',
      'An internal replication the author ran, n=1, flagged as such.',
    ],
    argument:
      overrides.argument ??
      "The issue opens with the week's benchmark releases, notes that two of the three are " +
        're-releases with new baselines, and spends its length on the robotics result: a folding ' +
        'task where policies that reach 95% in simulation land at 55–60% on hardware.',
    who_should_read:
      overrides.who_should_read ??
      'Anyone tracking robotics benchmarks. Everyone else has the gist.',
    // Absent unless asked for, as on every summary written before the list existed.
    ...(overrides.further_reading === undefined
      ? {}
      : { further_reading: overrides.further_reading }),
  };
}

/**
 * A `done` roundup's take, after the spec's Import AI plate: three highlights and the three Links
 * worth reading. The URLs are invented.
 */
export function makeRoundupOverview(
  overrides: Partial<ReaderRoundupOverview> = {},
): ReaderRoundupOverview {
  return {
    highlights: overrides.highlights ?? [
      'Folding policies at 95% in simulation land at 55–60% on hardware, and a bigger simulator ' +
        'doesn’t close the gap.',
      'Public benchmarks now saturate in a median 14 months, down from 30 in 2022.',
      'The export rule caps cloud access by compute, not by chip — a first.',
    ],
    further_reading: overrides.further_reading ?? [
      {
        url: 'https://example.com/dexbench',
        title: 'DexBench: sim-to-real for folding',
        note: 'The 30–40 point gap that scaling the simulator doesn’t close.',
      },
      {
        url: 'https://example.com/eval-saturation',
        title: 'Saturation of public evals, 2024–26',
        note: 'First dataset tracking how fast new benchmarks top out.',
      },
      {
        url: 'https://example.com/bis-rule',
        title: 'BIS interim final rule',
        note: 'The primary source; the issue’s own take is one paragraph.',
      },
    ],
  };
}

/** A `done` Alerts post's findings. Defaults to the spec's Patagonia plate: a sale and an action. */
export function makeAlertsOverview(
  findings: ReaderAlertFinding[] = [
    { category: 'sale', detail: '40% off used outerwear, members only.', deadline: null },
    {
      category: 'action',
      detail: 'Trade-in credit doubles if you book by Oct 12.',
      deadline: 'Oct 12',
    },
  ],
): ReaderAlertsOverview {
  return { findings };
}

/**
 * One post per kind-specific state the list renders, after the spec's plates: a roundup, an
 * Alerts post with a sale and an action, one with a security notice, and an Alerts post the tick
 * filed because it found nothing — archived, so it reads in the archive. Each publication carries
 * the kind its post was summarised under.
 */
export function readerKindFixtureSet(): {
  publications: ReaderPublication[];
  roundup: ReaderPost;
  alertsSale: ReaderPost;
  alertsSecurity: ReaderPost;
  alertsFiled: ReaderPost;
} {
  const importAi = makeReaderPublication('Import AI', { summary_kind: 'roundup' });
  const patagonia = makeReaderPublication('Patagonia', {
    handle: 'news@patagonia.com',
    source: 'owner',
    summary_kind: 'alerts',
  });
  const bank = makeReaderPublication('Acme Bank', {
    handle: 'alerts@acmebank.com',
    source: 'owner',
    summary_kind: 'alerts',
  });
  const amazon = makeReaderPublication('Amazon.com', {
    handle: 'store-news@amazon.com',
    source: 'owner',
    summary_kind: 'alerts',
  });
  const stamp = {
    summary_state: 'done',
    model: 'claude-sonnet-5',
    prompt_version: 1,
    model_called_at: nextTimestamp(),
    summarized_at: nextTimestamp(),
  } as const;

  const roundup = makeReaderPost(importAi.id, {
    ...stamp,
    summary_kind: 'roundup',
    title: 'Import AI 418: robot dexterity, eval saturation, and a chip export rule',
    author: 'Jack Clark',
    canonical_url: 'https://importai.substack.com/p/import-ai-418',
    word_count: 2070,
    gist:
      'A week of eval news and one policy change. Worth opening for the dexterity benchmark’s ' +
      'sim-to-real gap and the export rule’s actual text; the model releases are ones you’ve seen.',
    overview: makeRoundupOverview(),
  });

  const alertsSale = makeReaderPost(patagonia.id, {
    ...stamp,
    summary_kind: 'alerts',
    title: 'Worn Wear fall event',
    author: 'Patagonia',
    canonical_url: 'https://www.patagonia.com/wornwear',
    word_count: 410,
    gist: 'A members-only sale on used outerwear, and a trade-in bonus until Oct 12.',
    overview: makeAlertsOverview(),
  });

  const alertsSecurity = makeReaderPost(bank.id, {
    ...stamp,
    summary_kind: 'alerts',
    title: 'Important information about your account',
    author: 'Acme Bank',
    word_count: 180,
    gist: 'A new-device sign-in from Lisbon.',
    overview: makeAlertsOverview([
      {
        category: 'security',
        detail: 'New device sign-in from Lisbon on Oct 2 — if not you, reset now.',
        deadline: null,
      },
    ]),
  });

  const alertsFiled = makeReaderPost(amazon.id, {
    ...stamp,
    summary_kind: 'alerts',
    title: 'Recommended for you: kitchen picks',
    author: 'Amazon.com',
    word_count: 150,
    gist: 'Nothing notable',
    overview: makeAlertsOverview([]),
    archived_at: stamp.summarized_at,
  });

  return {
    publications: [importAi, patagonia, bank, amazon],
    roundup,
    alertsSale,
    alertsSecurity,
    alertsFiled,
  };
}

/**
 * A roundup's Further reading: four linked pieces, in the order the post links them. The URLs are
 * invented; the titles and notes are the ones the spec's mockup draws.
 */
export function makeFurtherReading(): ReaderFurtherReading[] {
  return [
    {
      url: 'https://example.com/sim-to-real-gap',
      title: 'The sim-to-real gap in dexterous manipulation',
      note: 'The paper behind the lead item — per-task numbers for the folding benchmark.',
    },
    {
      url: 'https://example.com/evals-dont-transfer',
      title: 'Why most robotics evals don’t transfer',
      note: 'An essay arguing the suite measures the simulator, not the policy.',
    },
    {
      url: 'https://example.com/foldbench-v2',
      title: 'FoldBench v2 release notes',
      note: 'The eval itself; skim it for the task list.',
    },
    {
      url: 'https://example.com/sceptics-reply',
      title: 'A sceptic’s reply to “scale the simulator”',
      note: 'The counter-argument the author calls the best case against his own view.',
    },
  ];
}

/**
 * One publication and one post per state the reading list renders: done with a canonical URL,
 * done with no canonical URL but an rfc822 id (the mailbox-permalink fallback), pending, failed,
 * refused, and done with neither a URL nor an rfc822 id (Original has nothing to point at). Titles and
 * gists are drawn from the spec's mockup where it names one; the sixth state has no mockup row, so
 * its title is original.
 */
export function readerFixtureSet(): { publication: ReaderPublication; posts: ReaderPost[] } {
  const publication = makeReaderPublication('Second Thoughts');

  const doneWithLink = makeReaderPost(publication.id, {
    title: 'How near is the intelligence explosion, really?',
    author: 'Second Thoughts',
    canonical_url: 'https://secondthoughts.substack.com/p/how-near-is-the-intelligence-explosion',
    rfc822_message_id: '<intelligence-explosion.2026-09-16@mail.substack.com>',
    word_count: 3220,
    html_extracted: true,
    summary_state: 'done',
    headline: 'The recursive-self-improvement debate is three debates wearing one name.',
    gist:
      'Argues the "recursive self-improvement" debate conflates three different feedback loops ' +
      'and that only one of them (automated ML research) has any evidence behind it. A genuinely ' +
      'new framing — worth reading if you follow the RSI argument; skip if you only want the ' +
      'conclusion.',
    overview: makeReaderOverview({
      novel_ideas: [
        'Splits "recursive self-improvement" into three distinct loops — architecture search, ' +
          'training-process tooling, and automated ML research — and argues only the third has ' +
          'any empirical evidence behind it.',
      ],
      evidence: [
        'Surveys five published automated-research pipelines and what fraction of their output ' +
          'shipped in a real training run.',
      ],
      argument:
        'Most "the singularity is near" arguments point at the loop with no evidence and borrow ' +
        'urgency from the loop that has some — the piece untangles which claims survive that swap.',
      who_should_read: 'Anyone who already has a view on RSI timelines and wants it stress-tested.',
    }),
    model: 'claude-sonnet-5',
    prompt_version: 1,
    model_called_at: nextTimestamp(),
    summarized_at: nextTimestamp(),
  });

  const doneMailboxFallback = makeReaderPost(publication.id, {
    title: 'Import AI 412: three new evals, and a robot that folds',
    author: 'Import AI',
    canonical_url: null,
    rfc822_message_id: '<import-ai-412@mail.substack.com>',
    word_count: 1840,
    html_extracted: true,
    summary_state: 'done',
    headline: 'Most of this issue is a rerun; the robotics number is the real story.',
    gist:
      "Roundup issue. Most of it restates last week's benchmark releases; the one new item is a " +
      'robotics dexterity eval with a surprising sim-to-real gap. Not worth reading in full unless ' +
      'you track robotics evals.',
    overview: makeReaderOverview(),
    model: 'claude-sonnet-5',
    prompt_version: 1,
    model_called_at: nextTimestamp(),
    summarized_at: nextTimestamp(),
  });

  const pending = makeReaderPost(publication.id, {
    title: 'The AI capex question',
    author: 'Stratechery',
    canonical_url: 'https://stratechery.com/2026/the-ai-capex-question/',
    rfc822_message_id: '<ai-capex-question@stratechery.com>',
    word_count: 2640,
    html_extracted: true,
    summary_state: 'pending',
  });

  const failed = makeReaderPost(publication.id, {
    title: 'Open Thread 348',
    author: 'Astral Codex Ten',
    canonical_url: 'https://astralcodexten.substack.com/p/open-thread-348',
    rfc822_message_id: '<open-thread-348@mail.substack.com>',
    word_count: 6500,
    html_extracted: true,
    summary_state: 'failed',
    summarize_attempts: 3,
    last_error: "the model's output didn't fit the schema three times",
  });

  const refused = makeReaderPost(publication.id, {
    title: 'A post the model declined',
    author: 'Some Substack',
    canonical_url: 'https://somesubstack.substack.com/p/a-post-the-model-declined',
    rfc822_message_id: '<a-post-the-model-declined@mail.substack.com>',
    word_count: 420,
    html_extracted: true,
    summary_state: 'refused',
    last_error:
      'this post walks through exploit chains in enough operational detail that summarising ' +
      'it would mean reproducing that detail',
    model: 'claude-sonnet-5',
    prompt_version: 1,
    model_called_at: nextTimestamp(),
  });

  const doneNoLink = makeReaderPost(publication.id, {
    title: "The best arguments are the ones you can't dismiss quickly",
    author: 'Second Thoughts',
    canonical_url: null,
    rfc822_message_id: null,
    word_count: 980,
    html_extracted: false,
    summary_state: 'done',
    headline: 'Steelmanning is a discipline, not a courtesy.',
    gist:
      'A short piece distinguishing arguments you disagree with from ones you cannot immediately ' +
      'locate the flaw in, and arguing only the second kind are worth real time. A plain-text ' +
      'mailing with no post link and no retrievable message id, so the row has nowhere for its ' +
      'Original link to point.',
    overview: makeReaderOverview({
      novel_ideas: [
        'Proposes a one-question test for whether an argument deserves a rebuttal: can you name ' +
          'the specific premise you doubt, not just the conclusion.',
      ],
      evidence: ["A handful of worked examples from the author's own reading list."],
      argument:
        'Most disagreement is with a conclusion, not a premise, and the piece argues that only ' +
        'premise-level disagreement is worth writing up.',
      who_should_read: 'Anyone who debates online more than they read the other side.',
    }),
    model: 'claude-sonnet-5',
    prompt_version: 1,
    model_called_at: nextTimestamp(),
    summarized_at: nextTimestamp(),
  });

  return {
    publication,
    posts: [doneWithLink, doneMailboxFallback, pending, failed, refused, doneNoLink],
  };
}

/**
 * The To Reader leg's rows, one per state its articles reach the list in: summarised, just taken
 * in and waiting on its summary, and filed failed because Instapaper had no text for it (error
 * 1550). Titles and gists are the spec's plates. Separate from {@link readerFixtureSet} so the
 * newsletter-only stories and suites keep their six rows exactly.
 */
export function readerArticleFixtureSet(): {
  summarised: ReaderPost;
  arriving: ReaderPost;
  noText: ReaderPost;
} {
  const summarised = makeReaderArticle({
    summary_state: 'done',
    headline: 'Quieter downtowns are emptier downtowns, not better-regulated ones.',
    gist:
      'Argues that falling street-level noise in six US downtowns tracks lost foot traffic rather ' +
      'than new ordinances, using city sensor data from 2019–2026. The sensor analysis is new; the ' +
      'policy prescription is the familiar one. Read the data section; skip the last third.',
    overview: makeReaderOverview({
      novel_ideas: [
        'Uses municipal noise sensors as a proxy for foot traffic, and finds the two move together ' +
          'more closely than noise and enforcement do.',
      ],
      evidence: ['Sensor readings from six downtowns, 2019–2026, against ordinance dates.'],
      argument:
        'The quiet is a symptom of fewer people, not better rules, and the policy that follows ' +
        'is to bring people back rather than to relax the rules.',
      who_should_read: 'Anyone who works on downtown recovery or reads urban data for a living.',
    }),
    model: 'claude-sonnet-5',
    prompt_version: 1,
    model_called_at: nextTimestamp(),
    summarized_at: nextTimestamp(),
  });

  const arriving = makeReaderArticle({ summary_state: 'pending' });

  const noText = makeReaderArticle({
    title: 'A page Instapaper couldn’t parse',
    site: 'example.org',
    canonical_url: 'https://example.org/interactive/a-page',
    word_count: 0,
    html_extracted: false,
    summary_state: 'failed',
    last_error: 'no readable body',
  });

  return { summarised, arriving, noText };
}

/** The failure {@link makeToInboxHealth}'s `erroring` stamps, in the words the Worker writes. */
export const TO_INBOX_NO_REFERENCE_ERROR = 'there is no “Reference” folder in Instapaper';

/** The failure its `refused` stamps. */
export const TO_INBOX_NO_FOLDER_ERROR = 'there is no “To Inbox” folder in Instapaper';

/** The To Inbox leg's three columns, in the same states as {@link makeInstapaperHealth}'s. */
export function makeToInboxHealth(
  preset: InstapaperHealthPreset,
  now: Date = new Date(READER_HEALTH_FIXTURE_NOW),
): Pick<
  ReaderHealth,
  'to_inbox_last_success_at' | 'to_inbox_last_error' | 'to_inbox_last_error_at'
> {
  const ago = (minutes: number) => new Date(now.getTime() - minutes * MINUTE_MS).toISOString();
  switch (preset) {
    case 'live': {
      return {
        to_inbox_last_success_at: ago(1),
        to_inbox_last_error: null,
        to_inbox_last_error_at: null,
      };
    }
    case 'erroring': {
      return {
        to_inbox_last_success_at: ago(35),
        to_inbox_last_error: TO_INBOX_NO_REFERENCE_ERROR,
        to_inbox_last_error_at: ago(2),
      };
    }
    case 'refused': {
      return {
        to_inbox_last_success_at: null,
        to_inbox_last_error: TO_INBOX_NO_FOLDER_ERROR,
        to_inbox_last_error_at: ago(2),
      };
    }
  }
}
