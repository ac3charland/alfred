import { TOUCH_QUERY } from '@/lib/hooks/use-media-query';

/** Make `matchMedia` answer TOUCH_QUERY as a phone would; returns the restore. */
export function installTouch(): () => void {
  const original = globalThis.matchMedia;
  globalThis.matchMedia = (query: string) =>
    ({
      media: query,
      matches: query === TOUCH_QUERY,
      onchange: null,
      dispatchEvent: () => true,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    }) as unknown as MediaQueryList;
  return () => {
    globalThis.matchMedia = original;
  };
}

/**
 * A `matchMedia` that starts as a mouse and can turn into a phone, as a real one seems to when
 * hydration replaces the server's answer with the device's.
 */
export function installSwitchableTouch(): { becomeTouch: () => void; restore: () => void } {
  const original = globalThis.matchMedia;
  const listeners = new Set<() => void>();
  let touch = false;
  globalThis.matchMedia = (query: string) =>
    ({
      media: query,
      get matches() {
        return touch && query === TOUCH_QUERY;
      },
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    }) as unknown as MediaQueryList;
  return {
    becomeTouch: () => {
      touch = true;
      for (const listener of listeners) listener();
    },
    restore: () => {
      globalThis.matchMedia = original;
    },
  };
}
