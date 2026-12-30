/**
 * Layout measurements only a real engine can make, for the phone invariants: sideways pan,
 * effective touch hit areas and content leaving the viewport. Each returns a description of
 * every offender, so a failed `toEqual([])` names what broke.
 */
import type { Page } from '@playwright/test';

/** The smallest hit area a thumb reliably lands on. */
export const MIN_HIT_PX = 44;

/**
 * A justified exception to the hit-area rule. Matched by the element's tag or role plus its
 * accessible name, or by a data attribute — never by a styling selector.
 */
export interface HitAllowance {
  /** Why this control may stay under 44px. */
  why: string;
  /** Tag name or explicit role. */
  role?: string;
  /** Regular-expression source matched against the accessible name. */
  name?: string;
  /** An attribute selector such as `[data-date]`, matched on the element or an ancestor. */
  data?: string;
}

/** How far `<main>` and the document can be panned sideways, as readable offenders. */
export async function sidewaysPan(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const boxes: [string, Element][] = [
      ['document', document.scrollingElement ?? document.documentElement],
      ...[...document.querySelectorAll('main')].map((main): [string, Element] => ['main', main]),
    ];
    return boxes
      .filter(([, box]) => box.scrollWidth > box.clientWidth)
      .map(([label, box]) => `${label} pans ${String(box.scrollWidth - box.clientWidth)}px`);
  });
}

/** Visible elements whose right edge leaves the viewport and no ancestor box contains. */
export async function pastRightEdge(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const contained = (element: Element) => {
      // <main> is the page's own scroll box, so what spills out of it is page overflow.
      for (
        let parent = element.parentElement;
        parent && parent !== document.body && parent.tagName !== 'MAIN';
        parent = parent.parentElement
      ) {
        if (
          getComputedStyle(parent).overflowX !== 'visible' &&
          parent.getBoundingClientRect().right <= width + 0.5
        )
          return true;
      }
      return false;
    };
    return [...document.querySelectorAll('body *')]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return (
          rect.width > 1 &&
          rect.height > 1 &&
          rect.right > width + 0.5 &&
          element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
          element.closest('[inert]') === null &&
          !contained(element)
        );
      })
      .slice(0, 10)
      .map((element) => {
        const text = element.textContent.replaceAll(/\s+/g, ' ').trim().slice(0, 40);
        const right = Math.round(element.getBoundingClientRect().right);
        return `${element.tagName.toLowerCase()} "${text}" ends at ${String(right)}px`;
      });
  });
}

/**
 * Visible controls whose effective hit area is under 44px in either axis. The area is the
 * element's box, grown by its absolute pseudo-elements and by its `<label>`.
 * While a dialog or menu is open only the controls inside the topmost one are reachable.
 */
export async function smallHitTargets(page: Page, allowed: HitAllowance[] = []): Promise<string[]> {
  return page.evaluate(
    ({ allowed, min }) => {
      const selector = [
        'a[href]',
        'button',
        'input:not([type=hidden])',
        'select',
        'textarea',
        'summary',
        ...[
          'button',
          'link',
          'checkbox',
          'radio',
          'switch',
          'tab',
          'option',
          'combobox',
          'menuitem',
          'menuitemcheckbox',
          'menuitemradio',
        ].map((role) => `[role=${role}]`),
      ].join(',');
      const overlays = [...document.querySelectorAll('[role=dialog],[role=menu]')].filter((e) =>
        e.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
      );
      const top = overlays.at(-1);
      return [...document.querySelectorAll(selector)].flatMap((element) => {
        const rect = element.getBoundingClientRect();
        const own = getComputedStyle(element);
        const reachable =
          rect.width > 1 &&
          rect.height > 1 &&
          element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
          element.closest('[inert]') === null &&
          own.pointerEvents !== 'none' &&
          (top === undefined || top.contains(element));
        if (!reachable) return [];

        let { width, height } = rect;
        // `::before` is the `tap-target` utility; `::after` is how a link stretches over its card.
        // Overflow clips either one only when the element is also its containing block.
        const clips = own.overflow !== 'visible' && own.position !== 'static';
        for (const pseudo of ['::before', '::after']) {
          const style = getComputedStyle(element, pseudo);
          if (clips || style.content === 'none' || style.position !== 'absolute') continue;
          width = Math.max(width, Number.parseFloat(style.width) || 0);
          height = Math.max(height, Number.parseFloat(style.height) || 0);
        }
        const labels = [...((element as HTMLInputElement).labels ?? [])];
        for (const label of labels) {
          const box = label.getBoundingClientRect();
          width = Math.max(width, box.width);
          height = Math.max(height, box.height);
        }
        // Half a pixel of tolerance for subpixel layout.
        if (width >= min - 0.5 && height >= min - 0.5) return [];

        const role = element.getAttribute('role') ?? element.tagName.toLowerCase();
        const labelledBy = element.getAttribute('aria-labelledby')?.split(' ', 1)[0] ?? '';
        const name = (
          [
            element.getAttribute('aria-label'),
            labelledBy && document.querySelector(`#${CSS.escape(labelledBy)}`)?.textContent,
            labels[0]?.textContent,
            element.textContent,
            element.getAttribute('placeholder'),
          ].find(Boolean) ?? ''
        )
          .replaceAll(/\s+/g, ' ')
          .trim();
        const excused = allowed.some((rule) =>
          rule.data === undefined
            ? (rule.role === undefined || rule.role === role) &&
              (rule.name === undefined || new RegExp(rule.name).test(name))
            : element.closest(rule.data) !== null,
        );
        if (excused) return [];
        const size = `${String(Math.round(width))}x${String(Math.round(height))}`;
        return [`${role} "${name.slice(0, 60)}" ${size}`];
      });
    },
    { allowed, min: MIN_HIT_PX },
  );
}
