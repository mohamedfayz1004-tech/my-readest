import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildOCRFragment,
  collectTextItems,
  dominantLang,
  injectOCRSpans,
} from '@/services/ocr/textLayer';
import type { OCRBBox, OCRPageOutcome, OCRWord } from '@/services/ocr/types';

const viewport = {
  width: 100,
  height: 100,
  convertToPdfPoint: (x: number, y: number) => [x, y],
  convertToViewportPoint: (x: number, y: number) => [x, y],
};

const word = (i: number, text: string, lineIndex: number, script: OCRWord['script']): OCRWord => ({
  index: i,
  text,
  bbox: { x0: 0, y0: 0, x1: 10, y1: 10 },
  confidence: 90,
  paragraphIndex: 0,
  lineIndex,
  script,
  dir: script === 'arabic' ? 'rtl' : 'ltr',
});

const outcome = (words: OCRWord[]): OCRPageOutcome => ({
  source: 'ocr',
  profile: { class: 'empty' } as OCRPageOutcome['profile'],
  result: {
    text: words.map((w) => w.text).join(' '),
    words,
    lines: [],
    paragraphs: [],
    languages: ['eng'],
    width: 100,
    height: 100,
    ocrVersion: 'test',
  },
});

const boxes: OCRBBox[] = [
  { x0: 0, y0: 0, x1: 40, y1: 10 },
  { x0: 0, y0: 12, x1: 30, y1: 22 },
];

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    font: '',
    measureText: (text: string) => ({ width: text.length * 5 }),
  } as never);
});

describe('textLayer', () => {
  it('builds spans with a trailing space and no fixed width', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const fragment = buildOCRFragment(
      doc,
      outcome([word(0, 'Hello', 0, 'latin'), word(1, 'world', 1, 'latin')]),
      boxes,
      viewport,
    );
    const spans = fragment.querySelectorAll('span');
    expect(spans).toHaveLength(2);
    expect(spans[0]!.textContent).toBe('Hello');
    expect(fragment.textContent).toBe('Hello world');
    expect(spans[0]!.style.width).toBe('');
    expect(spans[0]!.style.transform).toContain('scaleX');
    expect(fragment.querySelector('br')).not.toBeNull();
  });

  it('sets rtl and lang for Arabic words', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const fragment = buildOCRFragment(
      doc,
      outcome([word(0, 'مرحبا', 0, 'arabic')]),
      [boxes[0]!],
      viewport,
    );
    const span = fragment.querySelector('span')!;
    expect(span.dir).toBe('rtl');
    expect(span.lang).toBe('ar');
  });

  it('injects into the existing text layer and reports dominant lang', () => {
    const doc = document.implementation.createHTMLDocument('t');
    doc.body.innerHTML = '<div class="textLayer"></div>';
    const words = [word(0, 'Hello', 0, 'latin'), word(1, 'world', 0, 'latin')];
    expect(dominantLang(words)).toBe('en');
    expect(injectOCRSpans(doc, outcome(words), boxes, viewport)).toBe(true);
    const layer = doc.querySelector('.textLayer')!;
    expect(layer.querySelectorAll('span')).toHaveLength(2);
    expect((layer as HTMLElement).lang).toBe('en');
    expect(collectTextItems(doc)).toHaveLength(2);
  });

  it('does not inject when the source is the usable text layer', () => {
    const doc = document.implementation.createHTMLDocument('t');
    doc.body.innerHTML = '<div class="textLayer"></div>';
    const usable: OCRPageOutcome = { source: 'text-layer', profile: { class: 'usable' } as never };
    expect(injectOCRSpans(doc, usable, [], viewport)).toBe(false);
  });
});
