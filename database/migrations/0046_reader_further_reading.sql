-- ═══════════════════════════════════════════════════════════════════════════
-- 0046 — A summarised post's Further reading, sent to the Reader or to Instapaper (ALF-289).
--
-- The summariser now picks the links a post makes that are worth reading in full and stores them
-- as overview.further_reading (url, title, note) in the existing jsonb — no column holds the list.
-- The owner ticks some and sends them to Instapaper's "To Reader" folder (which the Reader's To
-- Reader leg summarises) or straight to Unread. The database needs:
--
--   1. reader_posts.further_sent_reader / further_sent_instapaper — which links a post has sent
--      where, as exact URLs.
--   2. append_further_reading_sent — one atomic append to one of the two lists.
--   3. reader_posts.html's comment — it can now hold an Instapaper article's text view.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. Which further-reading links a post has sent, and where ───────────────
-- Exact URLs, not indexes, for the reason 0038 gives for bullets: a re-summarise rewrites the
-- list, and a link it keeps should keep its mark while one it drops simply disappears. Two columns
-- rather than one, so the row can say where each link went ("In Reader" or "In Instapaper").
alter table reader_posts
  add column further_sent_reader text[] not null default '{}',
  add column further_sent_instapaper text[] not null default '{}';

comment on column reader_posts.further_sent_reader is
  'The exact URL of every overview.further_reading link already sent to Instapaper''s "To Reader" '
  'folder, which the Reader''s To Reader leg takes in and summarises.';

comment on column reader_posts.further_sent_instapaper is
  'The exact URL of every overview.further_reading link already sent to Instapaper''s Unread list.';

-- ── 2. Atomic append of one send's links ────────────────────────────────────
-- One UPDATE to the destination's column, with append_wiki_sent_picks's rules: add only the URLs
-- not already present, collapse duplicates, keep first-occurrence order. Any other destination
-- raises rather than silently appending nothing. An empty array appends nothing.
--
-- plpgsql rather than sql only for the raise. `security invoker`: the route calls this as the
-- authenticated owner under RLS, like 0040's.
create or replace function append_further_reading_sent(
  p_post uuid,
  p_destination text,
  p_urls text[]
)
returns setof reader_posts
language plpgsql security invoker as $$
begin
  if p_destination is null or p_destination not in ('reader', 'instapaper') then
    raise exception 'append_further_reading_sent: unknown destination %', p_destination
      using errcode = '22023';
  end if;

  if p_destination = 'reader' then
    return query
      update reader_posts
         set further_sent_reader = further_sent_reader || array(
               select u
                 from unnest(p_urls) with ordinality as t(u, ord)
                where not (u = any(reader_posts.further_sent_reader))
                group by u
                order by min(ord)
             )
       where id = p_post
      returning *;
  else
    return query
      update reader_posts
         set further_sent_instapaper = further_sent_instapaper || array(
               select u
                 from unnest(p_urls) with ordinality as t(u, ord)
                where not (u = any(reader_posts.further_sent_instapaper))
                group by u
                order by min(ord)
             )
       where id = p_post
      returning *;
  end if;
end;
$$;

grant execute on function append_further_reading_sent(uuid, text, text[])
  to anon, authenticated, service_role;

-- ── 3. The stored HTML can be an article's ──────────────────────────────────
comment on column reader_posts.html is
  'The decoded text/html part of a newsletter''s email, or, for an Instapaper article, get_text''s '
  'HTML — raw, kept only when it produced text and fits the Worker''s ceiling. A newsletter''s is '
  'the body a send to Instapaper carries; either is what the summariser numbers the post''s links '
  'from. Never rendered. Nulled with text by the retention sweep.';

notify pgrst, 'reload schema';
