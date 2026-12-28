'use client';

import * as React from 'react';

import { TextField, type TextFieldProperties } from '@/components/atoms/text-field';
import type { AddHandleInput } from '@/lib/api-client';

const BY_KIND = {
  email: { type: 'email', inputMode: 'email', placeholder: 'dana@example.com' },
  phone: { type: 'tel', inputMode: 'tel', placeholder: '+1 555 010 2233' },
} as const;

/**
 * The field a handle is typed into, shared by both editors. A handle is matched exactly against a
 * sender, so a phone keyboard must not capitalise or "correct" it — a mistyped one silently stops
 * resolving. Its form is `noValidate`: the server judges the address, not the browser.
 */
export function HandleInput({
  kind,
  ...properties
}: TextFieldProperties & { kind: AddHandleInput['kind'] }) {
  return (
    <TextField
      {...BY_KIND[kind]}
      autoCapitalize="none"
      autoCorrect="off"
      autoComplete="off"
      spellCheck={false}
      enterKeyHint="done"
      {...properties}
    />
  );
}
