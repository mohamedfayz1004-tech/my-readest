import { afterEach, describe, expect, it, vi } from 'vitest';
import { OCRCache } from '@/services/ocr/ocrCache';
import { recognizePDFPage, recognizePage } from '@/services/ocr/OCRService';
import { OCRCache as IDBCache } from '@/services/ocr/indexedDBCache';
import * as scannedPageModule from '@/services/ocr/scannedPage';
import { buildOCRFragment } from '@/services/ocr/textLayer';
import type { OCRPageResult, OCRProvider, TextLayerItem } from '@/services/ocr/types';
import type { ViewportLike } from '@/services/ocr/ocrGeometry';

const page = {
  getViewport: () => ({
    width: 100,
    height: 100,
    convertToPdfPoint: (x: number, y: number) => [x, 100 - y],
    convertToViewportPoint: (x: number, y: number) => [x, 100 - y],
  }),
  render: () => ({ promise: Promise.resolve() }),
};
const doc = { getPage: async () => page };

const gridItems = (count: number, text = 'word'): TextLayerItem[] =>
  Array.from({ length: count }, (_, i) => ({
    str: text,
    x: (i % 5) * 18,
    y: Math.floor(i / 5) * 12,
    width: 14,
    height: 8,
  }));

const resultWithWord = (): OCRPageResult => ({
  text: 'مرحبا',
  words: [
    {
      index: 0,
      text: 'مرحبا',
      bbox: { x0: 10, y0: 20, x1: 30, y1: 40 },
      confidence: 90,
      paragraphIndex: 0,
      lineIndex: 0,
      script: 'arabic',
      dir: 'rtl',
    },
  ],
  lines: [],
  paragraphs: [],
  languages: ['ara'],
  width: 100,
  height: 100,
  ocrVersion: 'test',
});

const makeProvider = (impl?: OCRProvider['recognizePage']): OCRProvider => ({
  recognizePage: impl ?? vi.fn(async () => resultWithWord()),
  cancel: vi.fn(),
  terminate: vi.fn(),
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('recognizePage', () => {
  it('uses a usable text layer without running OCR', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(0),
      }),
      putImageData: () => {},
    } as unknown as CanvasRenderingContext2D);
    const provider = makeProvider();
    const outcome = await recognizePage({
      doc,
      pageNumber: 1,
      textItems: gridItems(20),
      expectedScripts: ['latin'],
      provider,
    });
    expect(outcome.source).toBe('text-layer');
    expect(outcome.result).toBeUndefined();
    expect(provider.recognizePage).not.toHaveBeenCalled();
  });

  it('runs OCR on a scanned page and returns words and boxes', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(0),
      }),
    } as unknown as CanvasRenderingContext2D);
    const provider = makeProvider();
    const outcome = await recognizePage({
      doc,
      pageNumber: 1,
      textItems: [],
      expectedScripts: ['arabic'],
      provider,
    });
    expect(outcome.source).toBe('ocr');
    expect(provider.recognizePage).toHaveBeenCalledTimes(1);
    expect(outcome.result?.words[0]?.text).toBe('مرحبا');
    expect(outcome.result?.words[0]?.bbox).toBeDefined();
    const input = (provider.recognizePage as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(input.languages).toEqual(['ara']);
  });

  it('keeps the text layer when OCR fails', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(0),
      }),
    } as unknown as CanvasRenderingContext2D);
    const provider = makeProvider(
      vi.fn(async () => {
        throw new Error('worker crashed');
      }),
    );
    const outcome = await recognizePage({
      doc,
      pageNumber: 1,
      textItems: [],
      expectedScripts: ['latin'],
      provider,
    });
    expect(outcome.source).toBe('text-layer');
    expect(outcome.error).toMatch(/worker crashed/);
  });

  it('caches OCR results and skips a second recognition', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(0),
      }),
    } as unknown as CanvasRenderingContext2D);
    const cache = new OCRCache({ version: 'test' });
    const provider = makeProvider();
    const params = {
      doc,
      pageNumber: 1,
      textItems: [],
      expectedScripts: ['latin'] as const,
      provider,
      cache,
      bookHash: 'book',
    };
    await recognizePage(params);
    const second = await recognizePage(params);
    expect(second.source).toBe('ocr');
    expect(provider.recognizePage).toHaveBeenCalledTimes(1);
  });

  it('maps result boxes into the display viewport when provided', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(0),
      }),
    } as unknown as CanvasRenderingContext2D);
    const displayViewport = {
      width: 200,
      height: 200,
      convertToPdfPoint: (x: number, y: number) => [x, 200 - y],
      convertToViewportPoint: (x: number, y: number) => [x * 2, 200 - y * 2],
    };
    const outcome = await recognizePage({
      doc,
      pageNumber: 1,
      textItems: [],
      expectedScripts: ['arabic'],
      provider: makeProvider(),
      displayViewport,
    });
    const box = outcome.result?.words[0]?.bbox;
    expect(box?.x0).toBe(20);
    expect(box?.x1).toBe(60);
  });

  it('preserves engine prefix in ocrVersion through mapResult (Gemini:…)', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(0),
      }),
    } as unknown as CanvasRenderingContext2D);
    const provider = makeProvider(
      vi.fn(async () => ({
        ...resultWithWord(),
        ocrVersion: 'Gemini:gemini-3.5-flash-lite',
      })),
    );
    const outcome = await recognizePage({
      doc,
      pageNumber: 1,
      textItems: [],
      expectedScripts: ['arabic'],
      provider,
    });
    expect(outcome.source).toBe('ocr');
    expect(outcome.result?.ocrVersion).toBe('Gemini:gemini-3.5-flash-lite');
    expect(outcome.result?.ocrVersion).toMatch(/^Gemini:/);
  });
});

describe('recognizePDFPage', () => {
  const fakeViewport: ViewportLike = {
    width: 612,
    height: 792,
    convertToPdfPoint: (x: number, y: number) => [x, y],
    convertToViewportPoint: (x: number, y: number) => [x, y],
  };

  const fakePage = {
    getViewport: () => fakeViewport,
    getTextContent: async () => ({ items: [] }),
    render: () => ({ promise: Promise.resolve() }),
  };
  const fakeDoc = { getPage: async () => fakePage };

  const arabicWords = [
    {
      text: 'الزكاة',
      bbox: { x0: 100, y0: 100, x1: 200, y1: 120 },
      confidence: 90,
      paragraphIndex: 0,
      lineIndex: 0,
      script: 'arabic' as const,
      dir: 'rtl' as const,
    },
    {
      text: 'باب',
      bbox: { x0: 210, y0: 100, x1: 250, y1: 120 },
      confidence: 90,
      paragraphIndex: 0,
      lineIndex: 0,
      script: 'arabic' as const,
      dir: 'rtl' as const,
    },
    {
      text: 'في',
      bbox: { x0: 260, y0: 100, x1: 300, y1: 120 },
      confidence: 90,
      paragraphIndex: 0,
      lineIndex: 0,
      script: 'arabic' as const,
      dir: 'rtl' as const,
    },
  ];

  const geminiResult: OCRPageResult = {
    text: 'الزكاة باب في',
    words: arabicWords.map((w, i) => ({ ...w, index: i })),
    lines: [],
    paragraphs: [],
    languages: ['ara'],
    width: 612,
    height: 792,
    ocrVersion: 'Gemini:gemini-3.5-flash-lite',
    logicalOrder: true,
  };

  it('preserves ocrVersion prefix and logicalOrder flag through recognizePDFPage + buildOCRFragment', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(0),
      }),
      putImageData: () => {},
    } as unknown as CanvasRenderingContext2D);

    vi.spyOn(scannedPageModule, 'profileTextLayer').mockReturnValue({
      itemCount: 0,
      charCount: 20,
      wordCount: 3,
      letters: 20,
      arabicLetters: 20,
      alnumRatio: 1,
      replacementRatio: 0,
      controlRatio: 0,
      scriptFrac: 1,
      bboxCoverage: 1,
      orderScore: 0,
      inkRatio: 0.5,
      presentationFormsRatio: 0,
      arabicAvgTokenLength: 4,
      arabicLtrRunRatio: 0,
      class: 'broken-arabic',
    } as any);

    const provider = makeProvider(vi.fn(async () => geminiResult));
    const outcome = await recognizePDFPage({
      doc: fakeDoc as any,
      pageNumber: 1,
      textItems: [],
      expectedScripts: ['arabic'],
      provider,
    });

    expect(outcome.outcome.source).toBe('ocr');
    expect(outcome.outcome.result?.ocrVersion).toMatch(/^Gemini:/);
    expect(outcome.outcome.result?.logicalOrder).toBe(true);

    const doc = document.implementation.createHTMLDocument('');
    const pdfBoxes = arabicWords.map((_, i) => ({
      x0: 50 + i * 10,
      y0: 50 + i * 10,
      x1: 100 + i * 10,
      y1: 70 + i * 10,
    }));
    const fragment = buildOCRFragment(doc, outcome.outcome, pdfBoxes, fakeViewport, {});
    const text = fragment.textContent?.trim().replace(/\s+/g, ' ') ?? '';
    expect(text).toBe('الزكاة باب في');
  });

  it('first recognizePDFPage call runs provider & persists; second hits cache (real OCRCache)', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(0),
      }),
      putImageData: () => {},
    } as unknown as CanvasRenderingContext2D);

    vi.spyOn(scannedPageModule, 'profileTextLayer').mockReturnValue({
      itemCount: 0,
      charCount: 20,
      wordCount: 3,
      letters: 20,
      arabicLetters: 20,
      alnumRatio: 1,
      replacementRatio: 0,
      controlRatio: 0,
      scriptFrac: 1,
      bboxCoverage: 1,
      orderScore: 0,
      inkRatio: 0.5,
      presentationFormsRatio: 0,
      arabicAvgTokenLength: 4,
      arabicLtrRunRatio: 0,
      class: 'broken-arabic',
    } as any);

    const cache = new IDBCache();
    const provider = makeProvider(vi.fn(async () => geminiResult));
    const params = {
      doc: fakeDoc as any,
      pageNumber: 1,
      textItems: [] as never[],
      expectedScripts: ['arabic'] as const,
      provider,
      cache,
      bookHash: 'book-ocr-s5',
    };

    const first = await recognizePDFPage(params);
    expect(first.outcome.source).toBe('ocr');
    expect(provider.recognizePage).toHaveBeenCalledTimes(1);

    const second = await recognizePDFPage(params);
    expect(second.outcome.source).toBe('ocr');
    // Provider must NOT be called again — cache hit.
    expect(provider.recognizePage).toHaveBeenCalledTimes(1);
  });

  it('aborted signal does NOT write to cache', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(0),
      }),
      putImageData: () => {},
    } as unknown as CanvasRenderingContext2D);

    vi.spyOn(scannedPageModule, 'profileTextLayer').mockReturnValue({
      itemCount: 0,
      charCount: 20,
      wordCount: 3,
      letters: 20,
      arabicLetters: 20,
      alnumRatio: 1,
      replacementRatio: 0,
      controlRatio: 0,
      scriptFrac: 1,
      bboxCoverage: 1,
      orderScore: 0,
      inkRatio: 0.5,
      presentationFormsRatio: 0,
      arabicAvgTokenLength: 4,
      arabicLtrRunRatio: 0,
      class: 'broken-arabic',
    } as any);

    const cache = new IDBCache();
    const controller = new AbortController();
    const provider = makeProvider(vi.fn(async () => geminiResult));
    const params = {
      doc: fakeDoc as any,
      pageNumber: 1,
      textItems: [] as never[],
      expectedScripts: ['arabic'] as const,
      provider,
      cache,
      bookHash: 'book-ocr-s5-abort',
      signal: controller.signal,
    };

    controller.abort();
    await expect(recognizePDFPage(params)).rejects.toThrow(DOMException);
    // Nothing should be persisted after abort.
    expect(await cache.get('book-ocr-s5-abort', 1)).toBeUndefined();
  });
});
