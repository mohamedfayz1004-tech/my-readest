import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { PaddleOcrProvider } from '@/services/ocr/PaddleOcrProvider';
import type { LineBox, RecWord } from '@/services/ocr/PaddleOcrProvider';

describe('PaddleOcrProvider.reverseArabicLine', () => {
  const provider = new PaddleOcrProvider({ maxEdge: 960 });
  const reverseArabicLine = (provider as any).reverseArabicLine.bind(provider);

  it('reverses token order and Arabic-run chars for full Arabic line', () => {
    const input = 'ةاكزلا باب يف اهيقف نوكي نا لماعلا طرش نمو';
    expect(reverseArabicLine(input)).toBe('ومن شرط العامل ان يكون فقيها في باب الزكاة');
  });

  it('keeps year digits un-reversed inside Arabic line', () => {
    expect(reverseArabicLine('ةيراجتلا 2024 ةنسل')).toBe('لسنة 2024 التجارية');
  });

  it('moves PDF to the right of Arabic word', () => {
    expect(reverseArabicLine('PDF ةخسن')).toBe('نسخة PDF');
  });

  it('keeps Arabic-Indic digits un-reversed', () => {
    expect(reverseArabicLine('١٢٣ ةحفصلا')).toBe('الصفحة ١٢٣');
  });

  it('mirrors brackets to the logical side', () => {
    expect(reverseArabicLine('(لماعلا طرش نمو)')).toBe('(ومن شرط العامل)');
  });

  it('returns pure digits unchanged', () => {
    expect(reverseArabicLine('123')).toBe('123');
  });

  it('returns pure Latin unchanged', () => {
    expect(reverseArabicLine('PDF')).toBe('PDF');
  });

  it('returns empty string for empty input', () => {
    expect(reverseArabicLine('')).toBe('');
  });
});

describe('PaddleOcrProvider.splitLineIntoWords', () => {
  const provider = new PaddleOcrProvider({ maxEdge: 960 });
  const splitLineIntoWords = (provider as any).splitLineIntoWords.bind(provider);

  it('slices an Arabic RTL line with rightmost word first', () => {
    const box = { x0: 0, y0: 100, x1: 900, y1: 140, score: 0.9 } as LineBox;
    const words = splitLineIntoWords('ومن باب الزكاة', box, 0, true, 0.95);

    expect(words.map((w: RecWord) => w.text)).toEqual(['ومن', 'باب', 'الزكاة']);
    // First logical Arabic word is rightmost (largest x1).
    expect(words[0]!.bbox.x1).toBe(900);
    // Last logical Arabic word is leftmost.
    expect(words[2]!.bbox.x0).toBeLessThanOrEqual(1);
    // Strictly decreasing x0 in logical order (RTL).
    for (let i = 1; i < words.length; i++) {
      expect(words[i]!.bbox.x0).toBeLessThan(words[i - 1]!.bbox.x0);
    }
    // Longer word gets a wider slice.
    const wShort = words.find((w: RecWord) => w.text === 'ومن')!;
    const wLong = words.find((w: RecWord) => w.text === 'الزكاة')!;
    expect(wLong.bbox.x1 - wLong.bbox.x0).toBeGreaterThan(wShort.bbox.x1 - wShort.bbox.x0);
    // Passed confidence is preserved.
    for (const w of words) {
      expect(w.confidence).toBe(0.95);
      expect(w.lineIndex).toBe(0);
    }
  });

  it('slices a Latin LTR line with leftmost word first', () => {
    const box = { x0: 0, y0: 100, x1: 900, y1: 140, score: 0.9 } as LineBox;
    const words = splitLineIntoWords('Hello world test', box, 0, false, 0.8);

    expect(words.map((w: RecWord) => w.text)).toEqual(['Hello', 'world', 'test']);
    expect(words[0]!.bbox.x0).toBe(0);
    // Last word extends furthest right (within 1px rounding of the box edge).
    expect(words[words.length - 1]!.bbox.x1).toBeGreaterThanOrEqual(898);
    for (let i = 1; i < words.length; i++) {
      expect(words[i]!.bbox.x0).toBeGreaterThan(words[i - 1]!.bbox.x0);
    }
    for (const w of words) {
      expect(w.confidence).toBe(0.8);
    }
  });
});

describe('PaddleOcrProvider result assembly (pure)', () => {
  it('builds 4 real lines in 2 paragraphs with shared word identity', async () => {
    const provider = new PaddleOcrProvider({ maxEdge: 960 });
    // Stub init and sessions so recognizePageInner proceeds without ORT.
    (provider as any).init = async () => {};
    (provider as any).detSession = {};
    (provider as any).recArSession = {};
    (provider as any).recEnSession = {};
    (provider as any).ort = { Tensor: class Tensor {} };
    (provider as any).arDict = [];
    (provider as any).enDict = [];
    (provider as any).getCanvasPixelData = () => ({
      data: new Uint8ClampedArray(0),
      width: 1000,
      height: 1000,
    });

    // 4 boxes on 4 rows: 2 per paragraph, large gap between paragraphs.
    const boxes: LineBox[] = [
      { x0: 100, y0: 0, x1: 900, y1: 20, score: 0.9 },
      { x0: 100, y0: 30, x1: 900, y1: 50, score: 0.9 },
      { x0: 100, y0: 100, x1: 900, y1: 120, score: 0.9 },
      { x0: 100, y0: 130, x1: 900, y1: 150, score: 0.9 },
    ];
    let recCall = 0;
    (provider as any).runDetectionAsync = async () => boxes;
    (provider as any).recognizeLine = async () => {
      recCall++;
      return {
        text: ['كلمة أولى', 'كلمة ثانية', 'سطر ثالث', 'سطر رابع'][recCall - 1]!,
        confidence: 0.9,
      };
    };

    const canvas = document.createElement('canvas') as HTMLCanvasElement;
    const result = await provider.recognizePage(
      { image: canvas, width: 1000, height: 1000, languages: ['ara'] },
      () => {},
    );

    // 4 real lines (not 2 fake paragraph-lines).
    expect(result.lines).toHaveLength(4);
    expect(result.ocrVersion).toBe('PaddleOCR:paddleocr-onnx-v5-rtl2');
    expect(result.logicalOrder).toBe(true);

    // 2 paragraphs split on the large vertical gap.
    expect(result.paragraphs).toHaveLength(2);
    expect(result.paragraphs[0]!.lines).toHaveLength(2);
    expect(result.paragraphs[1]!.lines).toHaveLength(2);

    // Global word index identity: every line.words[k] === result.words[word.index].
    let expectedIndex = 0;
    for (const line of result.lines) {
      for (const w of line.words) {
        expect(w.index).toBe(expectedIndex);
        expect(w).toBe(result.words[expectedIndex]);
        expect(w.lineIndex).toBe(line.index);
        expectedIndex++;
      }
    }

    // Paragraph index propagated to lines and words.
    for (const p of result.paragraphs) {
      for (const l of p.lines) {
        expect(l.paragraphIndex).toBe(p.index);
        for (const w of l.words) {
          expect(w.paragraphIndex).toBe(p.index);
        }
      }
    }

    // Full text is lines joined by newline.
    expect(result.text).toBe(result.lines.map((l) => l.text).join('\n'));
  });
});

describe('PaddleOcrProvider.preprocessRec', () => {
  const provider = new PaddleOcrProvider({ maxEdge: 960 });
  const preprocessRec = (provider as any).preprocessRec.bind(provider);
  let resizeStub: () => void;

  beforeEach(() => {
    const originalResize = (provider as any).resize;
    (provider as any).resize = vi.fn(
      (_s: unknown, _sw: number, _sh: number, dw: number, dh: number) =>
        new Uint8ClampedArray(dw * dh * 4).fill(128),
    );
    resizeStub = () => {
      (provider as any).resize = originalResize;
    };
  });

  afterEach(() => {
    resizeStub();
  });

  it('pads short resized lines with white (normVal=1) and never emits NaN', () => {
    // srcW=96, srcH=48 → scale=1 → resizedDstW=96 < dstW=320 → 224 padded columns
    const srcW = 96;
    const srcH = 48;
    const dstW = 320;

    const h = srcH;
    const w = dstW;
    const resizedDstW = srcW; // scale = h / srcH = 1

    const out = preprocessRec(new Uint8ClampedArray(srcW * srcH * 4), srcW, srcH, dstW);

    expect(out.length).toBe(1 * 3 * h * w);

    // Count violations over ALL 1*3*h*w values instead of per-element expect().
    const grayNorm = (128 / 255 - 0.5) / 0.5;
    const hw = h * w;
    let nonFiniteCount = 0;
    let padMismatchCount = 0;
    let unpadMismatchCount = 0;
    for (let i = 0; i < 3 * hw; i++) {
      if (!Number.isFinite(out[i]!)) nonFiniteCount++;
    }
    for (let y = 0; y < h; y++) {
      const base = y * w;
      for (let x = 0; x < w; x++) {
        const idx = base + x;
        const v0 = out[idx]!;
        const v1 = out[idx + hw]!;
        const v2 = out[idx + 2 * hw]!;
        if (x >= resizedDstW) {
          if (v0 !== 1) padMismatchCount++;
          if (v1 !== 1) padMismatchCount++;
          if (v2 !== 1) padMismatchCount++;
        } else {
          if (Math.abs(v0 - grayNorm) > 1e-4) unpadMismatchCount++;
          if (Math.abs(v1 - grayNorm) > 1e-4) unpadMismatchCount++;
          if (Math.abs(v2 - grayNorm) > 1e-4) unpadMismatchCount++;
        }
      }
    }

    expect(nonFiniteCount).toBe(0);
    expect(padMismatchCount).toBe(0);
    expect(unpadMismatchCount).toBe(0);

    // Spot checks.
    expect(out[0]!).toBeCloseTo(grayNorm, 4);
    expect(out[hw]!).toBeCloseTo(grayNorm, 4);
    expect(out[2 * hw]!).toBeCloseTo(grayNorm, 4);
    const padIdx = 0 * w + resizedDstW;
    expect(out[padIdx]!).toBe(1);
    expect(out[padIdx + hw]!).toBe(1);
    expect(out[padIdx + 2 * hw]!).toBe(1);
  });
});

describe('PaddleOcrProvider.nmsBoxes', () => {
  const provider = new PaddleOcrProvider({ maxEdge: 960 });
  const nmsBoxes = (provider as any).nmsBoxes.bind(provider);

  it('keeps two side-by-side same-row boxes (vo=1, ho=0, iou=0)', () => {
    const boxes: LineBox[] = [
      { x0: 0, y0: 0, x1: 100, y1: 50, score: 0.9 },
      { x0: 100, y0: 0, x1: 200, y1: 50, score: 0.8 },
    ];
    const kept = nmsBoxes(boxes);
    expect(kept).toHaveLength(2);
  });

  it('drops near-identical overlapping boxes (iou > 0.35)', () => {
    const boxes: LineBox[] = [
      { x0: 0, y0: 0, x1: 100, y1: 50, score: 0.9 },
      { x0: 10, y0: 10, x1: 110, y1: 60, score: 0.8 },
    ];
    const kept = nmsBoxes(boxes);
    expect(kept).toHaveLength(1);
    expect(kept[0]!.score).toBe(0.9);
  });
});

describe('PaddleOcrProvider.recognizePage abort', () => {
  it('rejects immediately with AbortError when signal is already aborted', async () => {
    const provider = new PaddleOcrProvider({ maxEdge: 960 });
    const controller = new AbortController();
    controller.abort();

    const canvas = document.createElement('canvas') as HTMLCanvasElement;
    await expect(
      provider.recognizePage(
        { image: canvas, width: 100, height: 100, signal: controller.signal },
        () => {},
      ),
    ).rejects.toThrow(new DOMException('OCR cancelled', 'AbortError'));
  });
});
