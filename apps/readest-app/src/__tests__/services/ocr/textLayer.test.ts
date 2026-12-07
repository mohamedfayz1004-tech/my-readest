import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildOCRFragment,
  collectTextItems,
  collectTextItemsFromPage,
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
  it('builds a paragraph with words separated by spaces', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const fragment = buildOCRFragment(
      doc,
      outcome([word(0, 'Hello', 0, 'latin'), word(1, 'world', 1, 'latin')]),
      boxes,
      viewport,
      { skipMarginalia: false },
    );
    const paras = fragment.querySelectorAll('p.ocr-paragraph');
    expect(paras).toHaveLength(1);
    expect(paras[0]!.textContent).toBe('Hello world');
    expect(fragment.querySelectorAll('span')).toHaveLength(2);
  });

  it('sets rtl and lang for Arabic paragraphs', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const fragment = buildOCRFragment(
      doc,
      outcome([word(0, 'مرحبا', 0, 'arabic')]),
      [boxes[0]!],
      viewport,
      { skipMarginalia: false },
    );
    const para = fragment.querySelector<HTMLElement>('p.ocr-paragraph')!;
    expect(para.dir).toBe('rtl');
    expect(para.lang).toBe('ar');
  });

  it('injects into the existing text layer and reports dominant lang', () => {
    const doc = document.implementation.createHTMLDocument('t');
    doc.body.innerHTML = '<div class="textLayer"></div>';
    const words = [word(0, 'Hello', 0, 'latin'), word(1, 'world', 0, 'latin')];
    expect(dominantLang(words)).toBe('en');
    expect(injectOCRSpans(doc, outcome(words), boxes, viewport)).toBe(true);
    const layer = doc.querySelector('.textLayer')!;
    expect(layer.querySelectorAll('p.ocr-paragraph')).toHaveLength(1);
    expect((layer as HTMLElement).lang).toBe('en');
    expect(collectTextItems(doc)).toHaveLength(3);
  });

  it('does not inject when the source is the usable text layer', () => {
    const doc = document.implementation.createHTMLDocument('t');
    doc.body.innerHTML = '<div class="textLayer"></div>';
    const usable: OCRPageOutcome = { source: 'text-layer', profile: { class: 'usable' } as never };
    expect(injectOCRSpans(doc, usable, [], viewport)).toBe(false);
  });

  it('groups 10 English OCR words into 1 paragraph container (not 10 blocks)', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const words = Array.from({ length: 10 }, (_, i) => word(i, `word${i}`, 0, 'latin'));
    const wordBoxes = words.map((_, i) => ({ x0: i * 15, y0: 0, x1: i * 15 + 12, y1: 10 }));
    const fragment = buildOCRFragment(doc, outcome(words), wordBoxes, viewport, {
      skipMarginalia: false,
    });
    const paras = fragment.querySelectorAll('[data-ocr-para]');
    expect(paras).toHaveLength(1);
    expect(paras[0]!.getAttribute('data-ocr-para')).toBe('0');
    expect(fragment.querySelectorAll('span')).toHaveLength(10);
    expect(paras[0]!.textContent).toContain(
      'word0 word1 word2 word3 word4 word5 word6 word7 word8 word9',
    );
  });

  it('groups 10 Arabic RTL OCR words into 1 paragraph container (not 10 blocks)', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const words = Array.from({ length: 10 }, (_, i) => word(i, `كلمة${i}`, 0, 'arabic'));
    const wordBoxes = words.map((_, i) => ({ x0: i * 15, y0: 0, x1: i * 15 + 12, y1: 10 }));
    const fragment = buildOCRFragment(doc, outcome(words), wordBoxes, viewport, {
      skipMarginalia: false,
    });
    const paras = fragment.querySelectorAll('[data-ocr-para]');
    expect(paras).toHaveLength(1);
    expect(paras[0]!.getAttribute('data-ocr-para')).toBe('0');
    expect(fragment.querySelectorAll('span')).toHaveLength(10);
    // Every Arabic paragraph should be RTL
    const paraEl = paras[0]! as HTMLElement;
    expect(paraEl.dir).toBe('rtl');
    expect(paraEl.lang).toBe('ar');
  });

  it('assigns separate data-ocr-para indices to multiple paragraphs', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const para1 = Array.from({ length: 5 }, (_, i) => word(i, `p1w${i}`, 0, 'latin'));
    para1.forEach((w) => {
      w.paragraphIndex = 0;
    });
    const para2 = Array.from({ length: 5 }, (_, i) => word(i + 5, `p2w${i}`, 1, 'latin'));
    para2.forEach((w) => {
      w.paragraphIndex = 1;
    });
    const allWords = [...para1, ...para2];
    const wordBoxes = allWords.map((_, i) => ({ x0: i * 15, y0: 0, x1: i * 15 + 12, y1: 10 }));
    const fragment = buildOCRFragment(doc, outcome(allWords), wordBoxes, viewport, {
      skipMarginalia: false,
    });
    const paras = fragment.querySelectorAll('[data-ocr-para]');
    expect(paras).toHaveLength(2);
    expect(paras[0]!.getAttribute('data-ocr-para')).toBe('0');
    expect(paras[1]!.getAttribute('data-ocr-para')).toBe('1');
    expect(paras[0]!.textContent).toBe('p1w0 p1w1 p1w2 p1w3 p1w4');
    expect(paras[1]!.textContent).toBe('p2w0 p2w1 p2w2 p2w3 p2w4');
  });

  it('preserves logical Arabic word order from online providers (no orderLineWords re-sort)', () => {
    const doc = document.implementation.createHTMLDocument('t');
    // Words already in logical order as emitted by Gemini/OpenRouter/PaddleOCR
    const arabicWords = [
      word(0, 'إلى', 0, 'arabic'),
      word(1, 'عالم', 0, 'arabic'),
      word(2, 'قريش', 0, 'arabic'),
    ];
    const arabicBoxes = [
      { x0: 60, y0: 0, x1: 90, y1: 10 },
      { x0: 30, y0: 0, x1: 55, y1: 10 },
      { x0: 0, y0: 0, x1: 25, y1: 10 },
    ];
    // Gemini emits logical order; ocrVersion prefix triggers skip of orderLineWords()
    const geminiOutcome: OCRPageOutcome = {
      ...outcome(arabicWords),
      result: {
        ...outcome(arabicWords).result!,
        ocrVersion: 'gemini-3.5-flash-lite',
      },
    };
    const fragment = buildOCRFragment(doc, geminiOutcome, arabicBoxes, viewport, {
      skipMarginalia: false,
    });
    const para = fragment.querySelector<HTMLElement>('p.ocr-paragraph')!;
    // Logical order preserved: "إلى عالم قريش" (NOT "قريش عالم إلى")
    expect(para.textContent).toBe('إلى عالم قريش');
  });

  it('uses percentage coordinates with Y=0 at top of page', () => {
    const doc = document.implementation.createHTMLDocument('t');
    // Normalized ymin=100, ymax=200 on a 1000px-tall viewport → top: 10%, height: 10%
    const tallViewport = { ...viewport, width: 1000, height: 1000 };
    const words = [word(0, 'Hello', 0, 'latin')];
    const boxes = [{ x0: 100, y0: 100, x1: 400, y1: 200 }];
    const fragment = buildOCRFragment(doc, outcome(words), boxes, tallViewport, {
      skipMarginalia: false,
    });
    const para = fragment.querySelector<HTMLElement>('p.ocr-paragraph')!;
    const span = para.querySelector<HTMLElement>('span')!;
    expect(span.style.top).toBe('10%');
    expect(span.style.height).toBe('10%');
    expect(span.style.left).toBe('10%');
    expect(span.style.width).toBe('30%');
  });

  it('preserves provider logical order when logicalOrder is set', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const words = [
      word(0, 'الفصل', 0, 'arabic'),
      word(1, 'الثاني', 0, 'arabic'),
      word(2, '3', 0, 'latin'),
    ];
    const ws = words.map((w, i) => ({
      ...w,
      bbox: { x0: (2 - i) * 15, y0: 0, x1: (2 - i) * 15 + 12, y1: 10 },
    }));
    const o = outcome(ws);
    o.result!.logicalOrder = true;
    const fragment = buildOCRFragment(
      doc,
      o,
      ws.map((w) => w.bbox),
      viewport,
      { skipMarginalia: false },
    );
    expect(fragment.querySelector('[data-ocr-para]')!.textContent).toBe('الفصل الثاني 3');
  });

  it('positions paragraphs with percentage coordinates', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const fragment = buildOCRFragment(
      doc,
      outcome([word(0, 'Hello', 0, 'latin')]),
      [{ x0: 0, y0: 0, x1: 50, y1: 25 }],
      viewport,
      { skipMarginalia: false },
    );
    const p = fragment.querySelector<HTMLElement>('[data-ocr-para]')!;
    const span = p.querySelector<HTMLElement>('span')!;
    expect(span.style.left).toBe('0%');
    expect(span.style.top).toBe('0%');
    expect(span.style.width).toBe('50%');
    expect(span.style.height).toBe('25%');
  });

  it('collectTextItemsFromPage treats pdf.js height: 0 as fontH * scale', async () => {
    const fontH = 12; // from transform yScale magnitude
    const scale = 2;
    const pageHeight = 1000;
    const page = {
      getTextContent: async () => ({
        items: [
          // height: 0 (common pdf.js case) -> height must be fontH * scale = 24, never 1
          { str: 'Hello', transform: [12, 0, 0, -12, 50, 700], width: undefined, height: 0 },
          // missing width -> fontH * str.length * 0.5 * scale
          { str: 'Hi', transform: [12, 0, 0, -12, 200, 300], width: undefined, height: undefined },
        ],
      }),
    };
    const viewport = {
      width: pageHeight * scale,
      height: pageHeight * scale,
      scale,
      convertToViewportPoint: (x: number, y: number) => [x * scale, pageHeight * scale - y * scale],
    };
    const items = await collectTextItemsFromPage(page, viewport);

    expect(items).toHaveLength(2);
    // height: 0 / undefined -> fontH * scale, never collapsed to 1
    expect(items[0]!.height).toBe(fontH * scale);
    expect(items[1]!.height).toBe(fontH * scale);
    // width missing -> str.length * fontH * 0.5 * scale
    expect(items[1]!.width).toBe(2 * fontH * 0.5 * scale);

    // top-down Y at scale != 1: pdf (x, 700) -> viewport top = 2000 - 1400 = 600; y = 600 - 24 = 576
    expect(items[0]!.y).toBe(pageHeight * scale - 700 * scale - fontH * scale);
    expect(items[0]!.x).toBe(50 * scale);
  });
});

describe('textLayer pointerEvents + per-paragraph lang/dir', () => {
  it('every <p> has pointer-events: none, every .ocr-word has pointer-events: auto', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const para1 = Array.from({ length: 3 }, (_, i) => word(i, `p1w${i}`, 0, 'latin'));
    para1.forEach((w) => {
      w.paragraphIndex = 0;
    });
    const para2 = Array.from({ length: 3 }, (_, i) => word(i + 3, `p2w${i}`, 1, 'latin'));
    para2.forEach((w) => {
      w.paragraphIndex = 1;
    });
    const allWords = [...para1, ...para2];
    const wordBoxes = allWords.map((_, i) => ({ x0: i * 15, y0: 0, x1: i * 15 + 12, y1: 10 }));
    const fragment = buildOCRFragment(doc, outcome(allWords), wordBoxes, viewport, {
      skipMarginalia: false,
    });
    const paras = fragment.querySelectorAll('p.ocr-paragraph');
    expect(paras).toHaveLength(2);
    for (const p of paras) {
      expect((p as HTMLElement).style.pointerEvents).toBe('none');
    }
    const spans = fragment.querySelectorAll('span.ocr-word');
    expect(spans).toHaveLength(6);
    for (const s of spans) {
      expect((s as HTMLElement).style.pointerEvents).toBe('auto');
    }
  });

  it("per-paragraph dir follows that paragraph's own words (Arabic para rtl, English para ltr)", () => {
    const doc = document.implementation.createHTMLDocument('t');
    const arabic = Array.from({ length: 3 }, (_, i) => word(i, `كلمة${i}`, 0, 'arabic'));
    arabic.forEach((w) => {
      w.paragraphIndex = 0;
    });
    const english = Array.from({ length: 3 }, (_, i) => word(i + 3, `word${i}`, 1, 'latin'));
    english.forEach((w) => {
      w.paragraphIndex = 1;
    });
    const allWords = [...arabic, ...english];
    const wordBoxes = allWords.map((_, i) => ({ x0: i * 15, y0: 0, x1: i * 15 + 12, y1: 10 }));
    const fragment = buildOCRFragment(doc, outcome(allWords), wordBoxes, viewport, {
      skipMarginalia: false,
    });
    const paras = fragment.querySelectorAll<HTMLElement>('p.ocr-paragraph');
    expect(paras).toHaveLength(2);
    expect(paras[0]!.dir).toBe('rtl');
    expect(paras[0]!.lang).toBe('ar');
    expect(paras[1]!.dir).toBe('ltr');
    expect(paras[1]!.lang).toBe('en');
  });

  it('24px-tall box on 800px viewport produces fontSize ~20.4px (not 6px)', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const wideViewport = { ...viewport, width: 800, height: 800 };
    const words = [word(0, 'Hello', 0, 'latin')];
    // box.y1 - box.y0 = 24 display pixels
    const boxes = [{ x0: 0, y0: 0, x1: 100, y1: 24 }];
    const fragment = buildOCRFragment(doc, outcome(words), boxes, wideViewport, {
      skipMarginalia: false,
    });
    const span = fragment.querySelector<HTMLElement>('span.ocr-word')!;
    expect(parseFloat(span.style.fontSize)).toBeCloseTo(20.4, 1);
  });
});

describe('textLayer renderScaleY and word spacing', () => {
  it('each .ocr-word span has no trailing space; para.textContent joins with single spaces', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const words = [word(0, 'Hello', 0, 'latin'), word(1, 'world', 0, 'latin')];
    const boxes = [
      { x0: 0, y0: 0, x1: 30, y1: 20 },
      { x0: 35, y0: 0, x1: 65, y1: 20 },
    ];
    const fragment = buildOCRFragment(doc, outcome(words), boxes, viewport, {
      skipMarginalia: false,
    });
    const spans = fragment.querySelectorAll('span.ocr-word');
    expect(spans).toHaveLength(2);
    expect(spans[0]!.textContent).toBe('Hello');
    expect(spans[1]!.textContent).toBe('world');
    // para.textContent still joins with single spaces
    const para = fragment.querySelector('p.ocr-paragraph')!;
    expect(para.textContent).toBe('Hello world');
  });

  it('renderScaleY: 0.5 on height 20 -> fontSize 8.5px, lineHeight 10px', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const words = [word(0, 'Test', 0, 'latin')];
    // box height = 20 display pixels
    const boxes = [{ x0: 0, y0: 0, x1: 40, y1: 20 }];
    const fragment = buildOCRFragment(doc, outcome(words), boxes, viewport, {
      skipMarginalia: false,
      renderScaleY: 0.5,
    });
    const span = fragment.querySelector<HTMLElement>('span.ocr-word')!;
    expect(span.style.fontSize).toBe('8.5px');
    expect(span.style.lineHeight).toBe('10px');
  });
});

describe('injectOCRSpans endOfContent and diagnostics', () => {
  it('preserves endOfContent sentinel as last child and stamps data-ocr-words / data-ocr-version', () => {
    const doc = document.implementation.createHTMLDocument('t');
    doc.body.innerHTML = '<div class="textLayer"><div class="endOfContent"></div></div>';
    const words = [word(0, 'Hello', 0, 'latin'), word(1, 'world', 0, 'latin')];
    const boxes = [
      { x0: 0, y0: 0, x1: 30, y1: 20 },
      { x0: 35, y0: 0, x1: 65, y1: 20 },
    ];
    const result = injectOCRSpans(doc, outcome(words), boxes, viewport, {
      skipMarginalia: false,
    });
    expect(result).toBe(true);
    const layer = doc.querySelector('.textLayer')! as HTMLElement;
    // endOfContent is last child
    const endOfContent = layer.querySelector('.endOfContent');
    expect(endOfContent).toBeTruthy();
    expect(layer.lastChild).toBe(endOfContent);
    // diagnostics stamped
    expect(layer.dataset['ocrWords']).toBe('2');
    expect(layer.dataset['ocrVersion']).toBe('test');
  });

  it('returns false and does not set data-ocr-layer when all words are marginalia', () => {
    const doc = document.implementation.createHTMLDocument('t');
    doc.body.innerHTML = '<div class="textLayer"></div>';
    // Single 2-digit page number at bottom 2% of page
    const words = [word(0, '42', 0, 'latin')];
    words[0]!.paragraphIndex = 0;
    words[0]!.lineIndex = 0;
    const boxes = [{ x0: 40, y0: 98, x1: 60, y1: 100 }]; // y0=98% of page height
    const result = injectOCRSpans(doc, outcome(words), boxes, viewport, {
      skipMarginalia: true, // default
    });
    expect(result).toBe(false);
    const layer = doc.querySelector('.textLayer')! as HTMLElement;
    expect(layer.dataset['ocrLayer']).toBeFalsy();
  });
});
