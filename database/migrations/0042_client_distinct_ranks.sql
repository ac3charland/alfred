-- Alfred — Ranks the browser can tell apart, and a swap that writes only final ranks (ALF-250).
--
-- ── Two ranks that read as one ───────────────────────────────────────────────
-- Supabase ships `extra_float_digits = 0` (0031's own production ranks read at 15 digits), so a
-- `double precision` priority reaches the client rounded to 15 significant digits. Midpoint ranking halves a gap each time it lands in it, and
-- after about 35 halvings the two bounding ranks are still distinct doubles (0031's guard sees
-- nothing wrong) but print as the same number. The Backlog then ties them, and swapping two equal
-- numbers changes nothing: the chevrons go dead on that pair, reload after reload, until a
-- top/bottom jump hands one of them a new rank.
--
-- So both midpoint sites respace while the gap being split is still wider than 0.000001 — far above
-- the 15th digit for any rank this Backlog can reach — not once the doubles are adjacent.
--
-- ── A temporary rank everyone saw ────────────────────────────────────────────
-- 0007 swaps through a parked sentinel, `min(priority) - 1`: three row writes, the first of which
-- ranks the story above the whole Backlog. It never commits in that state, but Realtime delivers
-- every row write, so an open Backlog flung the row to the top before it slid back down. 0031 made
-- the unique constraint DEFERRABLE, which Postgres checks at the end of the statement rather than
-- per row, so one UPDATE can now exchange the two ranks directly.

-- ── 1. The swap: two rows, two writes ────────────────────────────────────────
create or replace function swap_code_priority(p_a text, p_b text)
returns setof code_items language plpgsql security invoker as $$
declare a_pri double precision; b_pri double precision;
begin
  -- Lock both rows before reading them, so a swap already in flight on either one is waited for
  -- and its result is what gets exchanged. Ref order keeps two swaps from deadlocking.
  perform 1 from code_items where ref in (p_a, p_b) order by ref for update;
  select priority into a_pri from code_items where ref = p_a;
  select priority into b_pri from code_items where ref = p_b;
  if a_pri is null or b_pri is null then
    raise exception 'swap_code_priority: unknown ref (% / %)', p_a, p_b;
  end if;
  update code_items
     set priority = case ref when p_a then b_pri else a_pri end
   where ref in (p_a, p_b);
  return query select * from code_items where ref in (p_a, p_b);
end; $$;

-- ── 2. The creation default ──────────────────────────────────────────────────
-- Body copied from 0031 with only the exhaustion guard changed.
create or replace function top_of_project_priority(p_project uuid) returns double precision
language plpgsql security invoker as $$
declare v_best double precision; v_above double precision; v_pass int;
begin
  for v_pass in 1..2 loop
    -- ALF-120: the project's top OUTSTANDING rank, ignoring done/abandoned (which stay in the
    -- table with their old priorities but are hidden from the Backlog the user reasons about).
    select min(priority) into v_best
      from code_items
      where project_id = p_project and factory_state not in ('done', 'abandoned');
    if v_best is null then
      -- No outstanding story to anchor to — no project-relative position, so land at the global
      -- top. Subtracting one can never crowd a rank, so this branch needs no guard.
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
    exit when v_best - v_above > 0.000001;
    if v_pass = 2 then
      raise exception 'top_of_project_priority: ranks still crowded after respacing';
    end if;
    perform respace_code_priorities();
  end loop;
  return (v_above + v_best) / 2.0;
end; $$;

-- ── 3. The project-scoped jump ───────────────────────────────────────────────
-- Body copied from 0031 with only the exhaustion guard changed.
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
    -- step a whole 1 away from an extreme and can never crowd a rank, so only the midpoint needs
    -- the exhaustion check below.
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
    exit when not v_midpoint or abs(v_neighbour - v_extreme) > 0.000001;
    if v_pass = 2 then
      raise exception 'move_code_priority_in_project: ranks still crowded after respacing';
    end if;
    perform respace_code_priorities();
  end loop;

  return query
    update code_items set priority = v_new where ref = p_ref returning *;
end; $$;

-- ── 4. Unstick what production already carries ───────────────────────────────
-- The guards above only fire on the NEXT midpoint; pairs already crowded together stay dead until
-- something respaces them.
select respace_code_priorities();

notify pgrst, 'reload schema';
