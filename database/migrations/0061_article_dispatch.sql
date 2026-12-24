-- ═══════════════════════════════════════════════════════════════════════════
-- 0061 — Article items leave the Inbox for the Reader (ALF-346).
--
-- Dispatching an `article` item (the enum value 0060 added) saves its link into the Instapaper
-- folder "To Reader", which the Reader's tick already empties into the reading list. Nothing about
-- the Reader changes here; the database only has to let the consumed row go:
--
--   1. items_dispatched_needs_folder relaxed for article — like code, knowledge and research rows,
--      an article leaves the Inbox without a folder.
--   2. consume_article_items — stamp dispatched_at (which fires the corrections log), then delete.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. An article row may be dispatched without a folder ─────────────────────
-- Recreated rather than altered — Postgres has no `alter constraint` for a CHECK.
alter table items drop constraint items_dispatched_needs_folder;
alter table items add constraint items_dispatched_needs_folder check (
  dispatched_at is null or folder_id is not null
  or item_type in ('code', 'knowledge', 'research', 'article')
);

-- ── 2. Consume saved articles: stamp, then delete ────────────────────────────
-- The shape of send_items_to_wiki (0038). The route saves the links to Instapaper FIRST and calls
-- this only for the ones Instapaper confirmed, so a failure here leaves the item in the Inbox and
-- the link saved: dispatching again saves the same URL, which Instapaper answers with the same
-- bookmark. The stamp comes before the delete because it is what logs a classifier correction
-- ("the classifier said task, the owner said article") through the 0029 trigger.
--
-- All-or-nothing: every id must be a root, undispatched, childless article row, or nothing
-- changes. `security invoker`: the route calls it as the authenticated owner under RLS.
create or replace function consume_article_items(p_ids uuid[]) returns int
language plpgsql security invoker as $$
declare
  v_bad   uuid;
  v_count int;
begin
  select id into v_bad from unnest(p_ids) as wanted(id)
   where not exists (
     select 1 from items i
      where i.id = wanted.id
        and i.item_type = 'article'
        and i.parent_id is null
        and i.dispatched_at is null
   )
   limit 1;
  if v_bad is not null then
    raise exception 'consume_article_items: % is not an undispatched root article item', v_bad
      using errcode = 'check_violation';
  end if;

  select parent_id into v_bad from items where parent_id = any(p_ids) limit 1;
  if v_bad is not null then
    raise exception 'consume_article_items: % has subtasks', v_bad
      using errcode = 'check_violation';
  end if;

  update items set dispatched_at = now() where id = any(p_ids);
  delete from items where id = any(p_ids);
  get diagnostics v_count = row_count;
  return v_count;
end; $$;

comment on function consume_article_items(uuid[]) is
  'Consume article items whose links are already saved to Instapaper, all or nothing: stamp
   dispatched_at (which logs any classifier correction), delete the items, and return how many
   went. Refuses — changing nothing — a batch holding any id that is not an undispatched,
   childless root article item.';

grant execute on function consume_article_items(uuid[]) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
