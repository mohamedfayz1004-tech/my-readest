import { describe, expect, it } from 'vitest';
import { computeInkRatio } from '@/services/ocr/pdfRender';

const rgba = (pixels: number, fill: (index: number) => number): Uint8ClampedArray => {
  const data = new Uint8ClampedArray(pixels * 4);
  for (let i = 0; i < pixels; i++) {
    const value = fill(i);
    data[i * 4] = value;
    data[i * 4 + 1] = value;
    data[i * 4 + 2] = value;
    data[i * 4 + 3] = 255;
  }
  return data;
};

describe('computeInkRatio', () => {
  it('returns 0 for an all-white image', () => {
    expect(computeInkRatio(rgba(100, () => 255), 10, 10)).toBe(0);
  });

  it('returns 1 for an all-black image', () => {
    expect(computeInkRatio(rgba(100, () => 0), 10, 10)).toBe(1);
  });

  it('returns the fraction of non-white pixels', () => {
    const data = rgba(100, (i) => (i < 25 ? 0 : 255));
    expect(computeInkRatio(data, 10, 10)).toBeCloseTo(0.25, 6);
  });

  it('treats near-white as white', () => {
    expect(computeInkRatio(rgba(10, () => 250), 5, 2)).toBe(0);
  });

  it('returns 0 for an empty image', () => {
    expect(computeInkRatio(new Uint8ClampedArray(0), 0, 0)).toBe(0);
  });
});