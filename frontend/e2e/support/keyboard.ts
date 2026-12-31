import type { Page } from '@playwright/test';

/** What stays visible of an 844px screen above the keyboard. */
export const VISIBLE_ABOVE_KEYBOARD_PX = 470;

/**
 * Stand in for the iOS on-screen keyboard, which no emulation raises: while a text field has focus
 * `visualViewport` reports a shorter height and nothing else changes, and it reports the full
 * height again only once the keyboard has slid away. Call it before navigating.
 */
export async function fakeIosKeyboard(page: Page): Promise<void> {
  await page.addInitScript((above) => {
    let isUp = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    Object.defineProperty(VisualViewport.prototype, 'height', {
      get: () => (isUp ? above : window.innerHeight),
    });
    const slide = (next: boolean) => {
      clearTimeout(timer);
      timer = globalThis.setTimeout(() => {
        isUp = next;
        window.visualViewport?.dispatchEvent(new Event('resize'));
      }, 300);
    };
    document.addEventListener('focusin', (event) => {
      if ((event.target as Element).matches('textarea, input:not([type="checkbox"])')) slide(true);
    });
    document.addEventListener('focusout', () => {
      slide(false);
    });
  }, VISIBLE_ABOVE_KEYBOARD_PX);
}
