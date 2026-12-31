import type { Meta, StoryObj } from '@storybook/nextjs';
import { ArrowDownUp, MoreHorizontal, Plus } from 'lucide-react';
import * as React from 'react';

import { Badge } from './badge';
import { Button } from './button';
import { Calendar } from './calendar';
import { CardChip } from './card-chip';
import { CheckboxButton } from './checkbox-button';
import { CheckboxField } from './checkbox-field';
import { Chip } from './chip';
import { CloseButton } from './close-button';
import { DisclosureToggle } from './disclosure-toggle';
import { IconButton } from './icon-button';
import { InlineNoteField } from './inline-note-field';
import { Input } from './input';
import { OptionButton } from './option-button';
import { TextField } from './text-field';
import { ToggleButton } from './toggle-button';
import { UnitField } from './unit-field';
import { VISUAL_TARGET, withVisualFrame } from './visual-test';

/**
 * The atoms as a phone draws them: under `touch:` each control is at least 44px tall, while the
 * dense icon controls keep their size and widen only their (invisible) hit area.
 */
const meta = {
  title: 'Atoms/TouchTargets',
  component: Button,
  decorators: [withVisualFrame],
  parameters: {
    controls: { disable: true },
    visualTest: { target: VISUAL_TARGET, viewport: { width: 390, height: 844 } },
  },
} satisfies Meta<typeof Button>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Phone: Story = {
  render: () => (
    <div className="flex w-[350px] flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm">Small</Button>
        <Button variant="outline">Default</Button>
        <Button size="icon" variant="outline" aria-label="Add">
          <Plus size={16} />
        </Button>
      </div>
      <div className="flex items-center gap-6">
        <IconButton size="sm" aria-label="More">
          <MoreHorizontal size={12} />
        </IconButton>
        <IconButton size="lg" aria-label="Sort">
          <ArrowDownUp size={16} />
        </IconButton>
        <CheckboxButton aria-label="Complete" className="h-6 w-6 border-border" />
        <CloseButton variant="dialog" aria-label="Close">
          ×
        </CloseButton>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ToggleButton pressed onToggle={() => {}}>
          Show completed
        </ToggleButton>
        <Chip className="border-border">Repeat</Chip>
        <CardChip tone="accent">Refine</CardChip>
        <Badge asButton interactive variant="due">
          Jul 2
        </Badge>
        <DisclosureToggle>Previous versions</DisclosureToggle>
      </div>
      <OptionButton selected>Selected option</OptionButton>
      <Input aria-label="Email" placeholder="Email" />
      <div className="flex items-center gap-2">
        <TextField aria-label="Title" placeholder="Title" className="min-w-0 flex-1" />
        <UnitField aria-label="Weight" unit="kg" className="w-20" />
      </div>
      <CheckboxField label="Needs refinement" checked onCheckedChange={() => {}} />
      <InlineNoteField
        value="A note with its pencil showing"
        emptyLabel="Add a note"
        placeholder="Note"
        editLabel="Edit note"
        onSave={() => {}}
      />
    </div>
  ),
};

export const PhoneCalendar: Story = {
  render: () => <Calendar selected="2025-07-02" onSelect={() => {}} onClear={() => {}} />,
};
