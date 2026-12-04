import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';
import { renderToString } from 'react-dom/server';

import * as apiClient from '@/lib/api-client';
import { pinClock } from '@/lib/pin-clock';
import { DigestPauseProvider } from '@/lib/stores/digest-pause-store';
import { ToastProvider } from '@/lib/stores/toast-store';
import type { DigestPause } from '@/lib/types';

import { AccountMenu } from './account-menu';

const mockSignOut = jest.fn();
jest.mock('@/lib/auth/actions', () => ({
  signOut: () => {
    mockSignOut();
  },
}));

jest.mock('@/lib/api-client');
const mockPut = jest.mocked(apiClient.putDigestPause);
const mockDelete = jest.mocked(apiClient.deleteDigestPause);

// Friday, December 4, 2026.
pinClock('2026-12-04T17:00:00.000Z');

const DATED: DigestPause = { paused_at: '2026-12-04T09:00:00.000Z', resume_on: '2026-12-07' };
const INDEFINITE: DigestPause = { paused_at: '2026-12-04T09:00:00.000Z', resume_on: null };
const EXPIRED: DigestPause = { paused_at: '2026-11-20T09:00:00.000Z', resume_on: '2026-12-04' };

function renderMenu(
  email: string | null = 'ac3charland@gmail.com',
  pause: DigestPause | null = null,
) {
  return render(
    <ToastProvider>
      <DigestPauseProvider initialPause={pause}>
        <AccountMenu email={email} />
      </DigestPauseProvider>
    </ToastProvider>,
  );
}

async function openMenu(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(screen.getByRole('button', { name: /^Account menu/ }));
  return screen.findByRole('menu');
}

describe('AccountMenu', () => {
  beforeEach(() => {
    mockSignOut.mockReset();
    jest.clearAllMocks();
  });

  it('renders an icon-only trigger labelled "Account menu" with no instance label', () => {
    renderMenu();

    expect(screen.getByRole('button', { name: 'Account menu' })).toHaveTextContent('');
  });

  it('reveals the signed-in email when opened', async () => {
    const user = userEvent.setup();
    renderMenu();

    expect(await openMenu(user)).toHaveTextContent('ac3charland@gmail.com');
  });

  it('offers no link out to another instance', async () => {
    const user = userEvent.setup();
    renderMenu();
    await openMenu(user);

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('exposes Sign out, wired to the signOut server action', async () => {
    const user = userEvent.setup();
    renderMenu();
    await openMenu(user);

    await user.click(screen.getByRole('menuitem', { name: 'Sign out' }));

    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });

  it('renders the pause item and Sign out when the email is unavailable', async () => {
    const user = userEvent.setup();
    renderMenu(null);

    expect(await openMenu(user)).toHaveTextContent(/^Pause morning digest…Sign out$/);
  });
});

describe('AccountMenu — pausing the morning digest', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('not paused: one item opens the dialog with Tomorrow preselected; no dot', async () => {
    const user = userEvent.setup();
    renderMenu();
    expect(screen.queryByTestId('digest-paused-dot')).not.toBeInTheDocument();

    const menu = await openMenu(user);
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Pause morning digest…', 'Sign out']);
    await user.click(screen.getByRole('menuitem', { name: 'Pause morning digest…' }));

    const dialog = await screen.findByRole('dialog', { name: 'Pause the morning digest' });
    expect(within(dialog).getByRole('button', { name: /^Tomorrow/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('paused until a date: the amber dot, the label, the status line, Resume now first', async () => {
    const user = userEvent.setup();
    renderMenu('ac3charland@gmail.com', DATED);

    const trigger = screen.getByRole('button', { name: 'Account menu — morning digest paused' });
    expect(within(trigger).getByTestId('digest-paused-dot')).toBeInTheDocument();

    const menu = await openMenu(user);
    expect(menu).toHaveTextContent('Digest paused · resumes Mon, Dec 7');
    // The status line is text, not a control.
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Resume now', 'Change pause…', 'Sign out']);
  });

  it('paused with no end date: says so, and keeps the dot', async () => {
    const user = userEvent.setup();
    renderMenu('ac3charland@gmail.com', INDEFINITE);

    expect(screen.getByTestId('digest-paused-dot')).toBeInTheDocument();
    expect(await openMenu(user)).toHaveTextContent('Digest paused · no end date');
  });

  it('a pause whose resume date is today reads as not paused', async () => {
    const user = userEvent.setup();
    renderMenu('ac3charland@gmail.com', EXPIRED);

    expect(screen.getByRole('button', { name: 'Account menu' })).toBeInTheDocument();
    expect(screen.queryByTestId('digest-paused-dot')).not.toBeInTheDocument();
    const menu = await openMenu(user);
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Pause morning digest…', 'Sign out']);
  });

  it('Change pause… opens the dialog on the stored date', async () => {
    const user = userEvent.setup();
    renderMenu('ac3charland@gmail.com', DATED);
    await openMenu(user);
    await user.click(screen.getByRole('menuitem', { name: 'Change pause…' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: /^Monday/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('Change pause… on an indefinite pause opens with nothing selected', async () => {
    const user = userEvent.setup();
    renderMenu('ac3charland@gmail.com', INDEFINITE);
    await openMenu(user);
    await user.click(screen.getByRole('menuitem', { name: 'Change pause…' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Pause' })).toBeDisabled();
  });

  it('Resume now acts at once: the dot and status line go', async () => {
    mockDelete.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderMenu('ac3charland@gmail.com', DATED);
    await openMenu(user);
    await user.click(screen.getByRole('menuitem', { name: 'Resume now' }));

    expect(mockDelete).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('digest-paused-dot')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Account menu' })).toBeInTheDocument();
  });

  it('pausing from the dialog updates the menu at once', async () => {
    mockPut.mockResolvedValue(DATED);
    const user = userEvent.setup();
    renderMenu();
    await openMenu(user);
    await user.click(screen.getByRole('menuitem', { name: 'Pause morning digest…' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Monday/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Pause' }));

    expect(mockPut).toHaveBeenCalledWith('2026-12-07');
    expect(
      await screen.findByRole('button', { name: 'Account menu — morning digest paused' }),
    ).toBeInTheDocument();
    expect(await openMenu(user)).toHaveTextContent('Digest paused · resumes Mon, Dec 7');
  });

  it('a failed pause rolls the menu back', async () => {
    mockPut.mockRejectedValue(new Error('500'));
    const user = userEvent.setup();
    renderMenu();
    await openMenu(user);
    await user.click(screen.getByRole('menuitem', { name: 'Pause morning digest…' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Pause' }));

    expect(await screen.findByRole('button', { name: 'Account menu' })).toBeInTheDocument();
    expect(screen.queryByTestId('digest-paused-dot')).not.toBeInTheDocument();
  });

  it('the server markup never claims a pause — its UTC date can disagree with the browser’s', () => {
    const html = renderToString(
      <ToastProvider>
        <DigestPauseProvider initialPause={INDEFINITE}>
          <AccountMenu email="ac3charland@gmail.com" />
        </DigestPauseProvider>
      </ToastProvider>,
    );
    expect(html).toContain('aria-label="Account menu"');
    expect(html).not.toContain('digest-paused-dot');
  });

  it('closing the dialog hands focus back to the account trigger', async () => {
    const user = userEvent.setup();
    renderMenu();
    await openMenu(user);
    await user.click(screen.getByRole('menuitem', { name: 'Pause morning digest…' }));
    await screen.findByRole('dialog');
    await user.keyboard('[Escape]');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Account menu' })).toHaveFocus();
  });
});
