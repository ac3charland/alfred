import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import { type Toast, ToastProvider } from '@/lib/stores/toast-store';

import { ToastItem, ToastViewport } from './toast-viewport';

// Control the rendered queue + capture dismissals by mocking the store hooks directly.
const mockDismissToast = jest.fn();
let mockQueue: Toast[] = [];
jest.mock('@/lib/stores/toast-store', () => ({
  ...jest.requireActual<typeof import('@/lib/stores/toast-store')>('@/lib/stores/toast-store'),
  useToasts: () => mockQueue,
  useToastActions: () => ({ showToast: jest.fn(), dismissToast: mockDismissToast }),
}));

function makeToast(overrides: Partial<Toast> = {}): Toast {
  return {
    id: 't1',
    message: 'ALF-42 moved to Ready for Dev',
    variant: 'default',
    leaving: false,
    ...overrides,
  };
}

function cardFor(message: string): HTMLElement {
  const card = screen.getByText(message).closest('[data-variant]');
  if (!(card instanceof HTMLElement)) throw new Error('toast card not found');
  return card;
}

describe('ToastViewport', () => {
  afterEach(() => {
    mockQueue = [];
    mockDismissToast.mockClear();
  });

  it('renders the glow + bigger-size classes for an emphasis toast', () => {
    mockQueue = [makeToast({ variant: 'emphasis' })];
    render(<ToastViewport />);

    const card = cardFor('ALF-42 moved to Ready for Dev');
    expect(card).toHaveClass('glow-emphasis', 'border-accent-teal', 'px-5', 'py-4', 'text-base');
  });

  it('does not render the emphasis classes for a default toast', () => {
    mockQueue = [makeToast({ variant: 'default' })];
    render(<ToastViewport />);

    const card = cardFor('ALF-42 moved to Ready for Dev');
    expect(card).not.toHaveClass('glow-emphasis');
    expect(card).toHaveClass('border-border', 'px-4', 'py-3', 'text-sm');
  });

  it('renders the enter classes for a visible toast and exit classes for a leaving one', () => {
    mockQueue = [
      makeToast({ id: 'a', message: 'visible toast', leaving: false }),
      makeToast({ id: 'b', message: 'leaving toast', leaving: true }),
    ];
    render(<ToastViewport />);

    expect(cardFor('visible toast')).toHaveClass('animate-in', 'slide-in-from-bottom-2');
    expect(cardFor('leaving toast')).toHaveClass(
      'animate-out',
      'slide-out-to-bottom-2',
      // Holds the toast hidden after the 200ms exit until EXIT_MS removal — no revert flash.
      'fill-mode-forwards',
    );
  });

  it('dismisses a toast when its close button is clicked', async () => {
    const user = userEvent.setup();
    mockQueue = [makeToast({ id: 'x' })];
    render(<ToastViewport />);

    await user.click(screen.getByRole('button', { name: 'Dismiss notification' }));

    expect(mockDismissToast).toHaveBeenCalledWith('x');
  });

  it('renders the message as a link when the toast has an href', () => {
    mockQueue = [makeToast({ message: 'Created ALF-42', href: '/code/p1?story=ALF-42' })];
    render(<ToastViewport />);

    expect(screen.getByRole('link', { name: 'Created ALF-42' })).toHaveAttribute(
      'href',
      '/code/p1?story=ALF-42',
    );
  });

  it('renders a plain, non-link message when the toast has no href', () => {
    mockQueue = [makeToast({ message: 'Created ALF-42' })];
    render(<ToastViewport />);

    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Created ALF-42')).toBeInTheDocument();
  });

  it('navigates client-side and dismisses when the link is clicked', async () => {
    const user = userEvent.setup();
    // ViewLink drives navigation through history.pushState; stub it so jsdom history is untouched.
    const pushState = jest.spyOn(globalThis.history, 'pushState').mockImplementation(() => {});
    mockQueue = [
      makeToast({ id: 'link1', message: 'Created ALF-42', href: '/code/p1?story=ALF-42' }),
    ];
    render(<ToastViewport />);

    await user.click(screen.getByRole('link', { name: 'Created ALF-42' }));

    expect(pushState).toHaveBeenCalledWith(null, '', '/code/p1?story=ALF-42');
    expect(mockDismissToast).toHaveBeenCalledWith('link1');
    pushState.mockRestore();
  });
});

/**
 * A reversible change offers the way back on the toast, because by then the surface that fired it
 * is usually gone — archiving a habit removes the card its menu hung off.
 */
describe('ToastItem — an inline action', () => {
  it('renders no action button when the toast carries none', () => {
    mockQueue = [makeToast()];
    render(<ToastViewport />);

    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Dismiss notification' })).toBeInTheDocument();
  });

  it('offers the action by its own label, beside the dismiss', () => {
    mockQueue = [
      makeToast({
        message: 'Archived Morning routine',
        action: { label: 'Undo', onAction: jest.fn() },
      }),
    ];
    render(<ToastViewport />);

    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });

  it('runs the action and then dismisses — the toast is spent once it is taken up', async () => {
    const user = userEvent.setup();
    const onAction = jest.fn();
    mockQueue = [makeToast({ id: 'undo1', action: { label: 'Undo', onAction } })];
    render(<ToastViewport />);

    await user.click(screen.getByRole('button', { name: 'Undo' }));

    expect(onAction).toHaveBeenCalledTimes(1);
    expect(mockDismissToast).toHaveBeenCalledWith('undo1');
  });
});

describe('ToastViewport on a phone', () => {
  it('insets from both edges, above the home indicator, and right-anchors from sm', () => {
    const { container } = render(
      <ToastProvider>
        <ToastViewport />
      </ToastProvider>,
    );
    expect(container.querySelector('[aria-live]')).toHaveClass(
      'inset-x-4',
      'w-auto',
      'bottom-[max(1rem,env(safe-area-inset-bottom))]',
      'sm:left-auto',
      'sm:w-full',
      'sm:max-w-sm',
    );
  });

  it('gives the dismiss control a touch hit area', () => {
    render(
      <ToastItem
        toast={{ id: '1', message: 'Saved', variant: 'default', leaving: false }}
        onDismiss={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Dismiss notification' })).toHaveClass('tap-target');
  });
});
