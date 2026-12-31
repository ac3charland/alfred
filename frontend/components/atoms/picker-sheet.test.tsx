import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Chip } from '@/components/atoms/chip';
import { PickerSheet, SheetOptionList, useSheetTrigger } from '@/components/atoms/picker-sheet';

const OPTIONS = [
  { value: null, label: 'No epic' },
  { value: 'e1', label: 'Inbox triage', hint: 'ALF-120' },
  { value: 'e2', label: 'Comms triage', hint: 'ALF-138' },
];

/** A ticked row is the one carrying the check glyph, and says so to assistive tech. */
function isTicked(name: RegExp): boolean {
  const row = screen.getByRole('button', { name });
  const ticked = row.getAttribute('aria-current') === 'true';
  expect(row.querySelector('svg') !== null).toBe(ticked);
  return ticked;
}

describe('SheetOptionList', () => {
  it('lists each option with its hint beside the name', () => {
    render(<SheetOptionList options={OPTIONS} value={null} onSelect={jest.fn()} />);

    const row = screen.getByRole('button', { name: /Inbox triage/ });
    expect(within(row).getByText('ALF-120')).toBeInTheDocument();
  });

  it('gives each row a 44px floor and clamps a long name to two lines', () => {
    render(<SheetOptionList options={OPTIONS} value={null} onSelect={jest.fn()} />);

    expect(screen.getByRole('button', { name: /Inbox triage/ })).toHaveClass('min-h-11');
    expect(screen.getByText('Inbox triage')).toHaveClass(
      'line-clamp-2',
      '[overflow-wrap:anywhere]',
    );
  });

  it('ticks the clear entry when the value is null', () => {
    render(<SheetOptionList options={OPTIONS} value={null} onSelect={jest.fn()} />);

    expect(isTicked(/No epic/)).toBe(true);
    expect(isTicked(/Inbox triage/)).toBe(false);
  });

  it('ticks nothing when the value is undefined', () => {
    render(<SheetOptionList options={OPTIONS} value={undefined} onSelect={jest.fn()} />);

    expect(isTicked(/No epic/)).toBe(false);
    expect(isTicked(/Inbox triage/)).toBe(false);
  });

  it('reports the picked value', async () => {
    const user = userEvent.setup();
    const onSelect = jest.fn();
    render(<SheetOptionList options={OPTIONS} value="e1" onSelect={onSelect} />);

    await user.click(screen.getByRole('button', { name: /Comms triage/ }));
    await user.click(screen.getByRole('button', { name: /No epic/ }));

    expect(onSelect.mock.calls).toEqual([['e2'], [null]]);
  });

  it('draws a divider after the named index', () => {
    render(
      <SheetOptionList options={OPTIONS} value={null} onSelect={jest.fn()} separatorAfter={0} />,
    );

    expect(screen.getByRole('separator').previousElementSibling).toHaveTextContent('No epic');
  });
});

describe('PickerSheet', () => {
  it('is a dialog named for its title, with a close button', async () => {
    const user = userEvent.setup();
    const onOpenChange = jest.fn();
    render(
      <PickerSheet open onOpenChange={onOpenChange} title="Epic">
        <p>rows</p>
      </PickerSheet>,
    );

    const sheet = screen.getByRole('dialog', { name: 'Epic' });
    await user.click(within(sheet).getByRole('button', { name: 'Close' }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('marks its dimmed area as part of the floating layer, so a press there dismisses only it', () => {
    render(
      <PickerSheet open onOpenChange={jest.fn()} title="Epic">
        <p>rows</p>
      </PickerSheet>,
    );

    expect(document.querySelector('[data-floating-layer]')).not.toBeNull();
  });

  it('keeps a mouse press or a key inside it from reaching a draggable ancestor', async () => {
    const user = userEvent.setup();
    const onMouseDown = jest.fn();
    const onKeyDown = jest.fn();
    render(
      // Events from a portal still bubble through the React tree to the row that owns it.
      <div role="presentation" onMouseDown={onMouseDown} onKeyDown={onKeyDown}>
        <PickerSheet open onOpenChange={jest.fn()} title="Epic">
          <p>rows</p>
        </PickerSheet>
      </div>,
    );

    await user.pointer({ keys: '[MouseLeft]', target: screen.getByText('rows') });
    await user.keyboard('[Space]');

    expect(onMouseDown).not.toHaveBeenCalled();
    expect(onKeyDown).not.toHaveBeenCalled();
  });

  // The dialog's scroll lock listens on `document` for where each swipe starts; one it never
  // hears of is read as a pull past the top of the list, and cancelled.
  it('lets a touch inside it reach the document, so its list can be swiped', () => {
    const onDocumentTouch = jest.fn();
    document.addEventListener('touchstart', onDocumentTouch);
    render(
      <PickerSheet open onOpenChange={jest.fn()} title="Epic">
        <p>rows</p>
      </PickerSheet>,
    );

    // `user.pointer`'s touch keys fire pointer events only, never `touchstart`.
    fireEvent.touchStart(screen.getByText('rows'), {
      changedTouches: [{ clientX: 0, clientY: 0 }],
    });

    // Removed before asserting, so a failure can't leave the listener behind for later tests.
    document.removeEventListener('touchstart', onDocumentTouch);
    expect(onDocumentTouch).toHaveBeenCalled();
  });
});

describe('useSheetTrigger', () => {
  function Harness() {
    const sheet = useSheetTrigger(true);
    return (
      <>
        <Chip aria-label="Epic" {...sheet.triggerProps}>
          ALF-120
        </Chip>
        {sheet.sheetProps !== null && (
          <PickerSheet {...sheet.sheetProps} title="Epic">
            <SheetOptionList options={OPTIONS} value="e1" onSelect={sheet.close} />
          </PickerSheet>
        )}
      </>
    );
  }

  it('opens from its trigger and closes on a pick, handing focus back', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Epic' }));
    await user.click(screen.getByRole('button', { name: /Comms triage/ }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Epic' })).toHaveFocus();
    });
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Epic' }));
    await user.keyboard('[Escape]');

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
