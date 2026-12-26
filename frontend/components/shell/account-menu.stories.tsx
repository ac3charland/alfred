import type { Decorator, Meta, StoryObj } from '@storybook/nextjs';
import { screen, userEvent, within } from 'storybook/test';

import { DigestPauseProvider } from '@/lib/stores/digest-pause-store';
import { ToastProvider } from '@/lib/stores/toast-store';
import type { DigestPause } from '@/lib/types';

import { AccountMenu } from './account-menu';

/** Seed the digest pause store; far-future dates keep a dated pause in force forever. */
function withPause(pause: DigestPause | null): Decorator {
  const WithPause: Decorator = (Story) => (
    <ToastProvider>
      <DigestPauseProvider initialPause={pause}>
        <Story />
      </DigestPauseProvider>
    </ToastProvider>
  );
  return WithPause;
}

const meta = {
  title: 'Shell/AccountMenu',
  component: AccountMenu,
  decorators: [withPause(null)],
  parameters: {
    layout: 'padded',
    // The menu portals to <body>, so the snapshot targets the open menu itself, not the story root.
    visualTest: { target: '[role="menu"]' },
  },
  args: {
    email: 'ac3charland@gmail.com',
  },
  // Open the menu so the snapshot captures its contents.
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: /^Account menu/ }));
    await screen.findByRole('menu');
  },
} satisfies Meta<typeof AccountMenu>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Signed in, digest sending — the email header, Pause morning digest…, Sign out. */
export const SignedIn: Story = {};

/** No email available — the pause item and Sign out. */
export const NoEmail: Story = {
  args: { email: null },
};

/** Paused until a date: the amber status line, Resume now first, then Change pause…. */
export const PausedUntilDate: Story = {
  decorators: [withPause({ paused_at: '2099-12-04T12:00:00.000Z', resume_on: '2099-12-07' })],
};

/** Paused with no end date. */
export const PausedNoEndDate: Story = {
  decorators: [withPause({ paused_at: '2099-12-04T12:00:00.000Z', resume_on: null })],
};

/** Closed — the header's icon trigger alone, as it sits beside the mobile hamburger. */
export const Closed: Story = {
  parameters: { visualTest: { target: 'button[aria-label="Account menu"]' } },
  play: () => Promise.resolve(),
};

/** Closed while paused — the amber dot on the trigger. */
export const ClosedPaused: Story = {
  decorators: [withPause({ paused_at: '2099-12-04T12:00:00.000Z', resume_on: null })],
  parameters: {
    visualTest: { target: 'button[aria-label="Account menu — morning digest paused"]' },
  },
  play: () => Promise.resolve(),
};
