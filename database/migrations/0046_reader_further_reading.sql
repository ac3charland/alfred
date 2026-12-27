-- alfred — sending a Reader post's further reading (ALF-289).
--
-- A summarised post's overview may now list the linked pieces worth reading in full
-- (`overview.further_reading`, inside the existing jsonb), and the owner sends ticked ones either
-- to the Reader, by saving them into Instapaper's "To Reader" folder, or straight to Instapaper.
-- The database needs only the sent marks:
--
--   1. reader_posts.further_sent_reader / further_sent_instapaper — which links went where.
--   2. append_further_reading_sent — one atomic append to one of them.
--
-- Also re-states what `reader_posts.html` holds, since an Instapaper article now keeps HTML too.

-- ── 1. Which links a post has sent, and where ───────────────────────────────
-- Keyed by exact URL: a re-summarise that keeps a link keeps its mark, and one that drops it
-- drops the item. Two columns rather than one of pairs, so each destination reads as itself.
alter table reader_posts
  add column further_sent_reader     text[] not null default '{}',
  add column further_sent_instapaper text[] not null default '{}';

comment on column reader_posts.further_sent_reader is
  'The URL of every overview.further_reading item saved into Instapaper''s "To Reader" folder, '
  'which the Reader''s own To Reader leg takes in.';

comment on column reader_posts.further_sent_instapaper is
  'The URL of every overview.further_reading item saved to Instapaper''s Unread list.';

comment on column reader_posts.html is
  'The body''s HTML, raw — no sanitising, no stripping of chrome: a newsletter''s decoded
   text/html part, or, for an Instapaper article, get_text''s HTML (Instapaper''s text view). Sent
   to Instapaper as a newsletter''s bookmark content, and the source the summariser numbers a
   post''s links from; the app never renders it and the list payload never carries it. Written only
   when that HTML is what produced `text` and it fits the Worker''s ceiling, so every row holding
   it also holds a non-empty `text` — which is what lets the retention sweep reach it. Null for a
   post ingested before it was kept.';

-- ── 2. Atomic append of one send's links ────────────────────────────────────
-- One UPDATE, so no read-modify-write: two tabs sending from the same post cannot erase each
-- other's marks. Appends only URLs not already in that destination's list, once each, in
-- first-occurrence order. An unknown destination raises rather than marking nothing silently.
--
-- `security invoker`: the route calls this as the authenticated owner under RLS.
create or replace function append_further_reading_sent(p_post uuid, p_destination text, p_urls text[])
returns setof reader_posts
language plpgsql security invoker as $$
begin
  if p_destination is null or p_destination not in ('reader', 'instapaper') then
    raise exception 'append_further_reading_sent: unknown destination %', p_destination;
  end if;

  return query
  update reader_posts
     set further_sent_reader = case
           when p_destination <> 'reader' then further_sent_reader
           else further_sent_reader || array(
             select u
               from unnest(p_urls) with ordinality as t(u, ord)
              where not (u = any(reader_posts.further_sent_reader))
              group by u
              order by min(ord)
           )
         end,
         further_sent_instapaper = case
           when p_destination <> 'instapaper' then further_sent_instapaper
           else further_sent_instapaper || array(
             select u
               from unnest(p_urls) with ordinality as t(u, ord)
              where not (u = any(reader_posts.further_sent_instapaper))
              group by u
              order by min(ord)
           )
         end
   where id = p_post
  returning *;
end;
$$;

grant execute on function append_further_reading_sent(uuid, text, text[])
  to anon, authenticated, service_role;

-- PostgREST caches the schema; the new columns and function are invisible to it until it reloads.
notify pgrst, 'reload schema';
