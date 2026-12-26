import type { Meta, StoryObj } from '@storybook/nextjs';

import { VISUAL_TARGET, withVisualFrame } from '@/components/atoms/visual-test';

import { TypeGlyph } from './type-glyph';

const meta = {
  title: 'Tasks/TypeGlyph',
  component: TypeGlyph,
  tags: ['autodocs'],
  decorators: [withVisualFrame],
  parameters: { visualTest: { target: VISUAL_TARGET } },
  args: { className: 'h-4 w-4 text-muted-foreground' },
} satisfies Meta<typeof TypeGlyph>;

export default meta;

type Story = StoryObj<typeof meta>;

export const CodeIcon: Story = {
  args: { itemType: 'code' },
};

export const TaskIcon: Story = {
  args: { itemType: 'task' },
};

// Unclassified renders nothing — the ALF-224 icon only names the types that need one where
// their usual affordance (checkbox / tick box) doesn't already say it.
export const Unclassified: Story = {
  args: { itemType: 'unclassified' },
};

// A knowledge row — an idea bound for the wiki — reads as a lightbulb.
export const KnowledgeIcon: Story = {
  args: { itemType: 'knowledge' },
};

// A research row — an open question bound for the Reader as a written-up report — reads as
// binoculars.
export const ResearchIcon: Story = {
  args: { itemType: 'research' },
};

// An article row — a link bound for the Reader — reads as an open book.
export const ArticleIcon: Story = {
  args: { itemType: 'article' },
};
