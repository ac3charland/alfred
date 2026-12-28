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
