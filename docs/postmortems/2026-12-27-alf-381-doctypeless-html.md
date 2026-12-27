# Postmortem: HTML specs and spikes showed as their own source

**Status:** fixed 2026-12-27 · **Severity:** low: documents were unreadable in the app, nothing was
lost · **Format:** blameless

## Summary

A spec or findings document that opened on `<meta>`, as all three of Bookmark Express's do, showed as
a wall of source in the Reader, the story modal and the epic spec modal. The phone spec row named the
file instead of the document.

**Root cause:** the app chose HTML or markdown by looking for `<!doctype html>` or `<html>` at the
top. Both are optional in HTML. The file's name, which says which it is, was not consulted.

## Origin

`aaac976e`, in [PR #122](https://github.com/ac3charland/alfred/pull/122), which moved specs from
markdown to HTML. Its own test passed a `.html` path that the renderer ignored.
[PR #516](https://github.com/ac3charland/alfred/pull/516) reused the check for the Reader (merged 2026-12-27),
while the Worker's summariser was already choosing by extension.

One of alfred's own documents, `docs/specs/archive/ALF-179.html`, had the same shape since
2026-08-08.

## Why it got through

- **Steering:** nothing told the renderer's author that documents from other repos and sessions vary.
  Bookmark Express has no copy of alfred's skills or their templates, so its sessions write their own
  HTML.
- **Back-pressure:** nothing could fail. Every HTML fixture opened on a doctype, the renderer took no
  path for a type to check, and no test read the real documents.
- **Review:** PRs #122 and #516 had no PR comments. #516's demo used this repo's documents only.

## Prevention

- **Applied, a gate:** `SpecView` and `SpecDocument` require `path`, so a new caller has to supply one
  or write `null`.
- **Applied, a gate:** "the documents committed to this repo" in `frontend/lib/html-document.test.ts`
  renders every spec and spike here in the mode its name says. Against the old check it fails on
  `ALF-179.html`.
- **Applied:** `.claude/skills/jest/SKILL.md` says to copy such fixtures from real files.
- **Raised with the owner:** Bookmark Express never got the session skills that
  `docs/code-module/repo-setup/README.md` step 2 commits to a project repo.
- **Declined:** requiring a doctype. Omitting it is valid, and a lint here would not reach other
  repos.
