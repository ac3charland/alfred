-- Alfred — a chevron swap writes each row ONCE (ALF-250).
--
-- The sentinel swap (0007) was three row updates, and Realtime streams every one: each swap told
-- open tabs that one story had jumped to the top of the whole Backlog before settling. 0031 made
-- `code_items_priority_key` deferrable, so the parking step is no longer needed: defer the check,
-- exchange the two ranks in one statement, and check again at once.
create or replace function swap_code_priority(p_a text, p_b text)
returns setof code_items language plpgsql security invoker as $$
declare a_pri double precision; b_pri double precision;
begin
  select priority into a_pri from code_items where ref = p_a;
  select priority into b_pri from code_items where ref = p_b;
  if a_pri is null or b_pri is null then
    raise exception 'swap_code_priority: unknown ref (% / %)', p_a, p_b;
  end if;
  set constraints code_items_priority_key deferred;
  update code_items
     set priority = case when ref = p_a then b_pri else a_pri end
   where ref in (p_a, p_b);
  set constraints code_items_priority_key immediate;
  return query select * from code_items where ref in (p_a, p_b);
end; $$;

grant execute on function swap_code_priority(text, text)
  to anon, authenticated, service_role;
