import { render, screen } from '@testing-library/react';

import { NewEpicDialog } from './new-epic-dialog';

describe('NewEpicDialog — phone keyboard', () => {
  it('labels the return key on the name', () => {
    render(
      <NewEpicDialog
        open
        onOpenChange={jest.fn()}
        projectName="Alfred"
        onCreateEpic={jest.fn()}
        onCreated={jest.fn()}
      />,
    );
    expect(screen.getByLabelText('Epic name')).toHaveAttribute('enterkeyhint', 'done');
  });
});
