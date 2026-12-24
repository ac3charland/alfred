-- Alfred — The Backlog swap writes each story once, and waits its turn (ALF-250).
--
-- `swap_code_priority` (last defined by 0014) does three UPDATEs: park story A on a `min - 1`
-- sentinel, give B A's rank, then give A B's rank. The sentinel was 0007's workaround for the
-- unique INDEX being checked per row, mid-statement. It has two costs:
--
--   1. Realtime publishes every row write, so each open Backlog first hears "A moved to the very
--      top", then "A moved back down". A single chevron click visibly jumps the story up before it
--      slides into place.
--   2. Both ranks are read with plain SELECTs, so a second swap on the same story that overlaps
--      the first reads the first one's ranks from before it committed, writes them back, and 409s
--      on `code_items_priority_key`. The client then rolls the swap back: the story snaps up again
--      and the arrows look dead.
--
-- 0031 made `code_items_priority_key` a DEFERRABLE constraint. A deferrable constraint in
-- immediate mode is checked at the END of each statement, not per row, so a single UPDATE can
-- exchange the two ranks directly: no sentinel, one write per story. Locking both rows first (in
-- ref order, so two swaps can't deadlock) makes an overlapping swap wait, then read the ranks the
-- first one committed. `respace_code_priorities` (0031) locks every row in scan order and can
-- still deadlock with a swap; Postgres then aborts one, and the client rolls that swap back.

create or replace function swap_code_priority(p_a text, p_b text)
returns setof code_items language plpgsql security invoker as $$
declare a_pri double precision; b_pri double precision;
begin
  perform 1 from code_items where ref in (p_a, p_b) order by ref for update;
  select priority into a_pri from code_items where ref = p_a;
  select priority into b_pri from code_items where ref = p_b;
  if a_pri is null or b_pri is null then
    raise exception 'swap_code_priority: unknown ref (% / %)', p_a, p_b;
  end if;
  return query
    update code_items
       set priority = case when ref = p_a then b_pri else a_pri end
     where ref in (p_a, p_b)
    returning *;
end; $$;

grant execute on function swap_code_priority(text, text)
  to anon, authenticated, service_role;
