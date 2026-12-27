-- Alfred — a Backlog swap writes each row once (ALF-250).
--
-- THE BUG. `swap_code_priority` parked one story at `min(priority) - 1` before landing it. Realtime
-- broadcasts every row version, so each open tab received that parking value as a real rank: the
-- story jumped to the top of the Backlog, then slid back, and a click made meanwhile acted on the
-- wrong neighbour.
--
-- THE FIX. 0031 made `code_items_priority_key` a deferrable constraint, which Postgres checks at
-- the end of the statement rather than per row, so one UPDATE can exchange the two ranks (the
-- reason for the parking dance, 0007, is gone). `for update` makes a concurrent swap wait and read
-- the ranks this one leaves behind.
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
