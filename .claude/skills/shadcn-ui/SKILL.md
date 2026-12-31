---
name: shadcn-ui
description: >
  Covers shadcn/ui components: adding a component via the CLI,
  customizing or theming an existing one, composing Radix primitives (Dialog, Dropdown,
  Popover, etc.), adding Lucide icons to buttons or headings, the cn() utility, CSS
  variables, Tailwind v4's @theme inline tokens, and deciding whether a component needs
  "use client" in the Next.js App Router. Use whenever you add, theme, compose, or debug
  a UI component. For raw Tailwind utility classes or theme-token edits (rather than
  component scaffolding) use the tailwindcss skill.
---

# shadcn/ui Skill

> Base source: first-party SKILL.md at `shadcn-ui/ui` repo (`skills/shadcn/SKILL.md`) plus
> CLI reference (`skills/shadcn/cli.md`), shadcn/ui changelog, Radix UI docs, and lucide.dev.
> Verified against live docs June 2026.

---

## Mental Model

shadcn/ui is **not a component library you install** — it is a CLI that **copies source files into
your repo**. Running `npx shadcn@latest add dialog` writes a file into the codebase. In alfred the
shadcn `ui` alias points at `components/atoms` (one home for all primitives — there is no
`components/ui/`; see `components.json`), so the CLI writes `components/atoms/dialog.tsx`. You own
that file completely: rename it, extend it, delete parts of it. There is no upstream package to
update with `npm update`; you update by re-running the CLI and merging diffs.

Each copied component is a thin composition of two layers:

1. **Radix UI primitive** — handles all behavior (focus traps, ARIA, keyboard, portal rendering).
   Radix is headless/unstyled; it only adds `data-state`, `data-side`, `aria-*` attributes to DOM
   elements for you to hook into.
2. **Tailwind classes + CSS variables** — all visual style. Colors are CSS variables (`--primary`,
   `--accent`, etc.) mapped via `@theme inline` in `globals.css`. Every visual decision in a
   component refers to a token, never a raw color value.

**For alfred specifically:** the dark palette defined in §5.4 of SPEC.md (`--bg`, `--surface`,
`--border`, `--text`, `--accent-teal`, etc.) lives in `globals.css` under `:root` (and `.dark` if
needed). Components inherit those tokens automatically — you theme an entire component by changing
one variable, not by hunting down Tailwind color classes across a file.

The `cn()` utility (from `lib/utils.ts`) merges Tailwind classes safely via `clsx` + `tailwind-merge`.
Always use `cn()` for conditional or override classes — raw string concatenation causes Tailwind
class conflicts that are silent and hard to debug.

> Source: shadcn/ui first-party SKILL.md (`shadcn-ui/ui` repo, March 2026);
> Vercel Academy — "What are Radix Primitives?" and "Anatomy of a Primitive".

---

## Decision Tree

**Do you need a new UI element that likely exists in shadcn?**
→ Run `npx shadcn@latest search -q "<description>"` first.
→ Found it → `npx shadcn@latest add <name>`. Done.
→ Not found → check third-party registries (`@magicui/`, `owner/repo/item`) or build from a Radix primitive directly (see Pattern Table row "style a bare Radix primitive").

**Do you need to customize an existing component?**
→ It lives in your repo — edit the file. No upstream to ask.
→ Before editing, run `npx shadcn@latest add <name> --diff` to see if there are upstream changes
  you should merge in first.

**Is this a presentational/layout component (no interactivity, no hooks)?**
→ Can be a React Server Component (RSC). No `"use client"` needed.
→ Any component using `useState`, `useEffect`, event handlers, `useRef`, or any Radix primitive
  (they all use context internally) **must have `"use client"` at the top of the file**.

**Are you adding an icon to a button?**
→ Use `<IconName data-icon="inline-start" />` or `data-icon="inline-end"` — the component's
  built-in spacing handles the gap. Do not add sizing classes to the icon element.

---

## Plain-English → Pattern Table

| When you need to... | Pattern to use | Key things to know |
|---|---|---|
| **Add a standard component** (button, card, input, badge) | `npx shadcn@latest add <name>` — then import from `@/components/atoms/<name>` (alfred's `ui` alias resolves there) | Check `npx shadcn@latest info` first for the resolved alias; never hard-code `@/` |
| **Build a modal / confirmation dialog** (e.g. the cascade-completion confirm) | `Dialog` component (wraps `@radix-ui/react-dialog` or `radix-ui` Dialog primitive) with `open` + `onOpenChange` for controlled state | File **must** have `"use client"`. Always include `<DialogTitle>` — use `className="sr-only"` if visually hidden. Manage `open` state in the parent that triggers the action. |
| **Controlled open/close from code** (async op closes the dialog) | Pass `open={isOpen}` + `onOpenChange={setIsOpen}` to `<Dialog>` root | In uncontrolled mode, Radix manages state internally. In controlled mode, **you** must call `setIsOpen(false)` — Radix will not close it for you. |
| **Dropdown menu or context menu** | `DropdownMenu` + `DropdownMenuTrigger` + `DropdownMenuContent` + `DropdownMenuItem` | `DropdownMenuTrigger` needs `asChild` when the trigger is a custom element (e.g. `<Button asChild>`). Requires `"use client"`. |
| **Floating tooltip or popover with content** | `Popover` / `Tooltip` — both are Radix portal-based | `Tooltip` wraps a single trigger; `Popover` can hold richer content. Never manually set `z-index` on either — Radix handles stacking via portals. |
| **Variant-aware button** (destructive, outline, ghost, custom) | `Button` component with `variant="..."` prop — powered by `cva()` inside the file | To add a new variant, edit `buttonVariants` in `button.tsx` — add an entry to the `variants.variant` object. Use `cn(buttonVariants({ variant }), className)` at the call site. |
| **Icon button with Lucide** | Import from `lucide-react`; add `data-icon="inline-start"` or `data-icon="inline-end"` attribute on the icon element | Do not add `size-4` or `w-4 h-4` to icons inside shadcn buttons — the component's built-in spacing already handles it. |
| **Apply the alfred dark theme** to a component | Define tokens in `globals.css` under `:root` (and optionally `.dark`), then expose with `@theme inline { --color-... }`. Use semantic class names (`bg-primary`, `text-muted-foreground`) in components — never raw hex | Tailwind v4: tokens go in `@theme inline` inside `globals.css`, not in `tailwind.config.ts`. v3: tokens go in `theme.extend.colors` in `tailwind.config.ts`. alfred uses Tailwind v4 (confirm with `npx shadcn@latest info`). |
| **Extend or restyle an existing component** | Edit the copied `.tsx` file directly. For conditional classes use `cn()` from `@/lib/utils` | Never override component colors via `className` on the consumer side — extend inside the component file itself so variants stay consistent. |
| **Style a bare Radix primitive** (no shadcn wrapper exists yet) | Import `{ ComponentName as ComponentNamePrimitive } from "radix-ui"` (unified package, Feb 2026+). Apply Tailwind classes to each sub-part. | Check the Radix docs for `data-state` and `data-side` attribute hooks — they are the styling handles for open/closed, active/inactive states. |
| **Build a select / combobox** | `Select` for simple lists; `Command` + `Popover` (the Combobox pattern) for searchable | `SelectItem` must be inside `SelectGroup`. `Command` is powered by `cmdk` — fetch its docs with `npx shadcn@latest docs command`. |
| **Form fields with validation** | `Form` (wraps React Hook Form) + `FieldGroup` + `Field` + `Input` | Validation state uses `data-invalid` on `Field` and `aria-invalid` on the control — not custom CSS classes. Always pair `FormLabel` + `FormControl` + `FormMessage`. |
| **Toast notifications** | `sonner` (not the old `Toast` component) | `sonner` is the current recommended toast library. Add `<Toaster />` once in the root layout; call `toast("message")` anywhere in client code. |
| **Check if a component is up to date vs upstream** | `npx shadcn@latest add <name> --diff` | Shows a file-by-file diff against the registry. Use `--diff globals.css` to see CSS-only changes. Never manually fetch component source from GitHub. |

---

## Callback / Lifecycle: Radix Controlled vs. Uncontrolled State

Radix primitives (Dialog, Popover, DropdownMenu, Select, etc.) support two modes. Agents frequently
mix them up, causing components that never open or never close.

**Uncontrolled (Radix manages state):**
```tsx
<Dialog>
  <DialogTrigger>Open</DialogTrigger>
  <DialogContent>...</DialogContent>
</Dialog>
```
Radix handles `open`/`close` internally. Use this for simple cases with no async or external
triggers.

**Controlled (you manage state):**
```tsx
const [open, setOpen] = useState(false)

<Dialog open={open} onOpenChange={setOpen}>
  {/* No DialogTrigger required */}
  <DialogContent>...</DialogContent>
</Dialog>
```
Use this when:
- You need to open the dialog from code (e.g. after an API call)
- You need to prevent closing (e.g. while a save is in progress)
- The dialog is triggered by something outside the component tree
- The cascade-completion modal in alfred — triggered by a button click in a task row

**Rules:**
- In controlled mode, calling `setOpen(false)` is the only way to close the dialog — Radix will not
  close it automatically when the overlay is clicked unless `onOpenChange` is wired.
- `onOpenChange` receives the next desired state as a boolean. To block closing: ignore the `false`
  call while async work is in flight.
- `DialogTrigger` is optional in controlled mode. Omitting it is fine.

> Source: Radix UI primitives docs — Dialog component; shadcn/ui Dialog docs (ui.shadcn.com).

---

## Common Pitfalls

- **Never** use `npx shadcn-ui@latest` — the package was renamed to `shadcn`. The correct command
  is `npx shadcn@latest add <component>`. The old `shadcn-ui` package is deprecated.

- **Never** import Radix sub-packages individually if the project was initialized with new-york
  style post-February 2026. Imports should be `import { Dialog as DialogPrimitive } from "radix-ui"`
  (unified), not `import * as DialogPrimitive from "@radix-ui/react-dialog"`. Mixing both causes
  duplicate instances and broken state.

- **A controlled dialog/popover whose content is derived from the "open" state empties before it
  fades out.** Radix keeps `Content` mounted through its exit animation, but if closing clears the
  state the children render from (`openDate → undefined`), the children vanish at once and only an
  empty frame fades. Keep a separate "shown" value that closing does not clear (key the child by it),
  and if the child saves on unmount, flush on close instead (a `closing` prop): the unmount now
  arrives after the fade, so a navigation during it drops the write.
  (`components/habits/history-grid.tsx` + `day-editor.tsx`.)

- **A `disabled` menu item's `title` tooltip is unreachable — put the hint in visible text.** Every
  `DropdownMenu` item variant carries `data-[disabled]:pointer-events-none`, so a disabled item or
  sub-trigger is not a hover target and the browser never renders its `title` — and touch never
  renders one anyway. A plain `<button disabled title>` (the `Chip` atom) *does* show it, so a hint
  that works on a chip silently doesn't in the menu. Keep `title` for assistive tech and the test
  assertion, and render the same words as a muted span inside the label.

- **One popover over many targets: anchor it with `Popover.Anchor`'s `virtualRef`, not by moving
  an `asChild` anchor onto the open element.** Wrapping only the open item in `<PopoverAnchor asChild>`
  changes that item's element type when it opens or closes, so React unmounts and recreates its DOM
  node — any ref you captured to restore focus afterwards then points at a detached element and
  `.focus()` does nothing. A `virtualRef` (a stable object whose `getBoundingClientRect()` delegates
  to the open element) positions the popover while every target's markup stays untouched. A virtual
  anchor is not a trigger, so Radix restores focus to nothing: `preventDefault()` in
  `onCloseAutoFocus` and focus the element yourself.

- **Focusing something from a menu item's `onSelect` loses to the menu's focus trap.** The trap
  stays up through the menu's exit animation, so focus moved during `onSelect` — or a timer after
  it — is pulled straight back into the menu, and the dialog beneath reclaims it once that unmounts.
  Open the focus-taking thing from the menu's `onCloseAutoFocus` instead (it fires once the menu has
  closed): `preventDefault()` there, so the menu doesn't hand focus to its trigger, and do the work.
  jsdom can't show this — its menu unmounts at once — so only a Playwright `toBeFocused` pins it.

- **Always** add `"use client"` to any file that uses a Radix-based shadcn component, `useState`,
  `useEffect`, event handlers, or browser APIs. In alfred's Next.js App Router context (`isRSC: true`),
  this is most UI component files. Forgetting it produces a hydration mismatch or a runtime error.

- **Never** override `z-index` manually on overlay components (Dialog, Popover, Tooltip, Sheet,
  Drawer). Radix renders them into a portal and manages stacking context. Adding `z-index` breaks
  the stacking order.

- **An anchored combobox (a field with a results dropdown, like the top-bar search) is a bare
  `Popover`, not `Command`/`cmdk`.** alfred owns its primitives and doesn't add cmdk. Wrap the real
  `<input>` in `Popover.Anchor asChild`, drive `Popover.Root` `open` yourself, and set `modal={false}`
  so the page stays interactive. Three handlers keep focus on the input (the ARIA combobox pattern):
  `Popover.Content` `onOpenAutoFocus`/`onCloseAutoFocus` both `preventDefault()` (the listbox never
  takes focus), and `onInteractOutside` `preventDefault()`s when the event target is inside the input
  (an anchor pointer-down isn't "outside") and closes otherwise. Keyboard nav (↑↓/Enter/Esc) lives on
  the input's `onKeyDown` with `aria-activedescendant` pointing at the active `role="option"` — DOM
  focus stays on the field throughout.

- **A hand-rolled outside-press / Escape dismiss for an inline surface must skip Radix portals.**
  Radix renders Popover / Dropdown / Dialog content into a portal on `document.body` — **outside**
  your surface's DOM subtree — so a naive `ref.contains(target)` treats a click on a chip picker or
  menu item as "outside" and closes the surface mid-edit. Exclude the portaled layers: ignore a
  `pointerdown` whose target `.closest('[data-radix-popper-content-wrapper],[role="dialog"]')`
  matches, and defer Escape while `document.querySelector(...)` finds one open (the first Escape
  closes the innermost popover, not your surface). Reuse `lib/hooks/use-dismiss.ts`, which encodes
  this; scope its ref to the whole owning element (e.g. the task row) so the row's own ⋯ trigger
  isn't counted as outside.

- **A menu item that opens a dialog needs `onCloseAutoFocus={(e) => e.preventDefault()}` on the
  `DropdownMenuContent`.** Radix returns focus to the menu's trigger when the menu closes, and it
  does so *asynchronously*, after the exit animation — so the jump lands ~200ms into the life of
  the dialog the item just opened. Focus leaves the dialog, and any `Popover` inside it that
  doesn't autofocus its own content closes on the resulting focus-out. It looks like a flaky
  popover, not a focus bug: the popover opens, is briefly visible, then vanishes; in Playwright the
  click fails with "element is not stable" / "detached from the DOM". Only popovers whose content
  grabs focus on mount (a text field with an autofocus effect) are immune, which is why one popover
  in the same dialog can work while its neighbour doesn't. Guard the suppression behind a "was
  something picked?" ref so dismissing the menu with Escape still restores focus normally
  (`components/habits/habit-menu.tsx`). A dialog with no popover inside needs none of this: its
  focus trap takes focus back. On **close**, a controlled dialog with no `Dialog.Trigger` returns
  focus nowhere: `preventDefault()` in its `onCloseAutoFocus` and focus the opener
  (`components/tasks/delete-item-dialog.tsx`).

- **A menu item that opens a sibling `Popover` must open it *from* `onCloseAutoFocus`, not from
  `onSelect`.** Same focus return as above, one step worse: the popover is a sibling of the menu,
  so the trigger it hands focus back to is genuinely outside the popover and Radix dismisses it the
  frame it appears. Setting the open state in `onSelect` — even deferred a frame with
  `requestAnimationFrame` — still loses the race. Set a `pending` ref in `onSelect` instead, and in
  the content's `onCloseAutoFocus` `preventDefault()` (suppressing the focus return is the
  load-bearing half) and open the popover there; `PopoverAnchor asChild` around the same trigger
  keeps it anchored (`components/tasks/task-row/task-row-menu.tsx`). **jsdom does not reproduce
  this** — the rAF version passes in RTL and flickers shut in a real browser — so prove the handoff
  with a Playwright screenshot, not an RTL assertion.

- **An open Dropdown/Dialog is modal: it `aria-hidden`s the rest of the page.** Every role-based
  query behind it comes back empty — in RTL *and* Playwright — so a test that toggles a menu item
  and then asserts on the page still sees the old state, or worse passes a `queryBy…not.toBeInTheDocument`
  for the wrong reason. Dismiss the menu first (`[Escape]`, twice when a submenu is open; assert the
  `menu` role is gone), then assert. Non-role queries (`getByText`) are unaffected, which is what
  makes the failure look arbitrary.

- **Driving a `DropdownMenuSub` in a test is keyboard-only.** A click opens the submenu but its
  items don't respond to `user.click` (the portal's `pointer-events: none`). From the open parent
  menu, `[ArrowDown]` lands on the submenu trigger and `[ArrowRight]` opens it **onto its first
  option** — no extra `[ArrowDown]` — then `[Enter]` selects. In Playwright, assert
  `toBeFocused()` on the expected item between arrow presses: a burst of `keyboard.press('ArrowDown')`
  outruns Radix's roving focus in a real browser, so the selection silently lands short.

- **Never** use `space-x-*` or `space-y-*` Tailwind utilities. Use `flex gap-*` instead. The
  `space-*` utilities use a lobotomized-owl selector (`* + *`) that breaks with conditional rendering
  and React fragment children.

- **Always** use `cn()` from `@/lib/utils` for merging Tailwind classes. Raw string concatenation
  (`"base " + conditionalClass`) causes last-writer-wins conflicts; `tailwind-merge` inside `cn()`
  resolves them correctly.

- **Never** hard-code raw color values or `dark:` overrides in className. Use the alfred CSS
  variable tokens (`bg-surface`, `text-muted`, `border-border`, etc.) so the dark theme applies
  uniformly.

- **A `className` colour override only wins for the modifiers it names** — `tailwind-merge` keys by
  *modifier + class group*, so `<Button variant="ghost" className="text-accent-teal">` leaves ghost's
  `hover:text-secondary-foreground` in place and the text flips off-teal on hover. Add a cva variant
  carrying the full set (base **and** hover) instead of patching one state at the call site.

- **Always** include `<DialogTitle>` (or `<SheetTitle>`, `<DrawerTitle>`) in every overlay
  component. If it should not be visible, use `className="sr-only"`. Omitting it fails the Radix
  accessibility check and breaks screen readers.

- **In a reusable `<label>` atom, pull `htmlFor` out of the props and apply it explicitly** —
  `({ htmlFor, ...properties }) => <label htmlFor={htmlFor} {...properties} />`. If `htmlFor`
  only reaches the element through the `{...properties}` spread, `jsx-a11y/label-has-associated-control`
  can't see it statically and errors with "A form label must be associated with a control", even
  though every caller passes `htmlFor`. Destructuring it so the attribute is literally present on
  the JSX satisfies the rule (and is the correct contract for a field label).

- **Never** fetch component source files from GitHub raw URLs. Always use
  `npx shadcn@latest add <name> --dry-run` or `--view` to inspect what will change. The CLI
  resolves the correct registry, file paths, and CSS diffs automatically.

- When writing custom CVA variants for components, put the `cva()` definition **inside the
  component file**, not in a shared variants file, unless multiple components genuinely share the
  same variant set.

---

## Version Gotchas

### CLI package name (agents trained pre-2023 get this wrong)
The npm package was `shadcn-ui`. It was renamed to `shadcn`. The current correct CLI invocation is:
```
npx shadcn@latest add button
```
Not `npx shadcn-ui@latest add button`. The old package still exists on npm but is unmaintained.

### CLI v4 (March 2026) — new commands agents may not know
- `npx shadcn@latest docs <component>` — fetches documentation URLs + example source for a
  component directly from the registry. Prefer this over googling.
- `npx shadcn@latest search -q "<query>"` — fuzzy search across all configured registries.
- `npx shadcn@latest info` — dumps project context (framework, Tailwind version, aliases, RSC flag,
  icon library). Run this first in any new session before adding components.
- `npx shadcn@latest apply <preset-code>` — applies a design preset. Do not decode preset codes
  manually; pass them opaquely to the CLI.
- `--dry-run` / `--diff` / `--view` flags on `add` — preview changes without writing files. Use
  `--diff globals.css` to see only CSS changes.

### Radix unified package (February 2026)
Components added with new-york style now import from the unified `radix-ui` package:
```ts
// New (post-Feb 2026, new-york style)
import { Dialog as DialogPrimitive } from "radix-ui"

// Old (pre-Feb 2026, or default style)
import * as DialogPrimitive from "@radix-ui/react-dialog"
```
If you run `npx shadcn@latest migrate radix`, the CLI rewrites all imports automatically. Do not
mix the two import styles in the same project — it creates duplicate component instances.

> Source: shadcn/ui changelog — "February 2026 - Unified Radix UI Package"
> (ui.shadcn.com/docs/changelog/2026-02-radix-ui).

### Tailwind v4: `@theme inline` replaces `tailwind.config.ts` colors
In Tailwind v4 projects (what alfred targets), CSS variable tokens are declared in `globals.css`:
```css
:root {
  --bg: #0A0E17;
  --accent-teal: #4FD1E0;
}

@theme inline {
  --color-bg: var(--bg);
  --color-accent-teal: var(--accent-teal);
}
```
Do **not** add color tokens to `tailwind.config.ts` in a v4 project. The `@theme inline` block is
the Tailwind v4 way to expose CSS variables as utility classes (`bg-bg`, `text-accent-teal`, etc.).

### `tailwindcss-animate` deprecated (March 2025)
New shadcn projects use `tw-animate-css` instead of `tailwindcss-animate`. If you see
`@plugin "tailwindcss-animate"` in a project's CSS, that project predates March 2025. New
components from the registry use `tw-animate-css` animations — install it with your package manager
and add `@import "tw-animate-css"` to `globals.css`.

### `base` field: Radix vs. Base UI (January 2026+)
`components.json` now has a `base` field: `"radix"` or `"base"`. alfred uses Radix (`"base": "radix"`).
Base UI components use a `render` prop instead of `asChild` for custom triggers — if you see
`render={<MyElement />}` patterns in docs, those are Base UI, not Radix. Confirm with
`npx shadcn@latest info` → `base` field.

---

## What Was Deliberately Left Out

- **Base UI component patterns** — alfred's `components.json` uses `base: "radix"`. Base UI's
  `render` prop composition pattern is a different API; including it would cause agents to mix up
  the two.

- **`shadcn diff` command** — deprecated in CLI v4. The replacement is `npx shadcn@latest add <name> --diff`.
  Documenting the old command would cause agents to use a no-op.

- **Preset system internals** — named presets (`nova`, `vega`, `maia`, etc.) and preset codes are
  opaque to agents. The rule is: pass them to the CLI unchanged, never decode or reconstruct them.
  Deep documentation would create false confidence in manual preset manipulation.

- **Custom registry authoring** (`npx shadcn@latest build`) — alfred is a consumer, not a registry
  publisher. Out of scope.

- **Storybook / component snapshot testing integration** — relevant to the alfred testing stack
  (see SPEC.md §9) but belongs in the Storybook skill, not here.

- **React Hook Form full API** — covered in the RHF docs and alfred's testing skill. This skill
  only covers the shadcn `Form` wrapper layer.

- **Lower-level `@radix-ui/react-*` individual package docs** — superseded by the unified `radix-ui`
  package in new-york style. Agents should use `npx shadcn@latest docs <component>` to get
  current API docs, not look up individual Radix packages directly.
