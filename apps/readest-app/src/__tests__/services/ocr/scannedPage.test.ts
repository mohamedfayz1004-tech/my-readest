import { describe, expect, it } from 'vitest';
import {
  classifyTextLayer,
  orderScore,
  profileTextLayer,
  unionArea,
} from '@/services/ocr/scannedPage';
import type { TextLayerItem } from '@/services/ocr/types';

const PAGE = { width: 100, height: 100 };

const gridItems = (count: number, text = 'word'): TextLayerItem[] =>
  Array.from({ length: count }, (_, i) => ({
    str: text,
    x: (i % 5) * 18,
    y: Math.floor(i / 5) * 12,
    width: 14,
    height: 8,
  }));

describe('text-layer usability classification', () => {
  it('classifies an absent layer as empty', () => {
    const profile = profileTextLayer({
      items: [],
      pageArea: PAGE,
      inkRatio: 0.5,
      expectedScripts: ['latin'],
    });
    expect(profile.class).toBe('empty');
  });

  it('classifies a replacement-character layer as corrupted', () => {
    const items = gridItems(20, '\uFFFD');
    const profile = profileTextLayer({
      items,
      pageArea: PAGE,
      inkRatio: 0.5,
      expectedScripts: ['latin'],
    });
    expect(profile.class).toBe('corrupted');
    expect(profile.replacementRatio).toBeGreaterThan(0.05);
  });

  it('classifies a high-ink layer with too few words as sparse', () => {
    const profile = profileTextLayer({
      items: gridItems(3, 'scanned'),
      pageArea: PAGE,
      inkRatio: 0.5,
      expectedScripts: ['latin'],
    });
    expect(profile.class).toBe('sparse');
  });

  it('classifies a shuffled layer as misordered', () => {
    const items = gridItems(20).reverse();
    const profile = profileTextLayer({
      items,
      pageArea: PAGE,
      inkRatio: 0.5,
      expectedScripts: ['latin'],
    });
    expect(profile.orderScore).toBeLessThan(0.6);
    expect(profile.class).toBe('misordered');
  });

  it('keeps a dense, ordered layer usable', () => {
    const profile = profileTextLayer({
      items: gridItems(20),
      pageArea: PAGE,
      inkRatio: 0.5,
      expectedScripts: ['latin'],
    });
    expect(profile.class).toBe('usable');
  });

  it('keeps a short but valid title page on the text layer', () => {
    // Few words, but a mostly-white page: not sparse, so it stays usable.
    const profile = profileTextLayer({
      items: gridItems(5, 'Title'),
      pageArea: PAGE,
      inkRatio: 0.01,
      expectedScripts: ['latin'],
    });
    expect(profile.class).toBe('usable');
  });

  it('measures script fraction against the expected script', () => {
    const profile = profileTextLayer({
      items: gridItems(20, 'مرحبا'),
      pageArea: PAGE,
      inkRatio: 0.5,
      expectedScripts: ['arabic'],
    });
    expect(profile.scriptFrac).toBeCloseTo(1, 6);
  });
});

describe('geometry helpers', () => {
  it('computes the union area of overlapping boxes', () => {
    const area = unionArea([
      { x0: 0, y0: 0, x1: 10, y1: 10 },
      { x0: 5, y0: 5, x1: 15, y1: 15 },
    ]);
    expect(area).toBe(175);
  });

  it('scores a perfectly ordered list as 1', () => {
    expect(orderScore(gridItems(10))).toBe(1);
  });

  it('classifyTextLayer honours the empty threshold', () => {
    expect(
      classifyTextLayer({
        itemCount: 0,
        charCount: 0,
        wordCount: 0,
        alnumRatio: 0,
        replacementRatio: 0,
        controlRatio: 0,
        scriptFrac: 0,
        bboxCoverage: 0,
        orderScore: 1,
        inkRatio: 0,
        presentationFormsRatio: 0,
        arabicAvgTokenLength: 0,
        arabicLtrRunRatio: 0,
      }),
    ).toBe('empty');
  });

  it('classifies Arabic presentation forms as corrupted', () => {
    const base = {
      itemCount: 5,
      charCount: 100,
      wordCount: 5,
      alnumRatio: 1,
      replacementRatio: 0,
      controlRatio: 0,
      scriptFrac: 1,
      bboxCoverage: 1,
      orderScore: 1,
      inkRatio: 0.1,
      arabicAvgTokenLength: 5,
      arabicLtrRunRatio: 0,
    };
    expect(classifyTextLayer({ ...base, presentationFormsRatio: 0.2 })).toBe('corrupted');
  });

  it('classifies visual LTR Arabic runs as misordered', () => {
    const base = {
      itemCount: 5,
      charCount: 100,
      wordCount: 20,
      alnumRatio: 1,
      replacementRatio: 0,
      controlRatio: 0,
      scriptFrac: 1,
      bboxCoverage: 1,
      orderScore: 1,
      inkRatio: 0.1,
      presentationFormsRatio: 0,
      arabicAvgTokenLength: 5,
    };
    expect(classifyTextLayer({ ...base, arabicLtrRunRatio: 0.8 })).toBe('misordered');
  });
});
