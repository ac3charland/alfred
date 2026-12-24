-- Alfred — Telegram alerts for messages left unanswered (ALF-366).
--
-- Two more kinds of notification, on the existing one-minute notify tick:
--
--   comms_asap_overdue — a message the model judged ASAP is still in the queue an hour later. One
--     follow-up per thread, then silence.
--   comms_today_overdue — the evening round-up: the Today threads that reached the end of the day
--     unanswered. One message a day, and none when nothing new was missed.
--
-- "Unanswered" is `cleared_at is null`: any exit from the queue (a detected reply, nothing to
-- answer, not replying, an Inbox item) counts as dealt with.
--
-- Three pieces: the two kinds, `today_alert_queue` (which messages the round-up is about), and
-- `claim_notifications` with both added.

-- ── 1. The two kinds ─────────────────────────────────────────────────────────
alter table notifications drop constraint notifications_kind_check;
alter table notifications add constraint notifications_kind_check
  check (kind in ('comms_asap', 'task_due', 'morning_digest',
                  'comms_asap_overdue', 'comms_today_overdue'));

alter table notifications drop constraint notifications_subject;
alter table notifications add constraint notifications_subject check (
  (kind in ('comms_asap', 'comms_asap_overdue')
     and comm_message_id is not null and item_id is null) or
  (kind = 'task_due' and item_id is not null and comm_message_id is null) or
  (kind in ('morning_digest', 'comms_today_overdue')
     and item_id is null and comm_message_id is null));

comment on column notifications.fire_key is
  'What one ping is about, unique per kind: the message id for comms_asap and comms_asap_overdue
   (so a message pings, and is followed up, at most once, however often it is re-judged ASAP),
   item_id|YYYY-MM-DD|HH:MM for task_due (so rescheduling a task changes its key and re-arms it),
   and the local YYYY-MM-DD for morning_digest and comms_today_overdue (so a day gets one of each,
   however many ticks overlap).';

-- ── 2. today_alert_queue ─────────────────────────────────────────────────────
-- Every queued message, newest first (at most 500, as in digest_facts), with what the Worker needs
-- to group it into threads. All three tiers, because a thread sits in its highest message's tier:
-- an ASAP message lifts its thread out of the round-up.
--
-- `evening` says which round-up a Today message belongs to, by when it became Today; NULL for the
-- other tiers. With the cutoff being the latest `p_alert_time` in `p_zone` at or before `p_now`:
--   'this'    — in the day up to the cutoff: tonight's round-up lists it.
--   'earlier' — before that: an earlier round-up's, now only counted.
--   'next'    — after the cutoff: tomorrow evening's.
-- The cutoff holds still while a failed send is retried, even past midnight.
--
-- A message became Today when the model judged it, or when the owner moved it there, whichever is
-- later. Moving a thread re-tiers all its messages but writes one correction, on its lead, so an
-- owner-set message takes the latest such correction in its thread. One with no verdict (the attempt ceiling, a body that failed to
-- decode) uses the time it was tiered.
create function today_alert_queue(p_now timestamptz, p_zone text, p_alert_time time)
returns table (
  id           uuid,
  tier         comm_tier,
  account_id   uuid,
  account_kind comm_account_kind,
  thread_key   text,
  received_at  timestamptz,
  sender       text,
  account      text,
  ask          text,
  evening      text
)
language sql
stable
security invoker
as $$
  with cutoff as (
    select (day + p_alert_time) at time zone p_zone as until,
           (day - 1 + p_alert_time) at time zone p_zone as since
      from (select l.at::date - case when l.at::time < p_alert_time then 1 else 0 end as day
              from (select p_now at time zone p_zone as at) l) d
  )
  select m.id,
         m.tier,
         m.account_id,
         a.kind,
         m.thread_key,
         m.received_at,
         coalesce(p.name, m.sender_name, m.sender_handle),
         a.label,
         v.ask,
         case when m.tier <> 'today' then null
              when t.became > cutoff.until then 'next'
              when t.became > cutoff.since then 'this'
              else 'earlier' end
    from comm_messages m
    cross join cutoff
    left join comm_verdicts v on v.id = m.verdict_id
    left join comm_people   p on p.id = v.person_id
    left join comm_accounts a on a.id = m.account_id
    cross join lateral (
      select greatest(coalesce(v.created_at, m.classified_at, m.created_at),
                      (select max(c.created_at)
                         from comm_corrections c
                         join comm_messages o on o.id = c.message_id
                        where m.judged_by = 'owner'
                          and o.account_id = m.account_id
                          and o.thread_key = m.thread_key
                          and c.kind = 'tier_change'
                          and c.chosen_tier = m.tier)) as became
    ) t
   where m.direction = 'inbound'
     and m.cleared_at is null
     and m.tier in ('asap', 'today', 'whenever')
   order by m.received_at desc, m.id
   limit 500;
$$;

grant execute on function today_alert_queue(timestamptz, text, time)
  to anon, authenticated, service_role;

-- ── 3. claim_notifications, now with both ────────────────────────────────────
-- 0058's body with the two kinds added. The new rules:
--
--   comms_asap_overdue — a message comms_asap would have pinged (inbound, uncleared, put in ASAP
--     by the MODEL), whose current verdict is between 60 and 90 minutes old. The hour runs from
--     the verdict, as the first ping does, so mail that synced late still gets its full hour; the
--     30-minute window keeps deploy day and outages from replaying a backlog. Skipped when a
--     follow-up already went out for the thread since this message was judged: that one covered
--     everything the thread had asked by then. An abandoned follow-up counts only if it was still
--     leased, since that one may have been shown. An ASAP message judged after it earns its own.
--     Threads here are account + thread_key, without the queue's six-hour iMessage split: two
--     bursts of one chat judged within the hour share a follow-up.
--   comms_today_overdue — claimed while the local time is in [p_today_alert_time, + 60 min), keyed
--     on the local date, when at least one Today message is due in tonight's round-up. The digest
--     pause does not touch it. An evening whose whole window is missed is not made up: its threads
--     are in the next round-up's count and in the morning digest.
--
-- Both default to off, so a Worker that predates them never receives a kind it can't build. The
-- 4-argument function is dropped first: two overloads would make that Worker's call ambiguous.
drop function claim_notifications(timestamptz, text, int, time);

create function claim_notifications(
  p_now              timestamptz,
  p_zone             text,
  p_limit            int,
  p_digest_time      time default null,
  p_asap_overdue     boolean default false,
  p_today_alert_time time default null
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
  v_overdue uuid[];
  v_today   uuid[] := '{}';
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
       or (n.kind in ('comms_asap', 'comms_asap_overdue') and not exists (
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

  -- The ASAP follow-up: `distinct on` picks one message when several of a thread's pass their hour
  -- together, and the `not exists` drops the rest on every later tick.
  with claimed as (
    insert into notifications (kind, fire_key, comm_message_id, claimed_at)
    select distinct on (m.account_id, m.thread_key)
           'comms_asap_overdue', m.id::text, m.id, p_now
      from comm_messages m
      join comm_verdicts v on v.id = m.verdict_id
     where p_asap_overdue
       and m.direction = 'inbound'
       and m.tier = 'asap'
       and m.judged_by = 'model'
       and m.cleared_at is null
       and v.created_at > p_now - interval '90 minutes'
       and v.created_at <= p_now - interval '60 minutes'
       -- Or `distinct on` could keep picking a message already claimed, hiding its thread's next.
       and not exists (select 1 from notifications own
                        where own.kind = 'comms_asap_overdue'
                          and own.fire_key = m.id::text)
       and not exists (
             select 1
               from notifications sent
               join comm_messages o on o.id = sent.comm_message_id
              where sent.kind = 'comms_asap_overdue'
                and (sent.abandoned_at is null or sent.leased_at is not null)
                and o.account_id = m.account_id
                and o.thread_key = m.thread_key
                and sent.claimed_at >= v.created_at)
     order by m.account_id, m.thread_key, v.created_at, m.id
    on conflict (kind, fire_key) do nothing
    returning notifications.id
  )
  select coalesce(array_agg(claimed.id), '{}') into v_overdue from claimed;

  -- The evening round-up. An `if`, so the queue is read only inside the hour.
  if p_today_alert_time is not null
     and v_local >= v_local::date + p_today_alert_time
     and v_local <  v_local::date + p_today_alert_time + interval '60 minutes'
  then
    with claimed as (
      insert into notifications (kind, fire_key, claimed_at)
      select 'comms_today_overdue', to_char(v_local::date, 'YYYY-MM-DD'), p_now
       where exists (select 1 from today_alert_queue(p_now, p_zone, p_today_alert_time) q
                      where q.evening = 'this')
      on conflict (kind, fire_key) do nothing
      returning notifications.id
    )
    select coalesce(array_agg(claimed.id), '{}') into v_today from claimed;
  end if;

  -- 3. Hand back everything the Worker needs to build each message: the retries and this call's
  --    own claims only (a claim another tick committed after the retry read is that tick's to
  --    send), and lease what is handed out. A digest or round-up row carries no subject fields —
  --    the Worker reads its facts separately. Each orders by the moment it came due.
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
                      coalesce(v.created_at + case when n.kind = 'comms_asap_overdue'
                                                   then interval '60 minutes'
                                                   else interval '0' end,
                               ((t.due_date at time zone 'UTC')::date + t.due_time)
                                 at time zone p_zone,
                               case when n.kind = 'morning_digest' then
                                 (to_date(n.fire_key, 'YYYY-MM-DD') + p_digest_time)
                                   at time zone p_zone end,
                               case when n.kind = 'comms_today_overdue' then
                                 (to_date(n.fire_key, 'YYYY-MM-DD') + p_today_alert_time)
                                   at time zone p_zone end,
                               n.claimed_at),
                      n.id) as position
      from notifications n
      left join comm_messages m on m.id = n.comm_message_id
      left join comm_verdicts v on v.id = m.verdict_id
      left join comm_people   p on p.id = v.person_id
      left join comm_accounts a on a.id = m.account_id
      left join task_items    t on t.id = n.item_id
     where n.id = any (v_retries || v_asap || v_due || v_digest || v_overdue || v_today)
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

grant execute on function claim_notifications(timestamptz, text, int, time, boolean, time)
  to anon, authenticated, service_role;

notify pgrst, 'reload schema';
