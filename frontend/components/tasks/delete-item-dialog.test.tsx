import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { DeleteItemDialog } from '@/components/tasks/delete-item-dialog';

function renderDialog({
  subtaskCount = 0,
  isCode = false,
}: { subtaskCount?: number; isCode?: boolean } = {}) {
  const onOpenChange = jest.fn();
  const onConfirm = jest.fn();
  render(
    <DeleteItemDialog
      open
      onOpenChange={onOpenChange}
      title="Call the plumber"
      subtaskCount={subtaskCount}
      isCode={isCode}
      onConfirm={onConfirm}
    />,
  );
  return { onOpenChange, onConfirm };
}

describe('DeleteItemDialog', () => {
  it('names the item in its title, so the wrong row can’t be deleted by accident', () => {
    renderDialog();

    expect(screen.getByRole('heading', { name: 'Delete “Call the plumber”?' })).toBeInTheDocument();
  });

  it('says only that a childless item can’t be brought back', () => {
    renderDialog();

    expect(screen.getByRole('dialog')).toHaveAccessibleDescription('This can’t be undone.');
  });

  it.each([
    [1, false, 'Its 1 subtask is deleted with it. This can’t be undone.'],
    [3, false, 'Its 3 subtasks are deleted with it. This can’t be undone.'],
    [1, true, 'Its 1 story is deleted with it. This can’t be undone.'],
    [2, true, 'Its 2 stories are deleted with it. This can’t be undone.'],
  ])('states what goes with it (%i, code: %s)', (subtaskCount, isCode, description) => {
    renderDialog({ subtaskCount, isCode });

    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(description);
  });

  it('starts focus on Cancel, so a stray Return never destroys the item', async () => {
    const user = userEvent.setup();
    const { onConfirm, onOpenChange } = renderDialog();

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.keyboard('[Enter]');

    expect(onConfirm).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('cancels on Escape without confirming', async () => {
    const user = userEvent.setup();
    const { onConfirm, onOpenChange } = renderDialog();

    await user.keyboard('[Escape]');

    expect(onConfirm).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('confirms through the Delete button', async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderDialog();

    await user.click(screen.getByRole('button', { name: 'Delete' }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
