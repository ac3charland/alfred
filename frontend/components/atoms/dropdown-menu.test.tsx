import { render, screen } from '@testing-library/react';

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  dropdownMenuItemVariants,
} from './dropdown-menu';

describe('dropdownMenuItemVariants', () => {
  it('applies destructive tone for the destructive variant', () => {
    const result = dropdownMenuItemVariants({ variant: 'destructive' });
    expect(result).toContain('text-destructive');
    expect(result).toContain('focus:text-destructive');
  });

  it('uses the secondary focus tone for the default variant', () => {
    const result = dropdownMenuItemVariants({ variant: 'default' });
    expect(result).toContain('focus:text-secondary-foreground');
    expect(result).not.toContain('text-destructive');
  });

  it('keeps the shared item base classes across variants', () => {
    for (const variant of ['default', 'destructive'] as const) {
      const result = dropdownMenuItemVariants({ variant });
      expect(result).toContain('rounded-sm');
      expect(result).toContain('focus:bg-secondary');
    }
  });
});

describe('DropdownMenu', () => {
  it('renders content and items when open', () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Edit</DropdownMenuItem>
          <DropdownMenuItem variant="destructive">Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    const remove = screen.getByRole('menuitem', { name: 'Delete' });
    expect(remove).toHaveClass('text-destructive');
  });

  it('renders checkbox items reflecting their checked state via aria-checked', () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem checked>On</DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={false}>Off</DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    expect(screen.getByRole('menuitemcheckbox', { name: 'On' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByRole('menuitemcheckbox', { name: 'Off' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });

  it('heads a group with a muted, non-interactive label', () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>Exclude from PR ratio</DropdownMenuLabel>
          <DropdownMenuCheckboxItem checked={false}>Alfred</DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );

    const label = screen.getByText('Exclude from PR ratio');
    expect(label).toHaveClass('text-xs', 'text-muted-foreground');
    expect(label).not.toHaveAttribute('role', 'menuitem');
    // Only the checkbox item is an item; the label is skipped by keyboard navigation.
    expect(screen.getAllByRole('menuitemcheckbox')).toHaveLength(1);
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });

  it('renders a styled sub-trigger and sub-content', () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuSub open>
            <DropdownMenuSubTrigger>Move to…</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem>Inbox</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    const subTrigger = screen.getByRole('menuitem', { name: 'Move to…' });
    expect(subTrigger).toHaveClass('focus:bg-secondary');
    expect(screen.getByRole('menuitem', { name: 'Inbox' })).toBeInTheDocument();
  });
});

describe('menus on a small screen', () => {
  const renderOpen = () =>
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>A very long folder name</DropdownMenuItem>
          <DropdownMenuCheckboxItem>A long filter label</DropdownMenuCheckboxItem>
          <DropdownMenuSub open>
            <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
            <DropdownMenuSubContent data-testid="sub">
              <DropdownMenuItem asChild>
                <a href="/x">Linked</a>
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>,
    );

  it('bounds both panels to the room available and scrolls them', () => {
    renderOpen();
    for (const panel of [screen.getAllByRole('menu')[0], screen.getByTestId('sub')]) {
      expect(panel).toHaveClass(
        'max-h-(--radix-dropdown-menu-content-available-height)',
        'max-w-[calc(100vw-1rem)]',
        'overflow-y-auto',
        'overflow-x-hidden',
        'overscroll-contain',
      );
      expect(panel).not.toHaveClass('overflow-hidden');
    }
  });

  it('gives every row a touch height and a truncating label', () => {
    renderOpen();
    for (const [role, name] of [
      ['menuitem', 'A very long folder name'],
      ['menuitemcheckbox', 'A long filter label'],
      ['menuitem', 'Move to'],
    ] as const) {
      expect(screen.getByRole(role, { name })).toHaveClass('touch:min-h-11', 'min-w-0');
      expect(screen.getByText(name)).toHaveClass('truncate');
    }
  });

  it('leaves an asChild row as the single child itself', () => {
    renderOpen();
    expect(screen.getByRole('menuitem', { name: 'Linked' })).toHaveAttribute('href', '/x');
  });
});
