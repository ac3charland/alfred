import { deploymentGate, watchDeployment } from '.';

let stop: () => void;
let returned: jest.SpyInstance;
let hidden: jest.SpyInstance<boolean>;

beforeEach(() => {
  returned = jest.spyOn(deploymentGate, 'tabReturned');
  hidden = jest.spyOn(document, 'hidden', 'get');
  stop = watchDeployment({ onDraftHold: jest.fn() });
});

afterEach(() => {
  stop();
});

it('checks when the tab comes to the front, not when it leaves', () => {
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(returned).not.toHaveBeenCalled();
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(returned).toHaveBeenCalledTimes(1);
});

it('checks a page restored from the back/forward cache, not an ordinary load', () => {
  globalThis.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
  expect(returned).not.toHaveBeenCalled();
  globalThis.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  expect(returned).toHaveBeenCalledTimes(1);
});

it('checks a window that was only behind another one, which hears no more than a focus', () => {
  hidden.mockReturnValue(false);
  globalThis.dispatchEvent(new Event('focus'));
  expect(returned).toHaveBeenCalledTimes(1);
});

it('stops when told to', () => {
  stop();
  document.dispatchEvent(new Event('visibilitychange'));
  globalThis.dispatchEvent(new Event('focus'));
  expect(returned).not.toHaveBeenCalled();
});
