-- ═══════════════════════════════════════════════════════════════════════════
-- 0046 — Sending a post's Further reading links onward (ALF-289).
--
-- A summarised post's overview now lists the linked pieces worth reading in full, stored in the
-- existing `overview` jsonb. The owner sends ticked ones into the Instapaper folder "To Reader"
-- (to be summarised) or straight to Instapaper, so the database needs:
--
--   1. reader_posts.further_sent_reader / further_sent_instapaper — which links went where.
--   2. append_further_reading_sent — one atomic append to either list.
--
-- Expand-only: the running app ignores both.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. Which links a post has sent, per destination ─────────────────────────
-- Exact URLs, not indexes: a re-summarise rewrites the list, and a link it keeps keeps its mark.
alter table reader_posts
  add column further_sent_reader     text[] not null default '{}',
  add column further_sent_instapaper text[] not null default '{}';

comment on column reader_posts.further_sent_reader is
  'The URL of every overview.further_reading item saved into Instapaper''s "To Reader" folder, '
  'for the Reader to summarise.';

comment on column reader_posts.further_sent_instapaper is
  'The URL of every overview.further_reading item saved to Instapaper''s Unread list.';

comment on column reader_posts.html is
  'The email''s decoded text/html part, raw — or, for an Instapaper article, get_text''s HTML of
   the page. No sanitising, no stripping of chrome. A newsletter''s is sent to Instapaper as the
   bookmark''s content; an article''s never is (its send moves the bookmark, or saves it again by
   URL). Both are read for their links when the post is summarised. The app never renders it and
   the list payload never carries it. Written only beside a non-empty `text` and under the
   Worker''s size ceiling, which is what lets the retention sweep reach it. Null for posts
   ingested before it was kept.';

-- ── 2. Atomic append of a send's links ──────────────────────────────────────
-- Follows append_wiki_sent_picks's rules (0040): only URLs not already in that column, duplicates
-- collapsed, first-occurrence order. `security invoker`: the route calls it as the owner under RLS.
create or replace function append_further_reading_sent(
  p_post uuid,
  p_destination text,
  p_urls text[]
)
returns setof reader_posts
language plpgsql security invoker as $$
begin
  if p_destination is null or p_destination not in ('reader', 'instapaper') then
    raise exception 'unknown further-reading destination: %', p_destination
      using errcode = '22023';
  end if;

  return query
  update reader_posts
     set further_sent_reader = case when p_destination = 'reader'
           then further_sent_reader || array(
             select u
               from unnest(p_urls) with ordinality as t(u, ord)
              where not (u = any(reader_posts.further_sent_reader))
              group by u
              order by min(ord)
           )
           else further_sent_reader end,
         further_sent_instapaper = case when p_destination = 'instapaper'
           then further_sent_instapaper || array(
             select u
               from unnest(p_urls) with ordinality as t(u, ord)
              where not (u = any(reader_posts.further_sent_instapaper))
              group by u
              order by min(ord)
           )
           else further_sent_instapaper end
   where id = p_post
  returning *;
end;
$$;

grant execute on function append_further_reading_sent(uuid, text, text[])
  to anon, authenticated, service_role;

-- PostgREST caches the schema; the new columns and function are invisible to it until it reloads.
notify pgrst, 'reload schema';
