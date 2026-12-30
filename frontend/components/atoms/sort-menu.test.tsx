import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ArrowDown, ArrowUp } from 'lucide-react';
import * as React from 'react';

import { SortMenu, type SortOption } from './sort-menu';

type Direction = 'up' | 'down';

const OPTIONS: readonly SortOption<Direction>[] = [
  { value: 'up', label: 'Up', icon: ArrowUp },
  { value: 'down', label: 'Down', icon: ArrowDown },
];

function renderMenu(value: Direction, onChange = jest.fn()) {
  render(<SortMenu options={OPTIONS} value={value} defaultValue="up" onChange={onChange} />);
  return onChange;
}

describe('SortMenu', () => {
  it('names the current ordering, with a plain trigger at the default', () => {
    renderMenu('up');

    expect(screen.getByRole('button', { name: 'Sort by: Up' }).className).not.toContain(
      'accent-teal',
    );
  });

  it('highlights the trigger off the default', () => {
    renderMenu('down');

    expect(screen.getByRole('button', { name: 'Sort by: Down' }).className).toContain(
      'accent-teal',
    );
  });

  it('offers the options in order, check-marking the active one, and reports the pick', async () => {
    const user = userEvent.setup();
    const onChange = renderMenu('down');

    await user.click(screen.getByRole('button', { name: 'Sort by: Down' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toStrictEqual(['Up', 'Down']);
    expect(items[0]?.querySelector('.text-accent-teal')).not.toBeInTheDocument();
    expect(items[1]?.querySelector('.text-accent-teal')).toBeInTheDocument();

    await user.click(screen.getByRole('menuitem', { name: 'Up' }));
    expect(onChange).toHaveBeenCalledWith('up');
  });
});

describe('SortMenu on touch', () => {
  it('gives the trigger and each row a 44px floor', async () => {
    const user = userEvent.setup();
    renderMenu('up');
    const trigger = screen.getByRole('button', { name: 'Sort by: Up' });
    expect(trigger).toHaveClass('touch:min-h-11');

    await user.click(trigger);
    for (const item of await screen.findAllByRole('menuitem')) {
      expect(item).toHaveClass('touch:min-h-11');
    }
  });
});
