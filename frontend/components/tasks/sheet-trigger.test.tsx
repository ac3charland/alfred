import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Chip } from '@/components/atoms/chip';
import { PickerChip } from '@/components/atoms/picker-chip';
import { DueDateChip } from '@/components/tasks/due-date-chip';
import { PriorityMenu } from '@/components/tasks/priority-select';
import { installSwitchableTouch } from '@/components/tasks/touch-test-utils';

const trigger = <Chip aria-label="Value">value</Chip>;

const PICKERS = [
  {
    name: 'PickerChip',
    title: 'Epic',
    element: (
      <PickerChip
        trigger={trigger}
        sheetTitle="Epic"
        value={null}
        options={[{ value: null, label: 'No epic' }]}
        onSelect={jest.fn()}
      />
    ),
  },
  {
    name: 'DueDateChip',
    title: 'Due date',
    element: (
      <DueDateChip
        dueDate="2025-07-15"
        dueTime={null}
        aria-label="Value"
        onSelect={jest.fn()}
        onClear={jest.fn()}
        onSetTime={jest.fn()}
      />
    ),
  },
  {
    name: 'PriorityMenu',
    title: 'Priority',
    element: (
      <PriorityMenu value={null} onChange={jest.fn()}>
        {trigger}
      </PriorityMenu>
    ),
  },
];

describe.each(PICKERS)('$name on a device that turns out to be touch', ({ element, title }) => {
  let device: ReturnType<typeof installSwitchableTouch>;
  beforeEach(() => {
    device = installSwitchableTouch();
  });
  afterEach(() => {
    device.restore();
  });

  function renderThenSwitch(): HTMLElement {
    render(element);
    const before = screen.getByRole('button', { name: 'Value' });
    act(() => {
      device.becomeTouch();
    });
    return before;
  }

  it('keeps the same trigger node, and it now raises the sheet', async () => {
    const user = userEvent.setup();
    const before = renderThenSwitch();

    expect(screen.getByRole('button', { name: 'Value' })).toBe(before);
    await user.click(before);

    expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it.each(['[Enter]', '[Space]'])('raises the sheet from the keyboard with %s', async (key) => {
    const user = userEvent.setup();
    renderThenSwitch().focus();

    await user.keyboard(key);

    expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument();
  });
});
