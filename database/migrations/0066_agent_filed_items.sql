-- Alfred — record which items a Claude session filed, and which session (ALF-384).
--
-- The MCP endpoint lets any Claude session put a code ticket in the Inbox. These two columns are
-- how the owner, and the prompt a story later launches, can tell that ticket from one the owner
-- wrote. They sit on `items`, not `code_items`, so they are there from the moment of filing and
-- survive dispatch: `enter_code_module` keeps the row and adds a sidecar.

alter table items
  add column created_by_agent  boolean not null default false,
  add column source_session_id text,
  add constraint items_session_needs_agent
    check (source_session_id is null or created_by_agent);

comment on column items.created_by_agent is
  'True when a Claude session filed this item through the MCP endpoint, the only writer. False '
  'does not prove a person wrote it: the ingest key files items unflagged. ALF-384.';
comment on column items.source_session_id is
  'The session_… id the filing session reported for itself, so it can be missing or wrong. '
  'Set only beside created_by_agent. ALF-384.';

-- A retry from one session files nothing new, even once the first copy was dispatched or closed.
create unique index items_agent_dedupe
  on items (source_session_id, lower(title))
  where source_session_id is not null;

-- `select i.*` froze task_items' column list when it was last created, so the new columns stay
-- invisible to the Inbox until it is recreated. `create or replace` keeps its grants.
create or replace view task_items with (security_invoker = true) as
  select i.* from items i
  where not exists (select 1 from code_items c where c.item_id = i.id);

-- The board read gains both columns: 0025's definition, with the two appended LAST, which is the
-- only place `create or replace` accepts a new column.
create or replace view v_code_stories with (security_invoker = true) as
  select
    c.item_id, c.project_id, c.epic_id, c.ref_number, c.ref, c.factory_state, c.lane,
    c.spec_path, c.spec_sha, c.spec_markdown, c.refinement_pr_url, c.implementation_pr_url,
    c.blocked_reason, c.created_at as code_created_at, c.updated_at as code_updated_at,
    i.title, i.notes, i.source_url, i.created_at as item_created_at,
    p.key as project_key, p.name as project_name, p.repo_owner, p.repo_name,
    e.name as epic_name, e.ref as epic_ref, e.archived_at as epic_archived_at,
    c.priority,
    e.spec_path as epic_spec_path,
    c.blocked_from,
    c.requires_refinement,
    i.created_by_agent,
    i.source_session_id
  from code_items c
  join items i on i.id = c.item_id
  join projects p on p.id = c.project_id
  join epics e on e.id = c.epic_id;

-- Grants survive `create or replace`; restated because losing them blanks the board.
grant select on v_code_stories to anon, authenticated, service_role;

notify pgrst, 'reload schema';
