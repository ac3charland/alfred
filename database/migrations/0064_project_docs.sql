-- ═══════════════════════════════════════════════════════════════════════════
-- 0064 — Specs and spike findings, listed in the Reader (ALF-379).
--
-- The Reader's Specs & spikes view lists the documents Claude Code sessions write in the project
-- repos: a spec from the moment its PR opens, a spike's findings once theirs merges.
--
--   1. project_docs — one row per document, with its read state, its summary and what was sent.
--   2. land_project_doc — the GitHub webhook's one write.
--   3. store_project_doc_text — the Reader tick's write, for a body the webhook couldn't fetch.
--   4. send_doc_action_items — ticked action items become Inbox items, once each.
--   5. The backlog: every project's finished spikes and unbuilt specs, plus alfred's six findings
--      documents from before tickets.
--
-- A document is not an item, for the reason a reader_posts row isn't (0035): it has no due date,
-- no folder and no subtasks. It becomes one only when the owner adds it.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. project_docs ──────────────────────────────────────────────────────────
-- Its own table rather than columns on code_items: some findings have no story to hang them on,
-- and every change to code_items is pushed to each open tab, which a summary's writes needn't be.
create table project_docs (
  id                  uuid primary key default gen_random_uuid(),
  project_id          uuid not null references projects (id) on delete cascade,
  item_id             uuid unique references code_items (item_id) on delete cascade,
  kind                text not null,
  path                text not null,
  title               text,
  state               text not null default 'merged',
  pr_url              text,
  pr_updated_at       timestamptz,
  body                text,
  sha                 text,
  needs_fetch         boolean not null default false,
  session_id          text,
  landed_at           timestamptz,
  read_at             timestamptz,
  seen_at             timestamptz,
  updated_since_seen  boolean not null default false,
  gist                text,
  action_items        jsonb not null default '[]',
  sent_action_items   text[] not null default '{}',
  summary_state       text not null,
  attempts            int not null default 0,
  last_error          text,
  summarizing_since   timestamptz,
  model_called_at     timestamptz,
  summarized_at       timestamptz,
  model               text,
  prompt_version      int,
  created_at          timestamptz not null default now(),

  constraint project_docs_kind_valid check (kind in ('spec', 'spike')),
  constraint project_docs_state_valid check (state in ('in_review', 'merged', 'closed')),
  constraint project_docs_summary_state_valid
    check (summary_state in ('none', 'pending', 'done', 'refused', 'failed')),
  constraint project_docs_attempts_not_negative check (attempts >= 0),
  constraint project_docs_named check (item_id is not null or title is not null)
);

-- Ticketless only: a batch refinement PR's tickets may share one path, each with its own row.
create unique index project_docs_ticketless_path
  on project_docs (project_id, path) where item_id is null;
-- The daily-cap read, as reader_posts_ceiling_idx is.
create index project_docs_ceiling_idx
  on project_docs (model_called_at) where model_called_at is not null;

comment on table project_docs is
  'The specs and spike findings the Reader lists. Whether one is unread also depends on its story''s
   state, so the browser works that out by joining item_id to the code store; nothing here copies
   the story''s title or state.';
comment on column project_docs.item_id is
  'The story the document was written for. Null for findings from before tickets, which carry their
   own title instead.';
comment on column project_docs.state is
  'in_review = its PR is open (a spec only); merged; closed = its PR closed unmerged and there is no
   earlier merged spec to fall back to. A closed row is never listed.';
comment on column project_docs.pr_updated_at is
  'The PR''s own updated_at at the last event applied. GitHub doesn''t promise delivery order, so an
   older event is ignored.';
comment on column project_docs.body is
  'The text, for a ticketless document or a spec in review. A merged ticketed document''s text is
   code_items.spec_markdown, so there is one copy; an unmerged draft must not replace that one.';
comment on column project_docs.sha is
  'The git blob sha of the text last stored. What decides whether a document changed.';
comment on column project_docs.needs_fetch is
  'The webhook could not get the text from GitHub, so the Reader tick should.';
comment on column project_docs.session_id is
  'The Claude Code session named in the PR''s description. The fallback for the row''s session link:
   a session recorded in code_sessions wins.';
comment on column project_docs.landed_at is
  'The row''s date: when the PR opened or last changed the document while in review, then when it
   merged. Null on a seeded row until the tick reads it from the file''s last commit.';
comment on column project_docs.seen_at is
  'When the owner last opened the document or marked it read. updated_since_seen is set when a new
   version lands after that.';
comment on column project_docs.gist is
  'A spike''s model-written gist, or a spec''s own #change sentence.';
comment on column project_docs.action_items is
  'Follow-up work the findings recommend, as [{ title, notes }]. Always empty on a spec.';
comment on column project_docs.sent_action_items is
  'The titles already sent to the Inbox. Kept when a new version is summarised.';
comment on column project_docs.summary_state is
  'none = a spec, which is never summarised. The other four are reader_posts'' own.';
comment on column project_docs.attempts is
  'Counted failures of the tick''s work on this document, whether the fetch or the summary. At three
   the tick leaves it alone until it changes or the owner retries.';
comment on column project_docs.summarizing_since is
  'The tick''s lease, as reader_posts.summarizing_since is.';

alter table project_docs enable row level security;
create policy "authenticated full access" on project_docs
  for all to authenticated using (true) with check (true);
grant select, insert, update, delete on project_docs to anon, authenticated, service_role;

-- ── 2. land_project_doc — the webhook's landing ──────────────────────────────

-- The text of a row changed, or arrived for the first time. The two differ: a first text fills in
-- a row whose fetch had failed, so a document the owner already marked read stays read. A changed
-- one comes back unread, and says so if they had looked at it. Sent marks are kept either way, and
-- so are the old gist and action items, until a new summary replaces them.
create function project_doc_new_text(p_id uuid, p_sha text, p_gist text)
returns project_docs
language sql security invoker as $$
  update project_docs d set
    sha                = p_sha,
    needs_fetch        = false,
    attempts           = 0,
    last_error         = null,
    gist               = case when d.kind = 'spec' then p_gist else d.gist end,
    summary_state      = case when d.kind = 'spike' then 'pending' else d.summary_state end,
    read_at            = case when d.sha is null then d.read_at end,
    updated_since_seen = case when d.sha is null then d.updated_since_seen
                              else d.seen_at is not null end
  where d.id = p_id
  returning d.*;
$$;

comment on function project_doc_new_text(uuid, text, text) is
  'The shared half of land_project_doc and store_project_doc_text: apply a blob sha the row doesn''t
   have yet. Callers hold the row''s lock.';

-- One pull_request event, applied to one ticket's document. Returns the row, or null when the ref
-- is unknown or the event is ignored:
--
--   ignored    an event older than the last one applied; `in_review` from the PR the row already
--              merged (a push delivered after its merge); `closed` from a PR the row doesn't track
--              (a superseded one)
--   no row yet insert one, or nothing for `closed`
--   in_review  p_body is stored here, and code_items is never touched
--   merged     p_landed_at is the merge; the body here is dropped once the story has the text
--   closed     the body is dropped. When the story has an earlier merged spec the row goes back to
--              that one, for the tick to fetch and date
--
-- A null p_sha means the fetch failed: the row still lands, keeps whatever text it has, and waits
-- for the tick.
create function land_project_doc(
  p_ref text, p_kind text, p_state text, p_path text,
  p_pr_url text, p_pr_updated_at timestamptz, p_landed_at timestamptz,
  p_sha text, p_body text, p_gist text, p_session_id text
) returns project_docs
language plpgsql security invoker as $$
declare
  v_story code_items;
  v_doc   project_docs;
begin
  select * into v_story from code_items where ref = p_ref;
  if not found then return null; end if;

  select * into v_doc from project_docs where item_id = v_story.item_id for update;
  if not found then
    if p_state = 'closed' then return null; end if;
    insert into project_docs (
      project_id, item_id, kind, path, state, pr_url, pr_updated_at, body, sha, needs_fetch,
      session_id, landed_at, gist, summary_state
    ) values (
      v_story.project_id, v_story.item_id, p_kind, p_path, p_state, p_pr_url, p_pr_updated_at,
      case when p_state = 'in_review' then p_body end, p_sha, p_sha is null,
      p_session_id, p_landed_at,
      case when p_kind = 'spec' then p_gist end,
      case when p_kind = 'spike' then 'pending' else 'none' end
    )
    on conflict (item_id) do nothing
    returning * into v_doc;
    if found then return v_doc; end if;
    -- Another delivery inserted it first: apply this one on top.
    select * into v_doc from project_docs where item_id = v_story.item_id for update;
  end if;

  if p_pr_updated_at < v_doc.pr_updated_at
     or (p_state = 'in_review' and v_doc.state = 'merged' and v_doc.pr_url = p_pr_url)
     or (p_state = 'closed' and v_doc.pr_url is distinct from p_pr_url) then
    return null;
  end if;

  if p_state = 'closed' then
    if v_story.spec_path is null then
      update project_docs d set
        state = 'closed', pr_updated_at = p_pr_updated_at, body = null, needs_fetch = false,
        session_id = coalesce(p_session_id, d.session_id)
      where d.id = v_doc.id returning * into v_doc;
    else
      -- pr_url is cleared because the row no longer follows this PR: reopening it must read as a
      -- new review, not as a late push from the PR that merged.
      update project_docs d set
        state = 'merged', path = v_story.spec_path, pr_url = null,
        pr_updated_at = p_pr_updated_at, body = null, needs_fetch = true, attempts = 0,
        landed_at = null
      where d.id = v_doc.id returning * into v_doc;
    end if;
    return v_doc;
  end if;

  update project_docs d set
    state         = p_state,
    path          = p_path,
    pr_url        = p_pr_url,
    pr_updated_at = p_pr_updated_at,
    session_id    = coalesce(p_session_id, d.session_id),
    landed_at     = case when p_state = 'merged' then p_landed_at else d.landed_at end,
    body          = case when p_sha is null then d.body
                         when p_state = 'in_review' then p_body end,
    needs_fetch   = p_sha is null,
    attempts      = case when p_sha is null then 0 else d.attempts end,
    -- A ticket that was a spike and is now being specced, or the reverse, starts its summary over.
    kind          = p_kind,
    gist          = case when d.kind = p_kind then d.gist
                         when p_kind = 'spec' then p_gist end,
    action_items  = case when d.kind = p_kind then d.action_items else '[]' end,
    summary_state = case when d.kind = p_kind then d.summary_state
                         when p_kind = 'spike' then 'pending' else 'none' end
  where d.id = v_doc.id returning * into v_doc;

  if p_sha is not null and p_sha is distinct from v_doc.sha then
    -- The lease goes too: a summary of the old text still running can no longer land on this row
    -- (its write is filtered on its lease), so the next tick is free to start on the new one.
    update project_docs set landed_at = p_landed_at, summarizing_since = null where id = v_doc.id;
    v_doc := project_doc_new_text(v_doc.id, p_sha, p_gist);
  end if;
  return v_doc;
end;
$$;

comment on function land_project_doc(
  text, text, text, text, text, timestamptz, timestamptz, text, text, text, text) is
  'Apply one pull_request event to a ticket''s document. Returns the row, or null when the ref is
   unknown or the event is stale. Safe to call twice with the same event.';

-- ── 3. store_project_doc_text — the tick's fetch ─────────────────────────────
-- What the tick learned about a document it read: its text, its date, or both. A merged ticketed
-- document's text goes to its story, as the webhook's own snapshot does. `p_pr_updated_at` and
-- `p_state` are the values the tick read; a webhook that has landed something newer since wins, and
-- the call changes nothing and returns null.
--
-- A null p_sha leaves the text alone (the document only needed a date or its gist).
create function store_project_doc_text(
  p_id uuid, p_state text, p_pr_updated_at timestamptz,
  p_sha text, p_body text, p_gist text, p_landed_at timestamptz
) returns project_docs
language plpgsql security invoker as $$
declare
  v_doc project_docs;
begin
  select * into v_doc from project_docs
   where id = p_id and state = p_state
     and pr_updated_at is not distinct from p_pr_updated_at
   for update;
  if not found then return null; end if;

  update project_docs d set
    -- A push GitHub failed on left its time in pr_updated_at. If the text did change, that push is
    -- the document's date, as it would have been had the webhook read it.
    landed_at = case when d.state = 'in_review' and d.sha is not null and p_sha is distinct from d.sha
                          and p_sha is not null then d.pr_updated_at
                     else coalesce(d.landed_at, p_landed_at) end,
    gist      = case when d.kind = 'spec' then coalesce(p_gist, d.gist) else d.gist end
  where d.id = p_id returning * into v_doc;
  if p_sha is null then return v_doc; end if;

  if v_doc.item_id is not null and v_doc.state = 'merged' then
    update code_items set spec_markdown = p_body, spec_sha = p_sha where item_id = v_doc.item_id;
    update project_docs set body = null, needs_fetch = false where id = p_id returning * into v_doc;
  else
    update project_docs set body = p_body, needs_fetch = false where id = p_id
    returning * into v_doc;
  end if;

  if p_sha is distinct from v_doc.sha then
    v_doc := project_doc_new_text(p_id, p_sha, p_gist);
  end if;
  return v_doc;
end;
$$;

comment on function store_project_doc_text(
  uuid, text, timestamptz, text, text, text, timestamptz) is
  'Store the text, date and gist the Reader tick fetched for a document, unless a webhook has landed
   something newer since the tick read the row (then null, and nothing changes).';

-- ── 4. send_doc_action_items — once each ─────────────────────────────────────
-- Creates one Inbox item per ticked action item and records its title as sent, in one transaction
-- that holds the document's row. Two tabs, or a retry after a lost response, can't make one twice:
-- a title already sent, or not among the document's action items, is skipped.
--
-- The items are what POST /api/items would have made of them: code, with the project set, for the
-- classifier to give an epic. `created_at` steps back a millisecond each because the Inbox lists
-- newest first and the first one ticked belongs on top.
create function send_doc_action_items(p_doc_id uuid, p_titles text[])
returns jsonb
language plpgsql security invoker as $$
declare
  v_doc    project_docs;
  v_from   text;
  v_url    text;
  v_items  jsonb := '[]';
  v_item   items;
  v_action record;
begin
  select * into v_doc from project_docs where id = p_doc_id for update;
  if not found then return null; end if;

  select format('From the findings: “%s”',
                regexp_replace(coalesce(i.title, v_doc.title), '^\s*spike:\s*', '', 'i'))
         || coalesce(' — ' || c.ref, ''),
         format('https://github.com/%s/%s/blob/main/%s', p.repo_owner, p.repo_name,
                replace(v_doc.path, ' ', '%20'))
    into v_from, v_url
    from projects p
    left join code_items c on c.item_id = v_doc.item_id
    left join items i on i.id = v_doc.item_id
   where p.id = v_doc.project_id;

  for v_action in
    select a.title, min(a.notes) as notes, row_number() over (order by min(a.n)) as n
      from (select e.value ->> 'title' as title, e.value ->> 'notes' as notes, e.ordinality as n
              from jsonb_array_elements(v_doc.action_items) with ordinality e) a
     where a.title = any (p_titles) and a.title <> all (v_doc.sent_action_items)
     group by a.title
     order by n
  loop
    insert into items (title, notes, source_url, item_type, status, intended_project_id, created_at)
    values (v_action.title, concat_ws(E'\n\n', nullif(v_action.notes, ''), v_from), v_url,
            'code', 'active', v_doc.project_id,
            now() - (v_action.n - 1) * interval '1 millisecond')
    returning * into v_item;
    v_items := v_items || to_jsonb(v_item);
    v_doc.sent_action_items := v_doc.sent_action_items || v_action.title;
  end loop;

  update project_docs set sent_action_items = v_doc.sent_action_items
   where id = p_doc_id returning * into v_doc;
  return jsonb_build_object('doc', to_jsonb(v_doc) - 'body', 'items', v_items);
end;
$$;

comment on function send_doc_action_items(uuid, text[]) is
  'Turn the named action items of a document into Inbox items and record them as sent, atomically.
   Returns { doc, items }, the items being only the ones this call created, or null for an unknown
   document.';

grant execute on function project_doc_new_text(uuid, text, text)
  to anon, authenticated, service_role;
grant execute on function land_project_doc(
  text, text, text, text, text, timestamptz, timestamptz, text, text, text, text)
  to anon, authenticated, service_role;
grant execute on function store_project_doc_text(
  uuid, text, timestamptz, text, text, text, timestamptz) to anon, authenticated, service_role;
grant execute on function send_doc_action_items(uuid, text[]) to anon, authenticated, service_role;

-- ── 5. The backlog ───────────────────────────────────────────────────────────
-- Everything already written and not yet consumed, all unread. A spike is known by its title, as
-- storyKindOf decides it. No merge date is stored anywhere, so these start undated and the tick
-- dates each from its file's last commit. A spec already built has been read; it is not seeded.
insert into project_docs (project_id, item_id, kind, path, sha, needs_fetch, summary_state)
select c.project_id, c.item_id, d.kind, c.spec_path, c.spec_sha,
       c.spec_sha is null or c.spec_markdown is null,
       case d.kind when 'spike' then 'pending' else 'none' end
  from code_items c
  join items i on i.id = c.item_id
 cross join lateral (
   select case when lower(ltrim(i.title)) like 'spike:%' then 'spike' else 'spec' end as kind
 ) d
 where c.spec_path is not null
   and case d.kind
         when 'spike' then c.factory_state = 'done'
         else c.factory_state = 'ready_for_dev'
              or (c.factory_state = 'blocked' and c.blocked_from = 'ready_for_dev')
       end;

-- alfred's findings from before a spike had a ticket. Matches no project on any other instance.
insert into project_docs (project_id, kind, path, title, needs_fetch, summary_state)
select p.id, 'spike', f.path, f.title, true, 'pending'
  from projects p
 cross join (values
   ('docs/spikes/composable-shared-skills.html', 'Composable shared skills across repos'),
   ('docs/spikes/imessage-ingestion.md', 'Building a local iMessage triage firewall on macOS'),
   ('docs/spikes/llm-wiki-spike.html', 'LLM wiki: architecture and location'),
   ('docs/spikes/notifications-spike.md', 'Outbound notifications via Telegram'),
   ('docs/spikes/pwa-push-badge.html', 'Home Screen badge and push for Comms'),
   ('docs/spikes/scheduled-cloud-backups.md', 'Scheduled cloud backups of the Supabase database')
 ) as f (path, title)
 where p.repo_owner = 'ac3charland' and p.repo_name = 'alfred';

-- PostgREST caches the schema; the new table and functions are invisible until it reloads.
notify pgrst, 'reload schema';
