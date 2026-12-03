import { describe, expect, it } from 'vitest';
import { DEFAULT_BOOK_LAYOUT } from '@/services/constants';

describe('default reading mode', () => {
  it('opens new books in vertical scroll', () => {
    expect(DEFAULT_BOOK_LAYOUT.scrolled).toBe(true);
    expect(DEFAULT_BOOK_LAYOUT.scrolledDirection).toBe('vertical');
  });
});
