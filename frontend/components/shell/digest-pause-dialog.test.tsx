import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import { pinClock, setClockNow } from '@/lib/pin-clock';

import { DigestPauseDialog } from './digest-pause-dialog';

// Friday, December 4, 2026 (midday, so every test zone reads the same local date).
pinClock('2026-12-04T17:00:00.000Z');

function setup(initialResumeOn: string | null = '2026-12-05') {
  const onPause = jest.fn();
  const onOpenChange = jest.fn();
  const user = userEvent.setup();
  render(
    <DigestPauseDialog
      open
      onOpenChange={onOpenChange}
      initialResumeOn={initialResumeOn}
      onPause={onPause}
    />,
  );
  return { user, onPause, onOpenChange };
}

function preset(name: RegExp) {
  return screen.getByRole('button', { name });
}

describe('DigestPauseDialog — the date screen', () => {
  it('offers the four presets, computed from today', () => {
    setup();
    expect(preset(/^Tomorrow Sat$/)).toBeInTheDocument();
    expect(preset(/^Monday Dec 7$/)).toBeInTheDocument();
    expect(preset(/^In a week Dec 11$/)).toBeInTheDocument();
    expect(preset(/^In two weeks Dec 18$/)).toBeInTheDocument();
  });

  it('opens on the given selection, and Next digest names it', () => {
    setup();
    expect(preset(/^Tomorrow/)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'December 5, 2026' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('Next digest: Saturday, December 5')).toBeInTheDocument();
  });

  it('disables today and earlier, and anything past 90 days out', async () => {
    const { user } = setup();
    expect(screen.getByRole('button', { name: 'December 4, 2026' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'December 3, 2026' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'December 5, 2026' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Next month' }));
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByRole('button', { name: 'March 4, 2027' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'March 5, 2027' })).toBeDisabled();
  });

  it('a preset selects its day in the calendar, and Next digest follows', async () => {
    const { user } = setup();
    await user.click(preset(/^Monday/));
    expect(preset(/^Monday/)).toHaveAttribute('aria-pressed', 'true');
    expect(preset(/^Tomorrow/)).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'December 7, 2026' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('Next digest: Monday, December 7')).toBeInTheDocument();
  });

  it('a calendar day that matches a preset highlights it', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'December 11, 2026' }));
    expect(preset(/^In a week/)).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'December 9, 2026' }));
    for (const name of [/^Tomorrow/, /^Monday/, /^In a week/, /^In two weeks/]) {
      expect(preset(name)).toHaveAttribute('aria-pressed', 'false');
    }
    expect(screen.getByText('Next digest: Wednesday, December 9')).toBeInTheDocument();
  });

  it('Pause saves the selection and closes', async () => {
    const { user, onPause, onOpenChange } = setup();
    await user.click(preset(/^In two weeks/));
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    expect(onPause).toHaveBeenCalledWith('2026-12-18');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('with nothing selected, Pause is disabled until a day is picked', async () => {
    const { user } = setup(null);
    expect(screen.getByRole('button', { name: 'Pause' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'December 10, 2026' }));
    expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled();
  });

  it('Cancel closes without saving', async () => {
    const { user, onPause, onOpenChange } = setup();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onPause).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('DigestPauseDialog — no end date takes two deliberate steps', () => {
  it('the link leads to a confirm screen with Back focused, and saving nothing yet', async () => {
    const { user, onPause } = setup();
    await user.click(screen.getByRole('button', { name: 'Pause with no end date…' }));

    expect(screen.getByRole('heading', { name: 'Pause with no end date?' })).toBeInTheDocument();
    expect(screen.getByText(/Nothing on Telegram will remind you\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus();
    expect(onPause).not.toHaveBeenCalled();
  });

  it('Back returns to the date screen with the earlier selection intact', async () => {
    const { user, onPause } = setup();
    await user.click(preset(/^In a week/));
    await user.click(screen.getByRole('button', { name: 'Pause with no end date…' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));

    expect(preset(/^In a week/)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Next digest: Friday, December 11')).toBeInTheDocument();
    expect(onPause).not.toHaveBeenCalled();
  });

  it('Pause indefinitely saves no end date and closes', async () => {
    const { user, onPause, onOpenChange } = setup();
    await user.click(screen.getByRole('button', { name: 'Pause with no end date…' }));
    await user.click(screen.getByRole('button', { name: 'Pause indefinitely' }));

    expect(onPause).toHaveBeenCalledWith(null);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('the close control dismisses without saving', async () => {
    const { user, onPause, onOpenChange } = setup();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onPause).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('Escape dismisses the confirm screen without saving', async () => {
    const { user, onPause, onOpenChange } = setup();
    await user.click(screen.getByRole('button', { name: 'Pause with no end date…' }));
    await user.keyboard('[Escape]');

    expect(onPause).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('DigestPauseDialog on a Sunday', () => {
  it('Tomorrow and Monday are the same day, and both highlight', () => {
    // Sunday, December 6, 2026.
    setClockNow('2026-12-06T17:00:00.000Z');
    setup('2026-12-07');
    expect(preset(/^Tomorrow Mon$/)).toHaveAttribute('aria-pressed', 'true');
    expect(preset(/^Monday Dec 7$/)).toHaveAttribute('aria-pressed', 'true');
  });
});
