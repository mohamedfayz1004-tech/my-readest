import { describe, expect, it } from 'vitest';
import { normalizeOnlineBoxes } from '@/services/ocr/onlineBoxes';

describe('normalizeOnlineBoxes', () => {
  it('converts permille boxes to canvas px', () => {
    const [b] = normalizeOnlineBoxes([[100, 200, 200, 800]], 1000, 2000, true);
    expect(b).toEqual({ x0: 200, y0: 200, x1: 800, y1: 400 });
  });

  it('detects pixel-space boxes (>1000)', () => {
    const [b] = normalizeOnlineBoxes([[200, 400, 400, 1600]], 1000, 2000);
    expect(b).toEqual({ x0: 400, y0: 200, x1: 1000, y1: 400 });
  });

  it('detects fraction boxes', () => {
    const [b] = normalizeOnlineBoxes([[0.1, 0.2, 0.2, 0.8]], 1000, 2000);
    expect(b).toEqual({ x0: 200, y0: 200, x1: 800, y1: 400 });
  });

  it('detects x-first ordering', () => {
    const [b] = normalizeOnlineBoxes([[200, 100, 800, 200]], 1000, 2000, true);
    expect(b).toEqual({ x0: 200, y0: 200, x1: 800, y1: 400 });
  });
});
