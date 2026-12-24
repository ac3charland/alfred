-- Alfred — a chevron swap writes each row once, straight to its new rank (ALF-250).
--
-- BUG: every Backlog chevron click made rows jump around. `swap_code_priority` parked p_a on
-- `min(priority) - 1` (the top of the whole Backlog) before landing it, and Realtime replays
-- every row version a transaction writes, not only the committed one. So each open tab was told
-- the story was first in the Backlog, then told where it really went — and a click made in
-- between swapped against a rank nothing held.
--
-- FIX: the parking step existed because `unique(priority)` was a plain index, checked row by row
-- mid-statement (0007). 0031 made it a DEFERRABLE constraint, which Postgres checks at the end of
-- the statement even while `initially immediate`, so one CASE update is now safe.
create or replace function swap_code_priority(p_a text, p_b text)
returns setof code_items language plpgsql security invoker as $$
declare a_pri double precision; b_pri double precision;
begin
  -- Hold both rows before reading them: a rank read while another transaction is rewriting it (a
  -- second device's swap, or a respace) would be written back stale. Locked in one fixed order so
  -- two opposite swaps cannot deadlock. Each later statement then sees what that writer committed.
  perform 1 from code_items where ref in (p_a, p_b) order by item_id for update;

  select priority into a_pri from code_items where ref = p_a;
  select priority into b_pri from code_items where ref = p_b;
  if a_pri is null or b_pri is null then
    raise exception 'swap_code_priority: unknown ref (% / %)', p_a, p_b;
  end if;
  return query
    update code_items
       set priority = case ref when p_a then b_pri else a_pri end
     where ref in (p_a, p_b)
    returning *;
end; $$;

grant execute on function swap_code_priority(text, text)
  to anon, authenticated, service_role;

notify pgrst, 'reload schema';
