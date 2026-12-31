-- ═══════════════════════════════════════════════════════════════════════════
-- 0065 — Repair the ticket ref and launch lane of sessions started by a pasted prompt (ALF-390).
--
-- Claude Code hands a pasted prompt to its hooks wrapped in `<pasted_content id="…">` tags. Read
-- as it stood, such a prompt opened with no ref and no launch lane, so the row recorded neither and
-- nothing linked the session from its ticket. The record route now reads through the wrapper; this
-- fills the rows written before it did, from the prompt each one stored.
--
-- Only rows whose prompt holds a paste tag, and only their blank `ref` and `launch_lane`: no value
-- is overwritten and the prompt stays as sent, so a second run changes nothing. The reading mirrors
-- `unwrapPasted`, `refOfPrompt` and `laneOfPrompt` in frontend/lib/code/launch-lane.ts.
-- ═══════════════════════════════════════════════════════════════════════════

with unwrapped as (
  select session_id,
         regexp_replace(
           regexp_replace(prompt, '</?pasted_content id="[^"]*">', '', 'g'),
           '^\s+', ''
         ) as body
    from code_sessions
   where prompt ~ '</?pasted_content id="[^"]*">'
),
opened as (
  -- The sentence that opens the second paragraph is what tells the launch prompts apart.
  select session_id, body,
         regexp_replace((regexp_split_to_array(body, '\r?\n\s*\r?\n'))[2], '^\s+', '') as opening
    from unwrapped
),
readings as (
  select session_id,
         substring(body from '^[A-Z]+-[0-9]+') as ref,
         case
           when opening ~ '^You are refining the ticket ' then 'refinement'
           when opening ~ '^You are running a SPIKE for the ticket ' then 'spike'
           when opening ~ '^You are fixing the BUG ' then 'bug'
           when opening ~ '^You are implementing the ticket \S+\. Implement the merged spec'
             then 'implementation'
           when opening ~ '^You are implementing the ticket \S+\. This is a SKIP-REFINEMENT session'
             then 'bypass'
           when opening ~ '^You are refining the EPIC ' then 'epic-refinement'
           when opening ~ '^You are implementing the EPIC ' then 'epic-implementation'
         end as launch_lane
    from opened
)
update code_sessions s
   set ref = coalesce(s.ref, r.ref),
       launch_lane = coalesce(s.launch_lane, r.launch_lane)
  from readings r
 where s.session_id = r.session_id
   and ((s.ref is null and r.ref is not null)
        or (s.launch_lane is null and r.launch_lane is not null));
