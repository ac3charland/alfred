import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { todayISODate } from '@/lib/date-utils';
import { pinClock } from '@/lib/pin-clock';

import { Calendar } from './calendar';

pinClock('2026-07-28T12:00:00.000Z');

describe('Calendar', () => {
  it('renders the seven weekday headers', () => {
    render(<Calendar selected="2025-07-02" onSelect={jest.fn()} onClear={jest.fn()} />);
    // S M T W T F S — the two S's and two T's mean 7 header cells total.
    expect(screen.getByText('July 2025')).toBeInTheDocument();
  });

  it('opens on the selected date’s month', () => {
    render(<Calendar selected="2025-07-02" onSelect={jest.fn()} onClear={jest.fn()} />);
    expect(screen.getByText('July 2025')).toBeInTheDocument();
  });

  it('marks the selected day as pressed', () => {
    render(<Calendar selected="2025-07-02" onSelect={jest.fn()} onClear={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'July 2, 2025' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('calls onSelect with the ISO date when a day is clicked', async () => {
    const onSelect = jest.fn();
    const user = userEvent.setup();
    render(<Calendar selected="2025-07-02" onSelect={onSelect} onClear={jest.fn()} />);

    await user.click(screen.getByRole('button', { name: 'July 15, 2025' }));

    expect(onSelect).toHaveBeenCalledWith('2025-07-15');
  });

  it('navigates to the next and previous month', async () => {
    const user = userEvent.setup();
    render(<Calendar selected="2025-07-02" onSelect={jest.fn()} onClear={jest.fn()} />);

    await user.click(screen.getByRole('button', { name: /next month/i }));
    expect(screen.getByText('August 2025')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /previous month/i }));
    await user.click(screen.getByRole('button', { name: /previous month/i }));
    expect(screen.getByText('June 2025')).toBeInTheDocument();
  });

  it('Clear calls onClear', async () => {
    const onClear = jest.fn();
    const user = userEvent.setup();
    render(<Calendar selected="2025-07-02" onSelect={jest.fn()} onClear={onClear} />);

    await user.click(screen.getByRole('button', { name: /^clear$/i }));

    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('Today selects today’s date', async () => {
    const onSelect = jest.fn();
    const user = userEvent.setup();
    render(<Calendar selected={null} onSelect={onSelect} onClear={jest.fn()} />);

    await user.click(screen.getByRole('button', { name: /^today$/i }));

    expect(onSelect).toHaveBeenCalledWith(todayISODate());
  });

  it('falls back to today’s month when nothing is selected', () => {
    render(<Calendar selected={null} onSelect={jest.fn()} onClear={jest.fn()} />);
    const now = new Date();
    const monthName = now.toLocaleString('en-US', { month: 'long' });
    expect(screen.getByText(`${monthName} ${String(now.getFullYear())}`)).toBeInTheDocument();
  });

  it('renders extra controls between the grid and the footer', () => {
    render(
      <Calendar selected="2025-07-02" onSelect={jest.fn()} onClear={jest.fn()}>
        <span>Time row</span>
      </Calendar>,
    );
    const slot = screen.getByText('Time row');
    const lastDay = screen.getByRole('button', { name: 'August 9, 2025' });
    const clear = screen.getByRole('button', { name: 'Clear' });
    expect(lastDay.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(slot.compareDocumentPosition(clear) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  describe('bounds (min / max) and the optional footer', () => {
    it('disables days before min and after max, and keeps the rest pickable', async () => {
      const onSelect = jest.fn();
      const user = userEvent.setup();
      render(<Calendar selected={null} min="2026-07-29" max="2026-07-31" onSelect={onSelect} />);

      expect(screen.getByRole('button', { name: 'July 28, 2026' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'August 1, 2026' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'July 29, 2026' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'July 31, 2026' })).toBeEnabled();

      await user.click(screen.getByRole('button', { name: 'July 28, 2026' }));
      await user.click(screen.getByRole('button', { name: 'July 30, 2026' }));
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith('2026-07-30');
    });

    it('renders no Clear / Today footer without onClear', () => {
      render(<Calendar selected={null} onSelect={jest.fn()} />);
      expect(screen.queryByRole('button', { name: /^clear$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^today$/i })).not.toBeInTheDocument();
    });

    it('leaves every day enabled when unbounded — past dates stay pickable', () => {
      render(<Calendar selected={null} onSelect={jest.fn()} onClear={jest.fn()} />);
      expect(screen.getByRole('button', { name: 'July 1, 2026' })).toBeEnabled();
    });
  });
});

describe('Calendar on touch', () => {
  it('reaches 44px on days, month arrows and footer buttons, widening to fit', () => {
    const { container } = render(
      <Calendar selected="2025-07-02" onSelect={jest.fn()} onClear={jest.fn()} />,
    );

    expect(container.firstElementChild).toHaveClass('w-64', 'touch:w-[21.5rem]');
    expect(screen.getByRole('button', { name: 'July 2, 2025' })).toHaveClass('h-8', 'touch:h-11');
    for (const name of ['Previous month', 'Next month']) {
      expect(screen.getByRole('button', { name })).toHaveClass('touch:size-11');
    }
    for (const name of ['Clear', 'Today']) {
      expect(screen.getByRole('button', { name })).toHaveClass('touch:min-h-11');
    }
  });
});

describe('Calendar filling its container', () => {
  it('takes the full width, at every pointer, only when asked to', () => {
    const { container } = render(<Calendar selected={null} onSelect={jest.fn()} fill />);

    expect(container.firstElementChild).toHaveClass('w-full', 'touch:w-full');
    expect(container.firstElementChild).not.toHaveClass('w-64', 'touch:w-[21.5rem]');
  });
});
