import { describe, expect, it } from 'vitest';
import { normalizeOnlineBoxes, type RawBox } from '@/services/ocr/onlineBoxes';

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

  it('ignores near-square boxes in axis-swap vote', () => {
    // 3 wide lines + 2 tall-narrow boxes + 2 near-square boxes (w=49, h=51).
    // Under OLD rules near-squares (w < h) vote xFirst -> yFirst=3, xFirst=4 -> swap=true (wrong).
    // Under NEW rules near-squares abstain -> yFirst=3, xFirst=2 -> swap=false (correct).
    const boxes: RawBox[] = [
      [100, 200, 120, 800],  // wide line: h=20, w=600 -> yFirst
      [150, 100, 170, 900],  // wide line: h=20, w=800 -> yFirst
      [200, 300, 220, 700],  // wide line: h=20, w=400 -> yFirst
      [100, 200, 250, 220],  // tall narrow: h=150, w=20 -> xFirst
      [300, 200, 450, 220],  // tall narrow: h=150, w=20 -> xFirst
      [100, 200, 151, 249],  // near-square: h=51, w=49 -> abstain (new), xFirst (old)
      [200, 200, 251, 249],  // near-square: h=51, w=49 -> abstain (new), xFirst (old)
    ];
    const [b] = normalizeOnlineBoxes(boxes, 1000, 2000, true);
    // No swap: first box [100,200,120,800] -> x0=200, y0=200, x1=800, y1=240
    expect(b).toEqual({ x0: 200, y0: 200, x1: 800, y1: 240 });
  });
});
