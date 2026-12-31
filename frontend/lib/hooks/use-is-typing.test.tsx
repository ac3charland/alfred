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

describe('useIsTyping', () => {
  it.each(['text', 'notes'])('is true while the %s field has focus, and false after', (name) => {
    render(<Surface />);
    expect(screen.getByRole('status')).toHaveTextContent('idle');

    focus(name);
    expect(screen.getByRole('status')).toHaveTextContent('typing');

    act(() => {
      screen.getByLabelText(name).blur();
    });
    expect(screen.getByRole('status')).toHaveTextContent('idle');
  });

  it.each(['checkbox', 'button', 'outside'])(
    'is false for %s, which raises no keyboard here',
    (name) => {
      render(<Surface />);
      focus(name);
      expect(screen.getByRole('status')).toHaveTextContent('idle');
    },
  );
});
