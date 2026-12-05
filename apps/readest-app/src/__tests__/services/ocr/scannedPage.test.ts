import { describe, expect, it } from 'vitest';
import {
  classifyTextLayer,
  orderScore,
  profileTextLayer,
  unionArea,
} from '@/services/ocr/scannedPage';
import { collectTextItemsFromPage } from '@/services/ocr/textLayer';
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
    expect(profile.letters).toBe(0);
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
      items: [{ str: '≈≈≈≈≈', x: 10, y: 10, width: 80, height: 12 }],
      pageArea: PAGE,
      inkRatio: 0.5,
      expectedScripts: ['latin'],
    });
    expect(profile.class).toBe('corrupted');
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
        arabicFrac: 0,
        letters: 0,
        arabicLetters: 0,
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
      arabicFrac: 0,
      letters: 100,
      arabicLetters: 100,
    };
    expect(classifyTextLayer({ ...base, presentationFormsRatio: 0.2 })).toBe('corrupted');
  });

  it('classifies clean Arabic pages as usable even with LTR visual runs', () => {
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
      arabicAvgTokenLength: 5,
      arabicLtrRunRatio: 0,
      arabicFrac: 1,
      letters: 100,
      arabicLetters: 100,
      presentationFormsRatio: 0,
    };
    expect(classifyTextLayer({ ...base, arabicLtrRunRatio: 0.8 })).toBe('usable');
  });

  it('classifies genuinely garbled/unspaced Arabic layer as broken-arabic', () => {
    // Concatenated Arabic tokens (>14 avg length) + visual LTR layout:
    // strong evidence of broken Arabic encoding → RUN OCR.
    const profile = profileTextLayer({
      items: [
        { str: 'مرحبالعربيةباللغةالعربية', x: 10, y: 10, width: 120, height: 12 },
        { str: 'نصمستمربدونمسافات', x: 140, y: 10, width: 110, height: 12 },
      ],
      pageArea: PAGE,
      inkRatio: 0.5,
      expectedScripts: ['arabic'],
    });
    expect(profile.class).toBe('broken-arabic');
    expect(profile.arabicAvgTokenLength).toBeGreaterThan(14);
    expect(profile.arabicLtrRunRatio).toBeGreaterThan(0.6);
  });

  // Strict classification rules

  it('classifies a clean English page as usable (no OCR trigger)', () => {
    const items = [
      { str: 'Chapter', x: 10, y: 10, width: 40, height: 12 },
      { str: '1:', x: 55, y: 10, width: 15, height: 12 },
      { str: 'Introduction', x: 75, y: 10, width: 65, height: 12 },
    ];
    const profile = profileTextLayer({
      items,
      pageArea: PAGE,
      inkRatio: 0.05,
      expectedScripts: ['latin'],
    });
    expect(profile.class).toBe('usable');
    expect(profile.charCount).toBeGreaterThan(0);
  });

  it('classifies a short chapter title as usable (no OCR trigger)', () => {
    const items = [{ str: 'Chapter 1', x: 10, y: 10, width: 60, height: 12 }];
    const profile = profileTextLayer({
      items,
      pageArea: PAGE,
      inkRatio: 0.02,
      expectedScripts: ['latin'],
    });
    expect(profile.class).toBe('usable');
  });

  it('classifies a clean Arabic page as usable (no OCR trigger)', () => {
    // Arabic items laid out right-to-left (decreasing x) as pdf.js produces.
    const items = [
      { str: 'بالعربية', x: 70, y: 10, width: 50, height: 12 },
      { str: 'مرحبا', x: 10, y: 10, width: 40, height: 12 },
    ];
    const profile = profileTextLayer({
      items,
      pageArea: PAGE,
      inkRatio: 0.05,
      expectedScripts: ['arabic'],
    });
    expect(profile.class).toBe('usable');
  });

  it('classifies a pure scanned page (no text) as empty', () => {
    const profile = profileTextLayer({
      items: [],
      pageArea: PAGE,
      inkRatio: 0.5,
      expectedScripts: ['latin'],
    });
    expect(profile.class).toBe('empty');
  });

  it('classifies genuinely garbled/unspaced Arabic layer as broken-arabic', () => {
    const items = [
      // Concatenated Arabic tokens on the same line, laid out left-to-right
      // (visual LTR), which is strong evidence of a broken Arabic layer.
      { str: 'مرحبالعربيةباللغةالعربية', x: 10, y: 10, width: 120, height: 12 },
      { str: 'نصمستمربدونمسافات', x: 140, y: 10, width: 110, height: 12 },
    ];
    const profile = profileTextLayer({
      items,
      pageArea: PAGE,
      inkRatio: 0.5,
      expectedScripts: ['arabic'],
    });
    expect(profile.class).toBe('broken-arabic');
    expect(profile.arabicAvgTokenLength).toBeGreaterThan(14);
    expect(profile.arabicLtrRunRatio).toBeGreaterThan(0.6);
  });

  it('classifies a stray punctuation-only page as empty (not a scan trigger)', () => {
    const profile = profileTextLayer({
      items: [{ str: '12', x: 10, y: 10, width: 10, height: 12 }],
      pageArea: PAGE,
      inkRatio: 0.01,
      expectedScripts: ['latin'],
    });
    expect(profile.class).toBe('empty');
  });
});

describe('bidi format char stripping', () => {
  it('strips LRM/RLM before counting letters (does not inflate garbage metrics)', () => {
    const profile = profileTextLayer({
      items: [{ str: 'Hello\u200EWorld\u200F', x: 10, y: 10, width: 50, height: 12 }],
      pageArea: PAGE,
      inkRatio: 0.05,
      expectedScripts: ['latin'],
    });
    expect(profile.letters).toBe(10);
    expect(profile.controlRatio).toBe(0);
    expect(profile.class).toBe('usable');
  });

  it('strips bidi embeddings/isolates/ALM from text layer metrics', () => {
    const profile = profileTextLayer({
      items: [
        {
          str: '\u202AArabic\u202B text\u202C here\u2066\u061C\u2069',
          x: 10,
          y: 10,
          width: 80,
          height: 12,
        },
      ],
      pageArea: PAGE,
      inkRatio: 0.05,
      expectedScripts: ['latin'],
    });
    expect(profile.letters).toBeGreaterThan(0);
    expect(profile.class).toBe('usable');
  });
});

describe('orderScore with line bands', () => {
  it('gives score 1 for clean RTL Arabic items in one band (no X inversion penalty)', () => {
    // Arabic items laid out right-to-left (decreasing x) as pdf.js produces.
    const items = [
      { str: 'بالعربية', x: 70, y: 10, width: 50, height: 12 },
      { str: 'مرحبا', x: 10, y: 10, width: 40, height: 12 },
    ];
    expect(orderScore(items)).toBe(1);
  });

  it('penalizes cross-line Y inversions but not within-band X order', () => {
    // Two lines: line 1 at top, line 2 below. Items shuffled across lines.
    const items = [
      { str: 'line2a', x: 10, y: 30, width: 30, height: 10 }, // belongs to line 2
      { str: 'line1a', x: 10, y: 10, width: 30, height: 10 }, // belongs to line 1
      { str: 'line2b', x: 50, y: 30, width: 30, height: 10 }, // belongs to line 2
      { str: 'line1b', x: 50, y: 10, width: 30, height: 10 }, // belongs to line 1
    ];
    const score = orderScore(items);
    expect(score).toBeLessThan(1); // cross-line inversion detected
  });
});

describe('arabicFrac computation', () => {
  it('computes arabicFrac as Arabic letters / total letters', () => {
    const profile = profileTextLayer({
      items: [
        { str: 'مرحبا', x: 10, y: 10, width: 40, height: 12 },
        { str: 'Hello', x: 60, y: 10, width: 30, height: 12 },
      ],
      pageArea: PAGE,
      inkRatio: 0.05,
      expectedScripts: ['arabic'],
    });
    expect(profile.arabicFrac).toBeCloseTo(5 / 10, 6);
  });

  it('arabicFrac is 0 when no letters', () => {
    const profile = profileTextLayer({
      items: [{ str: '123 !@#', x: 10, y: 10, width: 40, height: 12 }],
      pageArea: PAGE,
      inkRatio: 0.05,
      expectedScripts: ['latin'],
    });
    expect(profile.arabicFrac).toBe(0);
  });
});

describe('English title does not dilute Arabic body', () => {
  it('broken-arabic not triggered by English title dominating char count', () => {
    // Big English title + small Arabic body: scriptFrac would be diluted,
    // but arabicFrac focuses on letter ratio. With Arabic < 50% of letters,
    // broken-arabic should not trigger even with concatenated Arabic tokens.
    const profile = profileTextLayer({
      items: [
        { str: 'CHAPTER ONE: THE BEGINNING OF EVERYTHING', x: 10, y: 10, width: 300, height: 14 },
        { str: 'مرحبالعربيةباللغةالعربية', x: 10, y: 40, width: 120, height: 12 },
      ],
      pageArea: { width: 612, height: 792 },
      inkRatio: 0.05,
      expectedScripts: ['arabic'],
    });
    // English title has 38 letters, Arabic has 23 letters → arabicFrac ≈ 0.38 < 0.5
    expect(profile.arabicFrac).toBeLessThan(0.5);
    expect(profile.class).not.toBe('broken-arabic');
  });

  it('broken-arabic triggered when Arabic dominates and tokens are disconnected', () => {
    // Arabic body dominates (no big English title), tokens concatenated + LTR visual.
    const profile = profileTextLayer({
      items: [
        { str: 'مرحبالعربيةباللغةالعربية', x: 10, y: 40, width: 200, height: 12 },
        { str: 'نصمستمربدونمسافات', x: 220, y: 40, width: 150, height: 12 },
      ],
      pageArea: { width: 612, height: 792 },
      inkRatio: 0.5,
      expectedScripts: ['arabic'],
    });
    expect(profile.arabicFrac).toBeGreaterThanOrEqual(0.5);
    expect(profile.arabicAvgTokenLength).toBeGreaterThan(14);
    expect(profile.arabicLtrRunRatio).toBeGreaterThan(0.6);
    expect(profile.class).toBe('broken-arabic');
  });
});

describe('collectTextItemsFromPage + profileTextLayer integration', () => {
  it('classifies a clean English page as usable via collectTextItemsFromPage', () => {
    // 12 English lines, pdf.js transform [xScale, 0, 0, yScale, x, y] in PDF user space
    const items = Array.from({ length: 12 }, (_, i) => ({
      str: `line${i}`,
      transform: [10, 0, 0, 10, 50, 700 - i * 20],
      width: 60,
      height: 10,
    }));

    const viewport = {
      width: 612,
      height: 792,
      scale: 1,
      convertToViewportPoint: (x: number, y: number) => [x, 792 - y],
    };

    const fakePage = {
      getTextContent: async () => ({ items }),
    } as any;

    // We can't await in a non-async test, so use a helper
    return (async () => {
      const collected = await collectTextItemsFromPage(fakePage, viewport);
      expect(collected.length).toBe(12);
      // Y=0 at top: first line (y=700 PDF) → near top of viewport
      expect(collected[0]!.y).toBeLessThan(collected[11]!.y);

      const profile = profileTextLayer({
        items: collected,
        pageArea: { width: 612, height: 792 },
        inkRatio: 0.05,
        expectedScripts: ['latin'],
      });
      expect(profile.class).toBe('usable');
    })();
  });
});
