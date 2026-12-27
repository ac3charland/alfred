-- Alfred — One swap, one write per story; overlapping swaps queue (ALF-250).
--
-- Two defects in swap_code_priority, both behind a Backlog whose arrows jumped and stuck:
--
--   1. It parked p_a at `min(priority) - 1` before landing it (0007/0009). code_items is published
--      over realtime, so every open tab received that intermediate row and flashed the story to
--      the top of the whole Backlog.
--   2. It read both ranks without locking them. A second swap sharing a row, sent while the first
--      was uncommitted, worked from the old ranks and failed on code_items_priority_key.
--
-- The sentinel existed because a unique INDEX is checked per row mid-statement. 0031 replaced the
-- index with a DEFERRABLE constraint, so one UPDATE can now exchange the two ranks directly.
create or replace function swap_code_priority(p_a text, p_b text)
returns setof code_items language plpgsql security invoker as $$
declare a_pri double precision; b_pri double precision;
begin
  -- Lock both rows before reading, in one order whatever the argument order (no deadlock between
  -- swap(a, b) and swap(b, a)). The reads below then see whatever the previous holder committed.
  perform 1 from code_items where ref in (p_a, p_b) order by ref for update;
  select priority into a_pri from code_items where ref = p_a;
  select priority into b_pri from code_items where ref = p_b;
  if a_pri is null or b_pri is null then
    raise exception 'swap_code_priority: unknown ref (% / %)', p_a, p_b;
  end if;
  set constraints code_items_priority_key deferred;
  return query
    update code_items
       set priority = case ref when p_a then b_pri else a_pri end
     where ref in (p_a, p_b)
    returning *;
end; $$;

grant execute on function swap_code_priority(text, text)
  to anon, authenticated, service_role;
