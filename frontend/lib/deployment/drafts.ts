type Field = HTMLInputElement | HTMLTextAreaElement;

/** The input types a person writes prose or values into; a date, a checkbox or a search is not one. */
const DRAFT_INPUT_TYPES = new Set(['text', 'email', 'url', 'tel', 'number']);

/**
 * Whether text in this element is work that could be lost. A search field is not — and the
 * `combobox` role rules out only an `<input>`, because the capture box is a `<textarea>` that
 * carries the same role and is the field that matters most.
 */
function holdsDrafts(target: EventTarget | null): target is Field {
  if (target instanceof HTMLTextAreaElement) return true;
  return (
    target instanceof HTMLInputElement &&
    DRAFT_INPUT_TYPES.has(target.type) &&
    target.getAttribute('role') !== 'combobox'
  );
}

/**
 * Knows whether a reload right now would destroy something the owner typed.
 *
 * It watches the document instead of asking each form, so a field added later is covered without
 * registering. An edited field holds a draft while it is on the page with text other than what it
 * held before the edit: submitting clears or closes it, cancelling closes it.
 *
 * Two shapes break that rule and state the answer themselves with `data-unsaved`: a field that
 * stays open on its saved text (there it wins over the comparison), and a form that takes a closed
 * field's text into its own unsaved state (on any element of the form).
 */
export class DraftTracker {
  /** Each edited field, with what it held before the edit. */
  private readonly edited = new Map<Field, string>();

  /** When the owner last pressed or typed anything, on this tab's clock. */
  lastActivityAt = 0;

  /** Start watching; returns the stop. */
  start(): () => void {
    // Captured at the window, so a component stopping propagation can't hide an edit — and so
    // `onInput` runs before React has re-rendered the field.
    globalThis.addEventListener('input', this.onInput, true);
    globalThis.addEventListener('pointerdown', this.onActivity, true);
    globalThis.addEventListener('keydown', this.onActivity, true);
    return () => {
      globalThis.removeEventListener('input', this.onInput, true);
      globalThis.removeEventListener('pointerdown', this.onActivity, true);
      globalThis.removeEventListener('keydown', this.onActivity, true);
    };
  }

  hasDraft(): boolean {
    if (document.querySelector('[data-unsaved="true"]') !== null) return true;
    for (const field of this.edited.keys()) {
      if (!field.isConnected) this.edited.delete(field);
    }
    return [...this.edited.keys()].some((field) => this.isDraft(field));
  }

  private isDraft(field: Field): boolean {
    if (field.dataset['unsaved'] !== undefined) return field.dataset['unsaved'] === 'true';
    const before = this.edited.get(field);
    return before !== undefined && field.value.trim() !== before.trim();
  }

  private readonly onActivity = () => {
    this.lastActivityAt = Date.now();
  };

  private readonly onInput = (event: Event) => {
    this.onActivity();
    const field = event.target;
    // Mid-draft, the baseline is still the one from before the first keystroke.
    if (!holdsDrafts(field) || this.edited.has(field)) return;
    // React keeps `defaultValue` at the last value it rendered, which is the one from before this
    // keystroke.
    this.edited.set(field, field.defaultValue);
  };
}
