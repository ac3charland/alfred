-- Alfred — the response queue is read in threads, not messages (ALF-373).
--
-- Storage, verdicts, corrections and the drain stay per message; threading is a view over them.
-- Two functions change so a thread can be acted on, and counted, as one obligation:
--
--   1. comm_create_inbox_item gains `p_also_clear` — the other messages of the lead's thread that
--      one Inbox item discharges.
--   2. digest_facts' `comms` gains `queue`, the raw queued rows the Worker groups into threads.
--
-- ── 1. comm_create_inbox_item, for a thread ──────────────────────────────────
-- 0034's body, unchanged on the lead (the row lock, the reuse-on-retry guard, the raise on a
-- vanished message), plus one UPDATE: every id in `p_also_clear` that is still uncleared AND
-- shares the lead's account and thread_key is linked to the same item and cleared with it. A row a
-- reply drained meanwhile keeps its 'reply' exit; an id from another thread is ignored, never
-- cleared. The route checks the ids first — this guard is what makes a stale or forged list
-- harmless anyway. On a retry that reuses the lead's item the others are still cleared, so a call
-- that died between the two writes of an earlier attempt converges.
--
-- `p_also_clear` defaults to empty, so the deployed frontend's four-argument call keeps working
-- between this applying and the new frontend deploying. The four-argument function is dropped
-- first: two overloads would make that call ambiguous.
drop function comm_create_inbox_item(uuid, text, text, text);

create function comm_create_inbox_item(
  p_message    uuid,
  p_title      text,
  p_notes      text,
  p_source_url text default null,
  p_also_clear uuid[] default '{}'
)
returns json
language plpgsql
security invoker
as $$
declare
  v_message comm_messages;
  v_item    items;
  v_created boolean := false;
  v_cleared json;
begin
  select * into v_message from comm_messages where id = p_message for update;

  if v_message.inbox_item_id is not null then
    select * into v_item from items where id = v_message.inbox_item_id;
  end if;

  -- No linked item, or the link points at a row that's gone: mint a fresh one, exactly as if this
  -- message had never been cleared.
  if v_item.id is null then
    insert into items (title, notes, source_url, item_type, status)
    values (p_title, p_notes, p_source_url, 'unclassified', 'active')
    returning * into v_item;

    update comm_messages
    set inbox_item_id = v_item.id, cleared_at = now(), cleared_by = 'inbox_item'
    where id = p_message
    returning * into v_message;

    -- Raising rolls the INSERT above back too, so a message deleted mid-call (the retention
    -- sweep, a purge) never strands an orphaned item.
    if not found then
      raise exception 'comm_create_inbox_item: message % not found', p_message;
    end if;
    v_created := true;
  end if;

  with cleared as (
    update comm_messages
    set inbox_item_id = v_item.id, cleared_at = now(), cleared_by = 'inbox_item'
    where id = any(p_also_clear)
      and id <> p_message
      and cleared_at is null
      and account_id = v_message.account_id
      and thread_key = v_message.thread_key
    returning *
  )
  select coalesce(json_agg(to_json(cleared)), '[]'::json) into v_cleared from cleared;

  return json_build_object(
    'item', to_json(v_item),
    'message', to_json(v_message),
    'cleared', v_cleared,
    'created', v_created);
end; $$;

grant execute on function comm_create_inbox_item(uuid, text, text, text, uuid[])
  to anon, authenticated, service_role;

-- ── 2. digest_facts, with the raw queue ──────────────────────────────────────
-- 0055's body verbatim, plus `comms.queue`: every queued row (inbound, uncleared, tiered
-- asap/today/whenever), newest first, at most 500, with what the Worker needs to group it into
-- threads by the frontend's own rule — account and kind (only iMessage splits on a quiet gap),
-- thread_key, received_at — and what a thread's line shows (sender, account label, ask). The gap
-- rule stays in TypeScript rather than gaining a SQL copy. `counts` and `asks` are kept so a
-- Worker deployed before or after this migration both work; dropping them is a later clean-up.
-- Same signature, so `create or replace` keeps 0055's grant; it is re-issued anyway.
create or replace function digest_facts(p_now timestamptz, p_zone text)
returns jsonb
language plpgsql
stable
security invoker
as $$
declare
  v_result jsonb;
begin
  if p_zone is null or p_zone = '' then
    raise exception 'digest_facts: p_zone is required';
  end if;
  perform p_now at time zone p_zone;

  select jsonb_build_object(
    'tasks', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', t.id,
               'parent_id', t.parent_id,
               'title', t.title,
               'status', t.status,
               'priority', t.priority,
               'due_date', to_char((t.due_date at time zone 'UTC')::date, 'YYYY-MM-DD'),
               'due_time', to_char(t.due_time, 'HH24:MI:SS'),
               'created_at', t.created_at)
             order by t.created_at desc, t.id), '[]'::jsonb)
        from task_items t
       where t.status = 'active'
          or exists (select 1 from task_items c
                      where c.parent_id = t.id and c.status = 'active')
    ),
    'comms', jsonb_build_object(
      'counts', (
        select jsonb_build_object(
                 'asap',     count(*) filter (where m.tier = 'asap'),
                 'today',    count(*) filter (where m.tier = 'today'),
                 'whenever', count(*) filter (where m.tier = 'whenever'))
          from comm_messages m
         where m.direction = 'inbound'
           and m.cleared_at is null
           and m.tier in ('asap', 'today', 'whenever')
      ),
      'asks', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'tier', q.tier,
                 'sender', q.sender,
                 'account', q.account,
                 'ask', q.ask,
                 'received_at', q.received_at) order by q.position), '[]'::jsonb)
          from (
            select m.tier,
                   coalesce(p.name, m.sender_name, m.sender_handle) as sender,
                   a.label as account,
                   v.ask,
                   m.received_at,
                   row_number() over (
                     order by case m.tier when 'asap' then 0 else 1 end,
                              m.received_at desc,
                              m.id) as position
              from comm_messages m
              left join comm_verdicts v on v.id = m.verdict_id
              left join comm_people   p on p.id = v.person_id
              left join comm_accounts a on a.id = m.account_id
             where m.direction = 'inbound'
               and m.cleared_at is null
               and m.tier in ('asap', 'today')
             order by position
             limit 5
          ) q
      ),
      'queue', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'id', q.id,
                 'tier', q.tier,
                 'account_id', q.account_id,
                 'account_kind', q.account_kind,
                 'thread_key', q.thread_key,
                 'received_at', q.received_at,
                 'sender', q.sender,
                 'account', q.account,
                 'ask', q.ask) order by q.received_at desc, q.id), '[]'::jsonb)
          from (
            select m.id,
                   m.tier,
                   m.account_id,
                   a.kind as account_kind,
                   m.thread_key,
                   m.received_at,
                   coalesce(p.name, m.sender_name, m.sender_handle) as sender,
                   a.label as account,
                   v.ask
              from comm_messages m
              left join comm_verdicts v on v.id = m.verdict_id
              left join comm_people   p on p.id = v.person_id
              left join comm_accounts a on a.id = m.account_id
             where m.direction = 'inbound'
               and m.cleared_at is null
               and m.tier in ('asap', 'today', 'whenever')
             order by m.received_at desc, m.id
             limit 500
          ) q
      )
    ),
    'reader_waiting', (select count(*) from reader_posts r where r.archived_at is null),
    'plan', (
      select jsonb_build_object('id', w.id, 'uploaded_at', w.uploaded_at, 'html', w.html)
        from weekly_plans w
       order by w.uploaded_at desc, w.id desc
       limit 1
    )
  ) into v_result;

  return v_result;
end;
$$;

grant execute on function digest_facts(timestamptz, text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
