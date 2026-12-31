import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import { useDismiss } from './use-dismiss';

function Surface({ onDismiss }: { onDismiss: () => void }) {
  const ref = React.useRef<HTMLDivElement>(null);
  useDismiss(ref, onDismiss);
  return (
    <>
      <div ref={ref}>inside</div>
      <p>outside</p>
    </>
  );
}

const setup = () => {
  const onDismiss = jest.fn();
  render(<Surface onDismiss={onDismiss} />);
  return { onDismiss, user: userEvent.setup(), outside: screen.getByText('outside') };
};

describe('outside press', () => {
  it('dismisses a mouse press on pointerdown', async () => {
    const { onDismiss, user, outside } = setup();
    await user.pointer({ keys: '[MouseLeft>]', target: outside });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('dismisses a touch only once the tap completes', async () => {
    const { onDismiss, user, outside } = setup();
    await user.pointer({ keys: '[TouchA>]', target: outside, coords: { x: 5, y: 5 } });
    expect(onDismiss).not.toHaveBeenCalled();
    await user.pointer({ keys: '[/TouchA]', target: outside, coords: { x: 8, y: 9 } });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('keeps the surface when the finger travelled', async () => {
    const { onDismiss, user, outside } = setup();
    await user.pointer([
      { keys: '[TouchA>]', target: outside, coords: { x: 0, y: 100 } },
      { pointerName: 'TouchA', target: outside, coords: { x: 0, y: 40 } },
      { keys: '[/TouchA]', target: outside, coords: { x: 0, y: 40 } },
    ]);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('keeps the surface when the browser takes the touch over to scroll', async () => {
    const { onDismiss, user, outside } = setup();
    await user.pointer({ keys: '[TouchA>]', target: outside });
    // userEvent has no action for pointercancel.
    fireEvent.pointerCancel(outside);
    await user.pointer({ keys: '[/TouchA]', target: outside });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('ignores a tap inside the surface', async () => {
    const { onDismiss, user } = setup();
    await user.pointer({ keys: '[TouchA]', target: screen.getByText('inside') });
    expect(onDismiss).not.toHaveBeenCalled();
  });
});

describe('floating layers', () => {
  it('ignores a press on an overlay marked as part of one', async () => {
    const onDismiss = jest.fn();
    render(
      <>
        <Surface onDismiss={onDismiss} />
        <span data-floating-layer="">dimmed</span>
      </>,
    );
    const user = userEvent.setup();

    await user.pointer({ keys: '[MouseLeft]', target: screen.getByText('dimmed') });

    expect(onDismiss).not.toHaveBeenCalled();
  });
});
