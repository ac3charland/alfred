-- ═══════════════════════════════════════════════════════════════════════════
-- 0050 — Sessions record themselves in the ledger (ALF-310).
--
-- A Claude Code hook (tools/session-ledger/src/hook) writes each cloud session's own row while it
-- runs: the prompt as sent, the start commit, tokens and subagents. alfred prices those tokens
-- here from a dated price history that the Worker refreshes daily from Anthropic's pricing page.
--
-- Two writers now share `code_sessions`, so ownership is enforced in SQL where no client can
-- bypass it. It does not depend on which of them runs first:
--
--   1. usage (tokens, cost_usd, served_model, subagent_count, usage_by_model, recorded_at): the
--      hook's, once it has recorded a turn. Until then the backfill's values stand.
--   2. prompt, prompt_source, skills, base_sha, builder_sha: what the session saw first-hand
--      beats what the backfill reconstructs; the backfill fills only what the hook never saw.
--   3. session_created_at, model, effort_level, ref: the platform's (the backfill), and the hook
--      fills them only while null.
--   4. everything else: the backfill's alone.
-- ═══════════════════════════════════════════════════════════════════════════

alter table code_sessions
  add column subagent_count int,
  add column usage_by_model jsonb,
  add column recorded_at    timestamptz,
  add column skills_recorded boolean;

comment on column code_sessions.usage_by_model is
  '{main: {<model>: U}, subagents: {<model>: U}}, U = {requests, input, output, cache_read, '
  'cache_write_5m, cache_write_1h, web_search}. Non-null means a turn was recorded, so the usage '
  'columns are the hook''s. The token columns are main plus subagents.';
comment on column code_sessions.recorded_at is 'The last write by the recording hook.';
comment on column code_sessions.skills_recorded is
  'Whether the hook''s own skills came with the recorded prompt. An empty list it did record '
  'means the prompt named none; without this it could not be told from one never read.';

-- The warning codes the recording side owns; every other code is the backfill's.
create function code_session_hook_warnings() returns text[]
language sql immutable as $$
  select array['price_unknown', 'start_unrecorded', 'subagents_unreadable', 'transcript_regressed']
$$;

-- ── The price history ────────────────────────────────────────────────────────
-- One row per distinct price table, each holding the WHOLE table.
create table model_price_history (
  effective_from timestamptz primary key,
  fetched_at     timestamptz not null,
  source         text not null,
  rates          jsonb not null   -- {<model id>: {name, in, cw5m, cw1h, read, out}}, USD per MTok
);

alter table model_price_history enable row level security;

create policy "authenticated full access" on model_price_history
  for all to authenticated using (true) with check (true);

grant select, insert, update, delete on model_price_history
  to anon, authenticated, service_role;

-- A model's rates at an instant. A dated id (`…-20251001`) prices as its alias; any other suffix
-- (`/fast` costs double) stays unpriced. A model the entry in effect lacks takes the earliest
-- later entry that has it, so its launch price covers its first use.
create function model_rates(p_model text, p_at timestamptz) returns jsonb
language sql stable security invoker as $$
  with wanted as (select regexp_replace(p_model, '-[0-9]{8}$', '') as id),
  current_entry as (
    select rates from model_price_history
     where effective_from <= p_at
     order by effective_from desc limit 1
  )
  select coalesce(
    (select c.rates -> w.id from current_entry c, wanted w),
    (select h.rates -> w.id from model_price_history h, wanted w
      where h.effective_from > p_at and h.rates ? w.id
      order by h.effective_from limit 1)
  )
$$;

-- USD for one session's usage_by_model, or null if any model in it is unpriced: never a guess.
create function code_session_cost(p_usage jsonb, p_at timestamptz) returns numeric
language sql stable security invoker as $$
  with used as (
    select m.value as u, model_rates(m.key, p_at) as r
      from jsonb_each(p_usage) as part,
           jsonb_each(part.value) as m
  )
  select case
    when p_usage is null then null
    when exists (select 1 from used where r is null) then null
    else (
      select round(coalesce(sum(
                (r ->> 'in')::numeric   * (u ->> 'input')::numeric
              + (r ->> 'cw5m')::numeric * (u ->> 'cache_write_5m')::numeric
              + (r ->> 'cw1h')::numeric * (u ->> 'cache_write_1h')::numeric
              + (r ->> 'read')::numeric * (u ->> 'cache_read')::numeric
              + (r ->> 'out')::numeric  * (u ->> 'output')::numeric
             ), 0) / 1000000, 6)
        from used
    )
  end
$$;

-- Warnings with `price_unknown` present exactly when recorded usage has no cost.
create function code_session_priced_warnings(p_warnings text[], p_usage jsonb, p_cost numeric)
returns text[]
language sql immutable as $$
  select coalesce(array_agg(distinct code order by code), '{}'::text[])
    from unnest(
      array_remove(p_warnings, 'price_unknown')
      || case when p_usage is not null and p_cost is null
              then array['price_unknown'] else '{}'::text[] end
    ) as code
$$;

-- Merge a fetched table over the latest entry (a model missing from one fetch keeps its rates,
-- one the page now prices by prompt size is dropped from that point on), append only if a rate
-- changed, then re-price every recorded row. Re-pricing is a pure function
-- of stored usage and the history, so repeating it is harmless.
create function append_model_prices(p_rates jsonb, p_source text,
                                    p_tiered text[] default '{}')
returns table (appended boolean, changed text[], repriced int)
language plpgsql security invoker as $$
declare
  v_latest jsonb;
  v_changed text[];
  v_repriced int;
begin
  select h.rates into v_latest from model_price_history h
   order by h.effective_from desc limit 1;
  v_latest := coalesce(v_latest, '{}'::jsonb);

  select coalesce(array_agg(c.id order by c.id), '{}'::text[]) into v_changed
    from (
      select f.key as id
        from jsonb_each(p_rates) as f
       where (f.value - 'name') is distinct from ((v_latest -> f.key) - 'name')
      union
      select t from unnest(p_tiered) as t where v_latest ? t
    ) as c;

  if cardinality(v_changed) > 0 then
    insert into model_price_history (effective_from, fetched_at, source, rates)
    values (clock_timestamp(), clock_timestamp(), p_source, (v_latest || p_rates) - p_tiered);
  end if;

  with priced as (
    select s.session_id,
           code_session_cost(s.usage_by_model,
                             coalesce(s.session_created_at, s.recorded_at)) as cost
      from code_sessions s
     where s.recorded_at is not null and s.usage_by_model is not null
  )
  update code_sessions s
     set cost_usd = p.cost,
         warnings = code_session_priced_warnings(s.warnings, s.usage_by_model, p.cost)
    from priced p
   where s.session_id = p.session_id
     and (s.cost_usd is distinct from p.cost::numeric(12,6)
          or s.warnings is distinct from
             code_session_priced_warnings(s.warnings, s.usage_by_model, p.cost));
  get diagnostics v_repriced = row_count;

  return query select cardinality(v_changed) > 0, v_changed, v_repriced;
end
$$;

-- ── The hook's write ─────────────────────────────────────────────────────────
-- One write is the whole picture so far, so a missed one is healed by the next. `cost_usd` is
-- never read from the caller: it is derived from the stored usage after the write.
create function record_code_session(p_row jsonb)
returns table (inserted boolean)
language plpgsql security invoker as $$
declare
  v_id text := p_row ->> 'session_id';
  v_inserted boolean;
begin
  insert into code_sessions (session_id, repo, recorded_at)
  values (v_id, p_row ->> 'repo', now())
  on conflict (session_id) do nothing;
  v_inserted := found;

  with incoming as (
    select * from jsonb_populate_record(null::code_sessions, p_row)
  )
  update code_sessions s set
    -- Usage moves only forward: a restored, shorter transcript must not lower a recorded count.
    input_tokens       = case when g.take then i.input_tokens else s.input_tokens end,
    output_tokens      = case when g.take then i.output_tokens else s.output_tokens end,
    cache_read_tokens  = case when g.take then i.cache_read_tokens else s.cache_read_tokens end,
    cache_write_tokens = case when g.take then i.cache_write_tokens else s.cache_write_tokens end,
    subagent_count     = case when g.take then i.subagent_count else s.subagent_count end,
    usage_by_model     = case when g.take then i.usage_by_model else s.usage_by_model end,
    served_model       = case when g.take then i.served_model else s.served_model end,
    -- The first recorded prompt and its skills are frozen.
    prompt = case when s.prompt_source = 'recorded' then s.prompt
                  else coalesce(i.prompt, s.prompt) end,
    -- A prompt the hook sends is by definition recorded; the caller never names a source.
    prompt_source = case when s.prompt_source = 'recorded' or i.prompt is null
                         then s.prompt_source else 'recorded' end,
    skills = case when s.prompt_source = 'recorded' or not p_row ? 'skills' then s.skills
                  else coalesce(i.skills, s.skills) end,
    skills_recorded = case when s.prompt_source = 'recorded' or i.prompt is null
                           then s.skills_recorded else p_row ? 'skills' end,
    -- The first start commit the hook saw stays; before any hook write, the hook's beats a
    -- reconstructed one.
    base_sha = case when s.recorded_at is not null and not v_inserted
                    then coalesce(s.base_sha, i.base_sha)
                    else coalesce(i.base_sha, s.base_sha) end,
    builder_sha = case when s.recorded_at is not null and not v_inserted
                       then coalesce(s.builder_sha, i.builder_sha)
                       else coalesce(i.builder_sha, s.builder_sha) end,
    session_created_at = coalesce(s.session_created_at, i.session_created_at),
    model              = coalesce(s.model, i.model),
    effort_level       = coalesce(s.effort_level, i.effort_level),
    ref                = coalesce(s.ref, i.ref),
    warnings = (
      select coalesce(array_agg(distinct code order by code), '{}'::text[])
        from unnest(
          array(select w from unnest(s.warnings) as w
                 where w <> all (code_session_hook_warnings())
                    or w in ('transcript_regressed', 'price_unknown'))
          || coalesce(i.warnings, '{}'::text[])
          || case when g.regressed then array['transcript_regressed'] else '{}'::text[] end
        ) as code
    ),
    recorded_at  = now(),
    refreshed_at = now()
  from incoming i,
       lateral (
         select
           cur.usage_by_model is not null
             and i.output_tokens < cur.output_tokens as regressed,
           i.usage_by_model is not null
             and (cur.usage_by_model is null
                  or i.output_tokens >= cur.output_tokens) as take
           from code_sessions cur where cur.session_id = v_id
       ) as g
  where s.session_id = v_id;

  update code_sessions s set
    cost_usd = p.cost,
    warnings = code_session_priced_warnings(s.warnings, s.usage_by_model, p.cost)
  from (
    select code_session_cost(c.usage_by_model,
                             coalesce(c.session_created_at, c.recorded_at)) as cost
      from code_sessions c where c.session_id = v_id
  ) as p
  where s.session_id = v_id and s.usage_by_model is not null;

  return query select v_inserted;
end
$$;

-- ── The backfill's write, now sharing the table ──────────────────────────────
-- Same signature as before, so `create or replace` swaps the body without a second overload.
-- It never writes subagent_count, usage_by_model, recorded_at or skills_recorded.
create or replace function upsert_code_sessions(p_rows jsonb)
returns table (upserted int, kept_recorded int)
language sql security invoker as $$
  with incoming as (
    select * from jsonb_populate_recordset(null::code_sessions, p_rows)
  ),
  prior as (
    select s.session_id
      from code_sessions s
      join incoming i using (session_id)
     where s.prompt_source = 'recorded'
       and i.prompt_source is distinct from 'recorded'
  ),
  written as (
    insert into code_sessions (
      session_id, repo, title, session_created_at, status,
      configured_model, model, served_model, effort_level,
      cost_usd, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
      ref, launch_lane,
      pr_number, pr_state, pr_opened_at, pr_merged_at, pr_closed_at, human_commits_after_open,
      base_sha, builder_sha, prompt, prompt_source,
      spec_path, spec_blob_sha, skills, warnings, session_record, refreshed_at
    )
    select
      session_id, repo, title, session_created_at, status,
      configured_model, model, served_model, effort_level,
      cost_usd, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
      ref, launch_lane,
      pr_number, pr_state, pr_opened_at, pr_merged_at, pr_closed_at, human_commits_after_open,
      base_sha, builder_sha, prompt, prompt_source,
      spec_path, spec_blob_sha, coalesce(skills, '[]'::jsonb), coalesce(warnings, '{}'::text[]),
      session_record, now()
    from incoming
    on conflict (session_id) do update set
      repo                     = excluded.repo,
      title                    = excluded.title,
      status                   = excluded.status,
      configured_model         = excluded.configured_model,
      launch_lane              = excluded.launch_lane,
      pr_number                = excluded.pr_number,
      pr_state                 = excluded.pr_state,
      pr_opened_at             = excluded.pr_opened_at,
      pr_merged_at             = excluded.pr_merged_at,
      pr_closed_at             = excluded.pr_closed_at,
      human_commits_after_open = excluded.human_commits_after_open,
      spec_path                = excluded.spec_path,
      spec_blob_sha            = excluded.spec_blob_sha,
      session_record           = excluded.session_record,
      refreshed_at             = now(),
      -- Platform-owned: overwrites, but a record the backfill couldn't read (all null) must not
      -- erase what the hook filled.
      session_created_at = case when code_sessions.recorded_at is null
        then excluded.session_created_at
        else coalesce(excluded.session_created_at, code_sessions.session_created_at) end,
      model = case when code_sessions.recorded_at is null
        then excluded.model else coalesce(excluded.model, code_sessions.model) end,
      effort_level = case when code_sessions.recorded_at is null
        then excluded.effort_level
        else coalesce(excluded.effort_level, code_sessions.effort_level) end,
      ref = case when code_sessions.recorded_at is null
        then excluded.ref else coalesce(excluded.ref, code_sessions.ref) end,
      -- Usage: the hook's once a turn is recorded.
      cost_usd = case when code_sessions.usage_by_model is null
        then excluded.cost_usd else code_sessions.cost_usd end,
      input_tokens = case when code_sessions.usage_by_model is null
        then excluded.input_tokens else code_sessions.input_tokens end,
      output_tokens = case when code_sessions.usage_by_model is null
        then excluded.output_tokens else code_sessions.output_tokens end,
      cache_read_tokens = case when code_sessions.usage_by_model is null
        then excluded.cache_read_tokens else code_sessions.cache_read_tokens end,
      cache_write_tokens = case when code_sessions.usage_by_model is null
        then excluded.cache_write_tokens else code_sessions.cache_write_tokens end,
      served_model = case when code_sessions.usage_by_model is null
        then excluded.served_model else code_sessions.served_model end,
      -- Recorded wins. A start commit the hook saw (or a recorded prompt's) is kept; one it
      -- never saw takes the reconstruction.
      prompt = case when code_sessions.prompt_source = 'recorded'
                     and excluded.prompt_source is distinct from 'recorded'
                    then code_sessions.prompt else excluded.prompt end,
      prompt_source = case when code_sessions.prompt_source = 'recorded'
                            and excluded.prompt_source is distinct from 'recorded'
                           then code_sessions.prompt_source else excluded.prompt_source end,
      builder_sha = case
        when code_sessions.recorded_at is not null
          or (code_sessions.prompt_source = 'recorded'
              and excluded.prompt_source is distinct from 'recorded')
        then coalesce(code_sessions.builder_sha, excluded.builder_sha)
        else excluded.builder_sha end,
      base_sha = case
        when code_sessions.recorded_at is not null
          or (code_sessions.prompt_source = 'recorded'
              and excluded.prompt_source is distinct from 'recorded')
        then coalesce(code_sessions.base_sha, excluded.base_sha)
        else excluded.base_sha end,
      -- Skills are read at the start commit; a hook that lost it recorded a prompt but no skills.
      skills = case
        when code_sessions.prompt_source = 'recorded'
         and excluded.prompt_source is distinct from 'recorded'
         and (code_sessions.recorded_at is null or code_sessions.skills_recorded)
        then code_sessions.skills
        else excluded.skills end,
      warnings = (
        select coalesce(array_agg(distinct code order by code), '{}'::text[])
          from unnest(
            excluded.warnings
            || array(select w from unnest(code_sessions.warnings) as w
                      where w = any (code_session_hook_warnings()))
          ) as code
      )
    returning session_id
  )
  select (select count(*) from written)::int, (select count(*) from prior)::int;
$$;

grant execute on function
  code_session_hook_warnings(),
  model_rates(text, timestamptz),
  code_session_cost(jsonb, timestamptz),
  code_session_priced_warnings(text[], jsonb, numeric),
  append_model_prices(jsonb, text, text[]),
  record_code_session(jsonb)
  to anon, authenticated, service_role;
