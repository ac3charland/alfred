-- Alfred — swap two Backlog ranks in ONE write per row, with no transient sentinel (ALF-250).
--
-- `swap_code_priority` (0007, re-declared in 0014) dodged the immediate unique index by parking
-- the first story at `min(priority) - 1` before handing out the two ranks: three UPDATEs. Every
-- code_items UPDATE streams to the open Backlog over realtime (0003), so the park was broadcast
-- too — the story being nudged flashed to the top of the whole Backlog mid-swap, and a click
-- landing in that window resolved its "visible neighbour" against that bogus order.
--
-- 0031 made `code_items_priority_key` DEFERRABLE, so the sentinel is no longer needed: defer the
-- check for this transaction and exchange the two ranks in a single statement. Each row is
-- written exactly once, straight to its final rank; uniqueness is still enforced, at commit.
-- Two swaps sharing a story (a second chevron burst reaching the server while the first is still
-- committing) are serialised by a row lock, so the second applies on top of the first.
create or replace function swap_code_priority(p_a text, p_b text)
returns setof code_items language plpgsql security invoker as $$
declare a_pri double precision; b_pri double precision;
begin
  -- Lock both rows (in a fixed order, so two swaps can't deadlock) BEFORE reading their ranks:
  -- a second swap sharing a story then waits for the first and reads its result, instead of
  -- handing out the shared story's old rank twice (a 23505 at commit).
  perform 1 from code_items where ref in (p_a, p_b) order by ref for update;
  select priority into a_pri from code_items where ref = p_a;
  select priority into b_pri from code_items where ref = p_b;
  if a_pri is null or b_pri is null then
    raise exception 'swap_code_priority: unknown ref (% / %)', p_a, p_b;
  end if;
  set constraints code_items_priority_key deferred;
  update code_items
     set priority = case when ref = p_a then b_pri else a_pri end
   where ref in (p_a, p_b);
  return query select * from code_items where ref in (p_a, p_b);
end; $$;

grant execute on function swap_code_priority(text, text)
  to anon, authenticated, service_role;

notify pgrst, 'reload schema';
