-- alfred — `article` as a sixth item type (ALF-346).
--
-- An article item is a link to a piece of writing the owner wants to read: Dispatch saves the link
-- into the Instapaper folder "To Reader", and the Reader's tick takes it from there like any other
-- article (0061 holds the rest of that).
--
-- Alone in its own file on purpose, like `research` (0046): Postgres refuses to USE an enum value
-- inside the transaction that added it, and each migration file is applied in one transaction. So
-- everything that names 'article' lives in the next migration.
alter type item_type add value if not exists 'article';

-- PostgREST caches the schema; the new enum value is invisible to it until it reloads.
notify pgrst, 'reload schema';
