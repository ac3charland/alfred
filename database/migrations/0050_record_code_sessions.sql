-- ═══════════════════════════════════════════════════════════════════════════
-- 0050 — Sessions record their own ledger rows, and alfred prices them (ALF-310).
--
-- A Claude Code hook in every alfred cloud session writes that session's `code_sessions` row as it
-- runs — the prompt exactly as sent, the commit it started on, tokens per model, subagents — and
-- alfred prices the tokens itself from a dated history of Anthropic's published rates, which the
-- Worker refreshes daily. The backfill (0049) keeps running for what only it can see (PR outcomes,
-- the session record), so the two writers split the columns between them:
--
--   class 1 · hook-owned   — token totals, served_model, subagent_count, usage_by_model, cost_usd
--                            (priced here, never sent), recorded_at. The backfill keeps the stored
--                            value once the hook has recorded usage (usage_by_model not null): a
--                            session whose every Stop write was lost still gets the backfill's.
--   class 2 · recorded wins — prompt, prompt_source, skills, base_sha, builder_sha.
--   class 3 · platform-owned, hook fills — session_created_at, model, effort_level, ref: the hook
--                            fills them only while null; the backfill's non-null value wins.
--   class 4 · backfill-only — everything else. The hook never writes it.
--
-- The split lives in the two RPCs, not a route, so no client can bypass it, and the final row is
-- the same whatever order the backfill and the hook's writes arrive in.
--
--   1. code_sessions gains subagent_count, usage_by_model and recorded_at.
--   2. code_session_hook_warnings — the warning codes recording owns.
--   3. model_price_history + model_rates + code_session_cost — the dated price table and lookups.
--   4. append_model_prices — the Worker's daily write; re-prices every recorded row on a change.
--   5. record_code_session — the hook's write path.
--   6. upsert_code_sessions, re-created to respect what a session recorded.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. The recorded columns ──────────────────────────────────────────────────
alter table code_sessions
  add column subagent_count int,
  add column usage_by_model jsonb,
  add column recorded_at    timestamptz;

comment on column code_sessions.subagent_count is
  'How many subagent transcripts the session wrote, as of its last recorded turn.';
comment on column code_sessions.usage_by_model is
  '{main: {<model>: U}, subagents: {<model>: U}} where U = {requests, input, output, cache_read, '
  'cache_write_5m, cache_write_1h, web_search}. The token columns are main + subagents totals.';
comment on column code_sessions.recorded_at is
  'The last write by the session''s own recording hook; null for a row only the backfill wrote.';

-- ── 2. Recording's warning codes ─────────────────────────────────────────────
-- Each writer replaces only its own codes: the hook sends start_unrecorded and
-- subagents_unreadable, the RPCs set transcript_regressed and price_unknown, and the backfill's
-- codes are everything else.
create function code_session_hook_warnings() returns text[]
immutable language sql as $$
  select array['price_unknown', 'start_unrecorded', 'subagents_unreadable', 'transcript_regressed']
$$;

grant execute on function code_session_hook_warnings() to anon, authenticated, service_role;

-- Sorted and deduplicated, the form every `warnings` value is stored in.
create function code_session_sorted_warnings(p_codes text[]) returns text[]
immutable language sql as $$
  select coalesce(array(select distinct w from unnest(p_codes) w where w is not null order by w),
                  '{}'::text[])
$$;

grant execute on function code_session_sorted_warnings(text[]) to anon, authenticated, service_role;

-- ── 3. The price history ─────────────────────────────────────────────────────
-- One row per distinct price table. Each row is the WHOLE table as of `effective_from`: a fetch is
-- merged over the latest row, so a model missing from one fetch keeps its last rates.
create table model_price_history (
  effective_from timestamptz primary key,       -- the fetch time; no sequence, so no sequence grant
  fetched_at     timestamptz not null,
  source         text not null,
  rates          jsonb not null                 -- {id: {name, in, cw5m, cw1h, read, out}}, USD/MTok
);

comment on table model_price_history is
  'Anthropic''s published per-model rates, one row per distinct table, refreshed by the Worker''s '
  'daily tick. Read through model_rates / code_session_cost, never directly.';

-- RLS + GRANTs, the 0049 template: the owner has full access, anon is denied (no policy), and the
-- service role (the Worker) bypasses RLS.
alter table model_price_history enable row level security;

create policy "authenticated full access" on model_price_history
  for all to authenticated using (true) with check (true);

grant select, insert, update, delete on model_price_history to anon, authenticated, service_role;

-- A model's rates in effect at `p_at`. The id loses a trailing -YYYYMMDD snapshot date and nothing
-- else (a `/fast` suffix stays unpriced: fast mode costs more). When the entry in effect predates
-- the model, its launch price — the earliest later entry that has it — applies back to its first
-- use. No entry has it: null, never a guess. A null `p_at` reads the latest entry.
create function model_rates(p_model text, p_at timestamptz) returns jsonb
stable language sql security invoker as $$
  with m as (select regexp_replace(p_model, '-\d{8}$', '') as id)
  select coalesce(
    (select h.rates -> m.id
       from model_price_history h
      where h.effective_from <= coalesce(p_at, 'infinity'::timestamptz)
      order by h.effective_from desc
      limit 1),
    (select h.rates -> m.id
       from model_price_history h
      where h.rates ? m.id
      order by h.effective_from
      limit 1)
  )
  from m
$$;

grant execute on function model_rates(text, timestamptz) to anon, authenticated, service_role;

-- The USD cost of a usage_by_model value at `p_at`: every model in main and subagents, every token
-- class at its rate per million. Null when there's no usage or any model is unpriced — a partial
-- sum would read as a real, too-low cost. Web searches are counted but have no published rate.
create function code_session_cost(p_usage jsonb, p_at timestamptz) returns numeric
stable language sql security invoker as $$
  with entries as (
    select e.key as model, e.value as u
      from jsonb_each(coalesce(p_usage -> 'main', '{}'::jsonb)) e
    union all
    select e.key, e.value
      from jsonb_each(coalesce(p_usage -> 'subagents', '{}'::jsonb)) e
  ),
  priced as (
    select u, model_rates(model, p_at) as r from entries
  )
  select case
           when p_usage is null then null
           when bool_or(r is null) then null
           else round(coalesce(sum(
                    (r ->> 'in')::numeric   * coalesce((u ->> 'input')::numeric, 0)
                  + (r ->> 'cw5m')::numeric * coalesce((u ->> 'cache_write_5m')::numeric, 0)
                  + (r ->> 'cw1h')::numeric * coalesce((u ->> 'cache_write_1h')::numeric, 0)
                  + (r ->> 'read')::numeric * coalesce((u ->> 'cache_read')::numeric, 0)
                  + (r ->> 'out')::numeric  * coalesce((u ->> 'output')::numeric, 0)
                ), 0) / 1000000, 6)
         end
    from priced
$$;

grant execute on function code_session_cost(jsonb, timestamptz) to anon, authenticated, service_role;

-- Prices one recorded row's stored usage: the cost and the matching ± price_unknown.
-- `price_unknown` means "there is usage and some of it is unpriced", so a row with no usage yet
-- (only its start recorded) carries neither a cost nor the warning.
create function code_session_priced_warnings(p_warnings text[], p_usage jsonb, p_cost numeric)
returns text[]
immutable language sql as $$
  select code_session_sorted_warnings(
    array_remove(p_warnings, 'price_unknown')
    || case when p_usage is not null and p_cost is null
            then array['price_unknown'] else '{}'::text[] end)
$$;

grant execute on function code_session_priced_warnings(text[], jsonb, numeric)
  to anon, authenticated, service_role;

-- ── 4. The daily price write ─────────────────────────────────────────────────
-- Merges a freshly parsed table over the latest entry and appends a new entry only when some rate
-- changed (a renamed model alone isn't a price change). On an append, every row with recorded
-- usage is re-priced: the cost is a pure function of stored usage and this history, so re-pricing
-- all of them is idempotent and cheap. Rows without it keep the session record's cost. `clock_timestamp()`, not now(): two appends in one transaction must not share a key.
create function append_model_prices(p_rates jsonb, p_source text)
returns table (appended boolean, changed text[], repriced int)
language plpgsql security invoker as $$
declare
  v_latest  jsonb;
  v_changed text[];
  v_count   int := 0;
begin
  select h.rates into v_latest
    from model_price_history h order by h.effective_from desc limit 1;
  v_latest := coalesce(v_latest, '{}'::jsonb);

  select coalesce(array_agg(n.key order by n.key), '{}'::text[]) into v_changed
    from jsonb_each(p_rates) n
   where (v_latest -> n.key) - 'name' is distinct from n.value - 'name';

  if cardinality(v_changed) = 0 then
    return query select false, v_changed, 0;
    return;
  end if;

  insert into model_price_history (effective_from, fetched_at, source, rates)
  values (clock_timestamp(), clock_timestamp(), p_source, v_latest || p_rates);

  with costed as (
    select s.session_id, code_session_cost(s.usage_by_model, s.session_created_at) as cost
      from code_sessions s
     where s.usage_by_model is not null
  )
  update code_sessions s
     set cost_usd = c.cost,
         warnings = code_session_priced_warnings(s.warnings, s.usage_by_model, c.cost)
    from costed c
   where c.session_id = s.session_id;
  get diagnostics v_count = row_count;

  return query select true, v_changed, v_count;
end;
$$;

grant execute on function append_model_prices(jsonb, text) to anon, authenticated, service_role;

-- ── 5. The hook's write ──────────────────────────────────────────────────────
-- One body per hook event (`event`: 'session-start' | 'stop'), shaped like a code_sessions row
-- plus that event and the hook's warning codes. Unknown keys are ignored here (the route rejects
-- them), and a caller's cost_usd, prompt_source, recorded_at or class-4 value is never read.
--
--   session-start — base_sha and builder_sha (the start commit, observed rather than inferred).
--   stop          — the usage group, under a monotonic guard: a stop whose output_tokens is below
--                   the stored recorded count (a resumed container restoring a shorter transcript)
--                   keeps the stored group and sets transcript_regressed, which then sticks.
--                   The first prompt written freezes prompt, prompt_source and skills.
--   both          — class 3 only while null; recorded_at = refreshed_at = now(); the cost is
--                   recomputed from the stored usage at session_created_at.
create function record_code_session(p_row jsonb)
returns table (inserted boolean)
language plpgsql security invoker as $$
declare
  r          code_sessions := jsonb_populate_record(null::code_sessions, p_row);
  v_event    text := p_row ->> 'event';
  v_incoming text[] := coalesce(
    array(select jsonb_array_elements_text(coalesce(p_row -> 'warnings', '[]'::jsonb))),
    '{}'::text[]);
  v_hook     text[] := code_session_hook_warnings();
  s          code_sessions;
  v_inserted boolean;
  v_take     boolean;   -- does this write's usage group replace the stored one?
  v_regress  boolean := false;
  v_freeze   boolean;   -- does this write record the prompt?
  v_first_start boolean; -- is this the session's first recorded start?
  v_warnings text[];
  v_usage    jsonb;
  v_created  timestamptz;
  v_cost     numeric;
begin
  if v_event is null or v_event not in ('session-start', 'stop') then
    raise exception 'record_code_session: event must be session-start or stop'
      using errcode = '22023';
  end if;

  insert into code_sessions (session_id, repo, recorded_at, refreshed_at)
  values (r.session_id, r.repo, null, now())
  on conflict (session_id) do nothing;
  v_inserted := found;

  select * into s from code_sessions where session_id = r.session_id for update;
  v_first_start := v_event = 'session-start' and (s.recorded_at is null or s.base_sha is null);

  v_take := v_event = 'stop'
            and r.output_tokens is not null
            and (s.usage_by_model is null or r.output_tokens >= s.output_tokens);
  v_regress := v_event = 'stop'
               and s.usage_by_model is not null
               and r.output_tokens is not null
               and r.output_tokens < s.output_tokens;
  v_freeze := v_event = 'stop'
              and r.prompt is not null
              and s.prompt_source is distinct from 'recorded';

  v_usage   := case when v_take then r.usage_by_model else s.usage_by_model end;
  v_created := coalesce(s.session_created_at, r.session_created_at);
  -- No recorded usage yet: the cost stays whatever the backfill stored.
  v_cost    := case when v_usage is null then s.cost_usd
                    else code_session_cost(v_usage, v_created) end;

  v_warnings := array(select unnest(s.warnings) except select unnest(v_hook))
                || array(select unnest(v_incoming) intersect select unnest(v_hook))
                || case when v_regress or 'transcript_regressed' = any(s.warnings)
                        then array['transcript_regressed'] else '{}'::text[] end;

  update code_sessions c set
    session_created_at = v_created,
    model              = coalesce(s.model, r.model),
    effort_level       = coalesce(s.effort_level, r.effort_level),
    ref                = coalesce(s.ref, r.ref),
    input_tokens       = case when v_take then r.input_tokens       else s.input_tokens end,
    output_tokens      = case when v_take then r.output_tokens      else s.output_tokens end,
    cache_read_tokens  = case when v_take then r.cache_read_tokens  else s.cache_read_tokens end,
    cache_write_tokens = case when v_take then r.cache_write_tokens else s.cache_write_tokens end,
    served_model       = case when v_take then r.served_model       else s.served_model end,
    subagent_count     = case when v_take then r.subagent_count     else s.subagent_count end,
    usage_by_model     = v_usage,
    -- Only the first start records the start commit: a re-provisioned container firing startup
    -- again sees a HEAD that may hold the session's own commits. A backfill's base (recorded_at
    -- still null) gives way to the observed one.
    base_sha           = case when v_first_start then coalesce(r.base_sha, s.base_sha)
                              else s.base_sha end,
    builder_sha        = case when v_first_start then coalesce(r.builder_sha, s.builder_sha)
                              else coalesce(s.builder_sha, case when v_event = 'session-start'
                                                                then r.builder_sha end) end,
    prompt             = case when v_freeze then r.prompt else s.prompt end,
    prompt_source      = case when v_freeze then 'recorded' else s.prompt_source end,
    skills             = case when v_freeze then coalesce(r.skills, s.skills) else s.skills end,
    cost_usd           = v_cost,
    warnings           = code_session_priced_warnings(v_warnings, v_usage, v_cost),
    recorded_at        = now(),
    refreshed_at       = now()
  where c.session_id = r.session_id;

  return query select v_inserted;
end;
$$;

grant execute on function record_code_session(jsonb) to anon, authenticated, service_role;

-- ── 6. The backfill's upsert, respecting recorded rows ───────────────────────
-- Same signature as 0049, so `create or replace` replaces it in place (no overload) and keeps its
-- grants. On top of 0049's recorded-prompt rule:
--   class 1 — kept once the hook has recorded usage, with the cost re-priced at the start time
--             the write leaves; the backfill never writes subagent_count, usage_by_model or
--             recorded_at at all.
--   class 2 — skills join the recorded prompt's rule, unless the hook lost its start state
--             (start_unrecorded), when the backfill's skills fill in. A recording session's base
--             and builder are kept once known; the backfill fills them only while null.
--   class 3 — on a recorded row a backfill null never clears the hook's value.
--   warnings — the backfill's codes replace its own; recording's codes are kept.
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
      spec_path, spec_blob_sha, coalesce(skills, '[]'::jsonb),
      code_session_sorted_warnings(coalesce(warnings, '{}'::text[])),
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
      -- Class 3: platform-owned, but on a recorded row a null from the backfill keeps the hook's.
      session_created_at = case when code_sessions.recorded_at is not null
                                then coalesce(excluded.session_created_at,
                                              code_sessions.session_created_at)
                                else excluded.session_created_at end,
      model        = case when code_sessions.recorded_at is not null
                          then coalesce(excluded.model, code_sessions.model)
                          else excluded.model end,
      effort_level = case when code_sessions.recorded_at is not null
                          then coalesce(excluded.effort_level, code_sessions.effort_level)
                          else excluded.effort_level end,
      ref          = case when code_sessions.recorded_at is not null
                          then coalesce(excluded.ref, code_sessions.ref)
                          else excluded.ref end,
      -- Class 1: what the session counted itself beats the session record's totals. The cost is
      -- re-priced at the start time this write leaves, which class 3 may just have moved.
      cost_usd = case when code_sessions.usage_by_model is not null
                      then code_session_cost(code_sessions.usage_by_model,
                                             coalesce(excluded.session_created_at,
                                                      code_sessions.session_created_at))
                      else excluded.cost_usd end,
      input_tokens       = case when code_sessions.usage_by_model is not null
                                then code_sessions.input_tokens else excluded.input_tokens end,
      output_tokens      = case when code_sessions.usage_by_model is not null
                                then code_sessions.output_tokens else excluded.output_tokens end,
      cache_read_tokens  = case when code_sessions.usage_by_model is not null
                                then code_sessions.cache_read_tokens
                                else excluded.cache_read_tokens end,
      cache_write_tokens = case when code_sessions.usage_by_model is not null
                                then code_sessions.cache_write_tokens
                                else excluded.cache_write_tokens end,
      served_model       = case when code_sessions.usage_by_model is not null
                                then code_sessions.served_model else excluded.served_model end,
      -- Class 2: a reconstructed row never replaces the prompt a session recorded itself.
      prompt = case when code_sessions.prompt_source = 'recorded'
                     and excluded.prompt_source is distinct from 'recorded'
                    then code_sessions.prompt else excluded.prompt end,
      prompt_source = case when code_sessions.prompt_source = 'recorded'
                            and excluded.prompt_source is distinct from 'recorded'
                           then code_sessions.prompt_source else excluded.prompt_source end,
      skills = case when code_sessions.prompt_source = 'recorded'
                     and excluded.prompt_source is distinct from 'recorded'
                     and not ('start_unrecorded' = any(code_sessions.warnings))
                    then code_sessions.skills
                    else coalesce(excluded.skills, '[]'::jsonb) end,
      builder_sha = case when (code_sessions.prompt_source = 'recorded'
                               and excluded.prompt_source is distinct from 'recorded')
                              or code_sessions.recorded_at is not null
                         then coalesce(code_sessions.builder_sha, excluded.builder_sha)
                         else excluded.builder_sha end,
      base_sha = case when (code_sessions.prompt_source = 'recorded'
                            and excluded.prompt_source is distinct from 'recorded')
                           or code_sessions.recorded_at is not null
                      then coalesce(code_sessions.base_sha, excluded.base_sha)
                      else excluded.base_sha end,
      -- The backfill replaces its own codes and keeps recording's; price_unknown follows the
      -- re-priced cost.
      warnings = code_session_priced_warnings(
        coalesce(excluded.warnings, '{}'::text[])
        || array(select unnest(code_sessions.warnings)
                 intersect select unnest(code_session_hook_warnings())),
        code_sessions.usage_by_model,
        code_session_cost(code_sessions.usage_by_model,
                          coalesce(excluded.session_created_at, code_sessions.session_created_at)))
    returning session_id
  )
  select (select count(*) from written)::int, (select count(*) from prior)::int;
$$;
