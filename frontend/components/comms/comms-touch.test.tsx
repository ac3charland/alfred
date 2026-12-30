import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import {
  makeCommAccount,
  makeCommCorrection,
  makeCommHandle,
  makeCommMessage,
  makeCommPerson,
} from '@/lib/comms/fixtures';
import { TOUCH_QUERY } from '@/lib/hooks/use-media-query';
import { renderWithProviders } from '@/lib/test-utils';
import type { CommPersonWithHandles } from '@/lib/types';

import { AddSenderDialog } from './add-sender-dialog';
import { CommsHeader } from './comms-header';
import { CommsPeopleView } from './comms-people-view';
import { ExampleCard } from './example-card';
import { FyiShelf } from './fyi-shelf';
import { detailClass, rowAskClass, rowSenderClass } from './message-row.styles';
import { PurgePanel } from './purge-panel';
import { RowVerbs } from './row-verbs';

jest.mock('@/lib/api-client');

/**
 * What comms does differently on a phone. jsdom has no layout, so the sizing and wrapping rules
 * are pinned as the classes that carry them.
 */

const EMAIL = 'a.very.long.address.indeed@subsidiary.example.com';

function dana(): CommPersonWithHandles {
  const row = makeCommPerson('Dana Whitfield');
  return { ...row, comm_handles: [makeCommHandle(row.id, EMAIL)] };
}

function renderPeople() {
  return renderWithProviders(<CommsPeopleView />, { commsSettings: { people: [dana()] } });
}

function onTouch(matches: boolean) {
  const stub = globalThis.matchMedia;
  return jest
    .spyOn(globalThis, 'matchMedia')
    .mockImplementation((query) =>
      Object.assign(stub(query), { matches: matches && query === TOUCH_QUERY }),
    );
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('a handle chip', () => {
  it('breaks a long address inside the chip and keeps its remove control', () => {
    renderPeople();
    const text = screen.getByText(EMAIL);
    expect(text).toHaveClass('min-w-0', '[overflow-wrap:anywhere]');
    expect(text.closest('li')).toHaveClass('min-w-0', 'max-w-full', 'touch:min-h-11', 'touch:px-3');
    expect(screen.getByRole('button', { name: `Remove ${EMAIL}` })).toHaveClass('shrink-0');
  });
});

describe('the person card', () => {
  it('holds the trash clear of the priority chip on touch', () => {
    renderPeople();
    const trash = screen.getByRole('button', { name: 'Remove Dana Whitfield' });
    expect(trash.parentElement).toHaveClass('touch:gap-4');
  });

  it('marks the name as editable on touch only', () => {
    renderPeople();
    const name = screen.getByRole('button', { name: 'Dana Whitfield' });
    expect(name.querySelector('svg')).toHaveClass('hidden', 'touch:block');
  });

  it('lets the page header wrap on touch', () => {
    renderPeople();
    const button = screen.getByRole('button', { name: 'New person' });
    expect(button.parentElement).toHaveClass('touch:flex-wrap');
  });
});

describe('the handle editors', () => {
  it.each([
    ['Email', 'email'],
    ['Phone', 'tel'],
  ])('asks for the %s keyboard in the card form', async (toggle, type) => {
    const user = userEvent.setup();
    renderPeople();
    await user.click(screen.getByRole('button', { name: 'Add handle' }));
    await user.click(screen.getByRole('button', { name: toggle }));

    const input = screen.getByLabelText('New handle for Dana Whitfield');
    expect(input).toHaveAttribute('type', type);
    expect(input).toHaveAttribute('inputmode', type);
    expect(input).toHaveAttribute('autocapitalize', 'none');
    expect(input).toHaveAttribute('autocorrect', 'off');
    expect(input).toHaveAttribute('enterkeyhint', 'done');
    expect(input).toHaveClass('min-w-0', 'touch:order-first', 'touch:basis-full');
    expect(input.closest('form')).toHaveClass('flex-wrap');
    // The server judges the address; the browser's own check must not block the submit.
    expect(input.closest('form')).toHaveAttribute('novalidate');
  });

  it('gives the create dialog the same input, in a row that can shrink', async () => {
    const user = userEvent.setup();
    renderPeople();
    await user.click(screen.getByRole('button', { name: 'New person' }));

    const input = screen.getByLabelText('Handle 1');
    expect(input).toHaveAttribute('type', 'email');
    expect(input).toHaveAttribute('autocapitalize', 'none');
    expect(input).toHaveClass('min-w-0');
    expect(input.parentElement).toHaveClass('touch:gap-3');
    expect(screen.getByRole('button', { name: 'Remove handle 1' })).toHaveClass('shrink-0');
    expect(screen.getByLabelText('Name')).toHaveAttribute('autocapitalize', 'words');
  });
});

describe('the add-sender dialog', () => {
  function open(senderName: string | null) {
    const message = makeCommMessage(makeCommAccount('RealPlay').id, {
      sender_name: senderName,
    });
    renderWithProviders(<AddSenderDialog message={message} onOpenChange={jest.fn()} />);
  }

  it('leaves a prefilled name alone on touch, focusing the dialog instead', () => {
    onTouch(true);
    open('Dana Whitfield');
    expect(screen.getByLabelText('Name')).not.toHaveFocus();
    expect(screen.getByRole('dialog')).toHaveFocus();
  });

  it('focuses an empty name on touch, and a prefilled one with a mouse', () => {
    onTouch(true);
    open(null);
    expect(screen.getByLabelText('Name')).toHaveFocus();
  });

  it('focuses the name with a mouse', () => {
    open('Dana Whitfield');
    expect(screen.getByLabelText('Name')).toHaveFocus();
  });
});

describe('the purge panel', () => {
  it('spaces the destructive button on touch and leaves a message id as typed', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PurgePanel />);
    expect(screen.getByRole('button', { name: 'Purge' }).parentElement).toHaveClass('touch:gap-3');

    await user.click(screen.getByRole('button', { name: 'One message' }));
    const input = screen.getByLabelText('Message id to purge');
    expect(input).toHaveAttribute('autocapitalize', 'none');
    expect(input).toHaveAttribute('autocorrect', 'off');
  });
});

describe('a queue row on a phone', () => {
  it('truncates a long sender and breaks long text in the detail', () => {
    expect(rowSenderClass).toContain('min-w-0 max-w-full truncate');
    expect(detailClass).toContain('[overflow-wrap:anywhere]');
  });

  it('gives the ask two lines on touch', () => {
    expect(rowAskClass).toContain('truncate');
    expect(rowAskClass).toContain('touch:whitespace-normal');
    expect(rowAskClass).toContain('touch:line-clamp-2');
  });

  it('writes out why the source cannot be opened', () => {
    renderWithProviders(
      <RowVerbs
        link={{ label: 'Open in Mail', href: undefined, unavailable: 'No message id.' }}
        linkRef={React.createRef<HTMLAnchorElement>()}
        currentTier="asap"
        handlers={{
          makeInboxItem: jest.fn(),
          notReplying: jest.fn(),
          changeTier: jest.fn(),
          reclassify: jest.fn(),
          addSender: jest.fn(),
        }}
        tierMenuOpen={false}
        onTierMenuOpenChange={jest.fn()}
      />,
    );
    expect(screen.getByText('No message id.')).toHaveClass('hidden', 'touch:block');
  });

  it('makes the whole FYI line the shelf toggle', () => {
    renderWithProviders(<FyiShelf count={2}>rows</FyiShelf>);
    expect(screen.getByRole('button', { name: /FYI/ })).toHaveClass(
      'touch:self-stretch',
      'touch:text-left',
    );
  });

  it('lines the account dots up with the heading on touch', () => {
    renderWithProviders(
      <CommsHeader
        accounts={[makeCommAccount('RealPlay')]}
        messages={[]}
        health={undefined}
        now={new Date(2026, 8, 9)}
      />,
    );
    expect(screen.getByTestId('account-dots').parentElement).toHaveClass('touch:items-start');
  });
});

describe('an example card', () => {
  it('wraps its sender, account and subject on touch', () => {
    renderWithProviders(
      <ExampleCard correction={makeCommCorrection({ subject: 'Intro request' })} />,
    );
    expect(screen.getByText(/Intro request/).parentElement).toHaveClass(
      'touch:whitespace-normal',
      'touch:line-clamp-3',
      'touch:[overflow-wrap:anywhere]',
    );
  });
});
