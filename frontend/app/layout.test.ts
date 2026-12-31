import { viewport } from './layout';

jest.mock('next/font/local', () => () => ({ variable: 'font' }));
jest.mock('./globals.css', () => ({}));

describe('viewport', () => {
  it('covers the safe areas so env() insets are live, in the dark chrome', () => {
    expect(viewport).toEqual({
      width: 'device-width',
      initialScale: 1,
      viewportFit: 'cover',
      themeColor: '#0a0e17',
      colorScheme: 'dark',
    });
  });
});
