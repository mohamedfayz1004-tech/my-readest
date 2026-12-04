import { describe, expect, it, vi } from 'vitest';
import { textWalker } from 'foliate-js/text-walker.js';
import { TTS } from 'foliate-js/tts.js';
import { createRejectFilter } from '@/utils/node';
import { injectOCRSpans } from '@/services/ocr/textLayer';
import type { OCRBBox, OCRPageOutcome, OCRWord } from '@/services/ocr/types';

const stripTags = (ssml: string): string => ssml.replace(/<[^>]+\/?>/g, '').trim();

const pdfNodeFilter = createRejectFilter({
  tags: ['rt', 'canvas', 'br'],
  classes: ['annotationLayer'],
});

const arabicWord = (i: number, text: string, lineIndex: number): OCRWord => ({
  index: i,
  text,
  bbox: { x0: 0, y0: 0, x1: 10, y1: 10 },
  confidence: 90,
  paragraphIndex: 0,
  lineIndex,
  script: 'arabic',
  dir: 'rtl',
});

const outcome = (words: OCRWord[]): OCRPageOutcome => ({
  source: 'ocr',
  profile: { class: 'empty' } as OCRPageOutcome['profile'],
  result: {
    text: words.map((w) => w.text).join(' '),
    words,
    lines: [],
    paragraphs: [],
    languages: ['ara'],
    width: 100,
    height: 100,
    ocrVersion: 'test',
  },
});

const viewport = {
  width: 400,
  height: 100,
  convertToPdfPoint: (x: number, y: number) => [x, y],
  convertToViewportPoint: (x: number, y: number) => [x, y],
};

describe('Arabic RTL TTS order', () => {
  it('speaks the rightmost word first even when OCR emits visual LTR order', () => {
    const doc = document.implementation.createHTMLDocument('t');
    doc.body.innerHTML = '<div class="textLayer"></div>';
    // Deliberately left-to-right input: leftmost word first.
    const words = [
      arabicWord(0, 'الثالث', 0),
      arabicWord(1, 'الثاني', 0),
      arabicWord(2, 'الأول', 0),
    ];
    const boxes: OCRBBox[] = [
      { x0: 100, y0: 0, x1: 150, y1: 10 },
      { x0: 200, y0: 0, x1: 250, y1: 10 },
      { x0: 300, y0: 0, x1: 350, y1: 10 },
    ];
    expect(injectOCRSpans(doc, outcome(words), boxes, viewport, { skipMarginalia: false })).toBe(true);
    const tts = new TTS(doc, textWalker, pdfNodeFilter, vi.fn(), 'word');
    expect(stripTags(tts.start()!)).toBe('الأول الثاني الثالث');
  });

  it('keeps a taller middle word in the middle and preserves explicit spaces', () => {
    const doc = document.implementation.createHTMLDocument('t');
    doc.body.innerHTML = '<div class="textLayer"></div>';
    const words = [
      arabicWord(0, 'الثالث', 0),
      arabicWord(1, 'الثاني', 0),
      arabicWord(2, 'الأول', 0),
    ];
    const boxes: OCRBBox[] = [
      { x0: 100, y0: 5, x1: 150, y1: 20 },
      { x0: 200, y0: 0, x1: 250, y1: 25 },
      { x0: 300, y0: 5, x1: 350, y1: 20 },
    ];
    expect(injectOCRSpans(doc, outcome(words), boxes, viewport, { skipMarginalia: false })).toBe(true);
    const layer = doc.querySelector('.textLayer') as HTMLElement;
    expect(layer.dataset['ocrLayer']).toBe('true');
    expect(layer.textContent).toBe('الأول الثاني الثالث');
    const tts = new TTS(doc, textWalker, pdfNodeFilter, vi.fn(), 'word');
    expect(stripTags(tts.start()!)).toBe('الأول الثاني الثالث');
  });

  it('keeps an embedded Latin run left-to-right inside an Arabic line', () => {
    const doc = document.implementation.createHTMLDocument('t');
    doc.body.innerHTML = '<div class="textLayer"></div>';
    const words: OCRWord[] = [
      { ...arabicWord(0, 'مرحبا', 0), script: 'arabic' },
      { ...arabicWord(1, 'world', 0), script: 'latin', dir: 'ltr' },
      { ...arabicWord(2, 'hello', 0), script: 'latin', dir: 'ltr' },
    ];
    const boxes: OCRBBox[] = [
      { x0: 300, y0: 0, x1: 350, y1: 10 },
      { x0: 200, y0: 0, x1: 250, y1: 10 },
      { x0: 100, y0: 0, x1: 150, y1: 10 },
    ];
    expect(injectOCRSpans(doc, outcome(words), boxes, viewport, { skipMarginalia: false })).toBe(true);
    const tts = new TTS(doc, textWalker, pdfNodeFilter, vi.fn(), 'word');
    expect(stripTags(tts.start()!)).toBe('مرحبا hello world');
  });
});
