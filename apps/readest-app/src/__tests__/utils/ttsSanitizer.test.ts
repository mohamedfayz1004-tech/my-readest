import { describe, it, expect } from 'vitest';
import { sanitizeTTSText } from '@/utils/ttsSanitizer';

describe('sanitizeTTSText', () => {
  it('strips bracketed footnote numbers', () => {
    expect(sanitizeTTSText('Hello [12] world')).toBe('Hello world');
    expect(sanitizeTTSText('See [1-3] and [42a]')).toBe('See and');
  });

  it('strips raw URLs', () => {
    expect(sanitizeTTSText('Visit https://example.com now')).toBe('Visit now');
    expect(sanitizeTTSText('http://test.org/page?x=1 here')).toBe('here');
  });

  it('strips repeated divider symbols', () => {
    expect(sanitizeTTSText('Text --- more')).toBe('Text more');
    expect(sanitizeTTSText('*** divider ***')).toBe('divider');
    expect(sanitizeTTSText('___ end ___')).toBe('end');
  });

  it('collapses whitespace', () => {
    expect(sanitizeTTSText('Hello   world')).toBe('Hello world');
    expect(sanitizeTTSText('  leading and trailing  ')).toBe('leading and trailing');
  });

  it('leaves clean text unchanged', () => {
    expect(sanitizeTTSText('Just a normal sentence.')).toBe('Just a normal sentence.');
    expect(sanitizeTTSText('')).toBe('');
  });
});
