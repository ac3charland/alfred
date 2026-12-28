import { render, screen } from '@testing-library/react';

import { Popover, PopoverContent, PopoverTrigger } from './popover';

describe('PopoverContent', () => {
  it('stays within the room beside its trigger and scrolls the rest', () => {
    render(
      <Popover open>
        <PopoverTrigger>open</PopoverTrigger>
        <PopoverContent data-testid="panel">body</PopoverContent>
      </Popover>,
    );
    expect(screen.getByTestId('panel')).toHaveClass(
      'max-h-(--radix-popover-content-available-height)',
      'max-w-[calc(100vw-1rem)]',
      'overflow-y-auto',
    );
  });
});
