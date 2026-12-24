-- Alfred — the Backlog neighbour swap becomes one locked, sentinel-free UPDATE (ALF-250).
--
-- THE BUG. Nudging a story down the Backlog flashed it to the top and back, and a run of nudges
-- eventually stopped moving it at all. Two defects in 0014's `swap_code_priority`:
--
--   1. It read both ranks with plain SELECTs — no row lock. Two swaps on the same story in flight
--      at once (a second burst of clicks before the first burst's requests finished) each read the
--      ranks as they stood before the other committed; the second then wrote a rank the first had
--      already handed to another story, and `code_items_priority_key` answered 409. The client
--      rolled that batch back to values that no longer matched the server, leaving local ties that
--      a later swap exchanged for nothing.
--   2. It parked the first story at a sentinel (`min(priority) - 1`) for the middle of three
--      single-row UPDATEs. Realtime broadcasts every row version, so every tab saw the story leap
--      to the top of the Backlog mid-swap — and a click landing in that window swapped it with the
--      wrong neighbour.
--
-- THE FIX. Lock both rows first (in ref order, so an a↔b racing a b↔a can't deadlock), so an
-- overlapping swap waits and then reads the committed ranks. And since 0031 made
-- `code_items_priority_key` DEFERRABLE, the exchange is one UPDATE: a deferrable constraint, even
-- `initially immediate`, is checked at the END of the statement rather than per row, so the two
-- rows can trade ranks in place. No sentinel, and no rank outside the pair is ever written. (No
-- `set constraints ... deferred` either — it would outlive this call in a caller's transaction.)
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

notify pgrst, 'reload schema';
