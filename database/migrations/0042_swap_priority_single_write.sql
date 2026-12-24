-- Alfred — the chevron swap writes each story once, straight to its final rank (ALF-250).
--
-- THE BUG. Since 0007, `swap_code_priority` dodged the immediate unique index with a sentinel
-- dance: park p_a at `min(priority) - 1`, give p_b p_a's rank, land p_a on p_b's. Correct inside
-- the transaction, but `code_items` is in the Realtime publication (0003), and Realtime streams
-- every ROW CHANGE, intermediate ones included. So every Down click sent the open Backlog three
-- updates, the first ranking the story above every other story in the table: it flashed to the
-- top, then slid back down, and a click landing in that window swapped it with whatever row it
-- was flashing next to.
--
-- THE FIX. 0031 turned the index into a DEFERRABLE constraint, so the single CASE update 0005
-- first wrote (and 0007 had to abandon) is legal again once the constraint is deferred for this
-- transaction. One statement, one write per row, each carrying its final rank. The constraint is
-- still checked at commit, so a real duplicate still fails.
create or replace function swap_code_priority(p_a text, p_b text)
returns setof code_items language plpgsql security invoker as $$
declare a_pri double precision; b_pri double precision;
begin
  select priority into a_pri from code_items where ref = p_a;
  select priority into b_pri from code_items where ref = p_b;
  if a_pri is null or b_pri is null then
    raise exception 'swap_code_priority: unknown ref (% / %)', p_a, p_b;
  end if;
  -- For THIS transaction only (as respace_code_priorities does); checked at commit.
  set constraints code_items_priority_key deferred;
  return query
    update code_items
       set priority = case ref when p_a then b_pri else a_pri end
     where ref in (p_a, p_b)
    returning *;
end; $$;

grant execute on function swap_code_priority(text, text)
  to anon, authenticated, service_role;
