# Today picks up the new day's tasks in a tab left open overnight

The Today view worked out "today" inside a list that was only recalculated when a task changed, so
a tab left open past midnight kept showing yesterday's list. The day now comes from the app's
ticking clock. There is no spec: the rows below come from the ALF-369 bug report, plus the other
places the same cause reaches and one behavior the fix changed along the way.

## Coverage

| Criterion | Shown by |
| --- | --- |
| "I leave the tab open overnight and in the morning Today still shows yesterday's list" | [Across midnight](#across-midnight) |
| Same cause: a task row's ⋯ menu keeps yesterday's dates behind its Due presets (Today, Tomorrow, Next week) after midnight | [Due presets after midnight](#due-presets-after-midnight) |
| Added · a due date that carries a later time today is listed in Today | [Due date with a time of day](#due-date-with-a-time-of-day) |

## Shot list

### Across midnight

Throwaway Playwright spec on the E2E harness: `page.clock.install` at 23:59:30 local, seed one task due that day and one due the next, open `/today`, then advance the clock past midnight without touching a task. A still before and after midnight, taken once without the fix (`tasks-store.tsx` and `due-today.ts` from `7dc3558^`) and once with it. Serves row 1.

### Due presets after midnight

Same harness and clock: load a list with one task before midnight, advance past it without editing, open the row's ⋯ menu, pick Due then Today, and shoot the menu and the resulting due chip. Serves row 2.

### Due date with a time of day

Same harness with the clock set to the morning: seed a task whose `due_date` is a full timestamp at 15:00 local that day, and shoot `/today` before the fix (absent) and after (listed). Serves row 3.
