import { render, screen } from '@testing-library/react';

import { Input } from './input';

describe('Input', () => {
  it('is at least 44px tall on touch', () => {
    render(<Input aria-label="Email" />);
    expect(screen.getByRole('textbox', { name: 'Email' })).toHaveClass('h-9', 'touch:min-h-11');
  });
});
