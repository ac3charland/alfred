-- Alfred — TODO highlights from Instapaper become Inbox items (ALF-347).
--
-- The owner notes some Instapaper highlights "TODO …". Moving the article into a folder named
-- "To Inbox" has the Worker's To Inbox leg turn each one into an ordinary unclassified Inbox item.
--
-- ── 1. instapaper_todos — which highlights were already captured ─────────────
-- One row per captured highlight, keyed by Instapaper's own id. It outlives its item: completing,
-- deleting or dispatching the item never makes the highlight capturable again, so an article moved
-- back into the folder adds only the TODOs it has gained since.
create table instapaper_todos (
  highlight_id bigint primary key,
  bookmark_id  bigint not null,
  item_id      uuid references items (id) on delete set null,
  captured_at  timestamptz not null default now()
);

comment on table instapaper_todos is
  'The Instapaper highlights already turned into Inbox items. A row is never deleted with its item
   (item_id goes null), which is what stops a completed or deleted TODO from coming back.';

-- Single-user: the authenticated owner gets full access; anon is denied (no policy). Explicit
-- grants because raw `psql -f` does not get Supabase's auto-grants. No sequence to grant.
alter table instapaper_todos enable row level security;
create policy "authenticated full access" on instapaper_todos
  for all to authenticated using (true) with check (true);
grant select, insert, update, delete on instapaper_todos to anon, authenticated, service_role;

-- ── 2. capture_instapaper_todos — the record and the item, together ──────────
-- One call per article: `p_todos` is [{ highlight_id, title, notes, source_url, raw_capture }], in
-- the order the owner made them. Returns how many items it created. One transaction, so a crash
-- can't leave an item without its record (a duplicate next run) or a record without its item (a
-- lost TODO).
--
-- The ledger insert goes first and is the claim: of two overlapping runs, the second waits on the
-- first's row and then does nothing. `created_at` steps back a millisecond per item because the
-- Inbox lists newest first, and the first TODO belongs on top.
create function capture_instapaper_todos(p_bookmark_id bigint, p_todos jsonb)
returns integer
language plpgsql
security invoker
as $$
declare
  v_todo    jsonb;
  v_ord     bigint;
  v_id      bigint;
  v_item    uuid;
  v_created integer := 0;
begin
  for v_todo, v_ord in
    select t.value, t.ordinality
      from jsonb_array_elements(p_todos) with ordinality as t
     order by t.ordinality
  loop
    v_id := (v_todo ->> 'highlight_id')::bigint;

    insert into instapaper_todos (highlight_id, bookmark_id)
    values (v_id, p_bookmark_id)
    on conflict (highlight_id) do nothing;
    continue when not found;

    insert into items (title, notes, source_url, raw_capture, item_type, status, created_at)
    values (v_todo ->> 'title', v_todo ->> 'notes', v_todo ->> 'source_url',
            v_todo ->> 'raw_capture', 'unclassified', 'active',
            now() - (v_ord - 1) * interval '1 millisecond')
    returning id into v_item;

    update instapaper_todos set item_id = v_item where highlight_id = v_id;
    v_created := v_created + 1;
  end loop;
  return v_created;
end;
$$;

grant execute on function capture_instapaper_todos(bigint, jsonb)
  to anon, authenticated, service_role;

-- ── 3. reader_health — the To Inbox leg's own health ─────────────────────────
-- Beside the To Reader leg's columns rather than sharing them: one leg's next success must not
-- clear the other's error.
alter table reader_health
  add column to_inbox_last_success_at timestamptz,
  add column to_inbox_last_error      text,
  add column to_inbox_last_error_at   timestamptz;

comment on column reader_health.to_inbox_last_success_at is
  'The last To Inbox run with no failure, whether or not it found a TODO. Null until the leg first
   succeeds — and forever on a deployment without the Instapaper secrets, where it never runs.';

comment on column reader_health.to_inbox_last_error is
  'The leg''s last failure, in the owner''s words. Newer than to_inbox_last_success_at means TODO
   highlights are waiting in Instapaper.';

comment on column reader_health.to_inbox_last_error_at is
  'When to_inbox_last_error was written. A failing leg re-stamps it every run, so the app counts
   how long it has been failing from the last success instead.';

-- PostgREST caches the schema; the new table, function and columns are invisible until it reloads.
notify pgrst, 'reload schema';
