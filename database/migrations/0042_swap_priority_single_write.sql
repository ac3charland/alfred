-- ═══════════════════════════════════════════════════════════════════════════
-- 0042 — The chevron swap writes each row once, straight to its final rank (ALF-250).
--
-- `swap_code_priority` (0007 → 0009 → 0014) traded two ranks in THREE row writes: park `p_a` on a
-- sentinel below every live rank, give `p_b` `p_a`'s old rank, then land `p_a` on `p_b`'s. That
-- dance existed only because the unique index was checked per row, mid-statement. Realtime
-- streams every one of those writes to the open Backlog, so each single-chevron click showed the
-- story leaping to the very top of the list (the sentinel) and then sliding back down.
--
-- 0031 replaced that index with `code_items_priority_key unique (priority) deferrable initially
-- immediate`. A deferrable constraint is checked at the END of the statement, not per row, so one
-- CASE update can now trade both ranks: exactly two row writes, each to its final value.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function swap_code_priority(p_a text, p_b text)
returns setof code_items language plpgsql security invoker as $$
declare a_pri double precision; b_pri double precision;
begin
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
