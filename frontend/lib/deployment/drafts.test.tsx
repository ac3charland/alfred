import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import { DraftTracker } from './drafts';

let tracker: DraftTracker;
let stop: () => void;

beforeEach(() => {
  tracker = new DraftTracker();
  stop = tracker.start();
});

afterEach(() => {
  stop();
});

/** A controlled field, the way every field in the app is written: Enter submits and clears it. */
function Field({
  initial = '',
  ...properties
}: { initial?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const [value, setValue] = React.useState(initial);
  return (
    <input
      aria-label="field"
      {...properties}
      value={value}
      onChange={(event) => {
        setValue(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') setValue('');
      }}
    />
  );
}

function CaptureLike() {
  const [value, setValue] = React.useState('');
  return (
    <textarea
      aria-label="field"
      role="combobox"
      aria-expanded={false}
      aria-controls="list"
      value={value}
      onChange={(event) => {
        setValue(event.target.value);
      }}
    />
  );
}

const field = () => screen.getByLabelText('field');

it('has no draft on a page nobody has typed into, prefilled fields included', () => {
  render(<Field initial="Existing title" />);
  expect(tracker.hasDraft()).toBe(false);
});

it('holds a draft from the first character until the field is submitted', async () => {
  const user = userEvent.setup();
  render(<Field />);
  await user.type(field(), 'call mum');
  expect(tracker.hasDraft()).toBe(true);
  await user.keyboard('{Enter}');
  expect(tracker.hasDraft()).toBe(false);
});

it('measures a prefilled field against what it held before the edit', async () => {
  const user = userEvent.setup();
  render(<Field initial="abc" />);
  await user.type(field(), 'd');
  expect(tracker.hasDraft()).toBe(true);
  await user.keyboard('{Backspace}');
  expect(tracker.hasDraft()).toBe(false);
});

it('counts the capture box, a textarea that carries the combobox role', async () => {
  const user = userEvent.setup();
  render(<CaptureLike />);
  await user.type(field(), 'half a thought');
  expect(tracker.hasDraft()).toBe(true);
});

it.each([
  ['a search field', { type: 'search' }],
  ['a search combobox', { role: 'combobox', 'aria-expanded': false, 'aria-controls': 'list' }],
])('ignores %s: a query is not work to lose', async (_name, properties) => {
  const user = userEvent.setup();
  render(<Field {...properties} />);
  await user.type(field(), 'milk');
  expect(tracker.hasDraft()).toBe(false);
});

it('drops the draft of a field that closed', async () => {
  const user = userEvent.setup();
  const { unmount } = render(<Field />);
  await user.type(field(), 'draft');
  unmount();
  expect(tracker.hasDraft()).toBe(false);
});

it('believes a field that states whether it is unsaved over its own comparison', async () => {
  const user = userEvent.setup();
  const { rerender } = render(<Field data-unsaved={true} />);
  // Never typed into — a restored version, say — but it says it is unsaved.
  expect(tracker.hasDraft()).toBe(true);
  await user.type(field(), 'text');
  // Saved in place: the text stays, and the field says it is safe.
  rerender(<Field data-unsaved={false} />);
  expect(tracker.hasDraft()).toBe(false);
});

it('remembers when the owner last pressed or typed', async () => {
  const user = userEvent.setup();
  render(<Field />);
  expect(tracker.lastActivityAt).toBe(0);
  await act(async () => {
    await user.click(field());
  });
  expect(Date.now() - tracker.lastActivityAt).toBeLessThan(5000);
});
