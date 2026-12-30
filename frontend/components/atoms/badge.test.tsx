import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Badge, badgeVariants } from './badge';

describe('Badge', () => {
  it('renders its children with the shared pill base classes', () => {
    render(<Badge>3</Badge>);
    const badge = screen.getByText('3');
    expect(badge).toHaveClass('shrink-0', 'rounded-full', 'px-2', 'py-0.5', 'text-xs');
  });

  it('maps each variant to its classes via badgeVariants', () => {
    expect(badgeVariants({ variant: 'muted' })).toContain('border-border/70');
    expect(badgeVariants({ variant: 'muted' })).toContain('text-muted-foreground');
    expect(badgeVariants({ variant: 'secondary' })).toContain('bg-secondary');
    expect(badgeVariants({ variant: 'accent' })).toContain('bg-accent-teal/15');
    expect(badgeVariants({ variant: 'accent' })).toContain('text-accent-teal');
    expect(badgeVariants({ variant: 'alert' })).toContain('bg-amber-500/15');
    expect(badgeVariants({ variant: 'alert' })).toContain('text-amber-400');
    expect(badgeVariants({ variant: 'wiki' })).toContain('bg-accent-violet/15');
    expect(badgeVariants({ variant: 'wiki' })).toContain('text-accent-violet');
    expect(badgeVariants({ variant: 'destructive' })).toContain('bg-destructive/15');
    expect(badgeVariants({ variant: 'destructive' })).toContain('text-destructive');
    expect(badgeVariants({ variant: 'due' })).toContain('border-accent-blue/50');
    expect(badgeVariants({ variant: 'due' })).toContain('text-accent-blue');
    expect(badgeVariants({ variant: 'dueToday' })).toContain('border-accent-amber/50');
    expect(badgeVariants({ variant: 'dueToday' })).toContain('text-accent-amber');
    expect(badgeVariants({ variant: 'overdue' })).toContain('border-accent-red/50');
    expect(badgeVariants({ variant: 'overdue' })).toContain('text-accent-red');
    expect(badgeVariants({ variant: 'destructiveOutline' })).toContain('border-destructive/50');
    expect(badgeVariants({ variant: 'destructiveOutline' })).toContain('text-destructive');
  });

  it('gives destructiveOutline the bordered treatment, not the filled one', () => {
    // The outline form is the muted red: it shares the `muted` chip's shape (so the two
    // story-kind badges read as one family) and differs only in hue, where the filled
    // `destructive` is the tone the board already spends on the Abandoned tag.
    expect(badgeVariants({ variant: 'destructiveOutline' })).not.toContain('bg-destructive');
  });

  it('gives the plain variant only the pill base, leaving tone to the caller className', () => {
    // The plain variant carries no colour of its own — used by the per-project backlog badge,
    // which supplies a computed `bg-accent-*`/`text-accent-*` via className.
    render(
      <Badge variant="plain" className="bg-accent-blue/15 text-accent-blue">
        Alfred
      </Badge>,
    );
    const badge = screen.getByText('Alfred');
    expect(badge).toHaveClass('rounded-full', 'bg-accent-blue/15', 'text-accent-blue');
    // No leftover border/muted tone from a default variant.
    expect(badge).not.toHaveClass('border', 'text-muted-foreground');
  });

  it('adds the hover/transition treatment only for an interactive bordered chip', () => {
    // Non-interactive (default): no hover darkening, so a static folder/overdue chip
    // doesn't react to the pointer.
    expect(badgeVariants({ variant: 'overdue' })).not.toContain('hover:border-accent-red');
    expect(badgeVariants({ variant: 'overdue', interactive: true })).toContain('transition-colors');
    expect(badgeVariants({ variant: 'overdue', interactive: true })).toContain(
      'hover:border-accent-red',
    );
    expect(badgeVariants({ variant: 'dueToday', interactive: true })).toContain(
      'hover:border-accent-amber',
    );
    expect(badgeVariants({ variant: 'due', interactive: true })).toContain(
      'hover:border-accent-blue',
    );
  });

  it('renders a clickable type="button" with the pill classes when asButton is set', () => {
    render(
      <Badge asButton variant="due" interactive>
        Today
      </Badge>,
    );
    const chip = screen.getByRole('button', { name: 'Today' });
    expect(chip).toHaveAttribute('type', 'button');
    expect(chip).toHaveClass('rounded-full', 'border', 'text-accent-blue', 'transition-colors');
  });

  it('forwards onClick when rendered as a button', async () => {
    const onClick = jest.fn();
    const user = userEvent.setup();
    render(
      <Badge asButton onClick={onClick}>
        Go
      </Badge>,
    );

    await user.click(screen.getByRole('button', { name: 'Go' }));

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('applies the muted variant by default', () => {
    render(<Badge>Task</Badge>);
    expect(screen.getByText('Task')).toHaveClass('text-muted-foreground', 'border-border/70');
  });

  it('merges a caller className with the variant classes', () => {
    render(
      <Badge variant="accent" className="uppercase tracking-wide font-semibold">
        Ready
      </Badge>,
    );
    const badge = screen.getByText('Ready');
    expect(badge).toHaveClass('bg-accent-teal/15', 'uppercase', 'tracking-wide', 'font-semibold');
  });

  it('forwards arbitrary span props (e.g. data attributes, aria-label)', () => {
    render(
      <Badge aria-label="2 completed" data-factory-state="blocked">
        2
      </Badge>,
    );
    const badge = screen.getByLabelText('2 completed');
    expect(badge).toHaveAttribute('data-factory-state', 'blocked');
  });
});

describe('Badge on touch', () => {
  it("grows the button form's hit area without growing the pill", () => {
    render(<Badge asButton>Due</Badge>);
    const button = screen.getByRole('button', { name: 'Due' });
    expect(button).toHaveClass('tap-target');
    expect(button).not.toHaveClass('touch:min-h-11');
  });
  it('leaves the inert pill alone', () => {
    render(<Badge>3</Badge>);
    expect(screen.getByText('3')).not.toHaveClass('tap-target');
  });
});
