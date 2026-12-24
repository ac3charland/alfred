-- ═══════════════════════════════════════════════════════════════════════════
-- 0060 — Auto-pick: a small model chooses each post's summary style (ALF-367).
--
-- A publication's kind used to be essay unless the owner said otherwise, so a link post from a
-- sender nobody had set was summarised as an argument it doesn't make. A kind on a publication is
-- now a PIN; with none, the tick asks a small model whether each post is an essay or a roundup.
--
--   1. reader_publications.summary_kind — nullable, no default: null = Auto-pick.
--   2. Every essay row becomes Auto-pick. Essay was the default, so an untouched row and a
--      deliberate Essay look the same; roundup and alerts were only ever chosen, and stay.
--   3. reader_posts.summary_kind_pick — whether the summary's kind was picked, and whether the
--      pick worked. No post row changes.
--
-- Safe to apply ahead of the Worker and the app: the code already live reads a null kind as essay.
-- The existing CHECK admits null, and v_reader_publications already carries the column.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. The publication's kind is a pin ────────────────────────────────────────
alter table reader_publications
  alter column summary_kind drop default,
  alter column summary_kind drop not null;

comment on column reader_publications.summary_kind is
  'The summary kind the owner pinned this publication to, or null for Auto-pick: a small model
   chooses essay or roundup for each post. essay = the claim, the evidence and the argument;
   roundup = the striking points in the issue and the links worth reading in full; alerts = only
   sales, security events, required actions and changes — a post with none is filed to the archive
   by the tick, so only the owner ever sets it. Read on every summarise, so a Retry uses the
   setting as it is now.';

-- ── 2. Essay was the default, so it can't be told from a choice ───────────────
update reader_publications set summary_kind = null where summary_kind = 'essay';

-- ── 3. How a post's kind was decided ──────────────────────────────────────────
alter table reader_posts
  add column summary_kind_pick text,
  add constraint reader_posts_summary_kind_pick_valid
      check (summary_kind_pick is null or summary_kind_pick in ('picked', 'failed'));

comment on column reader_posts.summary_kind_pick is
  'How summary_kind was decided, written in the same patch as the summary. picked = the small model
   chose it; failed = the pick failed and the post was summarised as an essay instead; null = no
   pick was made (a pinned publication, a research report, or a summary from before Auto-pick).';

-- PostgREST caches the schema; the new column is invisible until it reloads.
notify pgrst, 'reload schema';
