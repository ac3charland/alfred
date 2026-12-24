-- alfred — `in_agent_review` as a factory state (ALF-300).
--
-- An implementation PR that opens as a draft is still being reviewed (and changed) by its own
-- agent, so its story waits here instead of in `ready_for_review`. The Worker moves it on when
-- the PR leaves draft.
--
-- `before 'ready_for_review'` keeps the enum's sort order equal to the board's lane order. Alone
-- in its file because Postgres refuses to use an enum value in the transaction that added it.
alter type code_factory_state add value 'in_agent_review' before 'ready_for_review';
