import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { CloseButton } from './close-button';

describe('CloseButton', () => {
  it('text variant defaults its label to "Close"', () => {
    render(<CloseButton variant="text" />);

    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('text variant accepts custom children', () => {
    render(<CloseButton variant="text">Dismiss</CloseButton>);

    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
  });

  it('icon variant renders its icon child with an accessible name', () => {
    render(
      <CloseButton variant="icon" aria-label="Dismiss notification">
        <span>x</span>
      </CloseButton>,
    );

    expect(screen.getByRole('button', { name: 'Dismiss notification' })).toBeInTheDocument();
  });

  it('defaults to type="button"', () => {
    render(<CloseButton variant="text" />);

    expect(screen.getByRole('button', { name: 'Close' })).toHaveAttribute('type', 'button');
  });

  it('shares one muted, teal-focus-ring treatment across both variants', () => {
    const { rerender } = render(<CloseButton variant="text" />);
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass(
      'text-muted-foreground',
      'hover:text-foreground',
      'focus-visible:ring-accent-teal',
    );

    rerender(
      <CloseButton variant="icon" aria-label="Dismiss">
        <span>x</span>
      </CloseButton>,
    );
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveClass(
      'text-muted-foreground',
      'hover:text-foreground',
      'focus-visible:ring-accent-teal',
    );

    rerender(
      <CloseButton variant="dialog" aria-label="Dismiss">
        <span>x</span>
      </CloseButton>,
    );
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveClass(
      'text-muted-foreground',
      'hover:text-foreground',
      'focus-visible:ring-accent-teal',
    );
  });

  it('dialog variant gives a ≥44px tap target on touch and the dense box elsewhere (ALF-138)', () => {
    // A modal's dismiss is the one control a thumb reaches for first. Gated on `touch:` rather
    // than width, so a phone held sideways keeps the big box too.
    render(
      <CloseButton variant="dialog" aria-label="Close">
        <span>×</span>
      </CloseButton>,
    );

    const button = screen.getByRole('button', { name: 'Close' });
    expect(button).toHaveClass(
      'h-auto',
      'w-auto',
      'p-1',
      'text-lg',
      'leading-none',
      'touch:h-11',
      'touch:w-11',
      'touch:text-2xl',
    );
    expect(button.className).not.toContain('md:');
  });

  it.each(['icon', 'text'] as const)('widens the %s variant’s hit area on touch', (variant) => {
    render(<CloseButton variant={variant} aria-label="Dismiss" />);

    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveClass('tap-target');
  });

  it('forwards onClick', async () => {
    const onClick = jest.fn();
    const user = userEvent.setup();
    render(<CloseButton variant="text" onClick={onClick} />);

    await user.click(screen.getByRole('button', { name: 'Close' }));

    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
