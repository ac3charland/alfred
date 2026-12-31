import { act, render, screen } from '@testing-library/react';
import * as React from 'react';

import { useIsTyping } from './use-is-typing';

function Surface() {
  const ref = React.useRef<HTMLDivElement>(null);
  const typing = useIsTyping(ref);
  return (
    <>
      <input aria-label="outside" />
      <div ref={ref}>
        <input aria-label="text" />
        <textarea aria-label="notes" />
        <input type="checkbox" aria-label="checkbox" />
        <button type="button">button</button>
      </div>
      <output>{typing ? 'typing' : 'idle'}</output>
    </>
  );
}

const focus = (name: string) => {
  act(() => {
    (screen.queryByLabelText(name) ?? screen.getByText(name)).focus();
  });
};

const blur = (name: string) => {
  act(() => {
    screen.getByLabelText(name).blur();
  });
};

const status = () => screen.getByRole('status');

describe('useIsTyping', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
    Object.defineProperty(globalThis, 'visualViewport', { configurable: true, value: undefined });
  });

  it.each(['text', 'notes'])('is true while the %s field has focus', (name) => {
    render(<Surface />);
    expect(status()).toHaveTextContent('idle');
    focus(name);
    expect(status()).toHaveTextContent('typing');
  });

  it.each(['checkbox', 'button', 'outside'])(
    'is false for %s, which raises no keyboard here',
    (name) => {
      render(<Surface />);
      focus(name);
      expect(status()).toHaveTextContent('idle');
    },
  );

  // Tapping a button blurs the field before it clicks, so nothing may move in between.
  it('stays true after the field is left until the visible viewport changes', () => {
    const viewport = new EventTarget();
    Object.defineProperty(globalThis, 'visualViewport', { configurable: true, value: viewport });
    render(<Surface />);
    focus('text');
    blur('text');
    expect(status()).toHaveTextContent('typing');

    act(() => {
      viewport.dispatchEvent(new Event('resize'));
    });
    expect(status()).toHaveTextContent('idle');
  });

  it('gives up waiting after half a second, if the browser never reports the change', () => {
    render(<Surface />);
    focus('text');
    blur('text');
    act(() => {
      jest.advanceTimersByTime(499);
    });
    expect(status()).toHaveTextContent('typing');
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(status()).toHaveTextContent('idle');
  });

  it('stays true when focus moves on to another text field', () => {
    render(<Surface />);
    focus('text');
    focus('notes');
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(status()).toHaveTextContent('typing');
  });
});
