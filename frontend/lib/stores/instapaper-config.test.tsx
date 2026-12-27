import { render, screen } from '@testing-library/react';
import * as React from 'react';

import { InstapaperConfigProvider, useInstapaperConfigured } from './instapaper-config';

function Probe() {
  return <p>{useInstapaperConfigured() ? 'configured' : 'not configured'}</p>;
}

describe('useInstapaperConfigured', () => {
  it.each([
    [true, 'configured'],
    [false, 'not configured'],
  ])('reads configured=%s from the provider', (configured, text) => {
    render(
      <InstapaperConfigProvider configured={configured}>
        <Probe />
      </InstapaperConfigProvider>,
    );
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('throws outside the provider, so a harness that forgets it fails loudly', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow(
      'useInstapaperConfigured must be used within an InstapaperConfigProvider',
    );
  });
});
