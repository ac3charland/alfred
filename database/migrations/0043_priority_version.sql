-- Alfred — a version for each story's Backlog rank (ALF-250).
--
-- An open tab gets a rank twice, from its own write's response and from the realtime echo, in no
-- fixed order between the two. Nothing told them which was newer: `updated_at` is stamped by the
-- writer, and no ranking RPC stamps it (bumping it would also reorder the Done lane, which sorts
-- by it). So a late echo moved a story back, and the next swap acted on two stories that looked
-- tied.
--
-- A trigger, so every writer of `priority` is covered, including `respace_code_priorities`. A
-- sequence, not a timestamp: it is drawn after the row lock, so the write that lands last is
-- always the higher number.
create sequence code_priority_version_seq;

grant usage on sequence code_priority_version_seq to anon, authenticated, service_role;

alter table code_items add column priority_version bigint not null default 0;

comment on column code_items.priority_version is
  'Raised by trigger whenever priority changes (ALF-250). Clients keep the rank with the highest.';

create function bump_code_priority_version() returns trigger language plpgsql as $$
begin
  if new.priority is distinct from old.priority then
    new.priority_version := nextval('code_priority_version_seq');
  end if;
  return new;
end; $$;

create trigger code_items_bump_priority_version
  before update on code_items
  for each row execute function bump_code_priority_version();

notify pgrst, 'reload schema';
