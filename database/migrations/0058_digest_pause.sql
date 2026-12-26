-- Alfred — pause the morning digest from the UI (ALF-372).
--
-- The owner can silence the morning digest until a chosen date, after which it resumes by itself,
-- or with no end date. Only the digest: ASAP and due-time pings are time-critical and keep coming.
--
-- ── 1. digest_pause — at most one row; present = paused ──────────────────────
-- `resume_on` is the first local date (in the digest's zone) on which a digest is claimed again;
-- NULL means no end date. Pausing upserts the row, resuming deletes it. A row whose `resume_on`
-- has passed is harmless and never cleaned up: the claim below and the UI both read it as not
-- paused. No history is kept.
create table digest_pause (
  id         boolean primary key default true check (id),  -- at most one row
  resume_on  date,                                         -- null = no end date
  paused_at  timestamptz not null default now()
);

-- Single-user: the authenticated owner gets full access; anon is denied (no policy). Explicit
-- grants because raw `psql -f` does not get Supabase's auto-grants. No sequence to grant.
alter table digest_pause enable row level security;
create policy "authenticated full access" on digest_pause
  for all to authenticated using (true) with check (true);
grant select, insert, update, delete on digest_pause to anon, authenticated, service_role;

-- ── 2. claim_notifications skips paused dates ────────────────────────────────
-- 0055's body verbatim, plus one `not exists` on the digest insert: a paused date writes no
-- notifications row, so nothing is claimed, abandoned or retried for it, and auto-resume needs no
-- job — on `resume_on` the condition is simply false. Only new claims are affected: a digest
-- already claimed when the pause lands is retried and sent as usual, and skipped mornings are
-- never sent later. Same signature, so `create or replace` keeps 0055's grant and adds no
-- overload.
create or replace function claim_notifications(
  p_now         timestamptz,
  p_zone        text,
  p_limit       int,
  p_digest_time time default null
)
returns table (
  id        uuid,
  kind      text,
  attempts  int,
  sender    text,
  account   text,
  ask       text,
  title     text,
  due_time  time
)
language plpgsql
security invoker
as $$
-- The output columns share names with notifications' own (id, kind, attempts, due_time); every
-- reference here is to a table column.
#variable_conflict use_column
declare
  v_retries uuid[];
  v_asap    uuid[];
  v_due     uuid[];
  v_digest  uuid[];
  v_local   timestamp;
begin
  if p_zone is null or p_zone = '' then
    raise exception 'claim_notifications: p_zone is required';
  end if;
  -- Rejects an unknown zone before anything is written, rather than mid-insert.
  v_local := p_now at time zone p_zone;

  -- 1. Abandon the unsent claims that fail the retry test.
  update notifications n
     set abandoned_at = p_now
   where n.sent_at is null
     and n.abandoned_at is null
     and (
          n.attempts >= 3
       or n.claimed_at <= p_now - interval '60 minutes'
       or n.leased_at <= p_now - interval '5 minutes'
       or (n.kind = 'task_due' and not exists (
             select 1 from task_items t
              where t.id = n.item_id
                and t.status = 'active'
                and t.due_time is not null
                and n.fire_key = t.id::text
                      || '|' || to_char((t.due_date at time zone 'UTC')::date, 'YYYY-MM-DD')
                      || '|' || to_char(t.due_time, 'HH24:MI')))
       or (n.kind = 'comms_asap' and not exists (
             select 1 from comm_messages m
              where m.id = n.comm_message_id
                and m.tier = 'asap'
                and m.cleared_at is null))
     );

  -- What survives and was released (or never handed out) is retryable; a claim still leased is
  -- with a tick that may be sending it. Read before the insert, so new claims aren't counted twice.
  select coalesce(array_agg(n.id), '{}')
    into v_retries
    from notifications n
   where n.sent_at is null
     and n.abandoned_at is null
     and n.leased_at is null;

  -- 2. Claim what just became true. The unique index arbitrates overlapping ticks.
  with claimed as (
    insert into notifications (kind, fire_key, comm_message_id, claimed_at)
    select 'comms_asap', m.id::text, m.id, p_now
      from comm_messages m
      join comm_verdicts v on v.id = m.verdict_id
     where m.direction = 'inbound'
       and m.tier = 'asap'
       and m.judged_by = 'model'
       and m.cleared_at is null
       and v.created_at > p_now - interval '30 minutes'
    on conflict (kind, fire_key) do nothing
    returning notifications.id
  )
  select coalesce(array_agg(claimed.id), '{}') into v_asap from claimed;

  with claimed as (
    insert into notifications (kind, fire_key, item_id, claimed_at)
    select 'task_due', d.fire_key, d.item_id, p_now
      from (
        select t.id as item_id,
               t.id::text
                 || '|' || to_char((t.due_date at time zone 'UTC')::date, 'YYYY-MM-DD')
                 || '|' || to_char(t.due_time, 'HH24:MI') as fire_key,
               ((t.due_date at time zone 'UTC')::date + t.due_time) at time zone p_zone as due_at
          from task_items t
         where t.status = 'active'
           and t.due_date is not null
           and t.due_time is not null
      ) d
     where d.due_at > p_now - interval '15 minutes'
       and d.due_at <= p_now
    on conflict (kind, fire_key) do nothing
    returning notifications.id
  )
  select coalesce(array_agg(claimed.id), '{}') into v_due from claimed;

  -- Wall-clock arithmetic on the local timestamp, so a DST change elsewhere in the day neither
  -- skips nor repeats 07:00.
  with claimed as (
    insert into notifications (kind, fire_key, claimed_at)
    select 'morning_digest', to_char(v_local::date, 'YYYY-MM-DD'), p_now
     where p_digest_time is not null
       and v_local >= v_local::date + p_digest_time
       and v_local <  v_local::date + p_digest_time + interval '60 minutes'
       and not exists (select 1 from digest_pause dp
                        where dp.resume_on is null or v_local::date < dp.resume_on)
    on conflict (kind, fire_key) do nothing
    returning notifications.id
  )
  select coalesce(array_agg(claimed.id), '{}') into v_digest from claimed;

  -- 3. Hand back everything the Worker needs to build each message: the retries and this call's
  --    own claims only (a claim another tick committed after the retry read is that tick's to
  --    send), and lease what is handed out. A digest row carries no subject fields — the Worker
  --    reads its facts separately — and orders by its local digest moment.
  return query
  with picked as (
    select n.id,
           n.kind,
           n.attempts,
           coalesce(p.name, m.sender_name, m.sender_handle) as sender,
           a.label as account,
           v.ask,
           t.title,
           t.due_time,
           row_number() over (
             order by (n.id = any (v_retries)) desc,
                      case when n.id = any (v_retries) then n.claimed_at end,
                      coalesce(v.created_at,
                               ((t.due_date at time zone 'UTC')::date + t.due_time)
                                 at time zone p_zone,
                               case when n.kind = 'morning_digest' then
                                 (to_date(n.fire_key, 'YYYY-MM-DD') + p_digest_time)
                                   at time zone p_zone end,
                               n.claimed_at),
                      n.id) as position
      from notifications n
      left join comm_messages m on m.id = n.comm_message_id
      left join comm_verdicts v on v.id = m.verdict_id
      left join comm_people   p on p.id = v.person_id
      left join comm_accounts a on a.id = m.account_id
      left join task_items    t on t.id = n.item_id
     where n.id = any (v_retries || v_asap || v_due || v_digest)
     order by position
     limit p_limit
  ), leased as (
    update notifications n set leased_at = p_now
      from picked where n.id = picked.id
  )
  select picked.id, picked.kind, picked.attempts, picked.sender, picked.account, picked.ask,
         picked.title, picked.due_time
    from picked
   order by picked.position;
end;
$$;

notify pgrst, 'reload schema';
