import type { Meta, StoryObj } from '@storybook/nextjs';
import { screen, userEvent } from 'storybook/test';

import { DigestPauseDialog } from './digest-pause-dialog';

// Pinned to a far-future Friday so the presets, the bounds and the calendar never drift with
// the real date; the selection opens the calendar on its own month.
const meta = {
  title: 'Shell/DigestPauseDialog',
  component: DigestPauseDialog,
  parameters: {
    layout: 'fullscreen',
    // The dialog portals to <body>, so the snapshot targets the dialog itself.
    visualTest: { target: '[role="dialog"]' },
  },
  args: {
    open: true,
    today: '2099-12-04',
    initialResumeOn: '2099-12-07',
    onOpenChange: () => {},
    onPause: () => {},
  },
} satisfies Meta<typeof DigestPauseDialog>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The date screen: four presets (Monday picked), the bounded calendar, the quiet link. */
export const PickADate: Story = {};

/** The second deliberate step: the confirm screen, Back focused. */
export const NoEndDate: Story = {
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Pause with no end date…' }));
    await screen.findByRole('heading', { name: 'Pause with no end date?' });
  },
};
