-- Alfred — commit a Backlog chevron burst as ONE write of its final ranks (ALF-250).
--
-- THE BUG. The chevron reorder replayed each click as its own `swap_code_priority` call, and
-- that swap parks its first row on a sentinel (`min(priority) - 1`) before assigning (0007). The
-- Backlog subscribes to `code_items` UPDATEs over realtime, and logical replication delivers
-- EVERY row write — the sentinel included. So each click echoed back as "this story is now the
-- top of the whole Backlog", then its real rank: the row the user had just moved down jumped to
-- the top and slid back. A burst of clicks echoed every intermediate rank the same way, landing
-- on top of the newer local order, and a click made mid-echo swapped against a neighbour that
-- was no longer really there — the "stops moving past a certain point" half of the report.
--
-- THE FIX. `reorder_code_priorities(refs, priorities)` takes the burst's net result — every
-- touched story's final rank — and writes it in ONE statement: each row once, with its final
-- value, so the only thing a subscriber ever sees is the end state. Since 0031 the unique
-- constraint is deferrable, which makes Postgres check it at the end of the statement rather
-- than per row, so a rotation within one UPDATE never trips it (no sentinel needed).
--
-- The ranks must be a PERMUTATION of those stories' current ranks (locked first). A reorder only
-- ever shuffles ranks among the stories it moved, so anything else means the caller's view was
-- stale — refusing it is what keeps a burst computed against an old order from landing on top
-- of a newer one. `swap_code_priority` stays for any other caller; the app no longer uses it.

create or replace function reorder_code_priorities(p_refs text[], p_priorities double precision[])
returns setof code_items language plpgsql security invoker as $$
declare v_current double precision[]; v_wanted double precision[];
begin
  if p_refs is null or p_priorities is null
     or cardinality(p_refs) < 2 or cardinality(p_refs) <> cardinality(p_priorities) then
    raise exception 'reorder_code_priorities: need at least two refs, each with one priority';
  end if;
  if (select count(distinct r) from unnest(p_refs) as r) <> cardinality(p_refs) then
    raise exception 'reorder_code_priorities: a ref appears more than once';
  end if;

  -- Lock the rows, so a concurrent reorder waits and then re-checks against what this one wrote.
  -- In ref order, so two overlapping reorders (two tabs) take their locks in the same order and
  -- one waits for the other rather than deadlocking.
  select array_agg(priority order by priority) into v_current
    from (select priority from code_items where ref = any(p_refs) order by ref for update) as locked;
  select array_agg(p order by p) into v_wanted from unnest(p_priorities) as p;
  -- An unknown ref leaves `v_current` short, so it fails here too.
  if v_current is distinct from v_wanted then
    raise exception 'reorder_code_priorities: ranks are not a permutation of the stories'' current ranks (stale reorder)';
  end if;

  return query
    update code_items c
       set priority = r.priority
      from unnest(p_refs, p_priorities) as r(ref, priority)
     where c.ref = r.ref
    returning c.*;
end; $$;

comment on function reorder_code_priorities(text[], double precision[]) is
  'Commit one Backlog chevron burst (ALF-250): set each ref to its paired priority in a single '
  'statement, so every row is written once. The priorities must be a permutation of those '
  'stories'' current ones, else the reorder is stale and raises.';

grant execute on function reorder_code_priorities(text[], double precision[])
  to anon, authenticated, service_role;
