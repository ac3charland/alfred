-- ═══════════════════════════════════════════════════════════════════════════
-- 0050 — Sessions record themselves (ALF-310).
--
-- A Claude Code hook (tools/session-ledger/src/hook) writes its own code_sessions row as the
-- session runs, and alfred prices the tokens it reports.
--
--   1. code_sessions gains the subagent count, the per-model usage breakdown and the last hook
--      write.
--   2. model_price_history — dated price tables read off Anthropic's pricing page by the Worker,
--      and the functions that price a row's usage from them.
--   3. record_code_session — the hook's only write path.
--   4. upsert_code_sessions — the backfill's, amended so it no longer overwrites what a session
--      observed first-hand.
--
-- Columns fall into four classes, and the two RPCs enforce them so no client can bypass it:
--   hook-owned     tokens, cost, served_model, subagent_count, usage_by_model, recorded_at
--   recorded-wins  prompt, prompt_source, skills, base_sha, builder_sha
--   platform-owned session_created_at, model, effort_level, ref — the hook only fills nulls
--   backfill-only  everything else
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. The new columns ───────────────────────────────────────────────────────
alter table code_sessions
  add column subagent_count int,
  add column usage_by_model jsonb,
  add column recorded_at    timestamptz;

comment on column code_sessions.usage_by_model is
  '{"main": {<model>: U}, "subagents": {<model>: U}} with U = {requests, input, output, '
  'cache_read, cache_write_5m, cache_write_1h, web_search}. Written only by the recording hook; '
  'the token columns are its whole-session totals.';
comment on column code_sessions.recorded_at is
  'The last write by the session''s own recording hook; null on a backfill-only row.';

-- The warnings the recording side owns. Each RPC replaces only its own codes.
create function code_session_hook_warnings()
returns text[] language sql immutable as $$
  select array['price_unknown','start_unrecorded','subagents_unreadable','transcript_regressed']
$$;

-- A warnings array as stored: deduplicated, in code-unit order.
create function code_session_warning_set(p_warnings text[])
returns text[] language sql immutable as $$
  select coalesce(array_agg(w order by w collate "C"), '{}'::text[])
    from (select distinct unnest(p_warnings) as w) as distinct_warnings
$$;

-- ── 2. Prices ────────────────────────────────────────────────────────────────
-- One row per distinct price table, each the whole table. No sequence, so no sequence grant.
create table model_price_history (
  effective_from timestamptz primary key,
  fetched_at     timestamptz not null,
  source         text not null,
  rates          jsonb not null  -- {<model id>: {name, in, cw5m, cw1h, read, out}}, USD per MTok
);

alter table model_price_history enable row level security;

create policy "authenticated full access" on model_price_history
  for all to authenticated using (true) with check (true);

grant select, insert, update, delete on model_price_history to anon, authenticated, service_role;

-- A model's rates at an instant. Only a -YYYYMMDD suffix is normalised away: any other (a
-- fast-mode "/fast", say) is a differently priced thing and stays unpriced. A model the entry in
-- effect doesn't list takes the earliest later price, so a launch price reaches back to the first
-- use. Null when nothing prices it — never a guess.
create function model_rates(p_model text, p_at timestamptz)
returns jsonb language sql stable security invoker as $$
  with wanted as (select regexp_replace(p_model, '-[0-9]{8}$', '') as id)
  select coalesce(
    (select h.rates -> wanted.id
       from model_price_history h
      where h.effective_from <= p_at
      order by h.effective_from desc
      limit 1),
    (select h.rates -> wanted.id
       from model_price_history h
      where h.effective_from > p_at and h.rates ? wanted.id
      order by h.effective_from
      limit 1)
  )
  from wanted
$$;

-- The USD cost of a usage_by_model breakdown at an instant; null when any model in it is unpriced.
create function code_session_cost(p_usage jsonb, p_at timestamptz)
returns numeric language sql stable security invoker as $$
  with used as (
    select per_model.value as u, model_rates(per_model.key, p_at) as rate
      from (values ('main'), ('subagents')) as thread(name)
      cross join lateral jsonb_each(coalesce(p_usage -> thread.name, '{}'::jsonb)) as per_model
  )
  select case
    when p_usage is null or count(*) filter (where rate is null) > 0 then null
    else round(coalesce(sum(
        (rate ->> 'in')::numeric   * coalesce((u ->> 'input')::numeric, 0)
      + (rate ->> 'cw5m')::numeric * coalesce((u ->> 'cache_write_5m')::numeric, 0)
      + (rate ->> 'cw1h')::numeric * coalesce((u ->> 'cache_write_1h')::numeric, 0)
      + (rate ->> 'read')::numeric * coalesce((u ->> 'cache_read')::numeric, 0)
      + (rate ->> 'out')::numeric  * coalesce((u ->> 'output')::numeric, 0)
    ), 0) / 1000000, 6)
  end
  from used
$$;

-- Price the hook-recorded usage: one session's, or every one's when p_session_id is null. Returns
-- how many rows changed. A row without usage_by_model is left alone: it is either backfill-only
-- or has only started, and whatever cost it holds came from elsewhere.
create function price_code_sessions(p_session_id text)
returns int language sql security invoker as $$
  with priced as (
    select s.session_id, code_session_cost(s.usage_by_model, s.session_created_at) as cost
      from code_sessions s
     where s.recorded_at is not null
       and s.usage_by_model is not null
       and (p_session_id is null or s.session_id = p_session_id)
  ),
  changed as (
    update code_sessions s
       set cost_usd = p.cost,
           warnings = code_session_warning_set(
             array_remove(s.warnings, 'price_unknown')
             || case when p.cost is null then array['price_unknown'] else '{}'::text[] end)
      from priced p
     where s.session_id = p.session_id
       and (s.cost_usd is distinct from p.cost
            or ('price_unknown' = any (s.warnings)) is distinct from (p.cost is null))
    returning 1
  )
  select count(*)::int from changed
$$;

-- Fold one fetched price table into the history. The fetch is merged over the latest entry, so a
-- model missing from one fetch keeps its last rates; a new entry is written only when some rate
-- changed (a display name alone is not a rate). Every recorded row is then re-priced: cost is a
-- pure function of stored usage and the history, so this is idempotent.
create function append_model_prices(p_rates jsonb, p_source text)
returns table (appended boolean, changed text[], repriced int)
language plpgsql security invoker as $$
#variable_conflict use_column
declare
  v_latest  jsonb;
  v_changed text[];
begin
  select h.rates into v_latest
    from model_price_history h
   order by h.effective_from desc
   limit 1;

  select coalesce(array_agg(fetched.key order by fetched.key collate "C"), '{}'::text[])
    into v_changed
    from jsonb_each(p_rates) as fetched
   where (fetched.value - 'name') is distinct from ((v_latest -> fetched.key) - 'name');

  if cardinality(v_changed) > 0 then
    insert into model_price_history (effective_from, fetched_at, source, rates)
    values (now(), now(), p_source, coalesce(v_latest, '{}'::jsonb) || p_rates);
  end if;

  return query select cardinality(v_changed) > 0, v_changed, price_code_sessions(null);
end;
$$;

-- ── 3. The hook's write ──────────────────────────────────────────────────────
-- One body per event, shaped like the row (extra keys such as `event` are ignored; a cost is
-- never taken from the caller).
--
--   base_sha/builder_sha  what the hook saw as the session started; every write repeats them, so
--                         a lost session-start write is healed. A recorded row keeps the ones it
--                         has, so a start firing again can't move them.
--   prompt/skills         frozen once a prompt has been recorded.
--   model, effort, ref,   filled only while null.
--   session_created_at
--   the usage group       replaced only by a recount at least as large as the recorded one, so a
--                         resumed session with a shorter transcript can't lose tokens.
create function record_code_session(p_row jsonb)
returns table (inserted boolean)
language plpgsql security invoker as $$
declare
  v_row           code_sessions;
  v_stored_usage  boolean;
  v_stored_output bigint;
  v_inserted      boolean;
  v_regressed     boolean;
  v_take_usage    boolean;
begin
  v_row := jsonb_populate_record(null::code_sessions, p_row);

  select s.usage_by_model is not null, s.output_tokens
    into v_stored_usage, v_stored_output
    from code_sessions s
   where s.session_id = v_row.session_id
     for update;
  v_inserted := not found;

  v_regressed := v_row.usage_by_model is not null
                 and coalesce(v_stored_usage, false)
                 and coalesce(v_row.output_tokens, 0) < coalesce(v_stored_output, 0);
  v_take_usage := v_row.usage_by_model is not null and not v_regressed;

  insert into code_sessions as s (
    session_id, repo, session_created_at, base_sha, builder_sha, prompt, prompt_source, skills,
    ref, model, served_model, effort_level,
    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
    subagent_count, usage_by_model, warnings, recorded_at, refreshed_at
  ) values (
    v_row.session_id, v_row.repo, v_row.session_created_at,
    v_row.base_sha, v_row.builder_sha,
    v_row.prompt,
    case when v_row.prompt is not null then 'recorded' end,
    case when v_row.prompt is not null then coalesce(v_row.skills, '[]'::jsonb)
         else '[]'::jsonb end,
    v_row.ref, v_row.model, v_row.served_model, v_row.effort_level,
    v_row.input_tokens, v_row.output_tokens, v_row.cache_read_tokens, v_row.cache_write_tokens,
    v_row.subagent_count, v_row.usage_by_model,
    code_session_warning_set(coalesce(v_row.warnings, '{}'::text[])),
    now(), now()
  )
  on conflict (session_id) do update set
    session_created_at = coalesce(s.session_created_at, excluded.session_created_at),
    model              = coalesce(s.model, excluded.model),
    effort_level       = coalesce(s.effort_level, excluded.effort_level),
    ref                = coalesce(s.ref, excluded.ref),
    -- Before the hook's first write any stored value is a reconstruction, which loses.
    base_sha    = case when s.recorded_at is null then coalesce(excluded.base_sha, s.base_sha)
                       else coalesce(s.base_sha, excluded.base_sha) end,
    builder_sha = case when s.recorded_at is null
                       then coalesce(excluded.builder_sha, s.builder_sha)
                       else coalesce(s.builder_sha, excluded.builder_sha) end,
    prompt = case when s.prompt_source is distinct from 'recorded' and excluded.prompt is not null
                  then excluded.prompt else s.prompt end,
    prompt_source = case when s.prompt_source is distinct from 'recorded'
                          and excluded.prompt is not null
                         then excluded.prompt_source else s.prompt_source end,
    -- A body without skills (the start state was lost) leaves a reconstruction in place.
    skills = case when s.prompt_source is distinct from 'recorded' and excluded.prompt is not null
                   and p_row ? 'skills'
                  then excluded.skills else s.skills end,
    served_model       = case when v_take_usage
                              then coalesce(excluded.served_model, s.served_model)
                              else s.served_model end,
    input_tokens       = case when v_take_usage then excluded.input_tokens
                              else s.input_tokens end,
    output_tokens      = case when v_take_usage then excluded.output_tokens
                              else s.output_tokens end,
    cache_read_tokens  = case when v_take_usage then excluded.cache_read_tokens
                              else s.cache_read_tokens end,
    cache_write_tokens = case when v_take_usage then excluded.cache_write_tokens
                              else s.cache_write_tokens end,
    subagent_count     = case when v_take_usage then excluded.subagent_count
                              else s.subagent_count end,
    usage_by_model     = case when v_take_usage then excluded.usage_by_model
                              else s.usage_by_model end,
    -- The backfill's codes stay, the hook's are replaced by this write's; a regression sticks.
    -- A prompt recorded with its start keeps the skills it saw, so start state lost later is not
    -- this row's gap.
    warnings = code_session_warning_set(
      array(select w from unnest(s.warnings) as w
             where w <> all (code_session_hook_warnings()) or w = 'transcript_regressed')
      || case when s.prompt_source = 'recorded' and not ('start_unrecorded' = any (s.warnings))
              then array_remove(excluded.warnings, 'start_unrecorded')
              else excluded.warnings end
      || case when v_regressed then array['transcript_regressed'] else '{}'::text[] end),
    recorded_at  = now(),
    refreshed_at = now();

  perform price_code_sessions(v_row.session_id);

  return query select v_inserted;
end;
$$;

-- ── 4. The backfill's write, amended ─────────────────────────────────────────
-- As 0049, plus the column classes above for a row the hook has written (recorded_at not null):
-- its usage and cost stay (once it has recorded usage), its platform-owned columns take a
-- backfilled value but never a null, and its recorded-wins columns only fill gaps. The hook's
-- warning codes survive; subagent_count, usage_by_model and recorded_at are never written here.
-- A recorded row's cost is then re-priced: the backfill may have moved session_created_at, and
-- the price depends on it.
create or replace function upsert_code_sessions(p_rows jsonb)
returns table (upserted int, kept_recorded int)
language plpgsql security invoker as $$
#variable_conflict use_column
begin
  return query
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
    insert into code_sessions as s (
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
      -- Platform-owned.
      session_created_at = case when s.recorded_at is null then excluded.session_created_at
        else coalesce(excluded.session_created_at, s.session_created_at) end,
      model = case when s.recorded_at is null then excluded.model
        else coalesce(excluded.model, s.model) end,
      effort_level = case when s.recorded_at is null then excluded.effort_level
        else coalesce(excluded.effort_level, s.effort_level) end,
      ref = case when s.recorded_at is null then excluded.ref
        else coalesce(excluded.ref, s.ref) end,
      -- Hook-owned. A session that only ever started has no usage to protect.
      served_model = case when s.recorded_at is not null and s.usage_by_model is not null
        then s.served_model else excluded.served_model end,
      cost_usd = case when s.recorded_at is not null and s.usage_by_model is not null
        then s.cost_usd else excluded.cost_usd end,
      input_tokens = case when s.recorded_at is not null and s.usage_by_model is not null
        then s.input_tokens else excluded.input_tokens end,
      output_tokens = case when s.recorded_at is not null and s.usage_by_model is not null
        then s.output_tokens else excluded.output_tokens end,
      cache_read_tokens = case when s.recorded_at is not null and s.usage_by_model is not null
        then s.cache_read_tokens else excluded.cache_read_tokens end,
      cache_write_tokens = case when s.recorded_at is not null and s.usage_by_model is not null
        then s.cache_write_tokens else excluded.cache_write_tokens end,
      -- Recorded wins. Each right-hand side reads the row as it was before this statement.
      prompt = case when s.prompt_source = 'recorded'
                     and excluded.prompt_source is distinct from 'recorded'
                    then s.prompt else excluded.prompt end,
      prompt_source = case when s.prompt_source = 'recorded'
                            and excluded.prompt_source is distinct from 'recorded'
                           then s.prompt_source else excluded.prompt_source end,
      base_sha = case
        when s.recorded_at is not null then coalesce(s.base_sha, excluded.base_sha)
        when s.prompt_source = 'recorded' and excluded.prompt_source is distinct from 'recorded'
          then s.base_sha
        else excluded.base_sha end,
      builder_sha = case
        when s.recorded_at is not null then coalesce(s.builder_sha, excluded.builder_sha)
        when s.prompt_source = 'recorded' and excluded.prompt_source is distinct from 'recorded'
          then s.builder_sha
        else excluded.builder_sha end,
      -- A recorded prompt whose start state was lost has no skills of its own to keep.
      skills = case when s.prompt_source = 'recorded'
                     and excluded.prompt_source is distinct from 'recorded'
                     and not (s.skills = '[]'::jsonb and 'start_unrecorded' = any (s.warnings))
                    then s.skills else excluded.skills end,
      warnings = code_session_warning_set(
        excluded.warnings
        || array(select w from unnest(s.warnings) as w
                  where w = any (code_session_hook_warnings())))
    returning session_id
  )
  select (select count(*) from written)::int, (select count(*) from prior)::int;

  perform price_code_sessions(s.session_id)
     from code_sessions s
    where s.recorded_at is not null
      and s.session_id in (select r ->> 'session_id' from jsonb_array_elements(p_rows) as r);
end;
$$;

grant execute on function
  code_session_hook_warnings(),
  code_session_warning_set(text[]),
  model_rates(text, timestamptz),
  code_session_cost(jsonb, timestamptz),
  price_code_sessions(text),
  append_model_prices(jsonb, text),
  record_code_session(jsonb)
to authenticated, service_role;
