import type { Meta, StoryObj } from '@storybook/nextjs';
import * as React from 'react';

import { Skeleton } from './skeleton';

const meta = {
  title: 'Atoms/Skeleton',
  component: Skeleton,
  parameters: { visualTest: { target: '[data-testid="skeleton-frame"]' } },
  decorators: [
    (Story) => (
      <div data-testid="skeleton-frame" className="w-80 bg-background p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Skeleton>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A block the size of a story card. */
export const Card: Story = { args: { className: 'h-16 w-full' } };
