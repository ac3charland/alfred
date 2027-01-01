import type { Meta, StoryObj } from '@storybook/nextjs';

import { DeleteItemDialog } from './delete-item-dialog';

const meta = {
  title: 'Tasks/DeleteItemDialog',
  component: DeleteItemDialog,
  tags: ['autodocs'],
  args: {
    // Inert no-op stubs — these stories don't assert on the callbacks.
    open: true,
    onOpenChange: () => {},
    title: 'Plan the product launch',
    subtaskCount: 0,
    isCode: false,
    onConfirm: () => {},
  },
} satisfies Meta<typeof DeleteItemDialog>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Childless: Story = {
  parameters: {
    visualTest: { target: '[role="dialog"]' },
  },
};

/** A raw capture with no break opportunity, on a phone: it wraps and clamps inside the card. */
export const LongTitleMobile: Story = {
  args: {
    title: `https://example.com/${'a-very-long-captured-link'.repeat(12)}`,
    subtaskCount: 4,
  },
  parameters: {
    visualTest: { target: '[role="dialog"]', viewport: { width: 390, height: 844 } },
  },
};
