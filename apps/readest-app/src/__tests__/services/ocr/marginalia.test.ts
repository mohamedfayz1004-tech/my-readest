import { describe, expect, it } from 'vitest';
import { buildOCRFragment, isMarginaliaLine } from '@/services/ocr/textLayer';
import type { OCRBBox, OCRPageOutcome, OCRWord } from '@/services/ocr/types';
import type { ViewportLike } from '@/services/ocr/ocrGeometry';

const viewport = (width: number, height: number): ViewportLike => ({
  width,
  height,
  convertToPdfPoint: (x, y) => [x, height - y],
  convertToViewportPoint: (x, y) => [x, height - y],
});

const word = (
  index: number,
  text: string,
  box: OCRBBox,
  lineIndex: number,
  script: OCRWord['script'] = 'latin',
): OCRWord => ({
  index,
  text,
  bbox: box,
  confidence: 0.9,
  paragraphIndex: lineIndex,
  lineIndex,
  script,
  dir: script === 'arabic' ? 'rtl' : 'ltr',
});

const outcome = (words: OCRWord[]): OCRPageOutcome => ({
  source: 'ocr',
  profile: { class: 'empty' } as never,
  result: {
    words,
    lines: [],
    paragraphs: [],
    ocrVersion: 'test',
    text: '',
    languages: [],
    width: 0,
    height: 0,
  },
});

describe('OCR marginalia filtering', () => {
  it('filters out a short running title in the top margin', () => {
    const words = [word(0, 'Book Title', { x0: 10, y0: 10, x1: 80, y1: 30 }, 0)];
    const boxes = words.map((w) => w.bbox);
    expect(isMarginaliaLine(words, boxes, 800)).toBe(true);
    const fragment = buildOCRFragment(document, outcome(words), boxes, viewport(600, 800));
    expect(fragment.querySelectorAll('p.ocr-paragraph')).toHaveLength(0);
  });

  it('filters out Western and Arabic-Indic page numbers in the bottom margin', () => {
    for (const text of ['50', '٥٠', '- 50 -']) {
      const words = [
        word(
          0,
          text,
          { x0: 10, y0: 770, x1: 80, y1: 790 },
          0,
          /[\u0660-\u0669]/.test(text) ? 'arabic' : 'latin',
        ),
      ];
      const boxes = words.map((w) => w.bbox);
      expect(isMarginaliaLine(words, boxes, 800)).toBe(true);
      const fragment = buildOCRFragment(document, outcome(words), boxes, viewport(600, 800));
      expect(fragment.querySelectorAll('p.ocr-paragraph')).toHaveLength(0);
    }
  });

  it('keeps body lines in the narration', () => {
    const words = [word(0, 'The body continues here', { x0: 10, y0: 390, x1: 200, y1: 410 }, 0)];
    const boxes = words.map((w) => w.bbox);
    expect(isMarginaliaLine(words, boxes, 800)).toBe(false);
    const fragment = buildOCRFragment(document, outcome(words), boxes, viewport(600, 800));
    expect(fragment.querySelectorAll('p.ocr-paragraph')).toHaveLength(1);
    expect(fragment.textContent).toContain('The body continues here');
  });

  it('can be disabled', () => {
    const words = [word(0, '50', { x0: 10, y0: 770, x1: 80, y1: 790 }, 0)];
    const boxes = words.map((w) => w.bbox);
    const fragment = buildOCRFragment(document, outcome(words), boxes, viewport(600, 800), {
      skipMarginalia: false,
    });
    expect(fragment.querySelectorAll('p.ocr-paragraph')).toHaveLength(1);
    expect(fragment.textContent).toContain('50');
  });
});
