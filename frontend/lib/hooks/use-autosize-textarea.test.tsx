import { render, screen } from '@testing-library/react';
import * as React from 'react';

import { useAutosizeTextarea } from './use-autosize-textarea';

function Box({ value, ...options }: { value: string; held?: boolean; enabled?: boolean }) {
  const reference = React.useRef<HTMLTextAreaElement>(null);
  useAutosizeTextarea(reference, value, options);
  return <textarea ref={reference} aria-label="box" value={value} readOnly />;
}

describe('useAutosizeTextarea', () => {
  let scrollHeight: jest.SpyInstance;
  beforeEach(() => {
    scrollHeight = jest
      .spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get')
      .mockReturnValue(120);
  });
  afterEach(() => {
    scrollHeight.mockRestore();
  });

  it('pins the textarea to its content height, and refits when the value changes', () => {
    const { rerender } = render(<Box value="a" />);
    expect(screen.getByRole('textbox').style.height).toBe('120px');
    scrollHeight.mockReturnValue(200);
    rerender(<Box value="a longer draft" />);
    expect(screen.getByRole('textbox').style.height).toBe('200px');
  });

  it('keeps the last height while held', () => {
    const { rerender } = render(<Box value="a" />);
    scrollHeight.mockReturnValue(40);
    rerender(<Box value="" held />);
    expect(screen.getByRole('textbox').style.height).toBe('120px');
  });

  it('leaves the height alone when disabled', () => {
    render(<Box value="a" enabled={false} />);
    expect(screen.getByRole('textbox').style.height).toBe('');
  });
});
