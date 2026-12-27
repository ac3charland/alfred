-- Alfred — two Backlog ranks must never look equal to the browser, and a swap writes each row once
-- (ALF-250).
--
-- ── Why "ALF-238 and ALF-192 cannot swap" ────────────────────────────────────
-- Supabase runs Postgres with `extra_float_digits = 0`, so PostgREST and Realtime print a
-- `double precision` rank to 15 significant digits. 0031 respaces only when a midpoint collides as a
-- DOUBLE, some five halvings after two ranks have started to print identically. In that window the
-- browser holds two equal numbers: a chevron swap exchanges them on screen (nothing moves), the
-- server swaps its two distinct values, and the reply prints them equal again. A reload changes
-- nothing; only a jump that allocates a fresh rank gets the story out.
--
-- THE FIX is to respace as soon as a midpoint stops being distinct AS PRINTED. A float8 → numeric
-- cast rounds to the same 15 significant digits whatever `extra_float_digits` says, so it is the
-- test for "would the browser tell these two apart".
--
-- ── Why the chevrons jumped up and slid back ─────────────────────────────────
-- The swap parked one story at `min(priority) - 1` on its way across (0009/0014). Realtime publishes
-- every row write, committed or not yet final, so an open tab saw the row leap to the top of the
-- Backlog and then come back. 0031 made `code_items_priority_key` deferrable, and a deferrable
-- constraint is checked at the END of a statement, so one UPDATE can now exchange the two ranks
-- with no parking step.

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
       set priority = case ref when p_a then b_pri else a_pri end
     where ref in (p_a, p_b)
    returning *;
end; $$;

grant execute on function swap_code_priority(text, text)
  to anon, authenticated, service_role;

-- ── The creation default ─────────────────────────────────────────────────────
-- Body copied from 0031 (the migration that last defined it) with only the exit condition changed.
create or replace function top_of_project_priority(p_project uuid) returns double precision
language plpgsql security invoker as $$
declare v_best double precision; v_above double precision; v_new double precision; v_pass int;
begin
  for v_pass in 1..2 loop
    select min(priority) into v_best
      from code_items
      where project_id = p_project and factory_state not in ('done', 'abandoned');
    if v_best is null then
      select coalesce(min(priority), 0) - 1 into v_best from code_items;
      return v_best;
    end if;
    select max(priority) into v_above from code_items where priority < v_best;
    if v_above is null then
      return v_best - 1;
    end if;
    v_new := (v_above + v_best) / 2.0;
    -- Distinct from both bounds as PRINTED (15 digits), not merely as doubles.
    exit when v_new::numeric <> v_above::numeric and v_new::numeric <> v_best::numeric;
    if v_pass = 2 then
      raise exception 'top_of_project_priority: ranks still exhausted after respacing';
    end if;
    perform respace_code_priorities();
  end loop;
  return v_new;
end; $$;

grant execute on function top_of_project_priority(uuid)
  to anon, authenticated, service_role;

-- ── The project-scoped jump ──────────────────────────────────────────────────
-- Body copied from 0031 with only the exit condition changed.
create or replace function move_code_priority_in_project(p_ref text, p_to_top boolean)
returns setof code_items language plpgsql security invoker as $$
declare
  v_project uuid; v_extreme double precision; v_neighbour double precision; v_new double precision;
  v_pass int; v_midpoint boolean;
begin
  select project_id into v_project from code_items where ref = p_ref;
  if v_project is null then
    raise exception 'move_code_priority_in_project: unknown ref (%)', p_ref;
  end if;

  for v_pass in 1..2 loop
    v_midpoint := false;
    if p_to_top then
      select min(priority) into v_extreme
        from code_items
        where project_id = v_project and ref <> p_ref
          and factory_state not in ('done', 'abandoned');
      if v_extreme is null then
        select coalesce(min(priority), 0) - 1 into v_new from code_items where ref <> p_ref;
      else
        select max(priority) into v_neighbour
          from code_items where priority < v_extreme and ref <> p_ref;
        if v_neighbour is null then
          v_new := v_extreme - 1;
        else
          v_new := (v_neighbour + v_extreme) / 2.0;
          v_midpoint := true;
        end if;
      end if;
    else
      select max(priority) into v_extreme
        from code_items
        where project_id = v_project and ref <> p_ref
          and factory_state not in ('done', 'abandoned');
      if v_extreme is null then
        select coalesce(max(priority), 0) + 1 into v_new from code_items where ref <> p_ref;
      else
        select min(priority) into v_neighbour
          from code_items where priority > v_extreme and ref <> p_ref;
        if v_neighbour is null then
          v_new := v_extreme + 1;
        else
          v_new := (v_neighbour + v_extreme) / 2.0;
          v_midpoint := true;
        end if;
      end if;
    end if;
    exit when not v_midpoint
      or (v_new::numeric <> v_neighbour::numeric and v_new::numeric <> v_extreme::numeric);
    if v_pass = 2 then
      raise exception 'move_code_priority_in_project: ranks still exhausted after respacing';
    end if;
    perform respace_code_priorities();
  end loop;

  return query
    update code_items set priority = v_new where ref = p_ref returning *;
end; $$;

grant execute on function move_code_priority_in_project(text, boolean)
  to anon, authenticated, service_role;

-- ── Heal what is already stored ──────────────────────────────────────────────
-- The guard only fires on the next allocation; pairs that already print identically stay stuck
-- until something respaces them. Order-preserving, so no story changes place.
select respace_code_priorities();

notify pgrst, 'reload schema';
