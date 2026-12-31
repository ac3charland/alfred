import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Chip } from '@/components/atoms/chip';
import { PickerChip, PickerListItem } from '@/components/atoms/picker-chip';
import { installTouch } from '@/components/tasks/touch-test-utils';

describe('PickerListItem', () => {
  it('marks only the active row with the trailing check', () => {
    render(
      <>
        <PickerListItem active onSelect={jest.fn()}>
          Active row
        </PickerListItem>
        <PickerListItem active={false} onSelect={jest.fn()}>
          Inactive row
        </PickerListItem>
      </>,
    );
    const [active, inactive] = screen.getAllByRole('button');
    expect(active?.querySelector('svg')).not.toBeNull();
    expect(inactive?.querySelector('svg')).toBeNull();
  });

  it('fires onSelect when clicked', async () => {
    const onSelect = jest.fn();
    const user = userEvent.setup();
    render(
      <PickerListItem active={false} onSelect={onSelect}>
        Pick me
      </PickerListItem>,
    );
    await user.click(screen.getByRole('button', { name: 'Pick me' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('PickerChip', () => {
  const options = [
    { value: null, label: 'No folder' },
    { value: 'f1', label: 'Health' },
    { value: 'f2', label: 'Work' },
  ];

  function renderChip(value: string | null, onSelect = jest.fn(), contentClassName?: string) {
    render(
      <PickerChip
        {...(contentClassName === undefined ? {} : { contentClassName })}
        trigger={<Chip aria-label="Folder">Health</Chip>}
        options={options}
        value={value}
        onSelect={onSelect}
      />,
    );
    return onSelect;
  }

  it('opens the option list from the trigger, with the current value ticked', async () => {
    const user = userEvent.setup();
    renderChip('f1');

    await user.click(screen.getByRole('button', { name: 'Folder' }));

    const active = await screen.findByRole('button', { name: 'Health' });
    const inactive = screen.getByRole('button', { name: 'Work' });
    expect(active.querySelector('svg')).not.toBeNull();
    expect(inactive.querySelector('svg')).toBeNull();
  });

  it('selects a value and closes the popover', async () => {
    const user = userEvent.setup();
    const onSelect = renderChip('f1');

    await user.click(screen.getByRole('button', { name: 'Folder' }));
    await user.click(await screen.findByRole('button', { name: 'Work' }));

    expect(onSelect).toHaveBeenCalledWith('f2');
    expect(screen.queryByRole('button', { name: 'Work' })).not.toBeInTheDocument();
  });

  it('keeps its default size unless a caller asks for more room', async () => {
    const user = userEvent.setup();
    renderChip('f1');
    await user.click(screen.getByRole('button', { name: 'Folder' }));

    expect(await screen.findByRole('dialog')).toHaveClass('max-h-[264px]', 'w-[186px]');
  });

  it('takes a content class that overrides the default size', async () => {
    const user = userEvent.setup();
    renderChip('f1', jest.fn(), 'max-h-[360px] w-[300px]');
    await user.click(screen.getByRole('button', { name: 'Folder' }));

    const popover = await screen.findByRole('dialog');
    expect(popover).toHaveClass('max-h-[360px]', 'w-[300px]', 'overflow-y-auto');
    expect(popover).not.toHaveClass('w-[186px]');
  });

  it('passes null through for a clear entry', async () => {
    const user = userEvent.setup();
    const onSelect = renderChip('f1');

    await user.click(screen.getByRole('button', { name: 'Folder' }));
    await user.click(await screen.findByRole('button', { name: 'No folder' }));

    expect(onSelect).toHaveBeenCalledWith(null);
  });
});

describe('PickerChip on touch', () => {
  it('gives each row a 44px floor', () => {
    render(
      <PickerListItem active={false} onSelect={jest.fn()}>
        Health
      </PickerListItem>,
    );
    expect(screen.getByRole('button', { name: 'Health' })).toHaveClass('touch:min-h-11');
  });
});

describe('PickerChip hints', () => {
  it('sets the hint in its own column beside a truncating name', async () => {
    const user = userEvent.setup();
    render(
      <PickerChip
        trigger={<Chip aria-label="Project">ALF</Chip>}
        options={[{ value: 'p1', label: 'Alfred', hint: 'ALF' }]}
        value={null}
        onSelect={jest.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Project' }));

    const popover = await screen.findByRole('dialog');
    expect(within(popover).getByText('Alfred')).toHaveClass('truncate');
    expect(within(popover).getByText('ALF')).toHaveClass('font-mono', 'shrink-0');
  });
});

describe('PickerChip sheet', () => {
  let restoreMatchMedia: (() => void) | undefined;
  afterEach(() => {
    restoreMatchMedia?.();
    restoreMatchMedia = undefined;
  });

  async function open(sheetTitle?: string) {
    const user = userEvent.setup();
    render(
      <PickerChip
        {...(sheetTitle === undefined ? {} : { sheetTitle })}
        trigger={<Chip aria-label="Folder">Health</Chip>}
        options={[{ value: 'f1', label: 'Health' }]}
        value="f1"
        onSelect={jest.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Folder' }));
    return screen.findByRole('dialog');
  }

  it('opens a titled sheet on touch', async () => {
    restoreMatchMedia = installTouch();

    expect(await open('Folder')).toHaveAccessibleName('Folder');
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('stays a popover on touch when it names no sheet title', async () => {
    restoreMatchMedia = installTouch();

    await open();

    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
  });

  it('stays a popover with a mouse', async () => {
    await open('Folder');

    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
  });
});
