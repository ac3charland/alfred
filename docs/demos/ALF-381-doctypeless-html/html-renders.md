---
branch: claude/tender-hypatia-xk8zjc
---

# HTML specs and spikes render as documents, doctype or not

*2026-12-27T19:20:44.590Z*

A spec or findings document that opens without `<!doctype>` or `<html>` showed as its own source. It
now renders, because an `.html` file name counts. The rows come from the ALF-381 bug report and the
other places the same check reached. The documents shot are Bookmark Express's own, `BMX-3` and
`BMX-14` from `ac3charland/browser-extensions`; both open straight at `<meta charset="utf-8">`.

## Coverage

| Criterion | Shown by |
| --- | --- |
| Reported · a Bookmark Express spike renders in the Reader | [Reader: spike](#reader-spike) |
| Reported · a Bookmark Express spec renders in the Reader | [Reader: spec](#reader-spec) |
| Same cause · the Code module's story modal | [Story modal](#story-modal) |
| Same cause · the phone story sheet titles the spec from its `<title>` | [Phone spec row](#phone-spec-row) |
| Same cause · the epic spec modal | [Epic spec modal](#epic-spec-modal) |
| Same cause · the full-screen reader the phone row opens | [Phone full-screen reader](#phone-full-screen-reader) |

## Reader: spike

Specs & spikes, `BMX-3` opened with Read. Before:

![](html-renders-image-1.png)

After:

![](html-renders-image-2.png)

## Reader: spec

`BMX-14` in the same viewer. Before:

![](html-renders-image-3.png)

After:

![](html-renders-image-4.png)

## Story modal

`BMX-14` on its story, desktop. Before:

![](html-renders-image-5.png)

After:

![](html-renders-image-6.png)

## Phone spec row

The same story on a phone. Before, the row could only name the file:

![](html-renders-image-7.png)

After:

![](html-renders-image-8.png)

## Epic spec modal

The same document seeded as an epic's spec. Before:

![](html-renders-image-9.png)

After:

![](html-renders-image-10.png)

## Phone full-screen reader

Tapping the phone spec row. Before:

![](html-renders-image-11.png)

After:

![](html-renders-image-12.png)
