-- Alfred — ranks must stay apart at the precision the API actually sends (ALF-250).
--
-- THE BUG. Two Backlog stories could not be swapped: the chevron did nothing, on every click,
-- across reloads. Hosted Supabase runs with `extra_float_digits = 0`, so a `double precision`
-- rank reaches the browser rounded to 15 significant digits. 0031 only respaces once two ranks
-- are ADJACENT doubles (about 17 digits), so for a long stretch before that the database holds
-- two distinct ranks that the app reads as the SAME number. The swap still exchanged them on the
-- server, but both replies rounded alike and nothing moved on screen. A jump to the top or bottom
-- of the project "fixed" it only by giving one of the pair a rank of its own.
--
-- THE FIX. A midpoint must leave at least 1e-6 on both sides, far above the rounding for any rank
-- this table will hold (15 digits resolves 1e-6 up to 1e9). Otherwise respace first. A respace
-- leaves whole-number gaps, so the second pass always has room.

-- ── 1. The two midpoint sites (bodies from 0031; only the exit condition changes) ────────────
create or replace function top_of_project_priority(p_project uuid) returns double precision
language plpgsql security invoker as $$
declare v_best double precision; v_above double precision; v_new double precision; v_pass int;
begin
  for v_pass in 1..2 loop
    -- ALF-120: the project's top OUTSTANDING rank, ignoring done/abandoned (which stay in the
    -- table with their old priorities but are hidden from the Backlog the user reasons about).
    select min(priority) into v_best
      from code_items
      where project_id = p_project and factory_state not in ('done', 'abandoned');
    if v_best is null then
      -- No outstanding story to anchor to — no project-relative position, so land at the global
      -- top. Subtracting one can never collide, so this branch needs no guard.
      select coalesce(min(priority), 0) - 1 into v_best from code_items;
      return v_best;
    end if;
    -- The nearest priority above the project's top (ANY project, ANY status) — the midpoint with
    -- it lands the new story just above the project's top VISIBLE story without colliding with a
    -- hidden row that might sit between.
    select max(priority) into v_above from code_items where priority < v_best;
    if v_above is null then
      return v_best - 1;
    end if;
    v_new := (v_above + v_best) / 2.0;
    exit when v_new - v_above >= 1e-6 and v_best - v_new >= 1e-6;
    if v_pass = 2 then
      raise exception 'top_of_project_priority: ranks still exhausted after respacing';
    end if;
    perform respace_code_priorities();
  end loop;
  return v_new;
end; $$;

grant execute on function top_of_project_priority(uuid)
  to anon, authenticated, service_role;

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
    -- `v_midpoint` records whether this pass actually took a midpoint: the "no peer" branches
    -- step a whole 1 away from an extreme and can never collide, so only the midpoint needs the
    -- exhaustion check below.
    v_midpoint := false;
    if p_to_top then
      -- ALF-120: extreme over the project's OUTSTANDING stories only (exclude done/abandoned).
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
      or (abs(v_new - v_neighbour) >= 1e-6 and abs(v_new - v_extreme) >= 1e-6);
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

-- ── 2. The swap, as one statement ────────────────────────────────────────────
-- 0007 parked one row on a sentinel rank because a plain unique index is checked per row. 0031
-- made it a DEFERRABLE constraint, which is checked per STATEMENT, so the parking is no longer
-- needed. It did harm: realtime broadcasts every row version, so each swap flashed a story to the
-- top of every open Backlog before it landed.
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

-- ── 3. Unstick the ranks already too close to tell apart ─────────────────────
select respace_code_priorities();

notify pgrst, 'reload schema';
